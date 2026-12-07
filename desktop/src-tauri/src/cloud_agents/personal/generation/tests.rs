use super::super::{
    checkpoint, claim_retry, finish_attempt, initial_progress, messages, open, owner, read,
    stop_attempt, user_message,
};
use super::*;
use std::path::Path;

fn response(content_type: &str, body: impl Into<reqwest::Body>) -> Response {
    tauri::http::Response::builder()
        .header("content-type", content_type)
        .body(body.into())
        .unwrap()
        .into()
}
fn frame(value: Value) -> String {
    format!("data: {value}\r\n\r\n")
}
fn chat(delta: Value, finish: Value) -> Value {
    json!({"choices":[{"index":0,"delta":delta,"finish_reason":finish}]})
}
fn part(kind: &str, text: &str) -> Value {
    json!({"kind":kind,"text":text})
}
fn current(db: &rusqlite::Connection) -> Value {
    read(db, "t", i64::MAX).unwrap()["turns"][0].clone()
}

#[test]
fn request_contract_keeps_chat_profiles_and_multimodal_context() {
    let profile: Profile =
        serde_json::from_value(json!({"model":"gpt-6.2-sol","key":"unused","speed":"fast"}))
            .unwrap();
    let context = vec![
        json!({"role":"assistant","content":"上一轮正文"}),
        user_message(&json!({"text":"问题","attachments":[{"mime":"image/png","data":"YWJj"}]}))
            .unwrap(),
    ];
    let body =
        Api::select("openai", &profile.model)
            .unwrap()
            .body(&profile, &context, Some("detailed"));
    assert_eq!(body["reasoning"], json!({"summary":"detailed"}));
    assert!(Api::Responses.body(&profile, &context, None)["reasoning"]
        .get("summary")
        .is_none());
    assert_eq!(body["input"][0]["content"], "上一轮正文");
    assert_eq!(
        body["input"][1]["content"],
        json!([{"type":"input_text","text":"问题"},{"type":"input_image","image_url":"data:image/png;base64,YWJj"}])
    );
    assert_eq!(body["store"], false);
    assert_eq!(body["stream"], true);
    for model in [
        "gpt-4o-mini",
        "ft:gpt-4o-mini:old",
        "gpt-5-chat-latest",
        "o1-preview",
    ] {
        let api = Api::select("openai", model).unwrap();
        assert!(api == Api::Chat);
        assert_eq!(
            api.body(&profile, &context, None)["messages"],
            json!(context)
        );
    }
}

fn http_json(status: u16, body: Value) -> Response {
    tauri::http::Response::builder()
        .status(status)
        .header("content-type", "application/json")
        .body(reqwest::Body::from(body.to_string()))
        .unwrap()
        .into()
}

fn completed_response() -> Response {
    http_json(
        200,
        json!({"status":"completed","output":[{
            "type":"message","role":"assistant","phase":"final_answer",
            "content":[{"type":"output_text","text":"已完成的回答"}]
        }]}),
    )
}

async fn scripted_request(
    replies: Vec<Response>,
) -> (Result<()>, Output, Vec<Option<&'static str>>) {
    let mut replies = replies.into_iter();
    let mut output = Output::default();
    let mut modes = Vec::new();
    let result = request(
        Api::Responses,
        &mut output,
        || Ok(true),
        |summary| {
            modes.push(summary);
            std::future::ready(Ok(replies
                .next()
                .expect("unexpected additional model request")))
        },
        |_| Ok(()),
    )
    .await;
    (result, output, modes)
}

#[tokio::test]
async fn parameter_rejection_in_http_or_stream_can_recover_the_same_question() {
    let detailed = json!({"param":"reasoning.summary","code":"unsupported_value",
        "message":"The value detailed is not supported."});
    let denied = json!({"param":"reasoning.summary","code":"unsupported_parameter",
        "message":"Your organization must be verified to generate reasoning summaries."});
    let failed =
        json!({"type":"response.failed","response":{"status":"failed","error":denied,"output":[]}});
    let mut flat = detailed.clone();
    flat["type"] = json!("error");
    for (first, first_status, second) in [
        (http_json(400, json!({"error":detailed})), 400, Some("auto")),
        (
            response("text/event-stream", frame(flat)),
            200,
            Some("auto"),
        ),
        (
            response("text/event-stream", frame(json!({"error":denied}))),
            200,
            None,
        ),
        (response("text/event-stream", frame(failed)), 200, None),
        (http_json(200, json!({"error":denied})), 200, None),
        (http_json(403, json!({"error":denied})), 403, None),
        (
            http_json(
                403,
                json!({"error":{
                    "type":"permission_error","code":"permission_denied","param":"reasoning.summary",
                    "message":"Your organization must be verified to generate reasoning summaries."
                }}),
            ),
            403,
            None,
        ),
    ] {
        let (result, output, modes) = scripted_request(vec![first, completed_response()]).await;
        result.unwrap();
        assert_eq!(modes, [Some("detailed"), second]);
        assert_eq!(output.answer(), "已完成的回答");
        assert_eq!(output.requests.len(), 2);
        assert_eq!(output.requests[0]["status"], first_status);
        assert_eq!(output.requests[1]["status"], 200);
        assert!(output.requests[0]["error"]
            .as_str()
            .unwrap()
            .contains("摘要"));
        assert!(output.requests[1].get("error").is_none());
        assert!(output.requests.iter().all(|r| r["elapsedMs"].is_number()));
    }
}

#[tokio::test]
async fn transient_provider_error_before_output_retries_once() {
    let stream_error = || {
        response(
            "text/event-stream",
            frame(json!({
                "type":"error","code":"server_error","message":"PRIVATE_UPSTREAM_DETAIL"
            })),
        )
    };
    let (result, output, modes) =
        scripted_request(vec![stream_error(), completed_response()]).await;
    result.unwrap();
    assert_eq!(modes, [Some("detailed"); 2]);
    assert_eq!(output.answer(), "已完成的回答");

    let (result, output, modes) = scripted_request(vec![stream_error(), stream_error()]).await;
    let error = result.unwrap_err().to_string();
    assert!(error.contains("server_error"));
    assert!(!error.contains("PRIVATE_UPSTREAM_DETAIL"));
    assert_eq!(modes, [Some("detailed"); 2]);
    assert_eq!(output.requests.len(), 2);
    assert!(!output
        .progress(Api::Responses)
        .to_string()
        .contains("PRIVATE_UPSTREAM_DETAIL"));
}

#[tokio::test]
async fn published_and_unclassified_output_prevent_replaying_a_failed_generation() {
    let summary = frame(
        json!({"type":"response.reasoning_summary_text.delta","output_index":0,"summary_index":0,"delta":"摘要"}),
    );
    let final_phase = frame(
        json!({"type":"response.output_item.added","output_index":0,"item":{"type":"message","phase":"final_answer","role":"assistant","content":[]}}),
    );
    let delta = frame(
        json!({"type":"response.output_text.delta","output_index":0,"content_index":0,"delta":"正文片段"}),
    );
    for (prefix, partial, has_summary) in [
        (summary, "", true),
        (format!("{final_phase}{delta}"), "正文片段", false),
        (delta, "", false),
    ] {
        let error = frame(
            json!({"type":"error","code":"server_error","message":"PRIVATE_UPSTREAM_DETAIL"}),
        );
        let (result, output, modes) = scripted_request(vec![response(
            "text/event-stream",
            format!("{prefix}{error}"),
        )])
        .await;
        assert!(result.is_err());
        assert_eq!(modes, [Some("detailed")]);
        assert_eq!(output.answer(), partial);
        if has_summary {
            assert_eq!(
                output.progress(Api::Responses)["entries"][0],
                part("summary", "摘要")
            );
        }
    }
}

#[tokio::test]
async fn permanent_rejections_and_uncertain_delivery_do_not_resend_the_prompt() {
    let quota =
        json!({"type":"error","code":"insufficient_quota","message":"PRIVATE_UPSTREAM_DETAIL"});
    let unsupported_summary =
        json!({"error":{"code":"unsupported_parameter","param":"reasoning.summary"}});
    for (reply, expected_status, diagnostic) in [
        (response("text/event-stream", frame(quota)), 200, "额度"),
        (
            response(
                "text/event-stream",
                frame(json!({"type":"response.created","response":{"id":"r"}})),
            ),
            200,
            STREAM_ENDED,
        ),
        (http_json(401, unsupported_summary.clone()), 401, "HTTP 401"),
        (http_json(429, unsupported_summary.clone()), 429, "HTTP 429"),
        (http_json(503, unsupported_summary), 503, "HTTP 503"),
    ] {
        let (result, output, modes) = scripted_request(vec![reply]).await;
        let error = result.unwrap_err().to_string();
        assert!(error.contains(diagnostic), "{error}");
        assert!(!error.contains("PRIVATE_UPSTREAM_DETAIL"));
        assert_eq!(modes, [Some("detailed")]);
        assert_eq!(output.requests[0]["status"], expected_status);
        assert_eq!(output.answer(), "");
    }
}

#[tokio::test]
async fn cancelled_attempt_cannot_send_a_recovery_request() {
    let active = std::cell::Cell::new(true);
    let mut output = Output::default();
    let result = request(
        Api::Responses,
        &mut output,
        || Ok(active.get()),
        |_| {
            assert!(
                active.replace(false),
                "a cancelled attempt issued a duplicate request"
            );
            std::future::ready(Ok(response(
                "text/event-stream",
                frame(json!({
                    "type":"error","param":"reasoning.summary","code":"unsupported_value"
                })),
            )))
        },
        |_| Ok(()),
    )
    .await;
    assert!(result.is_err());
    assert_eq!(output.requests.len(), 1);
}

#[tokio::test]
async fn transport_failure_after_summary_fallback_keeps_both_receipts() {
    let mut output = Output::default();
    let result = request(
        Api::Responses,
        &mut output,
        || Ok(true),
        |mode| {
            std::future::ready(if mode.is_some() {
                Ok(http_json(
                    400,
                    json!({"error":{"param":"reasoning.summary","code":"unsupported_parameter"}}),
                ))
            } else {
                Err(Client::new().get(":/").build().unwrap_err())
            })
        },
        |_| Ok(()),
    )
    .await;
    assert!(result.unwrap_err().to_string().contains("无法连接"));
    assert_eq!(output.requests.len(), 2);
    assert_eq!(output.requests[0]["status"], 400);
    assert_eq!(output.requests[1]["failure"], "connection");
}

#[tokio::test]
async fn sparse_completed_envelope_accepts_only_confirmed_assistant_items() {
    let message =
        json!({"id":"a","role":"assistant","phase":"final_answer","type":"message","content":[]});
    let start = frame(json!({"type":"response.output_item.added","output_index":0,"item":message}));
    let text = frame(
        json!({"type":"response.output_text.delta","item_id":"a","output_index":0,"content_index":0,"delta":"已展示的片段"}),
    );
    let done = frame(
        json!({"type":"response.output_item.done","output_index":0,"item":{
        "id":"a","role":"assistant","type":"message","phase":"final_answer","status":"completed",
        "content":[{"type":"output_text","text":"已确认的回答"}]}}),
    );
    // A named SSE event can arrive without a redundant JSON type or a trailing blank line.
    let terminal = "event: response.completed\ndata: {\"response\":{\"status\":\"completed\"}}";
    for (ending, expected, error) in [
        (format!("{done}{terminal}"), "已确认的回答", None),
        (
            terminal.to_owned(),
            "已展示的片段",
            Some("服务商的完成回执缺少最终正文。"),
        ),
        (done, "已确认的回答", Some(STREAM_ENDED)),
        (String::new(), "已展示的片段", Some(STREAM_ENDED)),
        (
            frame(
                json!({"type":"response.incomplete","response":{"status":"incomplete",
            "incomplete_details":{"reason":"max_output_tokens"},"output":[{"id":"a","type":"message",
            "role":"assistant","status":"incomplete","content":[{"type":"output_text","text":""}]}]}}),
            ),
            "已展示的片段",
            Some("已达到模型输出长度限制。"),
        ),
        (
            frame(json!({"type":"response.failed","response":{"status":"failed"}})),
            "已展示的片段",
            Some("服务商报告本轮生成失败。"),
        ),
    ] {
        let mut out = Output::default();
        let result = read_response(
            response("text/event-stream", format!("{start}{text}{ending}")),
            Api::Responses,
            &mut out,
            |_| Ok(()),
        )
        .await;
        assert_eq!(result.err().map(|e| e.to_string()).as_deref(), error);
        assert_eq!(out.answer(), expected);
        assert!(out.progress(Api::Responses)["answerStartedAt"].is_number());
    }
}

#[tokio::test]
async fn deepseek_stream_publishes_thinking_before_answer_and_survives_reopen_and_followup() {
    let dir =
        std::env::temp_dir().join(format!("personal-process-{:032x}", rand::random::<u128>()));
    std::fs::create_dir(&dir).unwrap();
    let path = dir.join("test.sqlite");
    let db = open(&path).unwrap();
    db.execute("INSERT INTO threads VALUES('t','标题',1,0)", [])
        .unwrap();
    db.execute("INSERT INTO turns(id,thread,created,model,payload,status,owner,progress) VALUES('one','t',1,'deepseek-flash','{\"text\":\"问题\"}','running',?1,'{\"startedAt\":1}')",[owner()]).unwrap();
    let stream = futures::stream::iter(
        vec![
            frame(chat(json!({"reasoning_content":"比较"}), Value::Null)),
            format!(
                "{}{}data: [DONE]\r\n\r\n",
                frame(chat(
                    json!({"reasoning_content":"方案","content":"结论"}),
                    Value::Null
                )),
                frame(chat(json!({}), json!("stop")))
            ),
        ]
        .into_iter()
        .enumerate(),
    )
    .then(|(i, s)| async move {
        if i > 0 {
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        Ok::<_, std::io::Error>(s)
    });
    use futures::StreamExt;
    let mut output = Output::default();
    let mut published = false;
    let result = read_response(
        response("text/event-stream", reqwest::Body::wrap_stream(stream)),
        Api::DeepSeek,
        &mut output,
        |out| {
            published = true;
            let live = rusqlite::Connection::open(&path)?;
            checkpoint(&live, "one", owner(), out, Api::DeepSeek)?;
            let turn = current(&live);
            assert_eq!(turn["status"], "running");
            assert_eq!(turn["answer"], "");
            assert_eq!(turn["progress"]["entries"][0], part("thinking", "比较"));
            Ok(())
        },
    )
    .await;
    result.unwrap();
    assert!(published);
    finish_attempt(&db, "one", owner(), &output, Api::DeepSeek, Ok(())).unwrap();
    drop(db);
    let db = open(&path).unwrap();
    let turn = current(&db);
    assert_eq!(turn["status"], "completed");
    assert_eq!(turn["answer"], "结论");
    assert_eq!(
        turn["progress"]["entries"],
        json!([part("thinking", "比较方案")])
    );
    assert!(turn["progress"]["finishedAt"].is_number());
    let context = messages(&db, "t", &json!({"text":"追问"})).unwrap();
    assert_eq!(context[1], json!({"role":"assistant","content":"结论"}));
    assert!(!json!(context).to_string().contains("比较"));
    drop(db);
    std::fs::remove_file(path).unwrap();
    std::fs::remove_dir(dir).unwrap();
}

#[tokio::test]
async fn responses_merge_deltas_and_final_items_only_once_in_provider_order() {
    let mut out = Output::default();
    let summary = json!({"type":"reasoning","summary":[{"type":"summary_text","text":"摘要"}],"encrypted_content":"opaque","content":[{"type":"reasoning_text","text":"internal"}]});
    let commentary = json!({"type":"message","role":"assistant","phase":"commentary","content":[{"type":"output_text","text":"公开进展"}]});
    let answer = json!({"type":"message","role":"assistant","phase":"final_answer","content":[{"type":"output_text","text":"结论"}]});
    let events = [
        json!({"type":"response.reasoning_summary_text.delta","output_index":0,"summary_index":0,"delta":"摘"}),
        json!({"type":"response.reasoning_summary_text.done","output_index":0,"summary_index":0,"text":"摘要"}),
        json!({"type":"response.reasoning_summary_part.done","output_index":0,"summary_index":0,"part":summary["summary"][0]}),
        json!({"type":"response.output_item.done","output_index":0,"item":summary}),
        json!({"type":"response.reasoning_text.delta","output_index":0,"delta":"internal"}),
        json!({"type":"response.output_item.added","output_index":1,"item":{"type":"message","role":"assistant","phase":"commentary","content":[]}}),
        json!({"type":"response.output_text.delta","output_index":1,"content_index":0,"delta":"公开进展"}),
        json!({"type":"response.output_text.delta","output_index":2,"content_index":0,"delta":"结"}),
        json!({"type":"response.output_text.done","output_index":2,"content_index":0,"text":"结论"}),
        json!({"type":"response.completed","response":{"status":"completed","output":[summary,commentary,answer]}}),
    ];
    let mut frames = Events::default();
    for event in events {
        for byte in frame(event).as_bytes().chunks(1) {
            frames
                .feed(byte, |name, s| out.event(Api::Responses, name, s))
                .unwrap();
        }
    }
    assert!(out.complete);
    assert_eq!(out.answer(), "结论");
    assert_eq!(
        out.progress(Api::Responses)["entries"],
        json!([part("summary", "摘要"), part("update", "公开进展")])
    );
    let mut json_out = Output::default();
    read_response(
        response(
            "application/json",
            json!({"status":"completed","output":[summary,commentary,answer]}).to_string(),
        ),
        Api::Responses,
        &mut json_out,
        |_| Ok(()),
    )
    .await
    .unwrap();
    assert_eq!(
        json_out.progress(Api::Responses)["entries"],
        out.progress(Api::Responses)["entries"]
    );
    assert_eq!(json_out.answer(), out.answer());
    let mut interrupted = Output::default();
    let failed =
        json!({"type":"response.failed","response":{"status":"failed","output":[summary]}});
    assert!(interrupted
        .event(Api::Responses, "", &failed.to_string())
        .is_err());
    assert_eq!(
        interrupted.progress(Api::Responses)["entries"][0],
        part("summary", "摘要")
    );
    let mut incomplete = Output::default();
    incomplete.event(Api::Responses,"",&json!({"type":"response.output_text.delta","output_index":1,"content_index":0,"delta":"未确认正文"}).to_string()).unwrap();
    let terminal = frame(
        json!({"type":"response.completed","response":{"status":"completed","output":[summary]}}),
    );
    assert!(read_response(
        response("text/event-stream", terminal),
        Api::Responses,
        &mut incomplete,
        |_| Ok(())
    )
    .await
    .is_err());
    assert_eq!(incomplete.answer(), "");
}

#[test]
fn terminal_answer_preserves_streamed_public_items_and_sparse_summary_parts() {
    let mut out = Output::default();
    let events = [
        json!({"type":"response.output_item.added","output_index":0,"item":{"type":"reasoning","id":"r1","summary":[]}}),
        json!({"type":"response.reasoning_summary_part.added","output_index":0,"summary_index":0,"part":{"type":"summary_text","text":"第一段"}}),
        json!({"type":"response.reasoning_summary_text.delta","output_index":0,"summary_index":1,"delta":"第二段"}),
        json!({"type":"response.output_item.done","output_index":0,"item":{"type":"reasoning","id":"r1","summary":[{"type":"summary_text","text":""}]}}),
        json!({"type":"response.output_item.added","output_index":1,"item":{"type":"message","id":"u","role":"assistant","phase":"commentary","content":[]}}),
        json!({"type":"response.content_part.done","output_index":1,"content_index":0,"part":{"type":"output_text","text":"公开进展"}}),
        json!({"type":"response.output_item.added","output_index":2,"item":{"type":"reasoning","id":"r2","summary":[]}}),
        json!({"type":"response.output_item.added","output_index":3,"item":{"type":"message","id":"a","role":"assistant","phase":"final_answer","content":[]}}),
        json!({"type":"response.output_text.delta","output_index":3,"content_index":0,"delta":"未确认"}),
        json!({"type":"response.completed","response":{"status":"completed","output":[
            {"type":"reasoning","id":"r2","summary":[{"type":"summary_text","text":"第三段"}]},
            {"type":"message","id":"a","role":"assistant","phase":"final_answer","content":[{"type":"output_text","text":"最终回答"}]}
        ]}}),
    ];
    for event in events {
        out.event(Api::Responses, "", &event.to_string()).unwrap();
    }
    assert_eq!(
        out.progress(Api::Responses)["entries"],
        json!([
            part("summary", "第一段"),
            part("summary", "第二段"),
            part("update", "公开进展"),
            part("summary", "第三段")
        ])
    );
    assert_eq!(out.answer(), "最终回答");
}

#[test]
fn delayed_phase_and_a_new_terminal_id_preserve_both_public_items() {
    let mut out = Output::default();
    for event in [
        json!({"type":"response.reasoning_summary_text.delta","item_id":"old","output_index":0,"summary_index":0,"delta":"早期摘要"}),
        json!({"type":"response.output_item.added","output_index":1,"item":{"id":"later","type":"message","role":"assistant"}}),
        json!({"type":"response.output_text.delta","item_id":"later","output_index":1,"content_index":0,"delta":"公开进度"}),
    ] {
        out.event(Api::Responses, "", &event.to_string()).unwrap();
        assert_eq!(out.answer(), "");
    }
    out.event(Api::Responses, "", &json!({"type":"response.output_item.done","output_index":1,
        "item":{"id":"later","type":"message","role":"assistant","phase":"commentary","content":[]}}).to_string()).unwrap();
    assert_eq!(
        out.progress(Api::Responses)["entries"][1],
        part("update", "公开进度")
    );
    out.response(&json!({"status":"completed","output":[
        {"id":"new","type":"reasoning","summary":[{"type":"summary_text","text":"新摘要"}]},
        {"id":"final","type":"message","role":"assistant","content":[{"type":"output_text","text":"回答"}]}
    ]}), None).unwrap();
    assert_eq!(
        out.progress(Api::Responses)["entries"],
        json!([
            part("summary", "早期摘要"),
            part("update", "公开进度"),
            part("summary", "新摘要")
        ])
    );
    assert_eq!(out.answer(), "回答");
}

#[tokio::test]
async fn handles_json_legacy_refusal_and_explicit_or_truncated_stream_failures() {
    for api in [Api::DeepSeek, Api::Chat] {
        let mut output = Output::default();
        let choice = json!({"choices":[{"message":{"content":null,"refusal":"无法回答","reasoning_content":"提供方思考"},"finish_reason":"stop"}]});
        read_response(
            response("application/json", choice.to_string()),
            api,
            &mut output,
            |_| Ok(()),
        )
        .await
        .unwrap();
        assert_eq!(output.answer(), "无法回答");
        assert_eq!(
            output.progress(api)["entries"].as_array().unwrap().len(),
            usize::from(api == Api::DeepSeek)
        );
    }
    let first = frame(chat(json!({"reasoning_content":"已收到"}), Value::Null));
    for end in [
        "",
        "data: [DONE]\n\n",
        &frame(chat(json!({}), json!("length"))),
        &frame(chat(json!({}), json!("insufficient_system_resource"))),
        &frame(chat(json!({}), json!("aborted"))),
    ] {
        let mut out = Output::default();
        assert!(read_response(
            response("text/event-stream", format!("{first}{end}")),
            Api::DeepSeek,
            &mut out,
            |_| Ok(())
        )
        .await
        .is_err());
        assert_eq!(
            out.progress(Api::DeepSeek)["entries"][0],
            part("thinking", "已收到")
        );
    }
}

#[test]
fn stopped_and_failed_attempts_retain_only_their_own_process() {
    let db = open(Path::new(":memory:")).unwrap();
    db.execute("INSERT INTO threads VALUES('t','标题',1,0)", [])
        .unwrap();
    let recall = json!({"count":0,"elapsedMs":7});
    let progress = initial_progress(1, &recall);
    assert!(initial_progress(1, &Value::Null).get("recall").is_none());
    db.execute("INSERT INTO turns(id,thread,created,model,payload,status,owner,progress) VALUES('one','t',1,'m','{\"text\":\"问题\"}','running','a',?1)",[progress.to_string()]).unwrap();
    let mut first = Output::default();
    first.requests.push(json!({"status":200,"elapsedMs":23}));
    first
        .event(
            Api::DeepSeek,
            "",
            &chat(
                json!({"content":"草稿","reasoning_content":"旧过程"}),
                Value::Null,
            )
            .to_string(),
        )
        .unwrap();
    checkpoint(&db, "one", "a", &first, Api::DeepSeek).unwrap();
    stop_attempt(&db, "t", "one", "a").unwrap();
    assert_eq!(current(&db)["answer"], "草稿");
    assert_eq!(current(&db)["progress"]["recall"], recall);
    assert_eq!(
        current(&db)["progress"]["requests"],
        json!([{"status":200,"elapsedMs":23}])
    );
    assert_eq!(
        current(&db)["progress"]["entries"][0],
        part("thinking", "旧过程")
    );
    assert!(claim_retry(&db, "t", "one", "a", "b").unwrap().is_some());
    assert!(checkpoint(&db, "one", "a", &first, Api::DeepSeek).is_err());
    finish_attempt(&db, "one", "a", &first, Api::DeepSeek, Ok(())).unwrap();
    assert!(current(&db)["progress"]["entries"].is_null());
    assert!(current(&db)["progress"].get("recall").is_none());
    assert_eq!(current(&db)["progress"]["sourceRecallCount"], 0);
    assert!(current(&db)["progress"].get("requests").is_none());
    let mut second = Output::default();
    second
        .event(
            Api::DeepSeek,
            "",
            &chat(
                json!({"reasoning_content":"新过程","content":"重试收到的正文片段"}),
                Value::Null,
            )
            .to_string(),
        )
        .unwrap();
    finish_attempt(
        &db,
        "one",
        "b",
        &second,
        Api::DeepSeek,
        Err(INCOMPLETE.into()),
    )
    .unwrap();
    let turn = current(&db);
    assert_eq!(turn["status"], "failed");
    assert_eq!(turn["answer"], "重试收到的正文片段");
    assert_eq!(
        turn["progress"]["entries"],
        json!([part("thinking", "新过程")])
    );
    assert_eq!(
        messages(&db, "t", &json!({"text":"其他问题"}))
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn upgrades_answer_only_history_and_recovers_an_interrupted_stream() {
    let path = std::env::temp_dir().join(format!(
        "personal-migration-{:032x}.sqlite",
        rand::random::<u128>()
    ));
    let db = open(&path).unwrap();
    db.execute_batch("ALTER TABLE turns DROP COLUMN progress;
        INSERT INTO threads VALUES('t','标题',1,0);
        INSERT INTO turns(id,thread,created,model,payload,status,owner,answer) VALUES('one','t',1,'m','{\"text\":\"旧提问\"}','completed','old','旧回答');").unwrap();
    drop(db);
    let db = open(&path).unwrap();
    assert_eq!(current(&db)["answer"], "旧回答");
    assert!(current(&db)["progress"].is_null());
    db.execute(
        "INSERT INTO turns(id,thread,created,model,payload,status,owner,answer,progress)
        VALUES('two','t',2,'m','{\"text\":\"新提问\"}','running','previous-process','答复片段',?1)",
        [json!({"startedAt":2,"entries":[part("summary","已收到摘要")]}).to_string()],
    )
    .unwrap();
    drop(db);
    let db = open(&path).unwrap();
    let turn = &read(&db, "t", i64::MAX).unwrap()["turns"][1];
    assert_eq!(turn["status"], "failed");
    assert_eq!(turn["answer"], "答复片段");
    assert_eq!(
        turn["progress"]["entries"],
        json!([part("summary", "已收到摘要")])
    );
    assert!(turn["progress"]["finishedAt"].is_null());
    drop(db);
    std::fs::remove_file(path).unwrap();
}
