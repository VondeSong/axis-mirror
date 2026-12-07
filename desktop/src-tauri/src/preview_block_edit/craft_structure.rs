use super::*;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind", deny_unknown_fields)]
pub(crate) enum Change {
    Insert {
        index: usize,
        value: Text,
    },
    Delete {
        index: usize,
    },
    Move {
        start: usize,
        end: usize,
        before: usize,
    },
    Indent {
        entries: Vec<Indent>,
    },
    Update {
        index: usize,
        value: Text,
    },
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Indent {
    index: usize,
    depth: u8,
}

#[derive(serde::Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Text {
    text: String,
    block_style: String,
    depth: u8,
    #[serde(default)]
    checked: bool,
}

fn prefix(style: &str) -> Option<&'static str> {
    match style {
        "body" | "numbered" => Some(""),
        "bullet" => Some("- "),
        "task" => Some("- [ ] "),
        "quote" => Some("> "),
        "h1" => Some("# "),
        "h2" => Some("## "),
        "h3" => Some("### "),
        _ => None,
    }
}

fn literal(text: &str) -> bool {
    text.is_empty() || super::craft_rich::literal_title(text)
}

fn native(block: &Value) -> Option<Text> {
    let o = block.as_object()?;
    if block["type"] != "text"
        || !o.keys().all(|k| {
            matches!(
                k.as_str(),
                "id" | "type"
                    | "markdown"
                    | "textStyle"
                    | "content"
                    | "decorations"
                    | "indentationLevel"
                    | "listStyle"
                    | "taskInfo"
            )
        })
        || !block["content"].is_null() && !block["content"].as_array().is_some_and(Vec::is_empty)
    {
        return None;
    }
    let decorations = &block["decorations"];
    let quote = decorations == &json!(["quote"]);
    if !quote && !decorations.is_null() && !decorations.as_array().is_some_and(Vec::is_empty) {
        return None;
    }
    let style = block.get("textStyle").map_or(Some("body"), Value::as_str)?;
    let list = block.get("listStyle").map_or(Some("none"), Value::as_str)?;
    let style = match (style, list, quote) {
        ("body", "none", true) => "quote",
        ("body", "bullet" | "numbered" | "task", false) => list,
        (_, "none", false) if matches!(style, "body" | "h1" | "h2" | "h3") => style,
        _ => return None,
    };
    let task = &block["taskInfo"];
    let checked = if style == "task" {
        if task.as_object()?.keys().any(|k| k != "state") {
            return None;
        }
        match task["state"].as_str()? {
            "done" => true,
            "todo" => false,
            _ => return None,
        }
    } else if task.is_null() {
        false
    } else {
        return None;
    };
    let raw = block["markdown"].as_str()?;
    let text = match style {
        "numbered" => raw
            .split_once(". ")
            .filter(|(n, _)| !n.is_empty() && n.bytes().all(|c| c.is_ascii_digit()))
            .map_or(raw, |(_, text)| text),
        "task" if checked => raw
            .strip_prefix("- [x] ")
            .or_else(|| raw.strip_prefix("- [X] "))
            .unwrap_or(raw),
        _ => raw.strip_prefix(prefix(style)?).unwrap_or(raw),
    };
    let depth = block
        .get("indentationLevel")
        .map_or(Some(0), Value::as_u64)?;
    (depth <= 3 && literal(text)).then(|| Text {
        text: text.into(),
        block_style: style.into(),
        depth: depth as u8,
        checked,
    })
}

fn editable_family(base: &[Value], index: usize) -> Option<Text> {
    let block = base.get(index)?;
    let text = native(block)?;
    let protected_child = base[index + 1..]
        .iter()
        .take_while(|child| depth(child) > depth(block))
        .any(|child| native(child).is_none());
    (!protected_child).then_some(text)
}

pub(super) fn visible_rows(base: &[Value], structural: bool) -> Value {
    let mut rows = json!(super::rows(base));
    if structural {
        for i in 0..base.len() {
            if let Some(text) = editable_family(base, i) {
                let row = &mut rows[i];
                row["text"] = json!(text.text);
                row["blockStyle"] = json!(text.block_style);
                row["depth"] = json!(text.depth);
                if text.block_style == "task" {
                    row["checked"] = json!(text.checked);
                }
                row.as_object_mut().unwrap().remove("editKind");
                row.as_object_mut().unwrap().remove("rich");
            }
        }
    }
    rows
}

fn depth(block: &Value) -> u64 {
    block["indentationLevel"].as_u64().unwrap_or(0)
}

fn validate(base: &[Value], index: usize, inserting: bool, value: &Text) -> Result<(), String> {
    if index == 0
        || index > base.len()
        || !literal(&value.text)
        || prefix(&value.block_style).is_none()
        || value.checked && value.block_style != "task"
        || value.depth > 3
    {
        return Err("无法应用跨结构修改：Craft 文本或样式无效".into());
    }
    let previous = base.get(index - 1);
    if value.depth > 0
        && !previous.is_some_and(|b| native(b).is_some() && value.depth as u64 <= depth(b) + 1)
    {
        return Err("无法应用跨结构修改：缺少可缩进的前一段".into());
    }
    let next = base.get(index + usize::from(!inserting));
    if next.is_some_and(|b| {
        if inserting {
            u64::from(value.depth) < depth(b)
        } else {
            depth(b) > depth(&base[index]) && u64::from(value.depth) != depth(&base[index])
        }
    }) {
        return Err("无法应用跨结构修改：保留后续子段落的父级".into());
    }
    Ok(())
}

impl Text {
    fn payload(&self) -> Value {
        let style = self.block_style.as_str();
        let list = if matches!(style, "bullet" | "numbered" | "task") {
            style
        } else {
            "none"
        };
        let text_style = if matches!(style, "h1" | "h2" | "h3") {
            style
        } else {
            "body"
        };
        let mut result = json!({"type":"text","markdown":self.text,"textStyle":text_style,"listStyle":list,
           "decorations": if style=="quote" {json!(["quote"])} else {json!([])}, "indentationLevel":self.depth});
        if style == "task" {
            result["taskInfo"] = json!({"state":if self.checked {"done"} else {"todo"}});
        }
        result
    }
}

pub(super) async fn apply(
    client: &reqwest::Client,
    session: &McpSession,
    document: &str,
    page: &str,
    base: &[Value],
    change: Change,
) -> Result<Option<String>, String> {
    let command = match &change {
        Change::Move { start, end, before } => {
            if *before == 0
                || before >= start
                || start >= end
                || *end > base.len()
                || !(*before..*end).all(|i| editable_family(base, i).is_some())
                || base
                    .get(*end)
                    .is_some_and(|b| native(b).is_none() && depth(b) > 0)
            {
                return Err("无法应用跨结构修改：移动将越过受保护的块".into());
            }
            let ids = base[*start..*end]
                .iter()
                .map(|b| b["id"].as_str().unwrap())
                .collect::<Vec<_>>()
                .join(",");
            format!(
                "blocks move --ids {} --targetSiblingId {} --position before",
                craft_cli_quote(&ids),
                craft_cli_quote(base[*before]["id"].as_str().unwrap())
            )
        }
        Change::Indent { entries } => {
            if entries.is_empty() {
                return Err("无法应用跨结构修改：缩进无变化".into());
            }
            let mut depths: Vec<_> = base.iter().map(depth).collect();
            let mut seen = HashSet::new();
            let mut update = Vec::new();
            for entry in entries {
                let block = base
                    .get(entry.index)
                    .filter(|_| editable_family(base, entry.index).is_some())
                    .ok_or("无法应用跨结构修改：只能缩进可编辑块")?;
                if !seen.insert(entry.index) || entry.depth > 3 {
                    return Err("无法应用跨结构修改：缩进无效".into());
                }
                depths[entry.index] = u64::from(entry.depth);
                update.push(json!({"id":block["id"],"indentationLevel":entry.depth}));
            }
            for (i, b) in base.iter().enumerate().skip(1) {
                if seen.contains(&i)
                    && depths[i] > 0
                    && (native(&base[i - 1]).is_none() || depths[i] > depths[i - 1] + 1)
                {
                    return Err("无法应用跨结构修改：缩进层级缺少父段落".into());
                }
                if native(b).is_none() && depths[i] > 0 {
                    let old_parent = (0..i).rev().find(|j| depth(&base[*j]) < depth(b));
                    let new_parent = (0..i).rev().find(|j| depths[*j] < depths[i]);
                    if old_parent != new_parent {
                        return Err("无法应用跨结构修改：受保护的段落需要保留父级".into());
                    }
                }
            }
            format!(
                "blocks update --json {}",
                craft_cli_quote(&json!(update).to_string())
            )
        }
        Change::Insert { index, value } => {
            validate(base, *index, true, value)?;
            let position = if let Some(sibling) = base.get(*index) {
                format!(
                    "--siblingId {} --position before",
                    craft_cli_quote(sibling["id"].as_str().ok_or("来源身份无效")?)
                )
            } else {
                format!("--id {} --position end", craft_cli_quote(page))
            };
            format!(
                "blocks add {position} --json {}",
                craft_cli_quote(&json!([value.payload()]).to_string())
            )
        }
        Change::Update { index, value } => {
            let source = base
                .get(*index)
                .filter(|_| editable_family(base, *index).is_some())
                .ok_or("无法应用跨结构修改：段落带有受保护的内容")?;
            validate(base, *index, false, value)?;
            let mut payload = value.payload();
            payload.as_object_mut().unwrap().remove("type");
            payload["id"] = source["id"].clone();
            format!(
                "blocks update --json {}",
                craft_cli_quote(&payload.to_string())
            )
        }
        Change::Delete { index } => {
            let source = base
                .get(*index)
                .filter(|b| native(b).is_some())
                .ok_or("无法应用跨结构修改：只能删除普通文本块")?;
            if base
                .get(index + 1)
                .is_some_and(|next| depth(next) > depth(source))
            {
                return Err("无法应用跨结构修改：段落包含子段落".into());
            }
            format!(
                "blocks delete --id {}",
                craft_cli_quote(source["id"].as_str().ok_or("来源身份无效")?)
            )
        }
    };
    let result = call_craft_tool_raw(
        client,
        session,
        "craft_write",
        json!({"command":command}),
        81300,
    )
    .await?;
    if result["isError"] == true {
        return Err(format!(
            "冲突：Craft 未确认结构写入 {}",
            tool_result_text(&result)
        ));
    }
    let observed = read(client, session, document, page, true).await?;
    let mut expected = base.to_vec();
    let mut created = None;
    match change {
        Change::Move { start, end, before } => {
            expected[before..end].rotate_right(end - start);
        }
        Change::Indent { entries } => {
            for entry in entries {
                let block = observed.get(entry.index).ok_or("冲突：缩进后段落已变化")?;
                let mut old = expected[entry.index].clone();
                if depth(block) != u64::from(entry.depth) {
                    return Err("冲突：缩进未获来源确认".into());
                }
                if let Some(level) = block.get("indentationLevel") {
                    old["indentationLevel"] = level.clone();
                } else {
                    old.as_object_mut().unwrap().remove("indentationLevel");
                }
                expected[entry.index] = old;
            }
        }
        Change::Insert { index, value } => {
            let id = find_created_craft_id(&tool_result_json(&result))
                .ok_or("冲突：新增块缺少来源回执")?;
            let block = observed
                .get(index)
                .filter(|b| {
                    b["id"] == id
                        && native(b).as_ref() == Some(&value)
                        && !base.iter().any(|old| old["id"] == id)
                })
                .ok_or("冲突：新增段落的身份、位置或样式已变化")?;
            expected.insert(index, block.clone());
            created = Some(id);
        }
        Change::Update { index, value } => {
            let block = observed
                .get(index)
                .filter(|b| b["id"] == base[index]["id"] && native(b).as_ref() == Some(&value))
                .ok_or("冲突：段落文字或样式写回后已变化")?;
            expected[index] = block.clone();
        }
        Change::Delete { index } => {
            expected.remove(index);
        }
    }
    if observed != expected {
        return Err("冲突：Craft 写回期间其他段落已变化".into());
    }
    Ok(created)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_plain_styles_roundtrip_without_losing_task_state_or_labels() {
        for style in [
            "body", "h1", "h2", "h3", "quote", "numbered", "bullet", "task",
        ] {
            for checked in [false, true] {
                if checked && style != "task" {
                    continue;
                }
                let value = Text {
                    text: "正文".into(),
                    block_style: style.into(),
                    depth: 2,
                    checked,
                };
                let json = value.payload();
                assert_eq!(native(&json), Some(value));
            }
        }
        assert_eq!(
            native(&json!({"type":"text","textStyle":"h2","markdown":"## 标题"}))
                .unwrap()
                .text,
            "标题"
        );
        assert_eq!(
            native(&json!({"type":"text","textStyle":"h2","markdown":"标题"}))
                .unwrap()
                .text,
            "标题"
        );
        assert_eq!(
            native(&json!({"type":"text","listStyle":"numbered","markdown":"10. 列表项"}))
                .unwrap()
                .text,
            "列表项"
        );
        let mut task = json!({"type":"text","listStyle":"task","markdown":"- [x] 完成","taskInfo":{"state":"done"}});
        assert!(native(&task).unwrap().checked);
        task["taskInfo"]["scheduleDate"] = json!("2026-12-01");
        assert!(native(&task).is_none());
        for extra in [
            json!({"content":[{"type":"text"}]}),
            json!({"color":"#000000"}),
            json!({"decorations":["callout"]}),
        ] {
            let mut block = json!({"type":"text","markdown":"保留"});
            block
                .as_object_mut()
                .unwrap()
                .extend(extra.as_object().unwrap().clone());
            assert!(native(&block).is_none());
        }
    }

    #[test]
    fn empty_page_accepts_one_body_and_validates_supported_native_depth() {
        let title = json!({"id":"page","type":"page","__axisPageTitle":true});
        let empty = Text {
            text: String::new(),
            block_style: "body".into(),
            depth: 0,
            checked: false,
        };
        assert!(validate(std::slice::from_ref(&title), 1, true, &empty).is_ok());
        assert!(validate(std::slice::from_ref(&title), 0, true, &empty).is_err());
        let parent = json!({"type":"text","markdown":"parent"});
        let child = json!({"type":"text","markdown":"child","indentationLevel":1});
        let siblings = [title, parent, child.clone(), child];
        assert!(validate(
            &siblings,
            3,
            true,
            &Text {
                depth: 1,
                text: "split".into(),
                block_style: "body".into(),
                checked: false
            }
        )
        .is_ok());
        assert!(validate(&siblings, 3, true, &empty).is_err());
        let bad = Text {
            text: "**format**".into(),
            ..empty
        };
        assert!(validate(&[json!({"type":"page"})], 1, true, &bad).is_err());
    }
}
