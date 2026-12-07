use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use regex::Regex;
use std::{collections::BTreeSet, ops::Range, sync::LazyLock};

pub(super) const OPTIONS: Options = Options::ENABLE_WIKILINKS
    .union(Options::ENABLE_TABLES)
    .union(Options::ENABLE_STRIKETHROUGH);

pub(super) fn repeats_title(text: &str, title: &str) -> bool {
    let text = text.trim();
    text == title
        || super::super::daily_note_date(text)
            .is_some_and(|date| date.format("%A, %B %-d, %Y").to_string() == title)
}

/// Old reading copies can consist solely of the title shell of the selected Craft page.
/// The manifest identity and the complete shell must both agree before stripping metadata.
pub(super) fn page_body(
    source: &str,
    id: &str,
    raw_id: Option<&str>,
    file_title: &str,
) -> (String, bool) {
    let text = source.trim();
    let mut lines = text.lines();
    let Some(open) = lines.next() else {
        return (source.into(), false);
    };
    let Some(page_id) = open
        .trim()
        .strip_prefix("<page id=\"")
        .and_then(|s| s.strip_suffix("\">"))
    else {
        return (source.into(), false);
    };
    if page_id != id && Some(page_id) != raw_id {
        return (source.into(), false);
    }
    let Some(title) = lines.next().and_then(|l| {
        l.trim()
            .strip_prefix("<pageTitle>")?
            .strip_suffix("</pageTitle>")
    }) else {
        return (source.into(), false);
    };
    if title.contains(['<', '>']) {
        return (source.into(), false);
    }
    let Some(next) = lines.next() else {
        return (source.into(), false);
    };
    if next.trim() == "</page>" && lines.next().is_none() {
        // Keep the reading converter's title semantics for this verified envelope.
        return (super::super::clean_craft_markdown(text), true);
    }
    if next.trim() == "<content>"
        && lines.next_back().is_some_and(|l| l.trim() == "</page>")
        && lines.next_back().is_some_and(|l| l.trim() == "</content>")
    {
        // Retain the inner Markdown verbatim. Any nested page is checked by the share parser.
        let start = text.find("<content>").unwrap() + "<content>".len();
        let end = text.rfind("</content>").unwrap();
        let content = &text[start..end];
        return if repeats_title(title, file_title) {
            (content.into(), false)
        } else {
            (format!("{title}\n\n{content}"), false)
        };
    }
    (source.into(), false)
}

// Mask only recognized format tokens while locating actual Markdown text. This prevents a
// standalone custom tag from turning following Markdown into an opaque CommonMark HTML block.
// Edits are applied to the original source, never to code, link destinations or raw HTML.
static FORMAT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"(?x)
        </?(?:callout|caption|small)> | </highlight> | <br(?:\x20?/)?>
        | <highlight(?:\x20color="(?:\#[0-9A-Fa-f]{3,8}|[A-Za-z0-9_-]+)"
            (?:\x20colorDark="(?:\#[0-9A-Fa-f]{3,8}|[A-Za-z0-9_-]+)")?)?>
    "#,
    )
    .unwrap()
});

pub(super) fn normalize(source: &str, page: &str) -> Result<String, String> {
    if !source.contains('<') && !source.contains("#^") {
        return Ok(source.into());
    }
    let mut masked = source.as_bytes().to_vec();
    let mut tokens = Vec::new();
    for hit in FORMAT.find_iter(source) {
        if source[..hit.start()]
            .bytes()
            .rev()
            .take_while(|&c| c == b'\\')
            .count()
            % 2
            == 1
        {
            continue;
        }
        masked[hit.range()].fill(b'x');
        tokens.push(hit);
    }
    let view = std::str::from_utf8(&masked).unwrap();
    let mut token_index = 0;
    let mut edits: Vec<(Range<usize>, &str)> = Vec::new();
    let mut stack = Vec::new();
    let mut in_code = false;
    let mut in_table = false;
    let mut anchors = BTreeSet::new();
    let mut candidates = Vec::new();
    for (event, span) in Parser::new_ext(view, OPTIONS).into_offset_iter() {
        match event {
            Event::Start(Tag::CodeBlock(_)) => in_code = true,
            Event::End(TagEnd::CodeBlock) => in_code = false,
            Event::Start(Tag::Table(_)) => in_table = true,
            Event::End(TagEnd::Table) => in_table = false,
            Event::Start(Tag::Paragraph) => {
                let line = source[span.clone()].trim();
                if let Some(id) = line.strip_prefix('^') {
                    if id.len() == 36
                        && id.bytes().enumerate().all(|(i, b)| {
                            if matches!(i, 8 | 13 | 18 | 23) {
                                b == b'-'
                            } else {
                                b.is_ascii_hexdigit()
                            }
                        })
                    {
                        candidates.push((span, id));
                    }
                }
            }
            Event::Start(Tag::Link { dest_url, .. }) => {
                if let Some((dest, id)) = dest_url.split_once("#^") {
                    if dest.is_empty()
                        || super::resolve(page, dest)
                            .is_ok_and(|rel| rel == page || format!("{rel}.md") == page)
                    {
                        anchors.insert(id.to_string());
                    }
                }
            }
            Event::Text(_) if !in_code => {
                while token_index < tokens.len() && tokens[token_index].start() < span.end {
                    let token = tokens[token_index];
                    token_index += 1;
                    if token.start() < span.start || token.end() > span.end {
                        continue;
                    }
                    let tag = token.as_str();
                    if tag.starts_with("<br") {
                        if !in_table {
                            edits.push((token.range(), "  \n"));
                        }
                        continue;
                    }
                    let name = tag
                        .trim_start_matches(['<', '/'])
                        .split([' ', '>'])
                        .next()
                        .unwrap();
                    if tag.starts_with("</") {
                        if stack.pop() != Some(name) {
                            return Err("Craft 格式标记未配对".into());
                        }
                    } else {
                        stack.push(name)
                    }
                    edits.push((token.range(), ""));
                }
            }
            _ => (),
        }
    }
    if !stack.is_empty() {
        return Err("Craft 格式标记未配对".into());
    }
    for (range, id) in candidates {
        if anchors.contains(id) {
            edits.push((range, ""))
        }
    }
    edits.sort_by_key(|(r, _)| r.start);
    let mut result = String::with_capacity(source.len());
    let mut last = 0;
    for (span, replacement) in edits {
        result.push_str(&source[last..span.start]);
        result.push_str(replacement);
        last = span.end;
    }
    result.push_str(&source[last..]);
    Ok(result)
}
