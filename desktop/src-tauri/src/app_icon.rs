//! Built-in axis application icon variants (default: iris / 蓝紫磨砂).
use rusqlite::{params, Connection};
#[cfg(desktop)]
use tauri::Manager;

const KEY: &str = "app_icon";
pub(super) const DEFAULT_ID: &str = "iris";
pub(super) const VALID_IDS: [&str; 7] = [
    "iris", "cobalt", "apricot", "celadon", "orange", "molan", "zhuqi",
];

pub(super) fn normalize(raw: Option<&str>) -> &'static str {
    match raw.map(str::trim) {
        Some("iris") => "iris",
        Some("cobalt") => "cobalt",
        Some("apricot") => "apricot",
        Some("celadon") => "celadon",
        Some("orange") => "orange",
        Some("molan") => "molan",
        Some("zhuqi") => "zhuqi",
        _ => DEFAULT_ID,
    }
}

pub(super) fn read(connection: &Connection) -> String {
    let raw = connection
        .query_row("SELECT value FROM metadata WHERE key=?1", [KEY], |row| {
            row.get::<_, String>(0)
        })
        .ok();
    normalize(raw.as_deref()).to_string()
}

pub(super) fn save(connection: &Connection, icon_id: Option<&str>) -> Result<String, String> {
    let Some(icon_id) = icon_id else {
        return Ok(read(connection));
    };
    let trimmed = icon_id.trim();
    if !VALID_IDS.contains(&trimmed) {
        return Err("应用图标样式无效".into());
    }
    connection
        .execute(
            "INSERT INTO metadata(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![KEY, trimmed],
        )
        .map_err(|error| format!("无法保存应用图标设置：{error}"))?;
    Ok(trimmed.to_string())
}

#[cfg(desktop)]
pub(super) fn image_for(icon_id: &str) -> tauri::image::Image<'static> {
    match normalize(Some(icon_id)) {
        "cobalt" => tauri::include_image!("icons/variants/cobalt.png"),
        "apricot" => tauri::include_image!("icons/variants/apricot.png"),
        "celadon" => tauri::include_image!("icons/variants/celadon.png"),
        "orange" => tauri::include_image!("icons/variants/orange.png"),
        "molan" => tauri::include_image!("icons/variants/molan.png"),
        "zhuqi" => tauri::include_image!("icons/variants/zhuqi.png"),
        _ => tauri::include_image!("icons/variants/iris.png"),
    }
}

#[cfg(desktop)]
pub(super) fn apply(app: &tauri::AppHandle, icon_id: &str) {
    let icon = image_for(icon_id);
    for window in app.webview_windows().values() {
        let _ = window.set_icon(icon.clone());
    }
    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_icon(Some(icon));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_icon_defaults_to_iris_and_persists_all_seven_variants() {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute("CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT)", [])
            .unwrap();
        assert_eq!(read(&connection), "iris");
        for id in VALID_IDS {
            assert_eq!(save(&connection, Some(id)).unwrap(), id);
            assert_eq!(read(&connection), id);
        }
        assert_eq!(save(&connection, None).unwrap(), "zhuqi");
        assert_eq!(read(&connection), "zhuqi");
        assert!(save(&connection, Some("invalid")).is_err());
        assert_eq!(read(&connection), "zhuqi");
    }
}
