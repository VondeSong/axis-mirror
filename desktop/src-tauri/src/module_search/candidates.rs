use regex::bytes::Regex;
use rusqlite::{functions::FunctionFlags, Connection};

// A matching JSON string must contain this literal run, or encode some of it
// with a \u escape. Keep the decoded-atom and rendered-text checks authoritative.
fn raw_matcher(lower: &str) -> Option<Regex> {
    let anchor = lower
        .split(|ch: char| {
            // İ and K can lowercase to an ASCII i (plus a combining dot) or k.
            !(ch.is_ascii_alphanumeric() && !matches!(ch, 'i' | 'k')
                || ('\u{3400}'..='\u{9fff}').contains(&ch))
        })
        .max_by_key(|run| run.len())
        .filter(|run| run.len() >= 2)?;
    let anchor: String = anchor.chars().take(48).collect();
    Regex::new(&format!(r"\\u|(?i-u:{})", regex::escape(&anchor))).ok()
}

pub(super) fn reading_predicate(c: &Connection, lower: &str) -> Result<&'static str, String> {
    let Some(matcher) = raw_matcher(lower) else {
        return Ok("");
    };
    c.create_scalar_function(
        "hub_reading_candidate",
        1,
        FunctionFlags::SQLITE_UTF8,
        move |ctx| Ok(matcher.is_match(ctx.get_raw(0).as_bytes()?)),
    )
    .map_err(|error| error.to_string())?;
    Ok("hub_reading_candidate(t.post_json) AND ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raw_filter_never_rejects_escaped_atoms_or_unicode_lowercase_matches() {
        for (query, json) in [
            ("线束", r#"{"text":"线束"}"#),
            ("线束", r#"{"text":"\u7ebf\u675f"}"#),
            ("CCU", r#"{"note":"p/cCu"}"#),
            ("CCU", r#"{"note":"\u0043CU"}"#),
            (
                "充电与电能转换单元：CCU",
                r#"{"text":"充电与电能转换单元：ccu"}"#,
            ),
            ("k线束", r#"{"text":"K线束"}"#),
            ("i\u{307}ccu", r#"{"text":"İCCU"}"#),
            ("a\"ccu", r#"{"text":"a\"CCU"}"#),
            ("i", r#"{"text":"İ"}"#),
        ] {
            assert!(
                raw_matcher(&query.to_lowercase()).is_none_or(|m| m.is_match(json.as_bytes())),
                "{query}"
            );
        }
        let matcher = raw_matcher("ccu").unwrap();
        assert!(!matcher.is_match(br#"{"note":"unrelated"}"#));
    }
}
