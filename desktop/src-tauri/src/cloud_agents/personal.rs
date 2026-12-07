use super::id;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::Duration,
};
use tauri::AppHandle;

mod catalog;
mod generation;
use generation::{Api, Output};

type Failure = Box<dyn std::error::Error + Send + Sync>;
type Result<T> = std::result::Result<T, Failure>;
const SECRET: &str = "hub-mobile-personal-models-v1";
static CONFIG_LOCK: Mutex<()> = Mutex::new(());
static INSTANCE: OnceLock<String> = OnceLock::new();
fn owner() -> &'static str {
    INSTANCE.get_or_init(|| format!("{:032x}", rand::random::<u128>()))
}
fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

#[derive(Clone, Default, Deserialize, Serialize)]
struct Profiles {
    active: String,
    profiles: BTreeMap<String, Profile>,
}
#[derive(Clone, Deserialize, Serialize)]
struct Profile {
    model: String,
    key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    speed: Option<ReplySpeed>,
}
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum ReplySpeed {
    #[default]
    Standard,
    Fast,
}
fn url(provider: &str) -> Result<&'static str> {
    Ok(Api::select(provider, "")?.url())
}
fn profile_view(provider: &str, p: &Profile) -> Value {
    json!({"provider":provider,"model":p.model,"speed":p.speed.unwrap_or_default(),"endpoint":Api::select(provider,&p.model).ok().map(Api::url),"binding":format!("personal-api-v1-{provider}")})
}
fn settings(app: &AppHandle, update: Option<(&str, Profile)>) -> Result<Profiles> {
    let _lock = CONFIG_LOCK.lock().map_err(|_| "配置暂时不可用")?;
    #[cfg(target_os = "android")]
    let secret_root = android_secret_root(app)?;
    #[cfg(target_os = "android")]
    let raw = crate::mobile_secrets::get(&secret_root, SECRET)?;
    #[cfg(not(target_os = "android"))]
    let raw = crate::stored_secret_get(app, SECRET)?;
    let mut saved: Profiles = match raw {
        Some(raw) => serde_json::from_str(&raw)?,
        None => Profiles::default(),
    };
    if let Some((provider, profile)) = update {
        saved.profiles.insert(provider.into(), profile);
        saved.active = provider.into();
        let serialized = serde_json::to_string(&saved)?;
        #[cfg(target_os = "android")]
        crate::mobile_secrets::set(&secret_root, SECRET, &serialized)?;
        #[cfg(not(target_os = "android"))]
        crate::stored_secret_set(app, SECRET, &serialized)?;
    }
    Ok(saved)
}

fn valid_model_id(model: &str) -> bool {
    !model.is_empty()
        && model.len() <= 160
        && model
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.:".contains(&c))
}

async fn configure(app: &AppHandle, action: &Value) -> Result<Value> {
    let provider = field(action, "provider")?;
    url(provider)?;
    let supplied = action["key"].as_str().unwrap_or("").trim();
    let key = if supplied.is_empty() {
        settings(app, None)?
            .profiles
            .remove(provider)
            .map(|profile| profile.key)
            .ok_or("请填写此提供商的 API 密钥。")?
    } else {
        supplied.to_owned()
    };
    if key.is_empty() || key.len() > 2048 || !key.bytes().all(|c| c.is_ascii_graphic()) {
        return Err("API 密钥格式无效。".into());
    }
    let models = catalog::discover(provider, &key).await?;
    if action["op"] == "models" {
        return Ok(json!(models));
    }

    let model = field(action, "model")?;
    let selected = models
        .iter()
        .find(|entry| entry.id == model)
        .ok_or("这个模型已不在当前密钥的目录中，请重新读取模型列表。")?;
    let speed = action
        .get("speed")
        .map(|value| {
            serde_json::from_value::<ReplySpeed>(value.clone()).map_err(|_| "回复速度无效。")
        })
        .transpose()?;
    if speed == Some(ReplySpeed::Fast) && !selected.fast {
        return Err("这个模型未提供快速模式。".into());
    }
    let profile = Profile {
        model: model.into(),
        key,
        speed,
    };
    let view = profile_view(provider, &profile);
    settings(app, Some((provider, profile)))?;
    Ok(view)
}

#[cfg(target_os = "android")]
fn android_secret_root(app: &AppHandle) -> Result<PathBuf> {
    use tauri::Manager;
    #[derive(Deserialize)]
    struct Storage {
        directory: PathBuf,
    }
    static ROOT: OnceLock<PathBuf> = OnceLock::new();
    if let Some(root) = ROOT.get() {
        return Ok(root.clone());
    }
    let storage: Storage = app
        .state::<crate::AndroidSourceOpener>()
        .0
        .run_mobile_plugin("personalModelStorage", json!({}))
        .map_err(|_| "无法打开 Android 本机凭据目录。")?;
    let root = storage.directory.join("personal-model-credentials");
    let _ = ROOT.set(root.clone());
    Ok(root)
}
fn field<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v[k].as_str().ok_or_else(|| format!("缺少字段 {k}").into())
}

fn open(path: &Path) -> Result<Connection> {
    let mut db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(5))?;
    db.execute_batch("PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS threads(id TEXT PRIMARY KEY, title TEXT NOT NULL, updated INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS turns(seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, thread TEXT NOT NULL REFERENCES threads(id), created INTEGER NOT NULL, model TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL, owner TEXT NOT NULL, answer TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', note TEXT, progress TEXT);
      CREATE INDEX IF NOT EXISTS turns_thread ON turns(thread,seq);")?;
    let has_progress = |db: &Connection| {
        db.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('turns') WHERE name='progress')",
            [],
            |r| r.get::<_, bool>(0),
        )
    };
    if !has_progress(&db)? {
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if !has_progress(&tx)? {
            tx.execute("ALTER TABLE turns ADD COLUMN progress TEXT", [])?;
        }
        tx.commit()?;
    }
    db.execute("UPDATE turns SET status='failed',error='应用已重启，上一次请求的结果未知。' WHERE status='running' AND substr(owner,1,32)<>?1",[owner()])?;
    Ok(db)
}
fn summary(db: &Connection, thread: &str) -> Result<Value> {
    Ok(db.query_row("SELECT id,title,updated,archived FROM threads WHERE id=?1",[thread],|r|Ok(json!({"id":r.get::<_,String>(0)?,"title":r.get::<_,String>(1)?,"updated":r.get::<_,i64>(2)?,"archived":r.get::<_,bool>(3)?})))?)
}
fn read(db: &Connection, thread: &str, before: i64) -> Result<Value> {
    let mut result = summary(db, thread)?;
    let mut stmt=db.prepare("SELECT seq,id,created,model,json_extract(payload,'$.text'),json_extract(payload,'$.material'),status,answer,error,owner,json_extract(payload,'$.personalReplySpeed'),progress FROM turns WHERE thread=?1 AND seq<?2 ORDER BY seq DESC LIMIT 31")?;
    let mut rows = stmt.query(params![thread, before])?;
    let mut turns = Vec::new();
    let mut older = false;
    while let Some(r) = rows.next()? {
        if turns.len() == 30 {
            older = true;
            break;
        }
        let tid: String = r.get(1)?;
        let mut files=db.prepare("SELECT key,json_extract(value,'$.name'),json_extract(value,'$.seconds') FROM turns,json_each(turns.payload,'$.attachments') WHERE turns.id=?1")?;
        let attachments=files.query_map([&tid],|a|Ok(json!({"id":format!("{tid}:{}",a.get::<_,i64>(0)?),"name":a.get::<_,String>(1)?,"seconds":a.get::<_,Option<f64>>(2)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let progress = r
            .get::<_, Option<String>>(11)?
            .map(|raw| serde_json::from_str::<Value>(&raw))
            .transpose()?;
        turns.push(json!({"seq":r.get::<_,i64>(0)?,"id":tid,"created":r.get::<_,i64>(2)?,"selection":{"model":r.get::<_,String>(3)?,"speed":r.get::<_,Option<String>>(10)?},"text":r.get::<_,String>(4)?,"material":r.get::<_,Option<String>>(5)?.map(|raw|serde_json::from_str::<Value>(&raw)).transpose()?,"status":r.get::<_,String>(6)?,"answer":r.get::<_,String>(7)?,"error":r.get::<_,String>(8)?,"attachments":attachments,"attempt":r.get::<_,String>(9)?,"progress":progress}));
    }
    turns.reverse();
    result["before"] = if older {
        turns[0]["seq"].clone()
    } else {
        Value::Null
    };
    result["turns"] = json!(turns);
    if let Some(raw)=db.query_row("SELECT json_extract(payload,'$.skill') FROM turns WHERE thread=?1 AND json_type(payload,'$.skill')='object' ORDER BY seq LIMIT 1",[thread],|r|r.get::<_,String>(0)).optional()?{
        let skill:Value=serde_json::from_str(&raw)?;
        result["skill"]=json!({"name":skill["name"],"version":skill["version"],"paths":skill["files"].as_object().map(|f|f.keys().collect::<Vec<_>>())});
    }
    Ok(result)
}

fn user_message(payload: &Value) -> Result<Value> {
    let mut parts = Vec::new();
    if let Some(files) = payload["skill"]["files"].as_object() {
        for (name, file) in files {
            parts.push(format!("技能文件 {name}\n{}", field(file, "text")?));
        }
    }
    if let Some(text) = payload["material"]["text"].as_str() {
        parts.push(format!(
            "参考资料《{}》\n{text}",
            payload["material"]["title"].as_str().unwrap_or("资料")
        ));
    }
    parts.push(field(payload, "text")?.into());
    let text = parts.join("\n\n");
    let mut content = vec![json!({"type":"text","text":text})];
    if let Some(files) = payload["attachments"].as_array() {
        if files.len() > 8 {
            return Err("单轮附件过多。".into());
        }
        for f in files {
            let mime = field(f, "mime")?;
            if !matches!(mime, "image/png" | "image/jpeg" | "image/webp") {
                return Err("图片类型不支持。".into());
            }
            content.push(json!({"type":"image_url","image_url":{"url":format!("data:{mime};base64,{}",field(f,"data")?)}}));
        }
    }
    Ok(json!({"role":"user","content":if content.len()==1{json!(text)}else{json!(content)}}))
}
fn messages(db: &Connection, thread: &str, new: &Value) -> Result<Vec<Value>> {
    let mut result = Vec::new();
    let mut bytes = 0;
    let mut stmt = db.prepare(
        "SELECT payload,answer FROM turns WHERE thread=?1 AND status='completed' ORDER BY seq",
    )?;
    let mut rows = stmt.query([thread])?;
    while let Some(row) = rows.next()? {
        let payload: String = row.get(0)?;
        let answer: String = row.get(1)?;
        bytes += payload.len() + answer.len();
        if bytes > 40 * 1024 * 1024 {
            return Err("会话上下文过长，请新建对话。".into());
        }
        result.push(user_message(&serde_json::from_str(&payload)?)?);
        result.push(json!({"role":"assistant","content":answer}));
    }
    result.push(user_message(new)?);
    Ok(result)
}
fn http_error(status: u16) -> String {
    let why = match status {
        401 | 403 => "请检查 API Key 及模型访问权限",
        402 => "账户余额不足",
        404 => "请检查所填模型 ID",
        429 => "额度或请求频率受限",
        400 | 422 => "请检查所选模型、速度和输入是否受当前项目支持",
        500..=599 => "提供商服务暂时不可用",
        _ => "请求失败",
    };
    format!("模型 API 返回 HTTP {status}，{why}。")
}
fn initial_progress(started_at: i64, recall: &Value) -> Value {
    let mut progress = json!({"startedAt":started_at});
    if let (Some(count), Some(elapsed)) = (recall["count"].as_u64(), recall["elapsedMs"].as_u64()) {
        progress["recall"] = json!({"count":count,"elapsedMs":elapsed});
    }
    progress
}
fn checkpoint(db: &Connection, turn: &str, attempt: &str, output: &Output, api: Api) -> Result<()> {
    let count = db.execute(
        "UPDATE turns SET progress=json_patch(progress,?3),answer=?4 WHERE id=?1 AND owner=?2 AND status='running'",
        params![turn,attempt,output.progress(api).to_string(),output.answer()],
    )?;
    if count == 0 {
        return Err("这次请求已结束。".into());
    }
    Ok(())
}

fn finish_attempt(
    db: &Connection,
    turn: &str,
    attempt: &str,
    output: &Output,
    api: Api,
    result: Result<()>,
) -> Result<()> {
    let (status, error) = match result {
        Ok(()) => ("completed", String::new()),
        Err(error) => ("failed", error.to_string()),
    };
    let answer = output.answer();
    let progress = output.progress(api).to_string();
    let changed = db.execute(
        "UPDATE turns SET status=?3,answer=?4,error=?5,progress=json_set(json_patch(progress,?6),'$.finishedAt',?7)
         WHERE id=?1 AND owner=?2 AND status='running'",
        params![turn,attempt,status,answer,error,progress,now()],
    )?;
    if changed == 0 {
        // A stop can arrive between a network chunk and its throttled checkpoint.
        db.execute("UPDATE turns SET progress=json_patch(progress,?3),answer=?4 WHERE id=?1 AND owner=?2 AND status='stopped'",
            params![turn,attempt,progress,answer])?;
    }
    Ok(())
}

async fn worker(
    path: PathBuf,
    turn: String,
    attempt: String,
    provider: String,
    profile: Profile,
    messages: Vec<Value>,
) {
    let active = || -> Result<bool> {
        Ok(Connection::open(&path)?.query_row(
            "SELECT EXISTS(SELECT 1 FROM turns WHERE id=?1 AND status='running' AND owner=?2)",
            params![turn, attempt],
            |r| r.get::<_, bool>(0),
        )?)
    };
    let wait_stop = async {
        loop {
            tokio::time::sleep(Duration::from_millis(500)).await;
            if matches!(active(), Ok(false)) {
                break;
            }
        }
    };
    let mut output = Output::default();
    let (api, result) = match Api::select(&provider, &profile.model) {
        Ok(api) => {
            let result = tokio::select! {
                result=generation::generate(api,profile,messages,&mut output,active,|snapshot| {
                    checkpoint(&Connection::open(&path)?,&turn,&attempt,snapshot,api)
                })=>result,
                _=wait_stop=>Err("这次请求已结束。".into()),
            };
            (api, result)
        }
        Err(error) => (Api::Chat, Err(error)),
    };
    if let Ok(db) = Connection::open(&path) {
        let _ = finish_attempt(&db, &turn, &attempt, &output, api, result);
    }
}

fn stop_attempt(db: &Connection, thread: &str, turn: &str, attempt: &str) -> Result<()> {
    let changed=db.execute("UPDATE turns SET status='stopped',progress=json_set(progress,'$.finishedAt',?4) WHERE thread=?1 AND id=?2 AND owner=?3 AND status='running'",params![thread,turn,attempt,now()])?;
    if changed == 0 {
        return Err("这次请求的状态已变化，请重新查看。".into());
    }
    Ok(())
}
fn claim_retry(
    db: &Connection,
    thread: &str,
    turn: &str,
    previous: &str,
    attempt: &str,
) -> Result<Option<(String, Option<ReplySpeed>, Vec<Value>)>> {
    let changed = db.execute(
        "UPDATE turns SET owner=?4,status='running',error='',answer='',
         progress=json_patch(json_object('startedAt',?5),json_object('sourceRecallCount',
             coalesce(json_extract(progress,'$.recall.count'),json_extract(progress,'$.sourceRecallCount'))))
         WHERE id=?2 AND thread=?1 AND owner=?3 AND status IN ('failed','stopped')
           AND NOT EXISTS(SELECT 1 FROM turns newer WHERE newer.thread=?1 AND newer.seq>turns.seq)
           AND EXISTS(SELECT 1 FROM threads WHERE id=?1 AND archived=0)",
        params![thread, turn, previous, attempt, now()],
    )?;
    if changed == 0 {
        return Ok(None);
    }
    let (model, raw): (String, String) =
        db.query_row("SELECT model,payload FROM turns WHERE id=?1", [turn], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    let payload: Value = serde_json::from_str(&raw)?;
    let speed = serde_json::from_value(payload["personalReplySpeed"].clone())?;
    Ok(Some((model, speed, messages(db, thread, &payload)?)))
}
fn dispatch(app: &AppHandle, a: Value) -> Result<Value> {
    let op = field(&a, "op")?;
    let profiles = settings(app, None)?;
    let provider = &profiles.active;
    if op == "profiles" {
        return Ok(json!(profiles
            .profiles
            .iter()
            .map(|(k, v)| (
                k,
                json!({"model":v.model,"speed":v.speed.unwrap_or_default()})
            ))
            .collect::<BTreeMap<_, _>>()));
    }
    if op == "config" {
        return Ok(profiles
            .profiles
            .get(provider)
            .map(|p| profile_view(provider, p))
            .unwrap_or(Value::Null));
    }
    let profile = profiles
        .profiles
        .get(provider)
        .ok_or("请先配置个人模型 API。")?;
    if a.get("binding").and_then(Value::as_str) != Some(&format!("personal-api-v1-{provider}")) {
        return Err("模型配置已更换，请重新打开会话。".into());
    }
    let root = crate::active_data_root(app)?;
    std::fs::create_dir_all(&root)?;
    let path = root.join(format!("mobile-agent-{provider}.sqlite3"));
    let mut db = open(&path)?;
    let thread = a["thread"].as_str().unwrap_or("");
    match op {
        "list" => {
            let q = a["query"].as_str().unwrap_or("").trim();
            let mut stmt=db.prepare("SELECT id FROM threads WHERE ?1='' OR instr(lower(title),lower(?1))>0 OR EXISTS(SELECT 1 FROM turns WHERE thread=threads.id AND (instr(lower(json_extract(payload,'$.text')),lower(?1))>0 OR instr(lower(answer),lower(?1))>0)) ORDER BY updated DESC")?;
            let mut threads = Vec::new();
            for row in stmt.query_map([q], |r| r.get::<_, String>(0))? {
                let tid = row?;
                let mut item = summary(&db, &tid)?;
                item["matches"] = json!(true);
                let last=db.query_row("SELECT status,substr(coalesce(nullif(answer,''),json_extract(payload,'$.text')),1,180) FROM turns WHERE thread=?1 ORDER BY seq DESC LIMIT 1",[&tid],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).optional()?;
                if let Some((status, preview)) = last {
                    item["status"] = json!(status);
                    item["preview"] = json!(preview);
                }
                threads.push(item);
            }
            Ok(
                json!({"threads":threads,"account":{"state":"ready","model":profile.model},"threadManagement":true}),
            )
        }
        "read" => {
            if !db.query_row(
                "SELECT EXISTS(SELECT 1 FROM threads WHERE id=?1)",
                [thread],
                |r| r.get::<_, bool>(0),
            )? {
                return Ok(json!({"thread":null}));
            }
            Ok(json!({"thread":read(&db,thread,a["before"].as_i64().unwrap_or(i64::MAX))?}))
        }
        "update" => {
            db.execute("UPDATE threads SET title=coalesce(?2,title),archived=coalesce(?3,archived) WHERE id=?1",params![thread,a["title"].as_str(),a["archived"].as_bool()])?;
            Ok(json!({"thread":read(&db,thread,i64::MAX)?}))
        }
        "attachment" => {
            let (turn, index) = field(&a, "id")?.split_once(':').ok_or("附件编号无效")?;
            let i = index.parse::<usize>()?;
            let raw: String = db.query_row(
                "SELECT json_extract(payload,?2) FROM turns WHERE id=?1",
                params![turn, format!("$.attachments[{i}]")],
                |r| r.get(0),
            )?;
            let f: Value = serde_json::from_str(&raw)?;
            Ok(json!({"url":format!("data:{};base64,{}",field(&f,"mime")?,field(&f,"data")?)}))
        }
        "stop" => {
            stop_attempt(&db, thread, field(&a, "turn")?, field(&a, "attempt")?)?;
            Ok(json!({}))
        }
        "answerNote" => {
            let turn = field(&a, "turn")?;
            let date = field(&a, "date")?;
            chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")?;
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let (title,answer,note):(String,String,Option<String>)=tx.query_row("SELECT threads.title,turns.answer,turns.note FROM turns JOIN threads ON threads.id=turns.thread WHERE turns.thread=?1 AND turns.id=?2 AND turns.status='completed'",params![thread,turn],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
            let record = if let Some(raw) = note {
                serde_json::from_str(&raw)?
            } else {
                let text = format!("## {title}\n\n{answer}");
                if text.len() > 100000 || text.contains("<!-- hub-journal:") {
                    return Err("请复制所需部分后记为速记。".into());
                }
                let digest = format!("{:x}", Sha256::digest(format!("personal-{thread}-{turn}")));
                let value = json!({"version":1,"id":&digest[..32],"date":date,"text":text,"attachments":[]});
                tx.execute(
                    "UPDATE turns SET note=?2 WHERE id=?1",
                    params![turn, value.to_string()],
                )?;
                value
            };
            tx.commit()?;
            Ok(json!({"record":record}))
        }
        "retry" => {
            let turn = id(field(&a, "turn")?)?;
            let attempt = format!("{}:{:032x}", owner(), rand::random::<u128>());
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let Some((model, speed, context)) =
                claim_retry(&tx, thread, turn, field(&a, "attempt")?, &attempt)?
            else {
                return Err("会话状态已变化，请重新查看最近一轮。".into());
            };
            tx.commit()?;
            let retry_profile = Profile {
                model,
                key: profile.key.clone(),
                speed,
            };
            tauri::async_runtime::spawn(worker(
                path,
                turn.into(),
                attempt,
                provider.clone(),
                retry_profile,
                context,
            ));
            Ok(json!({"id":turn}))
        }
        "send" => {
            id(thread)?;
            let turn = id(field(&a, "turn")?)?;
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            if let Some(existing) = tx
                .query_row("SELECT thread FROM turns WHERE id=?1", [turn], |r| {
                    r.get::<_, String>(0)
                })
                .optional()?
            {
                if existing != thread {
                    return Err("消息编号已占用。".into());
                }
                return Ok(json!({"delivery":"accepted","id":turn}));
            }
            if tx.query_row("SELECT EXISTS(SELECT 1 FROM threads WHERE id=?1 AND archived=1) OR EXISTS(SELECT 1 FROM turns WHERE thread=?1 AND status='running')",[thread],|r|r.get::<_,bool>(0))?{return Err("会话已归档或已有回复正在生成。".into())}
            let mut payload = a["message"].clone();
            // Existing turns above are acknowledged even for legacy outbox records.
            if a["requireSelection"] == true
                && (payload["selection"]["model"]
                    .as_str()
                    .is_none_or(|m| m.trim().is_empty())
                    || payload["selection"]["speed"].is_null())
            {
                return Ok(
                    json!({"delivery":"rejected","error":"旧记录缺少原模型或速度，请放回输入框后重新确认。"}),
                );
            }
            let mut profile = profile.clone();
            if let Some(model) = payload["selection"]["model"].as_str() {
                profile.model = model.to_owned();
                profile.speed = Some(serde_json::from_value(
                    payload["selection"]["speed"].clone(),
                )?);
            }
            let title = field(&payload, "text")?
                .trim()
                .chars()
                .take(48)
                .collect::<String>();
            if provider == "deepseek"
                && matches!(
                    profile.model.as_str(),
                    "deepseek-chat" | "deepseek-reasoner" | "deepseek-v4-pro"
                )
                && payload["attachments"]
                    .as_array()
                    .is_some_and(|files| !files.is_empty())
            {
                return Err(
                    "此 DeepSeek 模型仅接收文字，请更换支持图像的模型或移除照片与视频关键帧。"
                        .into(),
                );
            }
            payload["personalReplySpeed"] = json!(profile.speed);
            let raw = payload.to_string();
            if raw.len() > 24 * 1024 * 1024 {
                return Err("本轮附件过大。".into());
            }
            let context = messages(&tx, thread, &payload)?;
            let t = now();
            tx.execute("INSERT INTO threads(id,title,updated) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated",params![thread,if title.is_empty(){"附件对话"}else{&title},t])?;
            let attempt = format!("{}:{:032x}", owner(), rand::random::<u128>());
            let progress = initial_progress(t, &a["recall"]);
            tx.execute("INSERT INTO turns(id,thread,created,model,payload,status,owner,progress) VALUES(?1,?2,?3,?4,?5,'running',?6,?7)",params![turn,thread,t,profile.model,raw,attempt,progress.to_string()])?;
            tx.commit()?;
            tauri::async_runtime::spawn(worker(
                path,
                turn.into(),
                attempt,
                provider.clone(),
                profile.clone(),
                context,
            ));
            Ok(json!({"delivery":"accepted","id":turn}))
        }
        _ => Err("未知的模型操作。".into()),
    }
}
pub(super) async fn run(app: &AppHandle, a: Value) -> std::result::Result<Value, String> {
    if matches!(a["op"].as_str(), Some("models" | "connect")) {
        return configure(app, &a).await.map_err(|e| e.to_string());
    }
    let sending = a["op"] == "send";
    match dispatch(app, a) {
        Ok(v) => Ok(v),
        Err(e) if sending => Ok(json!({"delivery":"rejected","error":e.to_string()})),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn context_retains_material_and_image() {
        let payload = json!({"text":"问题","material":{"title":"笔记","text":"证据"},"attachments":[{"mime":"image/png","data":"YWJj"}]});
        let msg = user_message(&payload).unwrap();
        assert!(msg["content"][0]["text"].as_str().unwrap().contains("证据"));
        assert_eq!(
            msg["content"][1]["image_url"]["url"],
            "data:image/png;base64,YWJj"
        );
    }
    #[test]
    fn local_history_restores_attachments_and_sends_only_completed_turns() {
        let db = open(Path::new(":memory:")).unwrap();
        db.execute("INSERT INTO threads VALUES('t','标题',1,0)", [])
            .unwrap();
        for (id, status) in [("one", "completed"), ("two", "failed")] {
            let payload = json!({"text":id,"material":{"text":"原文","title":"材料"},"attachments":[{"name":"图","mime":"image/png","data":"YWJj"}]});
            db.execute("INSERT INTO turns(id,thread,created,model,payload,status,owner,answer) VALUES(?1,'t',1,'model',?2,?3,'owner','上轮回复')", params![id,payload.to_string(),status]).unwrap();
        }
        let snapshot = read(&db, "t", i64::MAX).unwrap();
        assert_eq!(snapshot["turns"][0]["attachments"][0]["id"], "one:0");
        assert_eq!(snapshot["turns"][0]["material"]["text"], "原文");
        assert_eq!(snapshot["turns"][1]["status"], "failed");
        let history = messages(&db, "t", &json!({"text":"追问"})).unwrap();
        assert!(claim_retry(&db, "t", "one", "owner", "new")
            .unwrap()
            .is_none());
        let (retry_model, retry_speed, retry_context) =
            claim_retry(&db, "t", "two", "owner", "new")
                .unwrap()
                .unwrap();
        assert_eq!(retry_model, "model");
        assert_eq!(retry_speed, None);
        assert_eq!(retry_context.len(), 3);
        assert!(claim_retry(&db, "t", "two", "owner", "duplicate")
            .unwrap()
            .is_none());
        assert_eq!(db.execute("UPDATE turns SET status='completed' WHERE id='two' AND owner='owner' AND status='running'",[]).unwrap(),0);
        assert!(stop_attempt(&db, "t", "two", "owner").is_err());
        stop_attempt(&db, "t", "two", "new").unwrap();
        assert!(claim_retry(&db, "t", "two", "new", "again")
            .unwrap()
            .is_some());
        assert!(stop_attempt(&db, "t", "two", "new").is_err());
        stop_attempt(&db, "t", "two", "again").unwrap();
        assert_eq!(history.len(), 3);
        assert_eq!(history[1], json!({"role":"assistant","content":"上轮回复"}));
        assert_eq!(history[2], json!({"role":"user","content":"追问"}));
    }
    #[test]
    fn providers_are_fixed_and_secrets_are_write_only() {
        assert!(url("https://example.org").is_err());
        for provider in ["openai", "deepseek"] {
            assert!(url(provider).unwrap().starts_with("https://"));
            assert!(!profile_view(
                provider,
                &Profile {
                    model: "model".into(),
                    key: "private-test-key".into(),
                    speed: None,
                }
            )
            .to_string()
            .contains("private-test-key"));
        }
    }

    #[test]
    fn speed_is_sent_as_the_providers_actual_request_parameter() {
        let mut profile: Profile =
            serde_json::from_value(json!({"model":"gpt-6.2-sol","key":"test"})).unwrap();
        assert!(Api::Responses
            .body(&profile, &[], Some("detailed"))
            .get("service_tier")
            .is_none());
        profile.speed = Some(ReplySpeed::Standard);
        assert_eq!(
            Api::Responses.body(&profile, &[], Some("detailed"))["service_tier"],
            "default"
        );
        profile.speed = Some(ReplySpeed::Fast);
        assert_eq!(
            Api::Responses.body(&profile, &[], Some("detailed"))["service_tier"],
            "fast"
        );
        let deepseek = Api::DeepSeek.body(&profile, &[], None);
        assert_eq!(deepseek["thinking"]["type"], "disabled");
        assert!(deepseek.get("service_tier").is_none());
    }
}
