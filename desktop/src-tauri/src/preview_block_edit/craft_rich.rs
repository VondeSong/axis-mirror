use pulldown_cmark::{Event, LinkType, Parser, Tag, TagEnd};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum EditKind {
    Rich,
    PageTitle,
}

#[derive(Serialize)]
pub(super) struct Rich {
    #[serde(skip_serializing_if = "Option::is_none")]
    level: Option<u8>,
    runs: Vec<Run>,
    // Exact source between visible runs, including delimiters and link destinations.
    #[serde(skip)]
    gaps: Vec<String>,
}

#[derive(Serialize)]
struct Run {
    start: usize,
    end: usize,
    marks: Vec<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    color: Option<String>,
}

static HIGHLIGHT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r##"^<highlight(?: color="([^"<>]+)")?(?: colorDark="[^"<>]+")?>$"##).unwrap()
});

pub(super) fn parse(raw: &str) -> Option<Rich> {
    if raw.trim().is_empty() || raw.chars().any(char::is_control) || raw.contains("[[") {
        return None;
    }
    let mut level = None;
    let mut marks = Vec::new();
    let mut color = None;
    let mut runs: Vec<Run> = Vec::new();
    let mut gaps = Vec::new();
    let mut last = 0;
    let mut offset = 0;
    for (event, range) in Parser::new(raw).into_offset_iter() {
        match event {
            Event::Start(Tag::Paragraph) | Event::End(TagEnd::Paragraph | TagEnd::Heading(_)) => (),
            Event::Start(Tag::Heading { level: heading, .. }) => level = Some(heading as u8),
            Event::Start(Tag::Strong) => marks.push("bold"),
            Event::Start(Tag::Emphasis) => marks.push("italic"),
            Event::Start(Tag::Link {
                link_type: LinkType::Inline,
                ..
            }) => marks.push("link"),
            Event::End(end @ (TagEnd::Strong | TagEnd::Emphasis | TagEnd::Link)) => {
                let expected = match end {
                    TagEnd::Strong => "bold",
                    TagEnd::Emphasis => "italic",
                    _ => "link",
                };
                if marks.pop() != Some(expected) {
                    return None;
                }
            }
            Event::InlineHtml(tag) if tag.as_ref() == "</highlight>" => {
                if marks.pop() != Some("highlight") {
                    return None;
                }
                color = None;
            }
            Event::InlineHtml(tag) => {
                let attributes = HIGHLIGHT.captures(&tag)?;
                if color.is_some() {
                    return None;
                }
                color = Some(
                    attributes
                        .get(1)
                        .map_or("yellow", |value| value.as_str())
                        .into(),
                );
                marks.push("highlight");
            }
            Event::Text(text) => {
                if raw.get(range.clone())? != text.as_ref()
                    || text.contains(['<', '>', '~', '`', '\\'])
                    || text.contains("==")
                {
                    return None;
                }
                let gap = raw.get(last..range.start)?;
                // CommonMark may consume a backslash before reporting literal text.
                if gap.contains('\\') {
                    return None;
                }
                offset += gap.encode_utf16().count();
                let start = offset;
                offset += text.encode_utf16().count();
                if let Some(previous) = runs
                    .last_mut()
                    .filter(|run| gap.is_empty() && run.marks == marks && run.color == color)
                {
                    previous.end = offset;
                    last = range.end;
                    continue;
                }
                runs.push(Run {
                    start,
                    end: offset,
                    marks: marks.clone(),
                    color: color.clone(),
                });
                gaps.push(gap.into());
                last = range.end;
            }
            _ => return None,
        }
    }
    if runs.is_empty() || !marks.is_empty() || color.is_some() {
        return None;
    }
    gaps.push(raw[last..].into());
    Some(Rich { level, runs, gaps })
}

pub(super) fn same_shape(before: &Rich, after: &Rich) -> bool {
    before.level == after.level
        && before.gaps == after.gaps
        && before
            .runs
            .iter()
            .map(|r| (&r.marks, &r.color))
            .eq(after.runs.iter().map(|r| (&r.marks, &r.color)))
}

pub(super) fn literal_title(value: &str) -> bool {
    parse(value).is_some_and(|rich| {
        rich.level.is_none() && rich.runs.len() == 1 && rich.gaps.iter().all(String::is_empty)
    })
}
