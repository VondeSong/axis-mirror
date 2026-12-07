use pulldown_cmark::{Event, LinkType, Options, Parser, Tag, TagEnd};
use std::ops::Range;

pub(super) struct InlineLink {
    pub range: Range<usize>,
    pub label: Range<usize>,
    pub destination: Range<usize>,
    pub image: bool,
    pub table: bool,
}

// Edit only a verified inline destination. Reference definitions, titles and
// escaped spellings without a unique source span retain their original bytes.
pub(super) fn inline_links(markdown: &str) -> Vec<InlineLink> {
    let mut links = Vec::new();
    let mut table = false;
    for (event, range) in Parser::new_ext(markdown, Options::ENABLE_TABLES).into_offset_iter() {
        let (url, image) = match event {
            Event::Start(Tag::Table(_)) => {
                table = true;
                continue;
            }
            Event::End(TagEnd::Table) => {
                table = false;
                continue;
            }
            Event::Start(Tag::Image {
                link_type: LinkType::Inline,
                dest_url,
                ..
            }) => (dest_url, true),
            Event::Start(Tag::Link {
                link_type: LinkType::Inline,
                dest_url,
                ..
            }) => (dest_url, false),
            _ => continue,
        };
        let source = &markdown[range.clone()];
        if url.is_empty() {
            continue;
        }
        let Some((split, destination)) = source.rmatch_indices("](").find_map(|(idx, _)| {
            let tail = &source[idx + 2..];
            let value = tail
                .trim_start()
                .strip_prefix('<')
                .unwrap_or(tail.trim_start());
            let rest = value.strip_prefix(url.as_ref())?;
            if !rest.starts_with(['>', ')', ' ', '\t', '\n', '\r']) {
                return None;
            }
            Some((idx, range.end - value.len()))
        }) else {
            continue;
        };
        if links
            .last()
            .is_some_and(|l: &InlineLink| l.range.end > range.start)
        {
            continue;
        }
        links.push(InlineLink {
            label: range.start + if image { 2 } else { 1 }..range.start + split,
            destination: destination..destination + url.len(),
            range,
            image,
            table,
        });
    }
    links
}

pub(super) fn clean_document_markdown(input: &str) -> String {
    render(input, true)
}
pub(super) fn clean_craft_markdown(input: &str) -> String {
    render(input, false)
}

fn page(line: &str) -> bool {
    static PAGE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(
            r#"^<page(?: id="[A-Za-z0-9-]+"(?: (?:textStyle|cardLayout)="[A-Za-z0-9-]+")*)?>$"#,
        )
        .unwrap()
    });
    PAGE.is_match(line)
}

fn unwrap_element<'a>(text: &'a str, name: &str) -> Option<&'a str> {
    let text = text.strip_suffix(&format!("</{name}>"))?;
    if let Some(body) = text.strip_prefix(&format!("<{name}>")) {
        return Some(body);
    }
    let attr = match name {
        "property" => "name",
        "highlight" => "color",
        _ => return None,
    };
    let (value, body) = text
        .strip_prefix(&format!("<{name} {attr}=\""))?
        .split_once("\">")?;
    (!value.contains(['"', '<', '>'])).then_some(body)
}

fn separator(row: &str) -> bool {
    row.trim()
        .strip_prefix('|')
        .and_then(|v| v.strip_suffix('|'))
        .is_some_and(|v| {
            v.split('|').all(|cell| {
                let cell = cell.trim().trim_matches(':');
                cell.len() >= 3 && cell.bytes().all(|b| b == b'-')
            })
        })
}

// A code span can cross physical lines, including a line that looks exactly
// like a Craft tag. Parse paragraph text before interpreting those lines.
fn multiline_code_lines(lines: std::str::Lines<'_>) -> std::collections::HashSet<usize> {
    let mut view = String::new();
    let mut starts = Vec::new();
    for line in lines {
        starts.push(view.len());
        // The prefix forces literal inline parsing even for standalone tags;
        // keep paragraph breaks so unmatched ticks cannot span blank lines.
        if line.trim_start().starts_with("```") || line.trim_start().starts_with("~~~") {
            view.push_str("\n\n");
            continue;
        }
        if !line.trim().is_empty() {
            view.push_str("x ");
        }
        view.push_str(line.trim_start());
        view.push('\n');
    }
    let mut protected = std::collections::HashSet::new();
    for (event, range) in Parser::new(&view).into_offset_iter() {
        if matches!(event, Event::Code(_)) {
            let first = starts
                .partition_point(|&n| n <= range.start)
                .saturating_sub(1);
            let end = starts.partition_point(|&n| n < range.end);
            if first + 1 < end {
                protected.extend(first..end);
            }
        }
    }
    protected
}

// Some backups append standalone Craft pages after ordinary Markdown.
fn mixed_pages(input: &str) -> String {
    if !input.contains("<page") {
        return input.into();
    }
    let mut protected = Vec::new();
    for (event, range) in Parser::new(input).into_offset_iter() {
        match event {
            Event::Code(_) | Event::Start(Tag::CodeBlock(_)) => protected.push(range),
            Event::Html(_) if !page(input[range.clone()].lines().next().unwrap_or("").trim()) => {
                protected.push(range)
            }
            _ => {}
        }
    }
    let mut result = String::new();
    let mut cursor = 0;
    let mut pos = 0;
    let mut start = 0;
    let mut depth = 0usize;
    let mut lines = input.split_inclusive('\n').peekable();
    while let Some(line) = lines.next() {
        let trim = line.trim();
        let opening = page(trim)
            && lines.peek().is_some_and(|next| {
                unwrap_element(next.trim(), "pageTitle").is_some() || next.trim() == "<content>"
            });
        if opening
            && (depth > 0
                || !protected
                    .iter()
                    .any(|r| r.contains(&(pos + line.len() - line.trim_start().len()))))
        {
            if depth == 0 {
                start = pos;
            }
            depth += 1;
        } else if depth > 0 && trim == "</page>" {
            depth -= 1;
            if depth == 0 {
                result.push_str(&input[cursor..start]);
                let end = pos + line.trim_end_matches(['\n', '\r']).len();
                result.push_str(&render(input[start..end].trim_start(), false));
                cursor = end;
            }
        }
        pos += line.len();
    }
    result.push_str(&input[cursor..]);
    result
}

fn inline_wrappers(line: &str) -> String {
    if !line.contains('<') {
        return line.into();
    }
    static HIGHLIGHT: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(
            r##"^<highlight color="[#A-Za-z0-9-]+"(?: colorDark="[#A-Za-z0-9-]+")?>$"##,
        )
        .unwrap()
    });
    // A Craft annotation may span several paragraphs. The surrounding page
    // supplies its provenance. Markdown code and HTML attributes stay opaque.
    let text = format!("x {line}");
    let mut edits = Vec::new();
    for (event, range) in Parser::new(&text).into_offset_iter() {
        if matches!(event, Event::InlineHtml(_)) {
            let tag = &text[range.clone()];
            if matches!(
                tag,
                "<callout>"
                    | "</callout>"
                    | "<caption>"
                    | "</caption>"
                    | "<highlight>"
                    | "</highlight>"
            ) || HIGHLIGHT.is_match(tag)
            {
                edits.push(range);
            }
        }
    }
    let mut result = line.to_owned();
    edits.sort_by_key(|r| std::cmp::Reverse(r.start));
    for r in edits {
        result.replace_range(r.start - 2..r.end - 2, "");
    }
    result
}

fn render(input: &str, document: bool) -> String {
    // A JSON string is a transport envelope only when its decoded payload is a Craft page.
    if input.starts_with('"') {
        if let Ok(decoded) = serde_json::from_str::<String>(input) {
            if decoded.lines().next().is_some_and(page) {
                return render(&decoded, document);
            }
        }
    }
    let mut lines = input.lines().peekable();
    let Some(root) = lines.next() else {
        return input.into();
    };
    if !page(root.trim_end()) {
        return mixed_pages(input);
    }
    let title = lines
        .peek()
        .and_then(|l| unwrap_element(l.trim(), "pageTitle"));
    if title.is_some() {
        lines.next();
    }
    if !lines.peek().is_some_and(|l| l.trim() == "<content>") {
        if let Some(title) = title {
            if lines.next().is_some_and(|l| l.trim() == "</page>")
                && lines.all(|l| l.trim().is_empty() || l.starts_with("Next page: blocks get "))
            {
                return title.to_owned();
            }
        }
        return input.into();
    }
    let mut output = Vec::new();
    let mut indented_annotations = Vec::new();
    if !document {
        if let Some(title) = title {
            output.extend([title.to_owned(), String::new()]);
        }
    }
    let mut indents = Vec::new();
    let mut fence = None;
    let mut html_end: Option<&str> = None;
    let mut collection = 0usize;
    let protected = multiline_code_lines(input.lines());
    let first = 1 + usize::from(title.is_some());
    let mut rows = lines.enumerate();
    while let Some((index, raw)) = rows.next() {
        let spaces = raw.len() - raw.trim_start_matches(' ').len();
        let line = &raw[spaces.min(indents.last().copied().unwrap_or(0))..];
        let trim = line.trim();
        let lead = line.trim_start_matches(' ');
        let marker = lead.as_bytes().first().copied().unwrap_or(0);
        let count = lead.bytes().take_while(|b| *b == marker).count();
        if let Some((ch, n)) = fence {
            if ch == marker && count >= n && lead[count..].trim().is_empty() {
                fence = None;
            }
            output.push(line.to_owned());
            continue;
        }
        if matches!(marker, 96 | b'~') && count >= 3 {
            fence = Some((marker, count));
            output.push(line.to_owned());
            continue;
        }
        if protected.contains(&(first + index)) {
            output.push(line.to_owned());
            continue;
        }
        if let Some(end) = html_end {
            if trim.contains(end) {
                html_end = None;
            }
            output.push(line.to_owned());
            continue;
        }
        if let Some((_, end)) = [
            ("<pre", "</pre>"),
            ("<script", "</script>"),
            ("<style", "</style>"),
            ("<table", "</table>"),
            ("<svg", "</svg>"),
            ("<figure", "</figure>"),
            ("<details", "</details>"),
            ("<!--", "-->"),
        ]
        .into_iter()
        .find(|(open, _)| trim.starts_with(open))
        {
            if !trim.contains(end) {
                html_end = Some(end);
            }
            output.push(line.to_owned());
            continue;
        }
        if collection == 0 && line.starts_with("    ") && !indents.is_empty() {
            if trim.starts_with("<callout>") || trim.starts_with("<highlight ") {
                indented_annotations.push(output.len());
            }
            output.push(line.to_owned());
            continue;
        }
        if trim == "<content>" {
            indents.push(spaces + 2);
            continue;
        }
        if trim == "</content>" {
            indents.pop();
            continue;
        }
        if page(trim) || trim == "</page>" {
            continue;
        }
        if indents.is_empty() && trim.starts_with("Next page: blocks get ") {
            continue;
        }
        if trim == "<collection>" {
            collection += 1;
            continue;
        }
        if collection > 0 {
            if trim == "</collection>" {
                collection -= 1;
                continue;
            }
            if matches!(
                trim,
                "<properties>"
                    | "</properties>"
                    | "<properties></properties>"
                    | "<collectionItem>"
                    | "</collectionItem>"
            ) {
                continue;
            }
        }
        // Some Craft table blocks prefix the header with a list marker and
        // separate it from rows by blank lines. Only repair that specific shape.
        if let Some(header) = line.strip_prefix("- |").filter(|s| s.ends_with('|')) {
            let mut next = rows.clone();
            if let Some((_, row)) = next.find(|(_, l)| !l.trim().is_empty()) {
                let row = row.trim();
                if row.starts_with('|') && row.ends_with('|') {
                    let columns = header
                        .as_bytes()
                        .iter()
                        .enumerate()
                        .filter(|(i, b)| {
                            **b == b'|' && (*i == 0 || header.as_bytes()[i - 1] != b'\\')
                        })
                        .count();
                    if columns > 0 {
                        output.push(format!("|{header}"));
                        if !separator(row) {
                            output.push(format!("| {} |", vec!["---"; columns].join(" | ")));
                        }
                        while rows
                            .clone()
                            .next()
                            .is_some_and(|(_, l)| l.trim().is_empty())
                        {
                            rows.next();
                        }
                        continue;
                    }
                }
            }
        }
        let metadata = unwrap_element(trim, "pageTitle").or_else(|| {
            collection
                .gt(&0)
                .then(|| unwrap_element(trim, "title").or_else(|| unwrap_element(trim, "property")))
                .flatten()
        });
        if let Some(inner) = metadata {
            output.push(inline_wrappers(inner));
            continue;
        }
        // Craft serializes some table blocks on one physical line. Decode
        // exclusively the row boundary when a Markdown delimiter row confirms it.
        if line.starts_with('|') && line.ends_with('|') && line.contains("|\\n|") {
            let rows = line.replace("|\\n|", "|\n|");
            if rows.lines().nth(1).is_some_and(separator) {
                output.extend(rows.lines().map(str::to_owned));
                continue;
            }
        }
        output.push(inline_wrappers(line));
    }
    let rendered = output.join("\n");
    if indented_annotations.is_empty() {
        return rendered;
    }
    // Identical indentation can mean list content or an indented code block.
    // Decide from the fully assembled Markdown, after removing transport indentation.
    let code: Vec<_> = Parser::new(&rendered)
        .into_offset_iter()
        .filter_map(|(e, r)| matches!(e, Event::Start(Tag::CodeBlock(_))).then_some(r))
        .collect();
    let mut offset = 0;
    for (i, line) in output.iter_mut().enumerate() {
        let start = offset;
        offset += line.len() + 1;
        if indented_annotations.binary_search(&i).is_ok()
            && !code
                .iter()
                .any(|r| r.contains(&(start + line.len() - line.trim_start().len())))
        {
            *line = inline_wrappers(line);
        }
    }
    output.join("\n")
}
#[cfg(test)]
mod fidelity_tests {
    use super::*;

    #[test]
    fn ordinary_text_and_structured_payloads_preserve_author_bytes() {
        let text = "x < 10 && n > 3; Vec<String>  \nC:\\new\\tmp\\test\n\n\n`<content>\\n</content>`\n<details><summary>HTML</summary></details>\n| x | y |\n| --- | --- |\n| a\\|b | C:\\tmp |\n~~~html\n<page>\n<content>\n<highlight color=\"red\">x</highlight>\n| x |\\n| --- |\n~~~";
        assert_eq!(clean_document_markdown(text), text);
        let wrapped = format!(
            "<page>\n  <pageTitle>x</pageTitle>\n  <content>\n{}\n  </content>\n</page>",
            text.lines()
                .map(|l| format!("    {l}"))
                .collect::<Vec<_>>()
                .join("\n")
        );
        assert_eq!(clean_document_markdown(&wrapped), text);
        assert_eq!(
            clean_document_markdown(&serde_json::to_string(&wrapped).unwrap()),
            text
        );
    }

    #[test]
    fn nested_titles_and_multiline_code_are_distinct() {
        let source = "<page>\n<content>\n  A ``code\n  <pageTitle>literal</pageTitle>\n  end``\n  <page id=\"p\">\n  <pageTitle>Nested</pageTitle>\n  <content>\n    body\n  </content>\n  </page>\n</content>\n</page>";
        assert_eq!(
            clean_document_markdown(source),
            "A ``code\n<pageTitle>literal</pageTitle>\nend``\nNested\nbody"
        );
    }

    #[test]
    fn page_opener_trailing_spaces_and_code_indentation_are_preserved_correctly() {
        let page = "<page>  \n<pageTitle>Title</pageTitle>\n<content>\n  Body\n</content>\n</page>";
        assert_eq!(clean_document_markdown(page), "Body");
        let mixed = format!("Intro\n\n{page}");
        assert_eq!(clean_document_markdown(&mixed), "Intro\n\nTitle\n\nBody");
        let code = page
            .lines()
            .map(|line| format!("    {line}"))
            .collect::<Vec<_>>()
            .join("\n");
        assert_eq!(clean_document_markdown(&code), code);
    }
    #[test]
    fn mixed_pages_only_unwrap_confirmed_craft_markup() {
        let input = "Plain <em>body</em>\n\n<page id=\"abc\" textStyle=\"card\">\n<pageTitle>Nested</pageTitle>\n<content>\n  before <callout>**x**</callout> after <caption>y</caption> and `<caption>z</caption>`\n</content>\n</page>\nend.";
        assert_eq!(clean_document_markdown(input),"Plain <em>body</em>\n\nNested\n\nbefore **x** after y and `<caption>z</caption>`\nend.");
    }
    #[test]
    fn only_markdown_links_supply_editable_destinations() {
        let source = "u <u> `[a](u)`\n\n~~~\n[a](u)\n~~~\n\n[u](u \"title\") ![u](<u>)";
        let links = inline_links(source);
        assert_eq!(links.len(), 2);
        assert!(links.iter().all(|l| &source[l.destination.clone()] == "u"));
        assert_eq!(&source[links[0].range.clone()], "[u](u \"title\")");
    }
}
