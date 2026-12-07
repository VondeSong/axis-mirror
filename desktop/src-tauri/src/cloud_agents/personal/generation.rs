use super::{http_error, Profile, ReplySpeed, Result};
use reqwest::{Client, Response};
use serde_json::{json, Value};
use std::{collections::BTreeMap, time::Duration};
use tokio::time::Instant;
mod provider_error;
use provider_error::{ProviderError, Recovery};

const MAX_JSON: usize = 8 * 1024 * 1024;
const MAX_STREAM: usize = 64 * 1024 * 1024;
const FORMAT: &str = "模型返回了无效的回复格式。";
const INCOMPLETE: &str = "模型回复未完整结束。";
const STREAM_ENDED: &str = "模型响应流已结束，但未收到完成回执。";
const STREAM_TIMEOUT: &str = "等待模型响应数据超时。";
const TOO_LARGE: &str = "模型回复超出大小限制。";

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Api {
    DeepSeek,
    Responses,
    Chat,
}

impl Api {
    pub(super) fn select(provider: &str, model: &str) -> Result<Self> {
        match provider {
            "deepseek" => Ok(Self::DeepSeek),
            // Older chat and fine-tuned models retain their original request contract.
            "openai"
                if ["gpt-5", "gpt-6", "o3", "o4-mini"].iter().any(|family| {
                    model
                        .strip_prefix(family)
                        .is_some_and(|tail| tail.is_empty() || tail.starts_with(['.', '-']))
                }) && !model.contains("-chat") =>
            {
                Ok(Self::Responses)
            }
            "openai" => Ok(Self::Chat),
            _ => Err("请选择 DeepSeek 或 OpenAI。".into()),
        }
    }

    pub(super) fn url(self) -> &'static str {
        match self {
            Self::DeepSeek => "https://api.deepseek.com/chat/completions",
            Self::Responses => "https://api.openai.com/v1/responses",
            Self::Chat => "https://api.openai.com/v1/chat/completions",
        }
    }

    pub(super) fn body(
        self,
        profile: &Profile,
        messages: &[Value],
        summary: Option<&str>,
    ) -> Value {
        let mut body = if self == Self::Responses {
            let mut input = messages.to_vec();
            for message in &mut input {
                if let Some(parts) = message["content"].as_array_mut() {
                    for part in parts {
                        if part["type"] == "image_url" {
                            *part =
                                json!({"type":"input_image","image_url":part["image_url"]["url"]});
                        } else {
                            part["type"] = json!("input_text");
                        }
                    }
                }
            }
            let mut body = json!({"model":profile.model,"input":input,"stream":true,"store":false});
            if let Some(summary) = summary {
                body["reasoning"] = json!({"summary":summary});
            }
            body
        } else {
            json!({"model":profile.model,"messages":messages,"stream":self == Self::DeepSeek})
        };
        match (self, profile.speed) {
            (Self::DeepSeek, Some(ReplySpeed::Fast)) => {
                body["thinking"] = json!({"type":"disabled"})
            }
            (Self::Responses | Self::Chat, Some(speed)) => {
                body["service_tier"] = json!(if speed == ReplySpeed::Fast {
                    "fast"
                } else {
                    "default"
                });
            }
            _ => {}
        }
        body
    }
}

#[derive(Clone, Copy)]
enum MessagePhase {
    Commentary,
    Final,
}

#[derive(Default)]
pub(super) struct Output {
    summary: BTreeMap<(u64, u64), String>,
    updates: BTreeMap<(u64, u64), String>,
    answer: BTreeMap<(u64, u64), String>,
    confirmed_answer: BTreeMap<(u64, u64), String>,
    answer_started_at: Option<i64>,
    unclassified: BTreeMap<(u64, u64), String>,
    phases: BTreeMap<u64, MessagePhase>,
    item_indices: BTreeMap<String, u64>,
    requests: Vec<Value>,
    received_output: bool,
    stopped: bool,
    complete: bool,
}

impl Output {
    pub(super) fn progress(&self, api: Api) -> Value {
        let kind = if api == Api::DeepSeek {
            "thinking"
        } else {
            "summary"
        };
        let entries: BTreeMap<_, _> = self
            .summary
            .iter()
            .map(|(key, text)| (key, (kind, text)))
            .chain(
                self.updates
                    .iter()
                    .map(|(key, text)| (key, ("update", text))),
            )
            .filter(|(_, (_, text))| !text.trim().is_empty())
            .collect();
        let mut progress = json!({"entries":entries.values().map(|(kind,text)|json!({"kind":kind,"text":text})).collect::<Vec<_>>()});
        if let Some(started) = self.answer_started_at {
            progress["answerStartedAt"] = json!(started);
        }
        if !self.requests.is_empty() {
            progress["requests"] = json!(self.requests);
        }
        progress
    }
    pub(super) fn answer(&self) -> String {
        self.answer
            .values()
            .map(String::as_str)
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn observe_answer_start(&mut self) {
        if self.answer_started_at.is_none() && self.answer.values().any(|s| !s.trim().is_empty()) {
            self.answer_started_at = Some(super::now());
        }
    }

    fn chat_choice(&mut self, api: Api, choice: &Value, message: &Value) -> Result<bool> {
        let reasoning = (api == Api::DeepSeek)
            .then(|| message["reasoning_content"].as_str())
            .flatten();
        let content = message["content"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or_else(|| message["refusal"].as_str());
        if let Some(text) = reasoning {
            self.summary.entry((0, 0)).or_default().push_str(text);
        }
        if let Some(text) = content {
            self.answer.entry((0, 0)).or_default().push_str(text);
        }
        match choice["finish_reason"].as_str() {
            Some("stop") => self.stopped = true,
            Some("length") => return Err("回复超过模型长度限制，请缩小问题范围。".into()),
            Some(_) => return Err(INCOMPLETE.into()),
            None => {}
        }
        Ok(reasoning.is_some() || content.is_some())
    }

    fn message_parts(&mut self, index: u64) -> &mut BTreeMap<(u64, u64), String> {
        match self.phases.get(&index) {
            Some(MessagePhase::Commentary) => &mut self.updates,
            Some(MessagePhase::Final) => &mut self.answer,
            None => &mut self.unclassified,
        }
    }

    fn response_item(&mut self, index: u64, item: &Value, done: bool) {
        let index = if let Some(id) = item["id"].as_str() {
            *self.item_indices.entry(id.to_owned()).or_insert(index)
        } else {
            index
        };
        if item["type"] == "message" {
            let phase = match item["phase"].as_str() {
                Some("commentary") => Some(MessagePhase::Commentary),
                Some("final_answer") => Some(MessagePhase::Final),
                _ => self
                    .phases
                    .get(&index)
                    .copied()
                    .or(done.then_some(MessagePhase::Final)),
            };
            if let Some(phase) = phase {
                self.phases.insert(index, phase);
                let parts = match phase {
                    MessagePhase::Commentary => &mut self.updates,
                    MessagePhase::Final => &mut self.answer,
                };
                self.unclassified.retain(|key, text| {
                    if key.0 != index {
                        return true;
                    }
                    parts.insert(*key, std::mem::take(text));
                    false
                });
            }
        }
        let parts = match item["type"].as_str() {
            Some("reasoning") => item["summary"].as_array(),
            Some("message") if item["role"] == "assistant" => item["content"].as_array(),
            _ => None,
        };
        let final_message = done
            && item["role"] == "assistant"
            && item["status"]
                .as_str()
                .is_none_or(|status| status == "completed")
            && matches!(self.phases.get(&index), Some(MessagePhase::Final));
        if final_message && parts.is_some_and(|p| !p.is_empty()) {
            self.confirmed_answer.retain(|(i, _), _| *i != index);
        }
        for (part_index, part) in parts.into_iter().flatten().enumerate() {
            let key = (index, part_index as u64);
            match (item["type"].as_str(), part["type"].as_str()) {
                (Some("reasoning"), Some("summary_text")) => {
                    if let Some(text) = part["text"].as_str().filter(|s| !s.is_empty()) {
                        self.summary.insert(key, text.into());
                    }
                }
                (Some("message"), Some("output_text" | "refusal")) => {
                    if let Some(text) = part["text"].as_str().or_else(|| part["refusal"].as_str()) {
                        if !text.is_empty() {
                            self.message_parts(index).insert(key, text.into());
                        }
                        if final_message {
                            self.confirmed_answer.insert(key, text.into());
                        }
                    }
                }
                _ => {}
            }
        }
    }

    fn response(&mut self, response: &Value, terminal_status: Option<&str>) -> Result<()> {
        if !response["output"].is_null() && !response["output"].is_array() {
            return Err(FORMAT.into());
        }
        self.received_output |= response["output"]
            .as_array()
            .is_some_and(|items| !items.is_empty());
        for (i, item) in response["output"]
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
        {
            let mut index = i as u64;
            if item["id"]
                .as_str()
                .is_some_and(|id| !self.item_indices.contains_key(id))
                && self.item_indices.values().any(|seen| *seen == index)
            {
                // A sparse terminal snapshot can introduce a new item in a streamed item's slot.
                index = self
                    .item_indices
                    .values()
                    .max()
                    .copied()
                    .unwrap_or(index)
                    .saturating_add(1);
            }
            self.response_item(index, item, true);
        }
        let status = response["status"].as_str().or(terminal_status);
        if terminal_status.is_some() && status != terminal_status {
            return Err(FORMAT.into());
        }
        match status {
            Some("completed") => {}
            Some("incomplete") => {
                return Err(match response["incomplete_details"]["reason"].as_str() {
                    Some("max_output_tokens") => "已达到模型输出长度限制。",
                    Some("content_filter") => "服务商的内容过滤中止了回复。",
                    _ => "服务商标记本轮回复未完成。",
                }
                .into())
            }
            Some("failed") if !response["error"].is_null() => {
                return Err(ProviderError::from_fields(&response["error"]).into());
            }
            Some("failed") => return Err("服务商报告本轮生成失败。".into()),
            _ => return Err(FORMAT.into()),
        }
        // A completed envelope can omit items already delivered in output_item.done.
        // Only confirmed final-answer items can be promoted to successful history.
        if !self.confirmed_answer.values().any(|s| !s.trim().is_empty()) {
            return Err(if self.answer.values().any(|s| !s.trim().is_empty()) {
                "服务商的完成回执缺少最终正文。"
            } else {
                "模型没有返回文字回复。"
            }
            .into());
        }
        self.answer = std::mem::take(&mut self.confirmed_answer);
        self.complete = true;
        Ok(())
    }

    fn event(&mut self, api: Api, event_name: &str, data: &str) -> Result<bool> {
        if self.complete {
            return Ok(false);
        }
        if data == "[DONE]" {
            if !self.stopped {
                return Err(STREAM_ENDED.into());
            }
            self.complete = true;
            return Ok(false);
        }
        let e: Value = serde_json::from_str(data).map_err(|_| FORMAT)?;
        if !e["error"].is_null() {
            return Err(ProviderError::from_fields(&e["error"]).into());
        }
        if api != Api::Responses {
            let choices = e["choices"].as_array().ok_or(FORMAT)?;
            let Some(choice) = choices.iter().find(|c| c["index"] == 0) else {
                return Ok(false);
            };
            return self.chat_choice(api, choice, &choice["delta"]);
        }
        let kind = e["type"]
            .as_str()
            .or_else(|| (!event_name.is_empty()).then_some(event_name))
            .ok_or(FORMAT)?;
        // Even an empty reasoning/tool item means the provider began generating.
        self.received_output |= kind.starts_with("response.")
            && !matches!(
                kind,
                "response.created"
                    | "response.queued"
                    | "response.in_progress"
                    | "response.failed"
                    | "response.incomplete"
                    | "response.completed"
            );
        if let (Some(id), Some(index)) = (e["item_id"].as_str(), e["output_index"].as_u64()) {
            self.item_indices.entry(id.to_owned()).or_insert(index);
        }
        match kind {
            "response.completed" | "response.incomplete" | "response.failed" => {
                self.response(&e["response"], kind.strip_prefix("response."))?
            }
            "error" => return Err(ProviderError::from_fields(&e).into()),
            "response.output_item.added" | "response.output_item.done" => self.response_item(
                e["output_index"].as_u64().ok_or(FORMAT)?,
                &e["item"],
                kind.ends_with(".done"),
            ),
            "response.content_part.added"
            | "response.content_part.done"
            | "response.reasoning_summary_part.added"
            | "response.reasoning_summary_part.done"
            | "response.reasoning_summary_text.delta"
            | "response.reasoning_summary_text.done"
            | "response.output_text.delta"
            | "response.output_text.done"
            | "response.refusal.delta"
            | "response.refusal.done" => {
                let summary = kind.starts_with("response.reasoning_summary_");
                let is_part = kind.contains("_part.");
                let part = &e["part"];
                if is_part
                    && !matches!(
                        (summary, part["type"].as_str()),
                        (true, Some("summary_text")) | (false, Some("output_text" | "refusal"))
                    )
                {
                    return Ok(false);
                }
                let key = (
                    e["output_index"].as_u64().ok_or(FORMAT)?,
                    e[if summary {
                        "summary_index"
                    } else {
                        "content_index"
                    }]
                    .as_u64()
                    .ok_or(FORMAT)?,
                );
                let parts = if summary {
                    &mut self.summary
                } else {
                    self.message_parts(key.0)
                };
                if kind.ends_with(".delta") {
                    parts
                        .entry(key)
                        .or_default()
                        .push_str(e["delta"].as_str().ok_or(FORMAT)?);
                } else {
                    let fields = if is_part { part } else { &e };
                    let text = fields["text"]
                        .as_str()
                        .or_else(|| fields["refusal"].as_str())
                        .ok_or(FORMAT)?;
                    if kind.ends_with(".added") {
                        parts.entry(key).or_insert_with(|| text.into());
                    } else if !text.is_empty() {
                        parts.insert(key, text.into());
                    }
                }
            }
            _ => return Ok(false),
        }
        Ok(true)
    }
}

#[derive(Default)]
struct Events {
    line: Vec<u8>,
    name: String,
    data: String,
}
impl Events {
    fn feed(
        &mut self,
        chunk: &[u8],
        mut event: impl FnMut(&str, &str) -> Result<bool>,
    ) -> Result<bool> {
        let mut changed = false;
        for bytes in chunk.split_inclusive(|b| *b == b'\n') {
            if self.line.len() + self.data.len() + bytes.len() > MAX_JSON {
                return Err(TOO_LARGE.into());
            }
            self.line.extend_from_slice(bytes);
            if bytes.last() != Some(&b'\n') {
                continue;
            }
            let line = std::str::from_utf8(&self.line)
                .map_err(|_| FORMAT)?
                .trim_end_matches(['\n', '\r']);
            if line.is_empty() {
                if !self.data.is_empty() {
                    changed |= event(&self.name, self.data.trim_end_matches('\n'))?;
                }
                self.data.clear();
                self.name.clear();
            } else if let Some(name) = line.strip_prefix("event:") {
                self.name = name.trim().to_owned();
            } else if let Some(data) = line.strip_prefix("data:") {
                self.data.push_str(data.strip_prefix(' ').unwrap_or(data));
                self.data.push('\n');
            }
            self.line.clear();
        }
        Ok(changed)
    }
}

async fn bounded_json(mut response: Response, limit: usize) -> Result<Value> {
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(body_error)? {
        if bytes.len() + chunk.len() > limit {
            return Err(TOO_LARGE.into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(serde_json::from_slice(&bytes).map_err(|_| FORMAT)?)
}

fn body_error(error: reqwest::Error) -> &'static str {
    if error.is_timeout() {
        STREAM_TIMEOUT
    } else {
        "模型响应数据传输中断。"
    }
}

pub(super) async fn generate(
    api: Api,
    profile: Profile,
    messages: Vec<Value>,
    output: &mut Output,
    active: impl Fn() -> Result<bool> + Send,
    publish: impl FnMut(&Output) -> Result<()> + Send,
) -> Result<()> {
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(240))
        .build()?;
    request(
        api,
        output,
        active,
        |summary| {
            client
                .post(api.url())
                .bearer_auth(&profile.key)
                .json(&api.body(&profile, &messages, summary))
                .send()
        },
        publish,
    )
    .await
}

async fn request<F>(
    api: Api,
    output: &mut Output,
    active: impl Fn() -> Result<bool>,
    mut send: impl FnMut(Option<&'static str>) -> F,
    mut publish: impl FnMut(&Output) -> Result<()> + Send,
) -> Result<()>
where
    F: std::future::Future<Output = reqwest::Result<Response>>,
{
    let mut summary = Some("detailed");
    let mut retried_service = false;
    loop {
        if !active()? {
            return Err("这次请求已结束。".into());
        }
        let started = Instant::now();
        let response = match send(summary).await {
            Ok(response) => response,
            Err(error) => {
                let (kind, message) = if error.is_timeout() {
                    ("timeout", "模型 API 连接超时，请检查网络。")
                } else {
                    ("connection", "无法连接模型 API，请检查网络。")
                };
                output
                    .requests
                    .push(json!({"failure":kind,"elapsedMs":started.elapsed().as_millis() as u64}));
                publish(output)?;
                return Err(message.into());
            }
        };
        let status = response.status();
        let mut receipt =
            json!({"status":status.as_u16(),"elapsedMs":started.elapsed().as_millis() as u64});
        if let Some(id) = response
            .headers()
            .get("x-request-id")
            .and_then(|v| v.to_str().ok())
            .filter(|s| {
                s.starts_with("req_")
                    && s.len() <= 96
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            })
        {
            receipt["requestId"] = json!(id);
        }
        output.requests.push(receipt);
        publish(output)?;
        let result = if status.is_success() {
            read_response(response, api, output, &mut publish).await
        } else {
            match bounded_json(response, 32 * 1024).await {
                Ok(body) if body["error"].is_object() => {
                    Err(ProviderError::from_fields(&body["error"]).into())
                }
                _ => Err(http_error(status.as_u16()).into()),
            }
        };
        let Err(error) = result else {
            return Ok(());
        };
        let Some(failure) = error.downcast_ref::<ProviderError>() else {
            return Err(error);
        };
        let reason = if status.is_success() {
            failure.to_string()
        } else {
            format!("{} {}", http_error(status.as_u16()), failure)
        };
        // The headers can say 200 when the first stream event rejects the request.
        if let Some(receipt) = output.requests.last_mut() {
            receipt["error"] = json!(reason);
        }
        publish(output)?;
        if api != Api::Responses
            || output.received_output
            || !(status.is_success() || matches!(status.as_u16(), 400 | 403 | 422))
        {
            return Err(reason.into());
        }
        match failure.recovery {
            Recovery::DetailedRejected if summary == Some("detailed") && status.as_u16() != 403 => {
                summary = Some("auto");
            }
            Recovery::DetailedRejected | Recovery::SummaryRejected if summary.is_some() => {
                summary = None;
            }
            Recovery::Transient if status.is_success() && !retried_service => {
                retried_service = true;
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
            _ => return Err(reason.into()),
        }
    }
}

async fn read_response(
    mut response: Response,
    api: Api,
    output: &mut Output,
    mut publish: impl FnMut(&Output) -> Result<()> + Send,
) -> Result<()> {
    if response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.starts_with("text/event-stream"))
    {
        let mut events = Events::default();
        let mut received = 0;
        let mut dirty = false;
        let mut next_write = Instant::now();
        while !output.complete {
            tokio::select! {
                biased;
                _ = tokio::time::sleep_until(next_write), if dirty => {
                    publish(output)?;
                    dirty = false;
                    next_write = Instant::now() + Duration::from_millis(200);
                }
                chunk = response.chunk() => {
                    let chunk = chunk.map_err(body_error)?;
                    let eof = chunk.is_none();
                    // Some servers close immediately after a complete final data line.
                    let bytes = chunk.as_deref().unwrap_or(b"\n\n");
                    received += bytes.len();
                    if received > MAX_STREAM { return Err(TOO_LARGE.into()); }
                    let result = events.feed(bytes, |name, data| {
                        let result = output.event(api, name, data);
                        output.observe_answer_start();
                        result
                    });
                    dirty |= result?;
                    if eof && !output.complete {
                        if api != Api::Responses && output.stopped {
                            output.complete = true;
                        } else {
                            return Err(STREAM_ENDED.into());
                        }
                    }
                }
            }
        }
    } else {
        let body = bounded_json(response, MAX_JSON).await?;
        if !body["error"].is_null() && body["status"] != "failed" {
            return Err(ProviderError::from_fields(&body["error"]).into());
        }
        if body["type"] == "error" {
            return Err(ProviderError::from_fields(&body).into());
        }
        let result = if api == Api::Responses {
            output.response(&body, None)
        } else {
            let choice = &body["choices"][0];
            output
                .chat_choice(api, choice, &choice["message"])
                .and_then(|_| {
                    if output.stopped {
                        Ok(())
                    } else {
                        Err(INCOMPLETE.into())
                    }
                })
        };
        output.observe_answer_start();
        result?;
    }
    if output.answer().trim().is_empty() {
        return Err("模型没有返回文字回复。".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests;
