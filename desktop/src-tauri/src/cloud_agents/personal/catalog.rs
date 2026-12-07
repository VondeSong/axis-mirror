use super::{valid_model_id, Result};
use reqwest::Client;
use serde::Serialize;
use serde_json::Value;
use std::{cmp::Reverse, collections::HashSet, time::Duration};

#[derive(Serialize)]
pub(super) struct ModelOption {
    pub id: String,
    name: String,
    pub fast: bool,
}

fn endpoint(provider: &str) -> Result<&'static str> {
    match provider {
        "openai" => Ok("https://api.openai.com/v1/models"),
        "deepseek" => Ok("https://api.deepseek.com/models"),
        _ => Err("请选择 DeepSeek 或 OpenAI。".into()),
    }
}

pub(super) fn supports_fast(provider: &str, model: &str) -> bool {
    match provider {
        "openai" => matches!(
            model,
            "gpt-6.2-astra"
                | "gpt-6.2-sol"
                | "gpt-6-astra"
                | "gpt-6-sol"
                | "gpt-6.1-sol"
                | "gpt-6.1-terra"
                | "gpt-6-luna"
                | "gpt-5.6-sol"
        ),
        "deepseek" => matches!(
            model,
            "deepseek-flash"
                | "deepseek-v4-pro"
                | "deepseek-v4-flash"
                | "deepseek-v4-flash-vision-exp"
        ),
        _ => false,
    }
}

fn openai_chat_model(id: &str) -> bool {
    let base = id
        .strip_prefix("ft:")
        .map_or(id, |value| value.split(':').next().unwrap_or(""));
    let family = base.strip_prefix("gpt-").or_else(|| base.strip_prefix('o'));
    (base == "chatgpt-4o-latest"
        || family.is_some_and(|model| model.starts_with(|c: char| c.is_ascii_digit())))
        && ![
            "-codex",
            "-realtime",
            "-audio",
            "-transcribe",
            "-tts",
            "-search",
            "-image",
            "-deep-research",
            "-instruct",
            "-pro",
            "-computer-use",
        ]
        .iter()
        .any(|variant| base.contains(*variant))
}

fn recommended_rank(id: &str) -> u8 {
    match id {
        "gpt-6.2-sol" | "deepseek-flash" => 0,
        "gpt-6.2-astra" | "deepseek-v4-pro" => 1,
        "gpt-6.1-terra" => 2,
        "gpt-6-luna" => 3,
        _ => 4,
    }
}

fn display_name<'a>(id: &'a str, item: &'a Value) -> &'a str {
    if let Some(name) = item["name"]
        .as_str()
        .filter(|name| !name.trim().is_empty() && name.len() <= 120)
    {
        return name;
    }
    match id {
        "gpt-6.2-astra" => "GPT-6.2 Astra",
        "gpt-6.2-sol" => "GPT-6.2 Sol",
        "gpt-6.1-terra" => "GPT-6.1 Terra",
        "gpt-6-luna" => "GPT-6 Luna",
        "deepseek-flash" => "DeepSeek V4.1 Flash",
        "deepseek-v4-pro" => "DeepSeek V4 Pro",
        _ => id,
    }
}

fn parse_models(provider: &str, body: &Value) -> Result<Vec<ModelOption>> {
    let entries = body["data"]
        .as_array()
        .ok_or("提供商返回的模型列表格式无效。")?;
    let mut seen = HashSet::new();
    let mut models = Vec::new();
    for item in entries {
        let Some(id) = item["id"].as_str().filter(|id| valid_model_id(id)) else {
            continue;
        };
        let compatible = if provider == "openai" {
            openai_chat_model(id)
        } else {
            id.starts_with("deepseek-")
                && item["output_modalities"]
                    .as_array()
                    .is_none_or(|outputs| outputs.iter().any(|output| output == "text"))
        };
        if compatible && seen.insert(id) {
            let option = ModelOption {
                id: id.to_owned(),
                name: display_name(id, item).to_owned(),
                fast: supports_fast(provider, id),
            };
            models.push((option, item["created"].as_u64().unwrap_or(0)));
        }
    }
    models.sort_by(|(a, a_created), (b, b_created)| {
        (recommended_rank(&a.id), Reverse(*a_created), &a.id).cmp(&(
            recommended_rank(&b.id),
            Reverse(*b_created),
            &b.id,
        ))
    });
    if models.is_empty() {
        return Err("此密钥未返回可用于对话的模型，请检查项目权限。".into());
    }
    Ok(models.into_iter().map(|(option, _)| option).collect())
}

pub(super) async fn discover(provider: &str, key: &str) -> Result<Vec<ModelOption>> {
    let mut response = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(25))
        .build()?
        .get(endpoint(provider)?)
        .bearer_auth(key)
        .send()
        .await
        .map_err(|_| "读取模型列表失败，请检查网络后重试。")?;
    let why = match response.status().as_u16() {
        200..=299 => None,
        401 => Some("API 密钥无效或已失效。请检查后重试。"),
        403 => Some("该密钥没有读取模型列表的权限，请检查项目设置。"),
        429 => Some("提供商限制了请求频率，请稍后重试。"),
        _ => Some("提供商暂未返回模型列表，请稍后重试。"),
    };
    if let Some(why) = why {
        return Err(why.into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "读取模型列表时连接中断。")?
    {
        if bytes.len() + chunk.len() > 2 * 1024 * 1024 {
            return Err("提供商返回的模型列表过大。".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let body = serde_json::from_slice(&bytes).map_err(|_| "提供商返回的模型列表格式无效。")?;
    parse_models(provider, &body)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn uses_available_chat_models_and_orders_latest_aliases_first() {
        let models = parse_models("openai", &json!({"data":[
            {"id":"gpt-5.4-mini","created":2},{"id":"sora-2"},{"id":"gpt-4o-realtime-preview"},
            {"id":"gpt-5.4-pro"},{"id":"gpt-5.3-codex"},{"id":"gpt-6.2-astra"},{"id":"gpt-6.2-sol"},
            {"id":"gpt-6.2-sol"},{"id":"gpt-7-test","created":3},{"id":"ft:gpt-4o-mini:org:model:id"}
        ]})).unwrap();
        assert_eq!(
            models.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(),
            [
                "gpt-6.2-sol",
                "gpt-6.2-astra",
                "gpt-7-test",
                "gpt-5.4-mini",
                "ft:gpt-4o-mini:org:model:id"
            ]
        );
        assert!(models[0].fast);
        assert!(!models[2].fast);
    }

    #[test]
    fn uses_deepseek_display_names_from_discovery() {
        let models = parse_models(
            "deepseek",
            &json!({"data":[
                {"id":"deepseek-flash","name":"DeepSeek-V4.1-Flash","output_modalities":["text"]},
                {"id":"deepseek-v4-pro","name":"DeepSeek-V4-Pro"},
                {"id":"deepseek-speech","output_modalities":["audio"]}
            ]}),
        )
        .unwrap();
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].name, "DeepSeek-V4.1-Flash");
        assert!(models.iter().all(|m| m.fast));
        assert!(parse_models("openai", &json!({"data":[{"id":"tts-1"}]})).is_err());
    }
}
