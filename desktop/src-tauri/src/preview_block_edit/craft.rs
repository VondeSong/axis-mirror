#[path = "craft_structure.rs"]
mod structure;
use super::{
    craft_rich::{self, EditKind},
    plain, Block,
};
use crate::*;

fn target(
    c: &Connection,
    library: &str,
    document: &str,
    page: &str,
) -> Result<PendingDocumentFetch, String> {
    if !valid_craft_block_id(page) || !valid_craft_block_id(document) {
        return Err("页面身份无效".into());
    }
    c.query_row("SELECT d.title,d.path,d.folder_id,d.modified_at FROM documents d JOIN libraries l ON l.id=d.space_id WHERE l.enabled=1 AND d.provider='craft' AND l.provider='craft' AND d.space_id=? AND d.id=? AND (d.id=? COLLATE NOCASE OR EXISTS(SELECT 1 FROM content_items i WHERE i.space_id=d.space_id AND i.document_id=d.id AND i.page_id=? COLLATE NOCASE AND i.content_type='craft_subpage'))",params![library,document,page,page],|r|Ok(PendingDocumentFetch{request_id:81000,id:document.into(),title:r.get(0)?,path:r.get(1)?,folder_id:r.get(2)?,modified_at:r.get(3)?,unchanged_hash:None})).map_err(|_|"所选 Craft 页面已不可用".into())
}

async fn read(
    client: &reqwest::Client,
    session: &McpSession,
    document: &str,
    page: &str,
    include_page_title: bool,
) -> Result<Vec<Value>, String> {
    let response = call_craft_read_raw(
        client,
        session,
        &format!(
            "blocks get --id {} --depth -1 --format json",
            craft_cli_quote(document)
        ),
        80000,
    )
    .await?;
    let value = tool_result_json(&response);
    if response["isError"] == true
        || [&response, &value]
            .iter()
            .any(|v| response_claims_more_pages(v) || next_page_cursor_from_value(v).is_some())
    {
        return Err("Craft 页面未完整读取".into());
    }
    let root = value.get("data").unwrap_or(&value);
    let root = root.get("block").unwrap_or(root);
    let root = match root.as_array() {
        Some(a) if a.len() == 1 => &a[0],
        Some(_) => return Err("页面不唯一".into()),
        None => root,
    };
    if !root["id"]
        .as_str()
        .is_some_and(|v| v.eq_ignore_ascii_case(document))
        || root["type"] != "page"
    {
        return Err("未识别的 Craft 页面".into());
    }
    let mut stack = vec![root];
    let mut found = None;
    while let Some(item) = stack.pop() {
        if item["id"]
            .as_str()
            .is_some_and(|v| v.eq_ignore_ascii_case(page))
        {
            if item["type"] != "page" || found.replace(item).is_some() {
                return Err("无法核对子页面身份".into());
            }
        }
        if let Some(children) = item["content"].as_array() {
            stack.extend(children);
        }
    }
    let page_block = found.ok_or("在来源文档中找不到此页面")?;
    let mut children = page_block["content"]
        .as_array()
        .ok_or("未读取到同级块")?
        .clone();
    let mut seen = HashSet::new();
    for row in &children {
        if !row["id"]
            .as_str()
            .is_some_and(|id| valid_craft_block_id(id) && seen.insert(id))
        {
            return Err("块身份重复或缺失".into());
        }
    }
    if include_page_title {
        let mut title: serde_json::Map<_, _> = page_block
            .as_object()
            .ok_or("页面身份无效")?
            .iter()
            .filter(|(field, _)| field.as_str() != "content")
            .map(|(field, value)| (field.clone(), value.clone()))
            .collect();
        title.insert("__axisPageTitle".into(), json!(true));
        if seen.contains(page_block["id"].as_str().ok_or("页面身份无效")?) {
            return Err("页面与子块身份重复".into());
        }
        children.insert(0, Value::Object(title));
    }
    Ok(children)
}
fn rows(children: &[Value]) -> Vec<Block> {
    let mut group = 0;
    let mut move_group = 0;
    children
        .iter()
        .enumerate()
        .map(|(id, r)| {
            let text = r["title"]
                .as_str()
                .filter(|_| r["type"] == "page")
                .or(r["markdown"].as_str())
                .unwrap_or_else(|| r["type"].as_str().unwrap_or("只读块"));
            let text_block = r["type"] == "text"
                && r["markdown"].is_string()
                && (r["decorations"].is_null()
                    || r["decorations"].as_array().is_some_and(Vec::is_empty))
                && (r["indentationLevel"].is_null() || r["indentationLevel"].as_u64() == Some(0))
                && children.get(id + 1).is_none_or(|next| {
                    next["indentationLevel"].is_null()
                        || next["indentationLevel"].as_u64() == Some(0)
                })
                && r.as_object().is_some_and(|o| {
                    o.keys().all(|k| {
                        matches!(
                            k.as_str(),
                            "id" | "type"
                                | "markdown"
                                | "textStyle"
                                | "content"
                                | "decorations"
                                | "indentationLevel"
                        )
                    })
                })
                && (r["content"].is_null() || r["content"].as_array().is_some_and(Vec::is_empty));
            let writable = text_block
                && matches!(r["textStyle"].as_str(), None | Some("body"))
                && craft_plain(text);
            let rich = (text_block
                && !writable
                && matches!(
                    r["textStyle"].as_str(),
                    None | Some(
                        "body"
                            | "h1"
                            | "h2"
                            | "h3"
                            | "h4"
                            | "title"
                            | "subtitle"
                            | "heading"
                            | "strong"
                    )
                ))
            .then(|| craft_rich::parse(text))
            .flatten();
            let edit_kind = if rich.is_some() {
                Some(EditKind::Rich)
            } else if r["type"] == "page"
                && (r["title"].is_string() || r["markdown"].is_string())
                && r["markdown"].as_str().is_none_or(|md| md == text)
                && craft_rich::literal_title(text)
            {
                Some(EditKind::PageTitle)
            } else {
                None
            };
            let allowed = if writable {
                Some(group)
            } else {
                group += 1;
                None
            };
            // Reorder native siblings by ID. Labels, formatted text, dividers and
            // page subtrees travel intact; an indented run stays with its anchor.
            let top_level = |item: &Value| {
                item["indentationLevel"].is_null() || item["indentationLevel"].as_u64() == Some(0)
            };
            let movable = r["__axisPageTitle"] != true
                && matches!(r["type"].as_str(), Some("text" | "page" | "line"))
                && top_level(r)
                && children.get(id + 1).is_none_or(top_level);
            let movement = if movable {
                Some(move_group)
            } else {
                move_group += 1;
                None
            };
            Block {
                id,
                text: text.into(),
                group: allowed,
                move_group: movement,
                soft_break_before: None,
                edit_kind,
                rich,
            }
        })
        .collect()
}
fn craft_plain(s: &str) -> bool {
    plain(s) && super::ranges(s) == [0..s.len()]
}
fn validate_proposal(original: &[Block], proposal: &[Block]) -> Result<(), String> {
    if original.len() != proposal.len() {
        return Err("基线无效".into());
    }
    let mut used = HashSet::new();
    for (slot, wanted) in original.iter().zip(proposal) {
        let old = original.get(wanted.id).ok_or("段落身份无效")?;
        if !used.insert(wanted.id)
            || old.group != wanted.group
            || (old.id != slot.id
                && (old.move_group.is_none() || old.move_group != slot.move_group))
            || (old.text != wanted.text && !permitted_edit(old, wanted))
        {
            return Err("无法应用跨结构修改".into());
        }
    }
    Ok(())
}
fn permitted_edit(old: &Block, wanted: &Block) -> bool {
    if old.edit_kind != wanted.edit_kind {
        return false;
    }
    match old.edit_kind {
        None => old.group.is_some() && craft_plain(&wanted.text),
        Some(EditKind::PageTitle) => craft_rich::literal_title(&wanted.text),
        Some(EditKind::Rich) => old
            .rich
            .as_ref()
            .zip(craft_rich::parse(&wanted.text).as_ref())
            .is_some_and(|(before, after)| craft_rich::same_shape(before, after)),
    }
}

// Craft accepts "markdown" as the partial update for both text and page titles.
// Compare the complete native block, including its descendant tree, on readback.
fn with_text(original: &Value, text: &str) -> Value {
    let mut expected = original.clone();
    if original["type"] == "page" && original["title"].is_string() {
        expected["title"] = json!(text);
    }
    if original["markdown"].is_string() {
        expected["markdown"] = json!(text);
    }
    expected
}

fn text_update(live: &Value, text: &str) -> Value {
    let mut update = json!({"id":live["id"], "markdown":text});
    // Craft reparses markdown on update. Explicit source properties take
    // precedence over parsed defaults; page/card style is preserved natively.
    for field in ["textStyle", "listStyle", "indentationLevel", "decorations"] {
        if field == "textStyle" && live["type"] == "page" {
            continue;
        }
        if let Some(value) = live.get(field).filter(|v| !v.is_null()) {
            update[field] = value.clone();
        }
    }
    if let Some(state) = live["taskInfo"].get("state") {
        update["taskInfo"] = json!({"state":state});
    }
    update
}
fn digest(value: &impl serde::Serialize) -> Result<String, String> {
    Ok(obsidian_edit::hash(
        &serde_json::to_vec(value).map_err(|e| e.to_string())?,
    ))
}
#[tauri::command]
pub(crate) async fn load_craft_preview_blocks(
    app: AppHandle,
    state: State<'_, AppState>,
    library_id: String,
    document_id: String,
    page_id: String,
    refresh_cache: Option<bool>,
    known_version: Option<String>,
    include_page_title: Option<bool>,
    layout_version: Option<u8>,
) -> Result<Value, String> {
    let path = database_path(&app)?;
    let mut candidate = target(&open_database(&path)?, &library_id, &document_id, &page_id)?;
    let include = include_page_title == Some(true);
    let mut session = match session_for_space(&state, &library_id) {
        Ok(session) => session,
        Err(_) => {
            refresh_craft_session(&library_id, &state).await?;
            session_for_space(&state, &library_id)?
        }
    };
    let client = reqwest::Client::new();
    let base = match read(&client, &session, &document_id, &page_id, include).await {
        Err(e) if is_remote_authentication_error(&e) => {
            refresh_craft_session(&library_id, &state).await?;
            session = session_for_space(&state, &library_id)?;
            read(&client, &session, &document_id, &page_id, include).await?
        }
        other => other?,
    };
    let version = digest(&base)?;
    let mut index_warning = None;
    let mut cache_updated = false;
    let root_title = (include && page_id.eq_ignore_ascii_case(&document_id))
        .then(|| base[0]["title"].as_str().or(base[0]["markdown"].as_str()))
        .flatten();
    let stale_title = root_title.is_some_and(|title| title != candidate.title);
    if refresh_cache == Some(true) && (known_version.as_ref() != Some(&version) || stale_title) {
        let refresh = async {
            if let Some(title) = root_title {
                candidate.title = title.to_owned();
            }
            let blobs = blob_store_for(&app, &state)?;
            if let CraftFetchedDocument::Content(content) =
                fetch_craft_document(&client, &session, library_id.clone(), candidate, true).await?
            {
                tokio::task::spawn_blocking(move || {
                    persist_document_batch(&path, &blobs, vec![content])
                })
                .await
                .map_err(|e| e.to_string())??;
            } else {
                return Err("未取得完整 Craft 缓存".to_string());
            }
            cache_updated = true;
            super::flush_preview_index(&app, &state, &library_id, &document_id).await
        }
        .await;
        index_warning = refresh.err();
    }
    Ok(
        json!({"identity":page_id,"layoutVersion":if include && layout_version == Some(3) {3} else if include {2} else {1},"version":version,"rows":structure::visible_rows(&base, include && layout_version == Some(3)),"base":base,"cacheUpdated":cache_updated,"indexWarning":index_warning,"indexFlushed":refresh_cache == Some(true) && index_warning.is_none()}),
    )
}
// Craft exposes no atomic version/parent precondition for block updates or moves.
#[tauri::command]
pub(crate) async fn commit_craft_preview_blocks(
    app: AppHandle,
    state: State<'_, AppState>,
    library_id: String,
    document_id: String,
    page_id: String,
    version: String,
    base: Vec<Value>,
    mut proposal: Vec<Block>,
    structure_change: Option<structure::Change>,
    layout_version: Option<u8>,
) -> Result<Option<String>, String> {
    target(
        &open_database(&database_path(&app)?)?,
        &library_id,
        &document_id,
        &page_id,
    )?;
    if digest(&base)? != version {
        return Err("基线无效".into());
    }
    let include = base
        .first()
        .is_some_and(|row| row["__axisPageTitle"] == true);
    if include
        && !base[0]["id"]
            .as_str()
            .is_some_and(|id| id.eq_ignore_ascii_case(&page_id))
    {
        return Err("页面标题身份无效".into());
    }
    let original = rows(&base);
    if structure_change.is_none() {
        if layout_version == Some(3) {
            let presented = structure::visible_rows(&base, true);
            for row in &mut proposal {
                if let Some(original) = original.get(row.id) {
                    let shown = &presented[row.id];
                    if shown["blockStyle"].is_string() && shown["text"] == row.text {
                        row.text = original.text.clone();
                        row.edit_kind = original.edit_kind;
                    }
                }
            }
        }
        validate_proposal(&original, &proposal)?;
    }
    let mut session = match session_for_space(&state, &library_id) {
        Ok(session) => session,
        Err(_) => {
            refresh_craft_session(&library_id, &state).await?;
            session_for_space(&state, &library_id)?
        }
    };
    let client = reqwest::Client::new();
    let mut live = match read(&client, &session, &document_id, &page_id, include).await {
        Err(e) if is_remote_authentication_error(&e) => {
            refresh_craft_session(&library_id, &state).await?;
            session = session_for_space(&state, &library_id)?;
            read(&client, &session, &document_id, &page_id, include).await?
        }
        result => result?,
    };
    if let Some(change) = structure_change {
        if live != base || !include {
            return Err("冲突：Craft 来源结构或基线已变化".into());
        }
        return structure::apply(&client, &session, &document_id, &page_id, &live, change).await;
    }
    let mut conflicts = Vec::new();
    for wanted in &proposal {
        let old = &original[wanted.id];
        if wanted.text == old.text {
            continue;
        }
        let id = &base[wanted.id]["id"];
        let Some(i) = live.iter().position(|r| &r["id"] == id) else {
            conflicts.push(id);
            continue;
        };
        let expected = with_text(&base[wanted.id], &wanted.text);
        if live[i] == expected {
            continue;
        }
        if live[i] != base[wanted.id] || !permitted_edit(&rows(&live)[i], wanted) {
            conflicts.push(id);
            continue;
        }
        let command = format!(
            "blocks update --json {}",
            craft_cli_quote(&text_update(&live[i], &wanted.text).to_string())
        );
        let title_children = (include && i == 0).then(|| live[1..].to_owned());
        let result = call_craft_tool_raw(
            &client,
            &session,
            "craft_write",
            json!({"command":command}),
            81100,
        )
        .await;
        live = read(&client, &session, &document_id, &page_id, include).await?;
        let observed = live.iter().find(|row| &row["id"] == id);
        let changed_tree =
            title_children.is_some_and(|children| live.get(1..) != Some(children.as_slice()));
        if changed_tree
            || observed.is_some_and(|row| {
                row != &expected
                    && (row["title"].as_str() == Some(wanted.text.as_str())
                        || row["markdown"].as_str() == Some(wanted.text.as_str()))
            })
        {
            return Err("冲突：写回后 Craft 原生结构变化，草稿已保留".into());
        }
        if observed != Some(&expected) {
            result?;
            return Err("写入未获来源确认，等待重新核对".into());
        }
    }
    let ids = |items: &[Value]| {
        items
            .iter()
            .map(|r| r["id"].as_str().unwrap_or_default().to_owned())
            .collect::<Vec<_>>()
    };
    let initial = ids(&base);
    let desired: Vec<_> = proposal.iter().map(|b| initial[b.id].clone()).collect();
    if desired != initial && desired != ids(&live) {
        let mut expected = initial;
        for (i, id) in desired.iter().enumerate() {
            if expected[i] == *id {
                continue;
            }
            live = read(&client, &session, &document_id, &page_id, include).await?;
            let Some(from) = expected.iter().position(|v| v == id) else {
                return Err("冲突：移动目标已变化".into());
            };
            let checked = rows(&live);
            if ids(&live) != expected
                || checked[i].move_group.is_none()
                || checked[i].move_group != checked[from].move_group
            {
                return Err("冲突：来源顺序或同父锚点已变化".into());
            }
            let command = format!(
                "blocks move --id {} --targetSiblingId {} --position before",
                craft_cli_quote(id),
                craft_cli_quote(&expected[i])
            );
            let result = call_craft_tool_raw(
                &client,
                &session,
                "craft_write",
                json!({"command":command}),
                81200,
            )
            .await;
            expected.remove(from);
            expected.insert(i, id.clone());
            live = read(&client, &session, &document_id, &page_id, include).await?;
            if ids(&live) != expected {
                result?;
                return Err("冲突：移动结果与预期不同".into());
            }
        }
    }
    if conflicts.is_empty() {
        Ok(None)
    } else {
        Err(format!("冲突：来源段落已变化 {}", json!(conflicts)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_siblings_move_without_rewriting_structured_content() {
        let children = vec![
            json!({"type":"text","textStyle":"h1","markdown":"# <highlight>标题</highlight>"}),
            json!({"type":"page","title":"子页","content":[{"type":"text","markdown":"正文"}]}),
            json!({"type":"line","markdown":"***"}),
            json!({"type":"text","markdown":"[文档](block://id)"}),
            json!({"type":"text","markdown":"普通段"}),
            json!({"type":"text","markdown":"缩进父段"}),
            json!({"type":"text","markdown":"嵌套段","indentationLevel":1}),
            json!({"type":"attachment"}),
            json!({"type":"text","markdown":"尾段"}),
        ];
        let original = rows(&children);
        let mut proposal = rows(&children);
        proposal[0..5].rotate_left(1);
        assert!(validate_proposal(&original, &proposal).is_ok());
        let saved = proposal[0].text.clone();
        proposal[0].text = "**意外的格式变化**".into();
        assert!(validate_proposal(&original, &proposal).is_err());
        proposal[0].text = saved;
        for boundary in 5..9 {
            proposal.swap(0, boundary);
            proposal[0].move_group = Some(0);
            assert!(validate_proposal(&original, &proposal).is_err());
            proposal.swap(0, boundary);
        }
    }

    #[test]
    fn rich_updates_preserve_native_syntax_and_titles_preserve_the_subtree() {
        let md = r##"# <highlight color="gradient-purple">😀**粗体**与*斜体*</highlight> [链接](block://keep)"##;
        let page = json!({"id":"page","type":"page","textStyle":"page","markdown":"子页","content":[{"id":"child","type":"text","markdown":"正文"}]});
        let base = vec![
            json!({"type":"text","textStyle":"h1","markdown":md}),
            page.clone(),
        ];
        let original = rows(&base);
        let mut proposal = rows(&base);
        let ui = json!(&original);
        assert_eq!(ui[0]["editKind"], "rich");
        assert_eq!(ui[0]["rich"]["level"], 1);
        let runs = ui[0]["rich"]["runs"].as_array().unwrap();
        assert_eq!(
            runs[0]["end"].as_u64().unwrap() - runs[0]["start"].as_u64().unwrap(),
            2
        );
        assert_eq!(runs[1]["marks"], json!(["highlight", "bold"]));
        assert_eq!(ui[1]["editKind"], "pageTitle");
        proposal[0].text = md.replace("粗体", "粗体新字").replace("链接", "新名字");
        proposal[1].text = "工程子页".into();
        assert!(validate_proposal(&original, &proposal).is_ok());
        let expected = with_text(&page, &proposal[1].text);
        assert_eq!(page["id"], expected["id"]);
        assert_eq!(page["content"], expected["content"]);
        for invalid in [
            md.replace("purple", "blue"),
            md.replace("keep", "other"),
            md.replace("**", ""),
            md.replace("# ", "## "),
            md.replace("粗体", "<i>粗体</i>"),
        ] {
            proposal[0].text = invalid;
            assert!(validate_proposal(&original, &proposal).is_err());
        }
        proposal[0].text = md.replace("粗体", "新名字");
        proposal[0].edit_kind = None;
        assert!(validate_proposal(&original, &proposal).is_err());
    }

    #[test]
    fn selected_title_is_an_editable_fixed_row_and_child_titles_can_contain_pipes() {
        let base = vec![
            json!({"type":"page","markdown":"1 线束","__axisPageTitle":true}),
            json!({"type":"page","markdown":"多主题 | GNSS | 备选","content":[]}),
        ];
        let original = rows(&base);
        let mut proposal = rows(&base);
        let ui = json!(&original);
        assert_eq!(ui[0]["editKind"], "pageTitle");
        assert_eq!(ui[1]["editKind"], "pageTitle");
        assert!(ui[0]["moveGroup"].is_null());
        proposal[0].text = "线束目录 [2] | raw_code [".into();
        assert!(validate_proposal(&original, &proposal).is_ok());
        assert!(craft_rich::same_shape(
            &craft_rich::parse("# **目录**").unwrap(),
            &craft_rich::parse("# **目录 [2] | raw_code [**").unwrap()
        ));
        assert!(!craft_rich::literal_title("[目录](block://target)"));
        assert!(!craft_rich::literal_title("_目录_"));
        proposal.swap(0, 1);
        assert!(validate_proposal(&original, &proposal).is_err());
    }

    #[test]
    #[ignore = "requires a selected daily Craft library; source reads only"]
    fn live_root_and_subpage_blocks() {
        let database = std::env::var("HUB_PREVIEW_READONLY_DB").expect("daily database");
        let library = std::env::var("HUB_PREVIEW_CRAFT_LIBRARY").expect("selected Craft library");
        let c = Connection::open_with_flags(database, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .unwrap();
        let (document,page):(String,String)=c.query_row(
            "SELECT i.document_id,i.page_id FROM content_items i JOIN documents d ON d.space_id=i.space_id AND d.id=i.document_id WHERE i.space_id=? AND i.content_type='craft_subpage' AND i.page_id IS NOT NULL AND length(d.markdown)>0 ORDER BY length(d.markdown),i.document_id,i.page_id LIMIT 1",
            [&library],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();
        target(&c, &library, &document, &page).unwrap();
        tauri::async_runtime::block_on(async {
            let client = reqwest::Client::builder()
                .timeout(Duration::from_secs(35))
                .build()
                .unwrap();
            let mut credential = load_credential(&library).expect("existing Craft connection");
            let token = restore_credential_access_token(&client, &library, &mut credential)
                .await
                .expect("renew existing connection");
            let auth = initialize_authenticated_connection(&client, &credential.mcp_url, token)
                .await
                .expect("connect to Craft");
            assert_eq!(auth.session.space_id, library);
            for id in [&document, &page] {
                let blocks = read(&client, &auth.session, &document, id, false)
                    .await
                    .expect("read native Craft blocks");
                println!(
                    "{} native children, {} editable",
                    blocks.len(),
                    rows(&blocks).iter().filter(|r| r.group.is_some()).count()
                );
            }
        });
    }
}
