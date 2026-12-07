use super::{Block, Event, Options, Parser, Range, Tag, TagEnd};
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

// A row contains its literal Markdown prefix. Context determines whether it
// can stand alone, belongs to a structured block or must stay protected.
static LINE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:(?:#{1,3}|>) | *(?:[-+*]|[0-9]{1,9}[.)]) (?:\[[ xX]\] )?)?(.*)$").unwrap()
});

fn line_content(line: &str, extended: bool) -> Option<&str> {
    if extended {
        for marker in ["#### ", "##### ", "###### "] {
            if let Some(content) = line.strip_prefix(marker) {
                return Some(content);
            }
        }
    }
    Some(LINE.captures(line)?.get(1)?.as_str())
}

const PAGE_BREAK: &str = r#"<div class="page-break"></div>"#;

static NAMED_WEB_LINK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"^\[((?:\\.|[^\[\]\\])*)\]\((?:<([^<>]+)>|([^\s<>]+))(?:[ \t]+(?:"[^"]*"|'[^']*'))?\)$"#,
    )
    .unwrap()
});

// A bookmark is a presentation of the original Markdown line. URL syntax
// such as a query string or balanced parentheses is literal inside it.
fn web_link_line(line: &str) -> bool {
    if line.starts_with("    ")
        || line.trim_start_matches(' ').starts_with('\t')
        || line.contains(['\r', '\n'])
    {
        return false;
    }
    let line = line.trim();
    let destination = if let Some(inner) = line.strip_prefix('<').and_then(|s| s.strip_suffix('>'))
    {
        inner
    } else if line.starts_with('[') {
        let Some(captures) = NAMED_WEB_LINK.captures(line) else {
            return false;
        };
        let label = &captures[1];
        if label.contains(['*', '_', '`', '<', '>'])
            || ["~~", "==", "%%"].iter().any(|s| label.contains(s))
        {
            return false;
        }
        if let Some(angle) = captures.get(2) {
            angle.as_str()
        } else {
            let url = captures.get(3).unwrap().as_str();
            let mut depth = 0;
            for byte in url.bytes() {
                match byte {
                    b'(' => depth += 1,
                    b')' if depth == 0 => return false,
                    b')' => depth -= 1,
                    _ => (),
                }
            }
            if depth != 0 {
                return false;
            }
            url
        }
    } else {
        line
    };
    let Some((scheme, rest)) = destination.split_once("://") else {
        return false;
    };
    (scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https"))
        && !rest.starts_with('/')
        && !destination.contains(['<', '>', '\\', '"', '\'', '`'])
        && !destination
            .chars()
            .any(|c| c.is_whitespace() || c.is_control())
        && tauri::Url::parse(destination)
            .is_ok_and(|u| u.has_host() && u.username().is_empty() && u.password().is_none())
}

fn supported_line(line: &str, rich: bool, extended: bool) -> bool {
    if extended && (line == PAGE_BREAK || web_link_line(line)) {
        return true;
    }
    if rich && line == "> [!NOTE]" {
        return true;
    }
    let Some(content) = line_content(line, extended) else {
        return false;
    };
    if content.trim() != content
        || content
            .chars()
            .any(|c| c.is_control() && !(extended && c == '\t'))
    {
        return false;
    }
    // A code span can quote otherwise protected syntax literally. Its exact
    // delimiter range must still match the parser event in inline_matches.
    let literal;
    let content = if extended && content.contains('`') {
        literal = CODE_TOKEN.replace_all(content, "code");
        literal.as_ref()
    } else {
        content
    };
    !(extended && (line.trim_start().starts_with('|') || line.trim_start().starts_with("```")))
        && (!rich || !content.contains("![") || image_line(line))
        && (rich || !(content.contains("[[") || content.contains("]]")))
        && (rich || !content.contains("=="))
        && !["[!", "%%", "::", "^[", "^", "<", ">"]
            .iter()
            .any(|s| content.contains(s))
}

// Only a complete literal row can represent an imported image. The span must
// also match the actual CommonMark image event, outside protected source.
fn image_line(line: &str) -> bool {
    let Some((name, href)) = line
        .strip_prefix("![")
        .and_then(|s| s.strip_suffix(')'))
        .and_then(|s| s.split_once("]("))
    else {
        return false;
    };
    !name.is_empty()
        && name.chars().all(crate::editor_attachments::label_char)
        && crate::editor_attachments::image_href(href)
}

// Match the literal token that the editor can reproduce. Delimiters cannot
// span rows or nest. CommonMark marks must match their parser event exactly.
static INLINE: LazyLock<Regex> = LazyLock::new(|| {
    let label = r"[^*_\[\]\\`<>\r\n]+";
    let wiki = r"\[\[[^|#^*\[\]\\`<>\r\n]+(?:\|[^|*\[\]\\`<>\r\n]+)?\]\]";
    let link = r"\[[^*\[\]\\`<>\r\n]+\]\((?:https?://[^\s()<>\\]+|[^:\s()<>\\]+)\)";
    Regex::new(&format!(
        r"\*\*{label}\*\*|\*{label}\*|__{label}__|_{label}_|{wiki}|{link}|==[^\r\n]+?=="
    ))
    .unwrap()
});

static CODE_TOKEN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"`[^`\r\n]+`").unwrap());
static EXTENDED_INLINE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(
        r"{}|~~[^~\r\n]+~~|{}",
        INLINE.as_str(),
        CODE_TOKEN.as_str()
    ))
    .unwrap()
});

fn unmarked(gap: &str, extended: bool) -> bool {
    !gap.contains(['*', '[', ']'])
        && !gap.contains("==")
        && !(extended && (gap.contains('`') || gap.contains("~~")))
}

fn inline_matches(line: &str, start: usize, parsed: &[Range<usize>], extended: bool) -> bool {
    if extended && web_link_line(line) {
        return true;
    }
    let content = line_content(line, extended).unwrap();
    let prefix_len = line.len() - content.len();
    let first = parsed.partition_point(|r| r.start < start);
    let mut ranges = parsed[first..]
        .iter()
        .take_while(|r| r.start < start + line.len())
        .peekable();
    if image_line(line) {
        return !line.contains("==")
            && ranges.next() == Some(&(start..start + line.len()))
            && ranges.next().is_none();
    }
    let mut end = prefix_len;
    let tokens = if extended { &EXTENDED_INLINE } else { &INLINE };
    for token in tokens.find_iter(content) {
        let pos = prefix_len + token.start();
        let next = prefix_len + token.end();
        if !unmarked(&line[end..pos], extended) {
            return false;
        }
        if let Some(marked) = token.as_str().strip_prefix("==") {
            // Obsidian highlighting is plain text to CommonMark. Any parser
            // mark overlapping it would be nested formatting we cannot represent.
            let text = marked.strip_suffix("==").unwrap();
            if text.trim().is_empty()
                || text.starts_with('=')
                || text.ends_with('=')
                || text.contains(['*', '[', ']', '\\', '`', '<', '>'])
                || line[..pos].ends_with('\\')
                || ranges.peek().is_some_and(|r| r.start < start + next)
            {
                return false;
            }
        } else if (token.as_str().contains("==") && !token.as_str().starts_with('`'))
            || ranges.next() != Some(&(start + pos..start + next))
        {
            return false;
        }
        end = next;
    }
    ranges.next().is_none() && unmarked(&line[end..], extended)
}

// Unaliased wiki links are page rows only when they own the physical line.
// Elsewhere their existing protected status is retained.
fn page_link_line(body: &str, span: &Range<usize>, target: &str) -> bool {
    !target.trim().is_empty()
        && (span.start == 0 || body.as_bytes()[span.start - 1] == b'\n')
        && matches!(body.as_bytes().get(span.end), None | Some(b'\r' | b'\n'))
}

pub(super) fn comment_ranges(body: &str) -> Vec<Range<usize>> {
    if !body.contains("%%") {
        return Vec::new();
    }
    let literals: Vec<_> = Parser::new_ext(body, Options::all())
        .into_offset_iter()
        .filter_map(|(event, range)| match event {
            Event::Start(Tag::CodeBlock(_))
            | Event::Code(_)
            | Event::Html(_)
            | Event::InlineHtml(_)
            | Event::InlineMath(_)
            | Event::DisplayMath(_) => Some(range),
            _ => None,
        })
        .collect();
    let mut comments = body.match_indices("%%").filter(|(i, _)| {
        let pos = literals.partition_point(|span| span.end <= *i);
        !literals.get(pos).is_some_and(|span| span.contains(i))
    });
    let mut protected = Vec::new();
    while let Some((start, _)) = comments.next() {
        protected.push(start..comments.next().map_or(body.len(), |(i, _)| i + 2));
    }
    protected
}

pub(super) fn spans(body: &str, rich: bool) -> Vec<Range<usize>> {
    spans_for_layout(body, if rich { 4 } else { 3 })
}

// The standalone editor represents these exact top-level shapes as one row.
// Check the source as well as the parser tag: GFM accepts ragged tables and
// CommonMark also accepts longer, indented and unterminated fences.
fn fenced_code(source: &str) -> bool {
    let mut lines = source.lines();
    let Some(language) = lines.next().and_then(|line| line.strip_prefix("```")) else {
        return false;
    };
    language
        .bytes()
        .all(|c| c.is_ascii_alphanumeric() || b"_.+#-".contains(&c))
        && lines.next_back() == Some("```")
        && lines.all(|line| {
            let text = line.trim_start_matches(' ');
            let indent = line.len() - text.len();
            let ticks = text.trim_end_matches([' ', '\t']);
            !(indent <= 3 && ticks.len() >= 3 && ticks.bytes().all(|b| b == b'`'))
        })
}

fn pipe_table(source: &str) -> bool {
    let mut width = 0;
    let mut count = 0;
    for (i, line) in source.lines().enumerate() {
        let Some(inner) = line.strip_prefix('|').and_then(|s| s.strip_suffix('|')) else {
            return false;
        };
        let mut columns = 0;
        for cell in inner.split('|') {
            columns += 1;
            if i == 1 {
                let cell = cell.trim();
                let cell = cell.strip_prefix(':').unwrap_or(cell);
                let dashes = cell.strip_suffix(':').unwrap_or(cell);
                if dashes.len() < 3 || !dashes.bytes().all(|b| b == b'-') {
                    return false;
                }
            } else if cell.contains(['<', '>'])
                || cell.contains("%%")
                || cell.ends_with('\\')
                || cell.chars().any(char::is_control)
            {
                return false;
            }
        }
        if i != 0 && columns != width {
            return false;
        }
        width = columns;
        count += 1;
    }
    count >= 2
}

pub(super) fn structured_row(source: &str) -> bool {
    !source.ends_with('\n')
        && !source
            .as_bytes()
            .iter()
            .enumerate()
            .any(|(i, b)| *b == b'\r' && source.as_bytes().get(i + 1) != Some(&b'\n'))
        && ((source.starts_with("```") && fenced_code(source))
            || (source.starts_with('|') && pipe_table(source)))
}

pub(super) fn spans_for_layout(body: &str, version: u8) -> Vec<Range<usize>> {
    spans_with_locked_tabs(body, version, &[])
}

pub(super) fn spans_with_locked_tabs(
    body: &str,
    version: u8,
    locked_tabs: &[Range<usize>],
) -> Vec<Range<usize>> {
    let rich = matches!(version, 4 | 5);
    let extended = version == 5;
    let protected = comment_ranges(body);
    let overlaps_comment = |span: &Range<usize>| {
        protected
            .get(protected.partition_point(|r| r.end <= span.start))
            .is_some_and(|r| r.start < span.end)
    };
    let mut spans = Vec::new();
    let mut depth = 0;
    let mut list_depth = 0usize;
    let mut item_depths = Vec::new();
    let mut allowed = false;
    let mut note = false;
    let mut inline = Vec::new();
    let mut start = 0;
    for (event, offset) in Parser::new_ext(body, Options::all()).into_offset_iter() {
        match event {
            Event::Start(tag) => {
                if depth == 0 {
                    inline.clear();
                    start = offset.start;
                    allowed = true;
                    note =
                        rich && matches!(
                            tag,
                            Tag::BlockQuote(Some(pulldown_cmark::BlockQuoteKind::Note))
                        ) && body[start..offset.end].lines().next() == Some("> [!NOTE]")
                            && (start == 0 || body.as_bytes()[start - 1] == b'\n');
                    item_depths.clear();
                    if extended && matches!(&tag, Tag::HtmlBlock) && !overlaps_comment(&offset) {
                        let line = body[offset.clone()].trim_end_matches(['\r', '\n']);
                        if line == PAGE_BREAK && (start == 0 || body.as_bytes()[start - 1] == b'\n')
                        {
                            spans.push(start..start + line.len());
                        }
                    }
                    if extended
                        && matches!(&tag, Tag::CodeBlock(_) | Tag::Table(_))
                        && (start == 0 || body.as_bytes()[start - 1] == b'\n')
                        && !overlaps_comment(&offset)
                    {
                        let raw = &body[offset.clone()];
                        let source = raw
                            .strip_suffix("\r\n")
                            .or_else(|| raw.strip_suffix('\n'))
                            .unwrap_or(raw);
                        let end = start + source.len();
                        if matches!(body.as_bytes().get(end), None | Some(b'\n' | b'\r'))
                            && structured_row(source)
                        {
                            spans.push(start..end);
                        }
                    }
                }
                if matches!(tag, Tag::List(_)) {
                    list_depth += 1;
                }
                if matches!(tag, Tag::Item) {
                    item_depths.push(list_depth);
                }
                depth += 1;
                if let Tag::Heading {
                    id, classes, attrs, ..
                } = &tag
                {
                    allowed &= id.is_none() && classes.is_empty() && attrs.is_empty();
                }
                let rich_token = rich
                    && match &tag {
                        Tag::Strong | Tag::Emphasis => true,
                        Tag::Strikethrough => extended,
                        Tag::Image {
                            link_type: pulldown_cmark::LinkType::Inline,
                            dest_url,
                            title,
                            ..
                        } => title.is_empty() && crate::editor_attachments::image_href(dest_url),
                        Tag::Link {
                            link_type,
                            title,
                            dest_url,
                            ..
                        } if title.is_empty()
                            || (extended && web_link_line(&body[offset.clone()])) =>
                        {
                            match link_type {
                                pulldown_cmark::LinkType::Autolink => {
                                    extended && web_link_line(&body[offset.clone()])
                                }
                                pulldown_cmark::LinkType::Inline
                                | pulldown_cmark::LinkType::WikiLink { has_pothole: true } => true,
                                pulldown_cmark::LinkType::WikiLink { has_pothole: false } => {
                                    page_link_line(body, &offset, dest_url)
                                }
                                _ => false,
                            }
                        }
                        _ => false,
                    };
                if rich_token {
                    inline.push(offset.clone());
                }
                allowed &= rich_token
                    || if note {
                        depth == 1 || matches!(tag, Tag::Paragraph)
                    } else {
                        matches!(
                            tag,
                            Tag::Paragraph
                                | Tag::Heading { .. }
                                | Tag::List(_)
                                | Tag::Item
                                | Tag::BlockQuote(None)
                        )
                    };
            }
            Event::End(tag) => {
                if matches!(tag, TagEnd::List(_)) {
                    list_depth -= 1;
                }
                depth -= 1;
                if depth == 0 && allowed {
                    let end = offset.end;
                    let raw = &body[start..end];
                    if tag == TagEnd::Paragraph && raw.is_empty() {
                        continue;
                    }
                    if overlaps_comment(&(start..end)) {
                        continue;
                    }
                    let mut rows = Vec::new();
                    let mut list_indents = Vec::new();
                    let mut pos = start;
                    for raw_line in raw.split_inclusive('\n') {
                        let line = raw_line.trim_end_matches(['\r', '\n']);
                        if !line.is_empty() {
                            let trimmed = line.trim_start();
                            let typed = match tag {
                                TagEnd::Heading(_) => {
                                    ["# ", "## ", "### "].iter().any(|s| line.starts_with(s))
                                        || (extended
                                            && ["#### ", "##### ", "###### "]
                                                .iter()
                                                .any(|s| line.starts_with(s)))
                                }
                                TagEnd::BlockQuote(_) => line.starts_with("> "),
                                TagEnd::List(_) => list_line(trimmed),
                                TagEnd::Paragraph => !list_line(line) && !line.starts_with("> "),
                                _ => false,
                            };
                            if !typed
                                || !supported_line(line, rich, extended)
                                || ((line.contains('\t') || web_link_line(line))
                                    && locked_tabs.iter().any(|r| r.contains(&pos)))
                                || (rich
                                    && !(note && pos == start)
                                    && !inline_matches(line, pos, &inline, extended))
                            {
                                allowed = false;
                                break;
                            }
                            if matches!(tag, TagEnd::List(_)) {
                                // A one-space offset can still be a sibling in CommonMark.
                                // Expose tree operations only when the editor's indentation
                                // model agrees with the parser on every source item.
                                let indent = line.len() - trimmed.len();
                                let line_start = body[..pos].rfind('\n').map_or(0, |end| end + 1);
                                if item_depths.get(rows.len()) == Some(&1)
                                    && pos - line_start + indent > 0
                                {
                                    allowed = false;
                                    break;
                                }
                                while list_indents.last().is_some_and(|parent| *parent >= indent) {
                                    list_indents.pop();
                                }
                                list_indents.push(indent);
                                if item_depths.get(rows.len()) != Some(&list_indents.len()) {
                                    allowed = false;
                                    break;
                                }
                            }
                            rows.push(pos..pos + line.len());
                        }
                        pos += raw_line.len();
                    }
                    if allowed {
                        spans.extend(rows);
                    }
                }
            }
            Event::Rule if rich && depth == 0 => {
                let line = body[offset.clone()].trim_end_matches(['\r', '\n']);
                if (line == "---" || (extended && matches!(line, "***" | "- - -" | "___")))
                    && (offset.start == 0 || body.as_bytes()[offset.start - 1] == b'\n')
                    && !overlaps_comment(&offset)
                {
                    spans.push(offset.start..offset.start + line.len());
                }
            }
            Event::Text(_) | Event::SoftBreak | Event::TaskListMarker(_) => (),
            Event::Code(_) if extended => inline.push(offset),
            _ => allowed = false,
        }
    }
    spans
}

const FIRST_NEW_ID: usize = 1_000_000_000;

pub(super) fn compose(
    body: &str,
    rows: &[Block],
    default_eol: &str,
    rich: bool,
) -> Result<String, String> {
    compose_for_layout(body, rows, default_eol, if rich { 4 } else { 3 })
}

pub(super) fn compose_for_layout(
    body: &str,
    rows: &[Block],
    default_eol: &str,
    version: u8,
) -> Result<String, String> {
    compose_rows(body, rows, default_eol, version, false, |text, _| {
        super::blocks(text, Some(version))
    })
}

pub(super) fn compose_rows(
    body: &str,
    rows: &[Block],
    default_eol: &str,
    version: u8,
    for_source: bool,
    read: impl Fn(&str, &[Range<usize>]) -> Vec<Block>,
) -> Result<String, String> {
    let extended = version == 5;
    let rich = matches!(version, 4 | 5);
    // Older drafts can retain locked prose containing tabs or bookmark syntax.
    // Preserve their original slots and boundaries when reconstructing the file.
    let mut locked_tabs: Vec<_> = rows
        .iter()
        .filter(|row| {
            extended
                && row.group.is_none()
                && (row.text.contains('\t') || row.text.lines().any(web_link_line))
                && body
                    .get(row.id..)
                    .is_some_and(|rest| rest.starts_with(&row.text))
        })
        .map(|row| row.id..row.id + row.text.len())
        .collect();
    let original = read(body, &locked_tabs);
    locked_tabs.clear();
    let by_id: HashMap<_, _> = original.iter().map(|row| (row.id, row)).collect();
    let mut used = HashSet::new();
    for row in rows {
        if !used.insert(row.id) {
            return Err("段落身份重复".into());
        }
        if let Some(old) = by_id.get(&row.id) {
            if row.group != old.group || (old.group.is_none() && row.text != old.text) {
                return Err("无法修改只读块或跨越其边界".into());
            }
        } else if row.id < FIRST_NEW_ID || row.group.is_none() {
            return Err("新增段落身份无效".into());
        }
        if row.group.is_some()
            && !(supported_line(&row.text, rich, extended)
                || (extended && structured_row(&row.text))
                || (for_source && !row.text.contains(['\r', '\n'])))
        {
            return Err("段落包含不支持的 Markdown 内容".into());
        }
    }
    let mut result = String::new();
    let mut end = 0;
    let mut next = 0;
    let mut i = 0;
    while i < original.len() {
        let first = &original[i];
        result.push_str(&body[end..first.id]);
        if first.group.is_none() {
            if rows.get(next).map(|r| r.id) != Some(first.id) {
                return Err("只读块顺序发生变化".into());
            }
            if extended && (first.text.contains('\t') || first.text.lines().any(web_link_line)) {
                locked_tabs.push(result.len()..result.len() + first.text.len());
            }
            result.push_str(&first.text);
            next += 1;
            end = first.id + first.text.len();
            i += 1;
            continue;
        }
        let start = i;
        while i < original.len() && original[i].group == first.group {
            i += 1;
        }
        let slots = &original[start..i];
        let last = &slots[slots.len() - 1];
        end = last.id + last.text.len();
        let mut local_eol = default_eol;
        if let Some(pos) = body[first.id..].find('\n') {
            local_eol = if body[..first.id + pos].ends_with('\r') {
                "\r\n"
            } else {
                "\n"
            };
        }
        let mut slot_index = 0;
        while let Some(row) = rows.get(next).filter(|r| r.group == first.group) {
            // The standalone editor can expose an empty EOF slot after a closed
            // protected block. Its mere presence must not change a single byte.
            if extended
                && slot_index == 0
                && start > 0
                && first.id == body.len()
                && original[start - 1].group.is_none()
                && rows[next..].iter().any(|r| !r.text.is_empty())
            {
                if !result.ends_with('\n') {
                    result.push_str(local_eol);
                }
                let before_eol = result
                    .strip_suffix('\n')
                    .unwrap_or("")
                    .trim_end_matches('\r');
                if !before_eol.ends_with('\n') {
                    result.push_str(local_eol);
                }
            }
            if slot_index > 0 {
                let prev = &rows[next - 1];
                let preserved = by_id
                    .get(&prev.id)
                    .zip(by_id.get(&row.id))
                    .and_then(|(a, b)| {
                        let gap = body.get(a.id + a.text.len()..b.id)?;
                        (gap.trim().is_empty() && row.soft_break_before == b.soft_break_before)
                            .then_some(gap)
                    });
                let needs_blank = (list_line(&prev.text) || prev.text.starts_with("> "))
                    && !list_line(&row.text)
                    && !row.text.starts_with("> ")
                    && !row.text.starts_with('#')
                    || (rich && (row.text == "---" || row.text == "> [!NOTE]"))
                    || (extended && (row.text.starts_with('|') || prev.text.starts_with('|')));
                let numbered_after_text = !["1. ", "1) "]
                    .iter()
                    .any(|p| row.text.trim_start().starts_with(p))
                    && list_line(&row.text)
                    && (!list_line(&prev.text)
                        || row.text.len() - row.text.trim_start().len()
                            > prev.text.len() - prev.text.trim_start().len())
                    && row
                        .text
                        .trim_start()
                        .as_bytes()
                        .first()
                        .is_some_and(u8::is_ascii_digit);
                if let Some(gap) = preserved.filter(|gap| {
                    let same_boundary = |current: &Block| {
                        by_id.get(&current.id).is_some_and(|old| {
                            old.text == current.text
                                || (extended
                                    && [
                                        "|", "```", "# ", "## ", "### ", "#### ", "##### ",
                                        "###### ",
                                    ]
                                    .iter()
                                    .any(|p| {
                                        current.text.starts_with(p) && old.text.starts_with(p)
                                    }))
                        })
                    };
                    for_source
                        || same_boundary(prev) && same_boundary(row)
                        || !(needs_blank || numbered_after_text)
                        || gap.bytes().filter(|&b| b == b'\n').count() >= 2
                }) {
                    result.push_str(gap);
                } else {
                    result.push_str(local_eol);
                    if needs_blank
                        || numbered_after_text
                        || (row.soft_break_before != Some(true)
                            && !(list_line(&prev.text) && list_line(&row.text)))
                    {
                        result.push_str(local_eol);
                    }
                }
            }
            result.push_str(&row.text);
            slot_index += 1;
            next += 1;
        }
    }
    if next != rows.len() {
        return Err("段落所在分组无效".into());
    }
    result.push_str(&body[end..]);
    // Source mode can represent unfinished Markdown. Identity, protected bytes
    // and group ordering have already been checked on the same path as a save.
    if for_source {
        return Ok(result);
    }
    // A divider newly placed at the start could be read as the opening YAML
    // delimiter by the hosts on the next open. A leading blank line disambiguates it.
    let starts_with_rule = |text: &str| text.starts_with("---\n") || text.starts_with("---\r\n");
    if rich && starts_with_rule(&result) && !starts_with_rule(body) {
        result.insert_str(0, default_eol);
        for range in &mut locked_tabs {
            range.start += default_eol.len();
            range.end += default_eol.len();
        }
    }
    // Reparse before writing. Newly typed Markdown must remain editable and
    // must never absorb or reinterpret a protected source line.
    let parsed = read(&result, &locked_tabs);
    let stable = if extended {
        structured_signature(rows).eq(structured_signature(&parsed))
    } else {
        signature(rows) == signature(&parsed)
    };
    if !stable {
        return Err("修改改变了受保护的 Markdown 结构".into());
    }
    Ok(result)
}

// A table or fence has a single row identity, including every internal line
// ending. Only outer blank separators and empty editor placeholders can vary.
fn structured_signature(rows: &[Block]) -> impl Iterator<Item = (bool, &str)> {
    rows.iter().filter_map(|row| {
        let editable = row.group.is_some();
        let text = if editable {
            row.text.as_str()
        } else {
            row.text.trim_matches(['\r', '\n'])
        };
        (!text.is_empty()).then_some((editable, text))
    })
}

fn list_line(line: &str) -> bool {
    let text = line.trim_start();
    ["- ", "* ", "+ "].iter().any(|s| text.starts_with(s))
        || text.split_once(['.', ')']).is_some_and(|(digits, rest)| {
            !digits.is_empty()
                && digits.bytes().all(|b| b.is_ascii_digit())
                && rest.starts_with(' ')
        })
}

fn signature(rows: &[Block]) -> Vec<(bool, &str)> {
    rows.iter()
        .flat_map(|row| {
            row.text
                .lines()
                .filter(|line| !line.trim().is_empty())
                .map(|line| (row.group.is_some(), line))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn indented_numbered_item_keeps_its_number_and_becomes_a_child_list() {
        let body = "1. Parent\n2. Child";
        let mut rows = super::super::blocks(body, Some(3));
        rows[1].text = "   2. Child".into();
        let changed = compose(body, &rows, "\n", false).unwrap();
        let mut list_depth = 0;
        let mut child_depth = None;
        for event in Parser::new(&changed) {
            match event {
                Event::Start(Tag::List(_)) => list_depth += 1,
                Event::End(TagEnd::List(_)) => list_depth -= 1,
                Event::Text(text) if text.as_ref() == "Child" => child_depth = Some(list_depth),
                _ => {}
            }
        }
        assert_eq!(child_depth, Some(2), "{changed}");
        assert!(changed.contains("   2. Child"));
    }

    #[test]
    fn inconsistent_offsets_cannot_reparent_existing_siblings() {
        for list in [
            "- root\n - sibling",
            "- root\n  - first\n   - second",
            "1. root\n  - sibling",
        ] {
            let body = format!("{list}\n\n尾段");
            let rows = super::super::blocks(&body, Some(3));
            assert!(rows
                .iter()
                .any(|row| row.group.is_none()
                    && row.text.contains(list.lines().last().unwrap().trim())));
            assert!(rows
                .iter()
                .any(|row| row.group.is_some() && row.text == "尾段"));
            assert_eq!(compose(&body, &rows, "\n", false).unwrap(), body);
        }
    }

    #[test]
    fn comment_delimiters_in_code_do_not_hide_following_paragraphs() {
        let body = "~~~text\n%%\n~~~\n\nfirst\n\n`%%`\n\nsecond\n\n%%hidden%%\n\nlast";
        let editable: Vec<_> = spans(body, false)
            .into_iter()
            .map(|range| &body[range])
            .collect();
        assert_eq!(editable, ["first", "second", "last"]);
    }

    fn new_row(text: &str, serial: usize, group: usize) -> Block {
        Block {
            id: FIRST_NEW_ID + serial,
            text: text.into(),
            group: Some(group),
            move_group: None,
            soft_break_before: None,
            edit_kind: None,
            rich: None,
        }
    }

    #[test]
    fn v4_sidebar_rows_compose_edit_and_reopen_with_source_bytes_intact() {
        let src = "\u{feff}---\r\naliases: [保留]\n---\r\n开头 **粗体**\r\n\r\n~~~text\n==代码==\n[[示例]]\n---\n~~~\r\n\r\n尾段";
        let (prefix, body) = crate::obsidian_edit::split(src).unwrap();
        let mut rows = super::super::blocks(body, Some(4));
        let inserted = [
            "---",
            "> [!NOTE]",
            "> 提示 ==一====二==",
            "> 下一行",
            "[[资料/手册]]",
            "[[资料/手册|第一页]]",
        ];
        for (i, text) in inserted.iter().enumerate() {
            let mut row = new_row(text, i, 0);
            row.soft_break_before = matches!(i, 2 | 3).then_some(true);
            rows.insert(1 + i, row);
        }
        let expected = src.replace("开头 **粗体**", "开头 **粗体**\r\n\r\n---\r\n\r\n> [!NOTE]\r\n> 提示 ==一====二==\r\n> 下一行\r\n\r\n[[资料/手册]]\r\n\r\n[[资料/手册|第一页]]");
        let edited = compose(body, &rows, "\r\n", true).unwrap();
        assert_eq!(format!("{prefix}{edited}"), expected);
        let mut reopened = super::super::blocks(&edited, Some(4));
        for (i, token) in inserted.iter().enumerate() {
            assert_eq!(reopened[i + 1].text, *token);
            assert_eq!(reopened[i + 1].group, Some(0));
        }
        assert_eq!(compose(&edited, &reopened, "\r\n", true).unwrap(), edited);
        reopened[3].text = "> 提示 ==甲====二==".into();
        assert_eq!(
            compose(&edited, &reopened, "\r\n", true).unwrap(),
            edited.replace("==一==", "==甲==")
        );
        let legacy = super::super::blocks(&edited, Some(3));
        assert_eq!(compose(&edited, &legacy, "\r\n", false).unwrap(), edited);
        assert!(inserted.iter().all(|token| legacy
            .iter()
            .any(|r| r.group.is_none() && r.text.contains(*token))));
        let last = reopened.len() - 1;
        reopened.swap(1, last);
        assert!(compose(&edited, &reopened, "\r\n", true).is_err());
    }

    #[test]
    fn v4_sidebar_rejects_unsupported_syntax_and_never_reinterprets_examples() {
        for raw in [
            "==未闭合",
            "====",
            "== ==",
            "===a==",
            "\\==a==",
            "==**嵌套**==",
            "**==嵌套==**",
            "==[[a|b]]==",
            "[标记](==url==)",
            "==a\nb==",
            "[[a#heading]]",
            "[[a|b|c]]",
            "内联 [[a]]",
            "![[a]]",
            "[[   ]]",
            "> [!WARNING]\n> 原文",
            "> [!note]\n> 原文",
            "> [!NOTE]- 缩起\n> 原文",
            "> [!NOTE]\n> # 标题",
            "> [!NOTE]\n> ---",
            "> [!NOTE]\n> - 子列表",
            "> > [!NOTE]\n> > 内层",
            "***",
            "----",
            " ---",
            "标题\n---",
            "~~~\n---\n==x==\n[[target]]\n~~~",
            "%%\n\n---\n\n[[a]]\n\n%%",
        ] {
            assert!(spans(raw, true).is_empty(), "{raw}");
            assert!(
                compose("正文", &[new_row(raw, 1, 0)], "\n", true).is_err(),
                "{raw}"
            );
        }
    }

    #[test]
    fn divider_does_not_turn_into_frontmatter_or_setext_after_saving() {
        let body = "第一行\r\n第二行\r\n第三行\r\n";
        let mut rows = super::super::blocks(body, Some(4));
        rows[1].text = "---".into();
        let edited = compose(body, &rows, "\r\n", true).unwrap();
        assert_eq!(edited, "第一行\r\n\r\n---\r\n第三行\r\n");
        rows[0].text = "---".into();
        let edited = compose(body, &rows, "\r\n", true).unwrap();
        assert!(edited.starts_with("\r\n---\r\n"), "{edited:?}");
        assert_eq!(
            crate::obsidian_edit::split(&edited).unwrap(),
            ("", edited.as_str())
        );
        let reopened = super::super::blocks(&edited, Some(4));
        assert_eq!(signature(&rows), signature(&reopened));
        assert_eq!(compose(&edited, &reopened, "\r\n", true).unwrap(), edited);
    }

    #[test]
    fn empty_note_body_is_editable_before_and_after_the_first_keystroke() {
        let mut rows = super::super::blocks("> 引用", Some(4));
        rows.push(new_row("> [!NOTE]", 1, 0));
        let mut continuation = new_row("> ", 2, 0);
        continuation.soft_break_before = Some(true);
        rows.push(continuation);
        let inserted = compose("> 引用", &rows, "\r\n", true).unwrap();
        assert_eq!(inserted, "> 引用\r\n\r\n> [!NOTE]\r\n> ");
        let mut reopened = super::super::blocks(&inserted, Some(4));
        assert_eq!(reopened.last().unwrap().group, Some(0));
        reopened.last_mut().unwrap().text.push_str("==a_b_c==");
        assert_eq!(
            compose(&inserted, &reopened, "\r\n", true).unwrap(),
            format!("{inserted}==a_b_c==")
        );
    }

    #[test]
    fn rich_rows_preserve_source_bytes_and_protected_boundaries() {
        let file = "\u{feff}---\r\nname: 示例\r\n---\r\n**旧词** 和 [[目标|别名]]\r\n第二行\r\n\r\n*斜体* [网站](https://example.org/x)\r\n\r\n| A | B |\r\n|---|---|\r\n| 1 | 2 |\r\n\r\n%% 原注释 %%\r\n\r\n尾段\n";
        let (prefix, body) = crate::obsidian_edit::split(file).unwrap();
        let mut rows = super::super::blocks(body, Some(4));
        assert_eq!(rows.iter().filter(|r| r.group.is_some()).count(), 4);
        assert_eq!(rows[1].soft_break_before, Some(true));
        for r in &rows {
            assert_eq!(body.get(r.id..r.id + r.text.len()), Some(r.text.as_str()));
        }
        rows[0].text = rows[0].text.replace("旧词", "新词");
        assert_eq!(
            format!("{prefix}{}", compose(body, &rows, "\n", true).unwrap()),
            file.replace("旧词", "新词")
        );
        let last = rows.len() - 1;
        rows.swap(0, last);
        assert!(compose(body, &rows, "\n", true).is_err());
        assert!(super::super::blocks(body, Some(3))[0].group.is_none());
    }

    #[test]
    fn editor_attachment_rows_round_trip_in_v4_and_stay_protected_in_v3() {
        let path = format!("axis-attachments/{}.png", "a".repeat(64));
        let image = format!("![相片 01.png]({path})");
        let document = format!("[讲义.pdf](axis-attachments/{}.pdf)", "b".repeat(64));
        let source = "先前的段落\r\n\r\n~~~\n![[内部原样]]\n~~~\r\n\r\n末段\n";
        let mut rows = super::super::blocks(source, Some(4));
        rows.insert(1, new_row(&image, 1, 0));
        rows.insert(2, new_row(&document, 2, 0));
        let edited = compose(source, &rows, "\n", true).unwrap();
        assert_eq!(
            edited,
            source.replace(
                "先前的段落",
                &format!("先前的段落\r\n\r\n{image}\r\n\r\n{document}")
            )
        );
        let reopened = super::super::blocks(&edited, Some(4));
        assert!(reopened
            .iter()
            .any(|row| row.group == Some(0) && row.text == image));
        assert!(reopened
            .iter()
            .any(|row| row.group == Some(0) && row.text == document));
        assert_eq!(compose(&edited, &reopened, "\n", true).unwrap(), edited);
        let legacy = super::super::blocks(&edited, Some(3));
        assert!(legacy
            .iter()
            .any(|row| row.group.is_none() && row.text.contains(&image)));
        assert_eq!(compose(&edited, &legacy, "\n", false).unwrap(), edited);
        for raw in [
            format!("![x](../{path})"),
            format!("![x](https://example.org/{path})"),
            format!("![x]({path} \"t\")"),
            format!("text {image}"),
            format!("# {image}"),
            format!("![[{path}]]"),
            format!("~~~\n{image}\n~~~"),
            format!("%%\n{image}\n%%"),
        ] {
            assert!(spans(&raw, true).is_empty(), "{raw}");
            assert!(
                compose("ok", &[new_row(&raw, 5, 0)], "\n", true).is_err(),
                "{raw}"
            );
        }
    }

    #[test]
    fn rich_paragraphs_move_by_source_id_and_reject_ambiguous_tokens() {
        let body = "段 [[目标|别名]]\r\n\r\n**第二段**";
        let mut rows = super::super::blocks(body, Some(4));
        rows.swap(0, 1);
        assert_eq!(
            compose(body, &rows, "\n", true).unwrap(),
            "**第二段**\r\n\r\n段 [[目标|别名]]"
        );
        rows[0].text.push_str(" 和 [[目标|别名]]");
        rows.pop();
        assert_eq!(
            compose(body, &rows, "\n", true).unwrap(),
            "**第二段** 和 [[目标|别名]]"
        );
        let original = "_旧斜体_ 与 __旧粗体__ [相邻笔记](../note.md#section)";
        let mut under = super::super::blocks(original, Some(4));
        assert_eq!(under[0].group, Some(0));
        under[0].text = original.replace("旧", "新");
        assert_eq!(
            compose(original, &under, "\n", true).unwrap(),
            under[0].text
        );
        for locked in [
            "**跨\n段**",
            "_跨\n段_",
            "行内 [[目标]] 链接",
            "![[目标|别名]]",
            "[引用][id]",
            "**内 *嵌* 套**",
        ] {
            assert!(spans(locked, true).is_empty(), "{locked}");
        }
    }

    #[test]
    fn editable_types_and_nested_lists_preserve_crlf() {
        let body = "# 甲\r\n\r\n## 乙\r\n\r\n### 丙\r\n\r\n- 项目\r\n  - [x] 子项\r\n\r\n1. 编号\r\n\r\n> 引用\r\n\r\n段落\r\n";
        let rows = super::super::blocks(body, Some(3));
        assert_eq!(rows.len(), 8);
        assert!(rows.iter().all(|r| r.group == Some(0)));
        assert_eq!(compose(body, &rows, "\n", false).unwrap(), body);
        let mut rows = rows;
        rows.insert(5, new_row("  - [ ] 新任务", 1, 0));
        let edited = compose(body, &rows, "\n", false).unwrap();
        assert!(edited.contains("  - [x] 子项\r\n  - [ ] 新任务"));
        assert!(!edited.replace("\r\n", "").contains('\n'));
    }

    #[test]
    fn split_merge_duplicate_and_empty_notes() {
        let body = "第一段\n\n尾段";
        let mut rows = super::super::blocks(body, Some(3));
        rows[0].text = "第一".into();
        rows.insert(1, new_row("段", 1, 0));
        assert_eq!(
            compose(body, &rows, "\n", false).unwrap(),
            "第一\n\n段\n\n尾段"
        );
        rows[1].soft_break_before = Some(true);
        assert_eq!(
            compose(body, &rows, "\n", false).unwrap(),
            "第一\n段\n\n尾段"
        );
        rows.remove(1);
        rows[0].text = "合并".into();
        rows.pop();
        rows.push(new_row("合并", 2, 0));
        assert_eq!(compose(body, &rows, "\n", false).unwrap(), "合并\n\n合并");
        assert_eq!(compose(body, &[], "\n", false).unwrap(), "");
        assert_eq!(
            compose("", &[new_row("开始", 3, 0)], "\r\n", false).unwrap(),
            "开始"
        );
    }

    #[test]
    fn conversion_in_soft_lines_separates_lazy_list_continuation() {
        let body = "一行\r\n二行\r\n三行";
        let mut rows = super::super::blocks(body, Some(3));
        rows[1].text = "- [ ] 二行".into();
        assert_eq!(
            compose(body, &rows, "\n", false).unwrap(),
            "一行\r\n- [ ] 二行\r\n\r\n三行"
        );
        let original = "引言\n1. 第一项";
        assert_eq!(
            compose(
                original,
                &super::super::blocks(original, Some(3)),
                "\n",
                false
            )
            .unwrap(),
            original
        );
    }

    #[test]
    fn protected_source_and_boundaries_survive_or_reject_proposal() {
        let body="甲\r\n\r\n<!-- hub-journal:v1 begin entry -->\r\n乙\r\n丙\r\n<!-- hub-journal:v1 end entry -->\r\n\r\n```\ncode\n```\n\n[[链接]]\n\n尾";
        let mut rows = super::super::blocks(body, Some(3));
        assert_eq!(compose(body, &rows, "\n", false).unwrap(), body);
        let editable: Vec<_> = rows
            .iter()
            .filter(|r| r.group.is_some())
            .map(|r| r.text.as_str())
            .collect();
        assert_eq!(editable, ["甲", "乙", "丙", "尾"]);
        let last = rows.len() - 1;
        rows.swap(0, last);
        assert!(compose(body, &rows, "\n", false).is_err());
        rows.swap(0, last);
        rows[0].text = "```".into();
        assert!(compose(body, &rows, "\n", false).is_err());
        rows.remove(1);
        assert!(compose(body, &rows, "\n", false).is_err());
    }

    #[test]
    fn comments_and_callouts_keep_inner_headings_protected() {
        let body =
            "%% 如下\n\n# 隐藏\n\n%%\n\n> [!NOTE]\n> 提示\n\n# 标题 {#keep}\n\n乙 ^anchor\n\n正常";
        let rows = super::super::blocks(body, Some(3));
        let editable: Vec<_> = rows
            .iter()
            .filter(|r| r.group.is_some())
            .map(|r| r.text.as_str())
            .collect();
        assert_eq!(editable, ["正常"]);
    }
}
