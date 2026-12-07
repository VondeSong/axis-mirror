use super::runtime;
#[cfg(not(windows))]
use super::safe_path;
#[cfg(not(windows))]
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
#[cfg(not(windows))]
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::{Duration, Instant};

pub(crate) const MODEL: &str = "BAAI/bge-small-zh-v1.5";
pub(crate) const DIMENSIONS: usize = 512;
pub(crate) const BATCH: usize = 32;

#[cfg(windows)]
mod native;
#[cfg(windows)]
pub(crate) use native::Worker;

#[cfg(not(windows))]
pub(crate) struct Worker {
    child: Child,
    input: mpsc::SyncSender<Vec<u8>>,
    output: mpsc::Receiver<Vec<u8>>,
}

#[cfg(not(windows))]
impl Worker {
    pub(crate) fn start(root: &Path, prepare: bool) -> Result<Self, String> {
        let config = runtime::checked_prepared(root).or_else(|error| {
            if prepare {
                runtime::ensure(root)
            } else {
                Err(error)
            }
        })?;
        safe_path(&config.python)?;
        safe_path(&config.model_cache)?;
        let mut command = Command::new(&config.python);
        command
            .args(["-I", "-B", "-X", "utf8", "-c", include_str!("embedding.py")])
            .arg(&config.model_cache)
            .current_dir(config.python.parent().ok_or("离线 Python 路径无效")?)
            .env_clear()
            .env("PATH", config.python.parent().unwrap())
            .env("HF_HUB_OFFLINE", "1")
            .env("TRANSFORMERS_OFFLINE", "1")
            .env("HF_HUB_DISABLE_TELEMETRY", "1")
            .env("DO_NOT_TRACK", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        for name in ["SYSTEMROOT", "WINDIR", "TEMP", "TMP"] {
            if let Some(value) = std::env::var_os(name) {
                command.env(name, value);
            }
        }
        let mut child = command.spawn().map_err(|_| "无法启动离线嵌入进程")?;
        let mut stdin = child.stdin.take().unwrap();
        let mut stdout = BufReader::new(child.stdout.take().unwrap());
        let (input, incoming) = mpsc::sync_channel::<Vec<u8>>(1);
        let (outgoing, output) = mpsc::sync_channel(1);
        std::thread::spawn(move || {
            while let Ok(line) = incoming.recv() {
                if stdin.write_all(&line).and_then(|_| stdin.flush()).is_err() {
                    break;
                }
            }
        });
        std::thread::spawn(move || loop {
            let mut line = Vec::new();
            let Ok(n) = stdout
                .by_ref()
                .take(512 * 1024)
                .read_until(b'\n', &mut line)
            else {
                break;
            };
            if n == 0 || !line.ends_with(b"\n") || outgoing.send(line).is_err() {
                break;
            }
        });
        let worker = Self {
            child,
            input,
            output,
        };
        let ready = worker
            .output
            .recv_timeout(Duration::from_secs(20))
            .map_err(|_| "离线嵌入模型未就绪")?;
        if ready != b"true\n" && ready != b"true\r\n" {
            return Err("离线嵌入模型握手失败".into());
        }
        Ok(worker)
    }

    pub(crate) fn embed(
        &mut self,
        texts: &[String],
        query: bool,
        timeout: Duration,
    ) -> Result<Vec<Vec<f32>>, String> {
        if texts.is_empty() || texts.len() > BATCH || texts.iter().any(|text| text.len() > 16_384) {
            return Err("离线嵌入批次超出容量".into());
        }
        let mut input = serde_json::to_vec(&serde_json::json!({"texts":texts,"query":query}))
            .map_err(|e| e.to_string())?;
        input.push(b'\n');
        self.input
            .try_send(input)
            .map_err(|_| "离线嵌入进程未响应")?;
        let bytes = self
            .output
            .recv_timeout(timeout)
            .map_err(|_| "离线嵌入处理超时")?;
        let vectors: Vec<Vec<f32>> =
            serde_json::from_slice(&bytes).map_err(|_| "离线嵌入返回的数据无效")?;
        if vectors.len() != texts.len()
            || vectors
                .iter()
                .any(|v| v.len() != DIMENSIONS || v.iter().any(|x| !x.is_finite()))
        {
            return Err("离线嵌入向量维度或数值无效".into());
        }
        Ok(vectors)
    }
}

#[cfg(not(windows))]
impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

struct Query {
    texts: Vec<String>,
    deadline: Instant,
    reply: mpsc::SyncSender<Option<Vec<Vec<f32>>>>,
}

pub(crate) fn start_query_batch(
    root: &Path,
    texts: Vec<String>,
    deadline: Instant,
) -> Option<mpsc::Receiver<Option<Vec<Vec<f32>>>>> {
    if texts.is_empty() || texts.len() > BATCH {
        return None;
    }
    type Channel = (PathBuf, mpsc::SyncSender<Query>);
    static CHANNEL: OnceLock<Mutex<Option<Channel>>> = OnceLock::new();
    let (reply, response) = mpsc::sync_channel(1);
    let request = Query {
        texts,
        deadline,
        reply,
    };
    {
        let mut channel = CHANNEL.get_or_init(Default::default).lock().ok()?;
        let request = match channel.as_ref().filter(|(path, _)| path == root) {
            Some((_, work)) => match work.try_send(request) {
                Ok(()) => None,
                Err(mpsc::TrySendError::Full(_)) => return None,
                Err(mpsc::TrySendError::Disconnected(request)) => Some(request),
            },
            None => Some(request),
        };
        if let Some(request) = request {
            let (work, inbox) = mpsc::sync_channel::<Query>(4);
            work.try_send(request).ok()?;
            *channel = Some((root.to_path_buf(), work));
            let root = root.to_path_buf();
            std::thread::spawn(move || {
                let Ok(mut worker) = Worker::start(&root, false) else {
                    return;
                };
                while let Ok(request) = inbox.recv_timeout(Duration::from_secs(60)) {
                    if Instant::now() >= request.deadline {
                        continue;
                    }
                    // A caller can take the lexical fallback without leaving a reply
                    // in the pipe for the next request.
                    let Ok(vectors) =
                        worker.embed(&request.texts, true, Duration::from_secs(3))
                    else {
                        break;
                    };
                    let _ = request.reply.send(Some(vectors));
                }
            });
        }
    }
    Some(response)
}

#[allow(dead_code)]
pub(crate) fn query(root: &Path, text: &str, deadline: Instant) -> Option<Vec<f32>> {
    let response = start_query_batch(root, vec![text.into()], deadline)?;
    response
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .ok()
        .flatten()
        .and_then(|mut vectors| vectors.pop())
}

#[cfg(all(test, windows))]
pub(crate) fn prepare_fixture(root: &Path) -> Result<(), String> {
    let archive = PathBuf::from(
        std::env::var_os("HUB_MEMORY_TEST_ARCHIVE")
            .expect("path to the produced offline distribution archive"),
    );
    runtime::ensure_from(root, &archive).map(|_| ())
}
