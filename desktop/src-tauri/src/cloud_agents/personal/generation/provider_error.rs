use serde_json::Value;
use std::{error::Error, fmt};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Recovery {
    DetailedRejected,
    SummaryRejected,
    Transient,
    None,
}

#[derive(Debug)]
pub(super) struct ProviderError {
    pub(super) recovery: Recovery,
    description: String,
}

impl ProviderError {
    pub(super) fn from_fields(error: &Value) -> Self {
        let code = error["code"].as_str().unwrap_or("");
        let kind = error["type"].as_str().unwrap_or("");
        // A quota error can have the broader rate-limit type. Prefer the specific code.
        for id in [code, kind] {
            let description = match id {
                "invalid_api_key" | "invalid_authentication" | "authentication_error" => {
                    "模型服务商拒绝了 API Key，请检查手机保存的密钥"
                }
                "insufficient_quota"
                | "billing_hard_limit_reached"
                | "billing_not_active"
                | "organization_usage_limit_exceeded" => {
                    "当前 API 项目额度不足，请检查余额和用量上限"
                }
                "rate_limit_exceeded" | "rate_limit_error" => "请求频率受限，请稍后重试",
                "model_not_found" | "model_not_available" => {
                    "模型不可用，请检查所选模型及 API 项目的访问权限"
                }
                "account_deactivated" | "organization_deactivated" => {
                    "模型服务商拒绝了这次请求，请检查 API 项目的状态和访问权限"
                }
                "context_length_exceeded" => "会话超过模型上下文长度，请缩短材料或新建会话",
                "content_policy_violation"
                | "content_filter"
                | "safety_violation"
                | "misalignment_policy_violation"
                | "bio_policy" => "服务商的内容策略中止了本轮回复",
                "invalid_prompt" => "服务商拒绝了本轮输入，请检查提问和所附材料",
                _ => continue,
            };
            return Self::tagged(Recovery::None, description, id);
        }
        let param = error["param"].as_str().unwrap_or("");
        let message = error["message"].as_str().unwrap_or("").to_ascii_lowercase();
        let summary = summary_recovery(code, param, &message);
        for id in [code, kind] {
            if matches!(
                id,
                "permission_denied" | "permission_error" | "insufficient_permissions"
            ) {
                if matches!(summary, Some(Recovery::SummaryRejected)) {
                    return Self::tagged(
                        Recovery::SummaryRejected,
                        "当前项目未获准使用推理摘要",
                        "reasoning.summary",
                    );
                }
                return Self::tagged(
                    Recovery::None,
                    "模型服务商拒绝了这次请求，请检查 API 项目的访问权限",
                    id,
                );
            }
        }
        for id in [code, kind] {
            if matches!(
                id,
                "server_error"
                    | "internal_server_error"
                    | "internal_error"
                    | "service_unavailable"
                    | "server_overloaded"
                    | "overloaded_error"
                    | "engine_overloaded"
                    | "model_overloaded"
            ) {
                return Self::tagged(Recovery::Transient, "模型服务暂时不可用，请稍后重试", id);
            }
        }
        if let Some(recovery) = summary {
            return Self::tagged(
                recovery,
                match recovery {
                    Recovery::DetailedRejected => "所选模型不支持请求的详细摘要格式",
                    _ => "当前模型或项目不支持请求的推理摘要",
                },
                "reasoning.summary",
            );
        }
        if param == "service_tier" {
            return Self::tagged(
                Recovery::None,
                "服务商拒绝了所选回复速度，请检查模型和服务等级",
                "service_tier",
            );
        }
        if param == "model" {
            return Self::tagged(
                Recovery::None,
                "服务商拒绝了所选模型，请检查模型和访问权限",
                "model",
            );
        }
        for id in [code, kind] {
            if matches!(
                id,
                "invalid_request_error"
                    | "invalid_value"
                    | "unsupported_value"
                    | "unsupported_parameter"
                    | "unknown_parameter"
                    | "missing_required_parameter"
            ) {
                return Self::tagged(
                    Recovery::None,
                    "服务商拒绝了请求参数，请检查所选模型和输入",
                    id,
                );
            }
        }
        // Error messages, arbitrary codes and parameters may quote a key or user input.
        Self {
            recovery: Recovery::None,
            description: "服务商报告本轮生成失败。".into(),
        }
    }

    fn tagged(recovery: Recovery, description: &str, tag: &str) -> Self {
        Self {
            recovery,
            description: format!("{description}（{tag}）。"),
        }
    }
}

fn summary_recovery(code: &str, param: &str, message: &str) -> Option<Recovery> {
    let mentions = |terms: &[&str]| terms.iter().any(|term| message.contains(term));
    let mentions_summary = mentions(&[
        "reasoning summar",
        "reasoning.summary",
        "reasoning[summary]",
        "reasoning tokens with summaries",
    ]);
    let summary = match param {
        "reasoning.summary" | "reasoning[summary]" => true,
        "reasoning" => message.is_empty() || mentions_summary,
        "" => mentions_summary,
        _ => false,
    };
    if !summary {
        return None;
    }
    if mentions(&[
        "must be verified",
        "verification",
        "not enabled",
        "not allowed",
        "do not have access",
    ]) {
        return Some(Recovery::SummaryRejected);
    }
    let unsupported = matches!(
        code,
        "unsupported_value" | "unsupported_parameter" | "unknown_parameter"
    ) || mentions(&[
        "not support",
        "unsupported",
        "doesn't support",
        "only supported",
        "not available",
        "unrecognized",
        "not one of",
        "supported values",
    ]);
    if !unsupported {
        return None;
    }
    if code == "unsupported_value" || message.contains("detailed") {
        Some(Recovery::DetailedRejected)
    } else {
        Some(Recovery::SummaryRejected)
    }
}

impl fmt::Display for ProviderError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.description)
    }
}
impl Error for ProviderError {}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn classifies_public_error_fields_without_echoing_untrusted_values() {
        for (id, recovery) in [
            ("server_error", Recovery::Transient),
            ("overloaded_error", Recovery::Transient),
            ("model_not_found", Recovery::None),
            ("insufficient_quota", Recovery::None),
            ("invalid_api_key", Recovery::None),
            ("rate_limit_exceeded", Recovery::None),
            ("content_policy_violation", Recovery::None),
        ] {
            let e = ProviderError::from_fields(
                &json!({"code":id, "message":"sk-example and private question"}),
            );
            assert_eq!(e.recovery, recovery);
            assert!(e.to_string().contains(id));
            assert!(!e.to_string().contains("sk-example"));
        }
        let unknown =
            json!({"code":"secret-code", "param":"secret-param", "message":"secret-message"});
        let e = ProviderError::from_fields(&unknown);
        assert_eq!(e.recovery, Recovery::None);
        assert!(!e.to_string().contains("secret"));
    }

    #[test]
    fn requires_a_specific_summary_rejection_before_reconfiguring() {
        for (error, recovery) in [
            (
                json!({"code":"unsupported_value","param":"reasoning.summary"}),
                Recovery::DetailedRejected,
            ),
            (
                json!({"param":"reasoning[summary]","message":"detailed is not supported"}),
                Recovery::DetailedRejected,
            ),
            (
                json!({"code":"unsupported_parameter","param":"reasoning.summary"}),
                Recovery::SummaryRejected,
            ),
            (
                json!({"message":"Your organization must be verified to generate reasoning summaries."}),
                Recovery::SummaryRejected,
            ),
            (
                json!({"code":"insufficient_quota","param":"reasoning.summary","message":"detailed is unsupported"}),
                Recovery::None,
            ),
            (
                json!({"param":"service_tier","code":"unsupported_value","message":"reasoning.summary not supported"}),
                Recovery::None,
            ),
            (
                json!({"param":"reasoning.effort","code":"unsupported_value"}),
                Recovery::None,
            ),
            (
                json!({"type":"error","code":null,"message":"something failed"}),
                Recovery::None,
            ),
        ] {
            assert_eq!(ProviderError::from_fields(&error).recovery, recovery);
        }
    }
}
