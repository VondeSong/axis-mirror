use super::*;
use std::collections::HashMap;

#[derive(Deserialize, Serialize)]
pub(crate) struct Card {
    key: String,
    text: bool,
    title: bool,
    cover: Option<String>,
}

// Match the reader's String.trim().split(/\r?\n/). The view applies its
// existing 160 UTF-16 code-unit limit after receiving this bounded prefix.
fn title(text: &str) -> String {
    let text = text.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}');
    let first = text
        .split_once('\n')
        .map_or(text, |(line, _)| line.strip_suffix('\r').unwrap_or(line));
    first.chars().take(160).collect()
}

pub(super) fn cards(
    c: &Connection,
    version: &view_revision::Version,
    cards: &[Card],
) -> Result<Option<HashMap<String, Value>>, String> {
    if cards.len() > 60 {
        return Err("图库请求超出当前页".into());
    }
    let _snapshot = c.unchecked_transaction().map_err(|e| e.to_string())?;
    if &view_revision::version(c)? != version {
        return Ok(None);
    }
    let mut result = HashMap::new();
    let texts: Vec<_> = cards
        .iter()
        .filter(|card| card.text || card.title)
        .collect();
    if !texts.is_empty() {
        let selected = serde_json::to_string(&texts).map_err(|e| e.to_string())?;
        let mut s=c.prepare("SELECT i.item_key,json_extract(i.post_json,'$.text'),json_extract(card.value,'$.text')
            FROM json_each(?1) card JOIN collection_x_items i ON i.item_key=json_extract(card.value,'$.key')").map_err(|e|e.to_string())?;
        let rows = s
            .query_map([selected], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, bool>(2)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        for row in rows {
            let (key, text, include_text) = row.map_err(|e| e.to_string())?;
            let value = if include_text {
                json!({"text":text})
            } else {
                json!({"title":title(&text)})
            };
            result.insert(key, value);
        }
    }
    let covers: Vec<_> = cards
        .iter()
        .filter_map(|card| {
            card.cover
                .as_ref()
                .map(|url| (card.key.clone(), url.clone()))
        })
        .collect();
    if !covers.is_empty() {
        let namespace = crate::reading_sync::object_store::namespace(c).unwrap_or_default();
        // A temporary cover error leaves the field absent so the view can retry
        // it without reloading text or treating it as an unavailable thumbnail.
        if let Ok(ready) = crate::reading_sync::media::ready_gallery_covers(c, &covers, &namespace)
        {
            for (key, url) in covers {
                let available = ready.get(&key) == Some(&url);
                result.entry(key).or_insert_with(|| json!({}))["cover"] = json!(available);
            }
        }
    }
    Ok(Some(result))
}

#[tauri::command]
pub(crate) async fn reading_gallery_cards(
    app: AppHandle,
    version: view_revision::Version,
    cards: Vec<Card>,
) -> Result<Option<HashMap<String, Value>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let c = open_database(&database_path(&app)?)?;
        self::cards(&c, &version, &cards)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retrieves_only_requested_text_at_the_expected_version() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE collection_x_items(item_key TEXT PRIMARY KEY,post_json TEXT NOT NULL);
            CREATE TABLE reading_view_revision(id INTEGER PRIMARY KEY,epoch TEXT,rows INTEGER,properties INTEGER,property_key TEXT,property_since INTEGER,auxiliary INTEGER);
            INSERT INTO reading_view_revision VALUES(1,'probe',0,0,'',0,0);").unwrap();
        let original = format!(
            "  {}\u{3000}\u{feff}题名  \r\n正文{}",
            "\n".repeat(501),
            "回".repeat(3600)
        );
        c.execute(
            "INSERT INTO collection_x_items VALUES('text',?1)",
            [json!({"text":original,"thread":[{"text":"仅详情"}]}).to_string()],
        )
        .unwrap();
        let stamp = view_revision::version(&c).unwrap();
        let request = |text, title| Card {
            key: "text".into(),
            text,
            title,
            cover: None,
        };
        let one = cards(&c, &stamp, &[request(false, true)]).unwrap().unwrap();
        assert_eq!(one["text"], json!({"title":"题名  "}));
        for both in [false, true] {
            let whole = cards(&c, &stamp, &[request(true, both)]).unwrap().unwrap();
            assert_eq!(whole["text"], json!({"text":original}));
        }
        c.execute("UPDATE reading_view_revision SET rows=rows+1", [])
            .unwrap();
        assert!(cards(&c, &stamp, &[request(true, true)]).unwrap().is_none());
        assert_eq!(title("\u{85}保留\u{85}"), "\u{85}保留\u{85}");
    }
}
