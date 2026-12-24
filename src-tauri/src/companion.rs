use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

pub(crate) mod agent_quota;
mod codex_modes;
mod codex_quota;
mod codex_rollouts;
mod codex_unread;

const PORT: u16 = 27422;
const REQUEST_MAX: usize = 64 * 1024;
const HOOK_MAX: u64 = 4 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_millis(750);
const MAX_SESSIONS: usize = 16;
const CODEX_ERROR_FEEDBACK_MS: u64 = 3_000;
const CODEX_INDEX_WINDOW: u64 = 4 * 1024 * 1024;
const SETUP_TEST_SESSION: &str = "kurofufu-setup";
static SERVER: Mutex<Option<Server>> = Mutex::new(None);
static START_ERROR: Mutex<Option<StartError>> = Mutex::new(None);
static CODEX_HOOK_VERIFIED: OnceLock<AtomicBool> = OnceLock::new();
static SESSIONS: Mutex<BTreeMap<(Source, String), Session>> = Mutex::new(BTreeMap::new());
static CODEX_ACTIVITY: Mutex<BTreeMap<String, CodexActivity>> = Mutex::new(BTreeMap::new());
static CODEX_TITLES: Mutex<Option<CodexTitles>> = Mutex::new(None);
static COMPLETED_CODEX_THREADS: OnceLock<Mutex<BTreeMap<String, CodexCompletion>>> =
    OnceLock::new();

#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
enum Source {
    #[serde(rename = "Codex")]
    Codex,
    #[serde(rename = "Claude Code")]
    Claude,
    #[serde(rename = "Cursor")]
    Cursor,
    #[serde(rename = "Qwen Code")]
    Qwen,
    #[serde(rename = "WorkBuddy")]
    WorkBuddy,
    #[serde(rename = "DeepSeek Harness")]
    DeepSeek,
    #[serde(rename = "Antigravity")]
    Antigravity,
    #[serde(rename = "Doubao")]
    Doubao,
    #[serde(rename = "AI")]
    Other,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Status {
    Reading,
    Working,
    Running,
    Waiting,
    Error,
    Done,
    Idle,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum ReadingKind {
    Code,
    File,
    Image,
}

#[derive(Debug, Serialize)]
struct Event {
    source: Source,
    session: String,
    status: Status,
    tool_event: bool,
    starts_work: bool,
    turn_id: Option<String>,
    write_completed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    reading_kind: Option<ReadingKind>,
    ts: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CompanionStatus {
    source: Source,
    status: Status,
    session_key: u64,
    revision: u64,
    ttl_ms: u64,
    write_completed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    reading_kind: Option<ReadingKind>,
}

struct Session {
    state: CompanionStatus,
    expires: Instant,
    changed: Instant,
    ts: u64,
}

struct CodexActivity {
    ts: u64,
    turn_id: Option<String>,
    running: bool,
    restored: bool,
    error_at: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
enum CodexCompletion {
    Turn { at: u64, turn_id: String },
    Timestamp(u64),
}

impl CodexCompletion {
    fn at(&self) -> u64 {
        match self {
            Self::Turn { at, .. } | Self::Timestamp(at) => *at,
        }
    }
}

struct CodexTitles {
    index: PathBuf,
    len: u64,
    modified: SystemTime,
    names: BTreeMap<String, String>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct CodexThread {
    id: String,
    title: String,
    status: CodexThreadStatus,
    #[serde(
        rename = "compactionCount",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    compaction_count: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    effort: Option<codex_modes::Effort>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    fast: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum CodexThreadStatus {
    Running,
    Error,
    Failed,
    Completed,
    Unread,
}

struct Server {
    worker: thread::JoinHandle<()>,
    stop: std::sync::mpsc::Sender<()>,
    codex_observer: Option<(std::sync::mpsc::Sender<()>, thread::JoinHandle<()>)>,
}

fn address() -> SocketAddr {
    (Ipv4Addr::LOCALHOST, PORT).into()
}

fn timestamp() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn key(value: &str) -> String {
    value
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

impl Source {
    fn parse(raw: &str) -> Self {
        match key(raw).as_str() {
            "codex" | "openaicodex" | "codexcli" => Self::Codex,
            "claude" | "claudecode" => Self::Claude,
            "cursor" => Self::Cursor,
            "qwen" | "qwencode" => Self::Qwen,
            "workbuddy" | "codebuddy" => Self::WorkBuddy,
            "deepseek" | "deepseekharness" | "dsh" => Self::DeepSeek,
            "antigravity" => Self::Antigravity,
            "doubao" | "doubaowork" => Self::Doubao,
            _ => Self::Other,
        }
    }
}

fn is_read_command(command: &str) -> bool {
    // Mixed commands still get the running reaction.
    if command.contains(['|', ';', '&', '>', '<', '`', '\r', '\n']) || command.contains("$(") {
        return false;
    }
    let mut words = command.split_whitespace();
    match words.next() {
        Some("cat" | "head" | "tail" | "rg" | "grep" | "ls" | "nl" | "pwd" | "wc") => true,
        Some("git") => matches!(
            words.next(),
            Some("status" | "diff" | "log" | "show" | "ls-files")
        ),
        _ => false,
    }
}

fn file_reading_kind(path: &str) -> ReadingKind {
    let extension = Path::new(path.trim_matches(['\'', '"']))
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match extension.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "avif" | "heic" | "bmp" | "tif" | "tiff"
        | "svg" => ReadingKind::Image,
        "c" | "cc" | "cpp" | "cs" | "cxx" | "go" | "h" | "hpp" | "html" | "java" | "js" | "jsx"
        | "kt" | "lua" | "mjs" | "php" | "ps1" | "py" | "rb" | "rs" | "sh" | "sql" | "swift"
        | "ts" | "tsx" | "vue" | "css" | "scss" | "wgsl" | "glsl" | "vex" => ReadingKind::Code,
        _ => ReadingKind::File,
    }
}

fn normalize(value: Value, provider: Option<&str>, name: Option<&str>) -> Option<Event> {
    let field = |keys: &[&str]| {
        keys.iter()
            .find_map(|key| value.get(key).and_then(Value::as_str))
    };
    let source = Source::parse(
        provider
            .or_else(|| field(&["source", "agent", "provider"]))
            .unwrap_or(""),
    );
    let session = field(&[
        "session_id",
        "sessionId",
        "session",
        "conversation_id",
        "conversationId",
    ])
    .unwrap_or("")
    .chars()
    .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':' | '.'))
    .take(96)
    .collect();
    let tool_call = value.get("toolCall");
    let raw_tool = field(&["tool_name", "toolName", "tool"])
        .or_else(|| {
            tool_call
                .and_then(|call| call.get("name"))
                .and_then(Value::as_str)
        })
        .unwrap_or("");
    let tool = key(raw_tool);
    let short_tool = key(raw_tool
        .rsplit(['.', ':', '/'])
        .next()
        .unwrap_or(raw_tool)
        .rsplit("__")
        .next()
        .unwrap_or(raw_tool));
    let tool_input = value.get("tool_input").or_else(|| value.get("toolInput"));
    let command = tool_input
        .and_then(|input| input.get("command").or_else(|| input.get("CommandLine")))
        .and_then(Value::as_str)
        .unwrap_or("");
    let tool_output = value
        .get("tool_response")
        .or_else(|| value.get("tool_output"))
        .or_else(|| value.get("toolOutput"));
    let exit_code = |data: &Value| {
        data.get("exit_code")
            .or_else(|| data.get("exitCode"))
            .and_then(Value::as_i64)
    };
    let tool_failed = field(&["error", "error_message"]).is_some_and(|text| !text.is_empty())
        || exit_code(&value)
            .or_else(|| tool_output.and_then(exit_code))
            .is_some_and(|code| code != 0)
        || tool_output
            .and_then(|result| result.get("isError"))
            .and_then(Value::as_bool)
            .unwrap_or(false)
        || tool_output.and_then(Value::as_str).is_some_and(|result| {
            result
                .lines()
                .take(5)
                .find_map(|line| line.strip_prefix("Process exited with code "))
                .and_then(|code| code.parse::<i64>().ok())
                .is_some_and(|code| code != 0)
        });
    let tool_event = name.or_else(|| field(&["hook_event_name", "hookEventName", "event", "type"]));
    let phase = key(tool_event.unwrap_or(""));
    let asks_user = matches!(
        tool.as_str(),
        "askuser" | "askuserquestion" | "requestuserinput"
    );
    let reported_status = key(field(&["status"]).unwrap_or(""));
    // Codex question and approval hooks do not cover all ways a card can close.
    // Ignore waiting events forwarded by older hook binaries as well.
    if source == Source::Codex
        && (asks_user
            || tool == "requestuserinputasync"
            || matches!(
                phase.as_str(),
                "permissionrequest" | "permissiondenied" | "notification" | "waiting"
            )
            || matches!(reported_status.as_str(), "waiting" | "approval"))
    {
        return None;
    }
    let edit_tool = matches!(
        tool.as_str(),
        "applypatch"
            | "edit"
            | "write"
            | "multiedit"
            | "editfile"
            | "writefile"
            | "replaceinfile"
            | "inserteditintofile"
            | "createfile"
            | "notebookedit"
    );
    let write_completed = !tool_failed
        && (phase == "afterfileedit"
            || (edit_tool && matches!(phase.as_str(), "posttooluse" | "aftertool"))
            || value.get("write_completed").and_then(Value::as_bool) == Some(true));
    let shell_tool = matches!(
        short_tool.as_str(),
        "bash"
            | "shell"
            | "shellcommand"
            | "execcommand"
            | "runterminalcmd"
            | "runcommand"
            | "runshellcommand"
            | "terminal"
            | "powershell"
    );
    let shell_read = shell_tool && is_read_command(command);
    let reading_kind = match field(&["reading_kind", "readingKind"]) {
        Some("code") => Some(ReadingKind::Code),
        Some("file") => Some(ReadingKind::File),
        Some("image") => Some(ReadingKind::Image),
        _ => match short_tool.as_str() {
            "viewimage" | "openimage" => Some(ReadingKind::Image),
            "read" | "readfile" | "gettextfile" | "readtextfile" | "viewfile" => {
                let path = tool_input.and_then(|input| {
                    [
                        "path",
                        "file_path",
                        "filePath",
                        "absolute_path",
                        "AbsolutePath",
                        "target_file",
                        "TargetFile",
                    ]
                    .iter()
                    .find_map(|key| input.get(key).and_then(Value::as_str))
                });
                Some(path.map_or(ReadingKind::File, file_reading_kind))
            }
            "glob" | "grep" | "globfiles" | "grepsearch" | "codesearch" | "ls"
            | "listdirectory" | "webfetch" | "websearch" | "search" => Some(ReadingKind::Code),
            _ if shell_read => {
                let mut words = command.split_whitespace();
                let kind = if matches!(words.next(), Some("cat" | "head" | "tail" | "nl")) {
                    words.last().map_or(ReadingKind::File, file_reading_kind)
                } else {
                    ReadingKind::Code
                };
                Some(if kind == ReadingKind::Image {
                    ReadingKind::File
                } else {
                    kind
                })
            }
            _ if matches!(
                phase.as_str(),
                "userpromptsubmit" | "beforesubmitprompt" | "preinvocation"
            ) =>
            {
                Some(ReadingKind::Code)
            }
            _ => None,
        },
    };
    let status = match reported_status.as_str() {
        "reading" | "thinking" => Status::Reading,
        "working" | "writing" => Status::Working,
        "running" => Status::Running,
        "waiting" | "approval" => Status::Waiting,
        "error" | "failed" => Status::Error,
        "done" | "completed" => Status::Done,
        "idle" | "cancelled" => Status::Idle,
        _ => match phase.as_str() {
            "userpromptsubmit" | "beforesubmitprompt" | "preinvocation" => Status::Reading,
            "posttooluse" | "aftertool" | "aftershellexecution" if tool_failed => Status::Error,
            "posttooluse" | "aftertool" if write_completed => Status::Working,
            "posttooluse" | "aftertool" | "aftershellexecution" => Status::Reading,
            "afterfileedit" => Status::Working,
            "posttoolusefailure"
                if value.get("is_interrupt").and_then(Value::as_bool) == Some(true) =>
            {
                Status::Idle
            }
            "posttoolusefailure" | "toolerror" | "turnfailed" | "stopfailure" => Status::Error,
            "beforeshellexecution" => Status::Running,
            "pretooluse" | "beforetool" => match tool.as_str() {
                _ if asks_user => Status::Waiting,
                _ if shell_tool => {
                    if shell_read {
                        Status::Reading
                    } else {
                        Status::Running
                    }
                }
                _ if reading_kind.is_some() => Status::Reading,
                _ => Status::Working,
            },
            "permissionrequest" | "permissiondenied" | "notification" | "waiting" => {
                Status::Waiting
            }
            "stop" | "turncompleted" => match reported_status.as_str() {
                "aborted" | "interrupted" | "canceled" => Status::Idle,
                _ => Status::Done,
            },
            "sessionend" | "interrupt" | "turncancelled" => Status::Idle,
            _ => return None,
        },
    };
    Some(Event {
        source,
        session,
        status,
        tool_event: tool_event.is_some_and(|_| phase.contains("tool") || phase.contains("shell"))
            || value
                .get("tool_event")
                .and_then(Value::as_bool)
                .unwrap_or(false),
        starts_work: matches!(
            phase.as_str(),
            "userpromptsubmit" | "beforesubmitprompt" | "pretooluse" | "beforetool"
        ) || value.get("starts_work").and_then(Value::as_bool) == Some(true),
        turn_id: field(&["turn_id", "turnId"])
            .filter(|id| source == Source::Codex && valid_codex_id(id))
            .map(str::to_owned),
        write_completed: status == Status::Working && write_completed,
        reading_kind: if status == Status::Reading {
            reading_kind
        } else {
            None
        },
        ts: value
            .get("ts")
            .and_then(Value::as_u64)
            .unwrap_or_else(timestamp)
            .min(timestamp()),
    })
}

pub fn run_hook(args: &[String]) {
    send_hook(args);
    if args
        .first()
        .is_some_and(|provider| provider == "antigravity")
    {
        // Antigravity interprets this empty JSON object as an observational hook.
        println!("{{}}");
    }
}

fn send_hook(args: &[String]) {
    let invoked_at = timestamp();
    let mut input = Vec::new();
    if io::stdin()
        .take(HOOK_MAX + 1)
        .read_to_end(&mut input)
        .is_err()
        || input.len() as u64 > HOOK_MAX
    {
        return;
    }
    let Ok(value) = serde_json::from_slice::<Value>(&input) else {
        return;
    };
    if !value.is_object() {
        return;
    }
    let Some(mut event) = normalize(
        value,
        args.first().map(String::as_str),
        args.get(1).map(String::as_str),
    ) else {
        return;
    };
    event.ts = invoked_at;
    let Ok(body) = serde_json::to_vec(&event) else {
        return;
    };
    let Ok(mut stream) = TcpStream::connect_timeout(&address(), TIMEOUT) else {
        return;
    };
    let _ = stream.set_write_timeout(Some(TIMEOUT));
    let _ = stream.set_read_timeout(Some(TIMEOUT));
    if write!(stream, "POST /agent/event HTTP/1.1\r\nHost: 127.0.0.1:{PORT}\r\nContent-Type: application/json\r\nX-KuroFufu-Delivery: hook\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len())
        .and_then(|()| stream.write_all(&body)).is_ok()
    {
        // Let the server acknowledge the event before the hook process exits.
        let _ = stream.read(&mut [0u8; 64]);
    }
}

fn read_event(stream: &mut TcpStream) -> Result<Option<(Event, bool)>, u16> {
    let deadline = Instant::now() + TIMEOUT;
    let mut bytes = Vec::with_capacity(4096);
    let mut buffer = [0u8; 4096];
    let mut receive = |bytes: &mut Vec<u8>| -> Result<(), u16> {
        stream
            .set_read_timeout(Some(
                deadline
                    .checked_duration_since(Instant::now())
                    .filter(|remaining| !remaining.is_zero())
                    .ok_or(408u16)?,
            ))
            .map_err(|_| 408u16)?;
        let read = stream.read(&mut buffer).map_err(|_| 408u16)?;
        if read == 0 {
            return Err(400);
        }
        bytes.extend_from_slice(&buffer[..read]);
        Ok(())
    };
    let header_end = loop {
        if let Some(end) = bytes.windows(4).position(|window| window == b"\r\n\r\n") {
            if end > 8192 {
                return Err(431);
            }
            break end;
        }
        if bytes.len() >= 8192 {
            return Err(431);
        }
        receive(&mut bytes)?;
    };
    let mut headers = std::str::from_utf8(&bytes[..header_end])
        .map_err(|_| 400u16)?
        .split("\r\n");
    let mut request = headers.next().unwrap_or_default().split_whitespace();
    if request.next() != Some("POST") {
        return Err(405);
    }
    if !matches!(request.next(), Some("/agent/event" | "/hook")) {
        return Err(404);
    }
    if !matches!(request.next(), Some("HTTP/1.1" | "HTTP/1.0")) || request.next().is_some() {
        return Err(400);
    }
    let mut length = None;
    let mut valid_type = false;
    let mut valid_host = false;
    let mut hook_delivery = false;
    for header in headers {
        let (name, value) = header.split_once(':').ok_or(400u16)?;
        let value = value.trim();
        match name.to_ascii_lowercase().as_str() {
            "origin" | "transfer-encoding" => return Err(403),
            "host"
                if !valid_host
                    && (value == format!("127.0.0.1:{PORT}")
                        || value == format!("localhost:{PORT}")) =>
            {
                valid_host = true
            }
            "host" => return Err(403),
            "content-type" => {
                valid_type = value
                    .split(';')
                    .next()
                    .is_some_and(|part| part.trim().eq_ignore_ascii_case("application/json"))
            }
            "content-length" if length.is_none() => {
                length = Some(value.parse::<usize>().map_err(|_| 400u16)?)
            }
            "content-length" => return Err(400),
            "x-kurofufu-delivery" => hook_delivery = value == "hook",
            _ => {}
        }
    }
    if !valid_host {
        return Err(403);
    }
    if !valid_type {
        return Err(415);
    }
    let length = length.ok_or(411u16)?;
    if length > REQUEST_MAX {
        return Err(413);
    }
    let start = header_end + 4;
    while bytes.len() < start + length {
        receive(&mut bytes)?;
    }
    let body =
        serde_json::from_slice::<Value>(&bytes[start..start + length]).map_err(|_| 400u16)?;
    if !body.is_object() {
        return Err(400);
    }
    Ok(normalize(body, None, None)
        .filter(|event| event.session != SETUP_TEST_SESSION)
        .map(|event| (event, hook_delivery)))
}

fn confirms_codex_hook(event: &Event, hook_delivery: bool) -> bool {
    hook_delivery && event.source == Source::Codex && valid_codex_id(&event.session)
}

fn codex_hook_verification_path() -> PathBuf {
    crate::config::app_data_dir().join("codex-hook-verified.json")
}

fn codex_hook_verification() -> &'static AtomicBool {
    CODEX_HOOK_VERIFIED.get_or_init(|| {
        let verified = std::fs::read(codex_hook_verification_path())
            .ok()
            .and_then(|bytes| serde_json::from_slice::<bool>(&bytes).ok())
            .unwrap_or(false);
        AtomicBool::new(verified)
    })
}

#[tauri::command]
pub(crate) fn get_codex_hook_verified() -> bool {
    codex_hook_verification().load(Ordering::Relaxed)
}

fn confirm_codex_hook(app: &AppHandle, event: &Event, hook_delivery: bool) {
    if confirms_codex_hook(event, hook_delivery)
        && !codex_hook_verification().swap(true, Ordering::Relaxed)
    {
        if let Err(error) = crate::config::write_local_json(&codex_hook_verification_path(), &true) {
            eprintln!("Could not save the Codex hook verification: {error}");
        }
        let _ = app.emit("kuro-codex-hook-verified", true);
    }
}

fn apply(
    sessions: &mut BTreeMap<(Source, String), Session>,
    event: Event,
    now: Instant,
    revision: u64,
) -> bool {
    sessions.retain(|_, session| session.expires > now);
    let key = (event.source, event.session);
    if let Some(previous) = sessions.get(&key) {
        if event.ts < previous.ts
            || (event.tool_event
                && matches!(previous.state.status, Status::Done | Status::Idle)
                && now.duration_since(previous.changed) < Duration::from_millis(1500))
        {
            return false;
        }
    }
    let ttl_ms = match event.status {
        Status::Reading | Status::Working | Status::Running | Status::Waiting => 180_000,
        Status::Error | Status::Done => 7_000,
        Status::Idle => 2_000,
    };
    let previous = sessions.get(&key);
    // Generic tool completion can follow a more specific nested read and should keep its board.
    let reading_kind = if event.status == Status::Reading {
        event.reading_kind.or_else(|| {
            previous
                .filter(|session| session.state.status == Status::Reading)
                .and_then(|session| session.state.reading_kind)
        })
    } else {
        None
    };
    let session_key = previous.map_or(revision, |session| session.state.session_key);
    let (revision, changed) = previous
        .filter(|previous| {
            previous.state.status == event.status
                && previous.state.write_completed == event.write_completed
                && previous.state.reading_kind == reading_kind
        })
        .map_or((revision, now), |previous| {
            (previous.state.revision, previous.changed)
        });
    if sessions.len() == MAX_SESSIONS && !sessions.contains_key(&key) {
        if let Some(oldest) = sessions
            .iter()
            .min_by_key(|(_, session)| session.changed)
            .map(|(key, _)| key.clone())
        {
            sessions.remove(&oldest);
        }
    }
    sessions.insert(
        key,
        Session {
            state: CompanionStatus {
                source: event.source,
                status: event.status,
                session_key,
                revision,
                ttl_ms,
                write_completed: event.write_completed,
                reading_kind,
            },
            expires: now + Duration::from_millis(ttl_ms),
            changed,
            ts: event.ts,
        },
    );
    true
}

pub(crate) fn snapshot() -> Vec<CompanionStatus> {
    let now = Instant::now();
    let mut sessions = SESSIONS.lock().unwrap();
    sessions.retain(|_, session| session.expires > now);
    let mut latest: Vec<_> = sessions
        .values()
        .filter(|session| session.state.status != Status::Idle)
        .collect();
    latest.sort_unstable_by_key(|session| std::cmp::Reverse(session.changed));
    latest
        .into_iter()
        .take(4)
        .map(|session| CompanionStatus {
            ttl_ms: session.expires.saturating_duration_since(now).as_millis() as u64,
            ..session.state.clone()
        })
        .collect()
}

fn valid_codex_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 96
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
}

fn codex_thread_active(status: Status) -> bool {
    matches!(status, Status::Reading | Status::Working | Status::Running)
}

fn completed_codex_path() -> PathBuf {
    crate::config::app_data_dir().join("completed-codex-threads.json")
}

fn completed_codex_threads() -> &'static Mutex<BTreeMap<String, CodexCompletion>> {
    COMPLETED_CODEX_THREADS.get_or_init(|| {
        let mut completed: BTreeMap<String, CodexCompletion> =
            std::fs::read(completed_codex_path())
                .ok()
                .and_then(|data| serde_json::from_slice(&data).ok())
                .unwrap_or_default();
        completed.retain(|id, _| valid_codex_id(id));
        Mutex::new(completed)
    })
}

fn save_completed_codex_threads(threads: &BTreeMap<String, CodexCompletion>) {
    if let Err(err) = crate::config::write_local_json(&completed_codex_path(), threads) {
        eprintln!("Could not save completed Codex chats: {err}");
    }
}

// The chat list follows Codex's turn lifecycle independently of animation expiry and capacity.
// Keep the last observed turn after it ends so trailing tool results cannot reopen it.
fn track_codex_activity(
    activity: &mut BTreeMap<String, CodexActivity>,
    completed: &mut BTreeMap<String, CodexCompletion>,
    event: &Event,
) -> Option<bool> {
    let previous = activity.get(&event.session);
    let running = codex_thread_active(event.status) || event.tool_event;
    if let Some(previous) = previous {
        let other_turn = previous
            .turn_id
            .as_ref()
            .zip(event.turn_id.as_ref())
            .is_some_and(|(previous, incoming)| previous != incoming);
        let same_turn = event.turn_id.is_some() && previous.turn_id == event.turn_id;
        if (!previous.restored && event.ts < previous.ts)
            || (other_turn && !event.starts_work)
            || (!previous.running && event.tool_event && (!event.starts_work || same_turn))
        {
            return None;
        }
    }
    // A new prompt without an ID must not inherit the previous turn's result.
    let turn_id = event.turn_id.clone().or_else(|| {
        previous
            .filter(|p| !event.starts_work || (p.running && event.tool_event))
            .and_then(|p| p.turn_id.clone())
    });
    let changed = if running || event.status == Status::Error {
        completed.remove(&event.session).is_some()
    } else if event.status == Status::Done && previous.is_some_and(|previous| previous.running) {
        let completion = match &turn_id {
            Some(turn_id) => CodexCompletion::Turn {
                at: event.ts,
                turn_id: turn_id.clone(),
            },
            None => CodexCompletion::Timestamp(event.ts),
        };
        completed.insert(event.session.clone(), completion);
        true
    } else {
        false
    };
    let error_at = previous
        .and_then(|previous| previous.error_at)
        .filter(|&at| event.ts.saturating_sub(at) < CODEX_ERROR_FEEDBACK_MS)
        .or_else(|| (event.status == Status::Error).then_some(event.ts));
    activity.insert(
        event.session.clone(),
        CodexActivity {
            ts: event.ts,
            turn_id,
            running,
            restored: false,
            error_at,
        },
    );
    // Remember even an orphan Stop so late tool messages cannot resurrect
    // its turn. Only publish the first transition from running to completed.
    if event.status == Status::Done && !changed {
        return None;
    }
    Some(changed)
}

fn filter_codex_completion(event: &mut Event, is_user: impl FnOnce(&str) -> Option<bool>) {
    if event.source == Source::Codex
        && event.status == Status::Done
        && (!valid_codex_id(&event.session) || is_user(&event.session) != Some(true))
    {
        // End any prior work without creating a checkmark, a sound or a lamp.
        event.status = Status::Idle;
    }
}

fn apply_hook(event: Event, now: Instant, revision: u64) -> bool {
    if event.source == Source::Codex && valid_codex_id(&event.session) {
        let mut activity = CODEX_ACTIVITY.lock().unwrap();
        let mut completed = completed_codex_threads().lock().unwrap();
        match track_codex_activity(&mut activity, &mut completed, &event) {
            Some(true) => save_completed_codex_threads(&completed),
            Some(false) => {}
            None => return false,
        }
    }
    apply(&mut SESSIONS.lock().unwrap(), event, now, revision)
}

fn apply_image_view(
    activity: &BTreeMap<String, CodexActivity>,
    sessions: &mut BTreeMap<(Source, String), Session>,
    view: codex_unread::ImageView,
    now: Instant,
    wall_time: u64,
    revision: u64,
) -> bool {
    if !valid_codex_id(&view.session) || wall_time.saturating_sub(view.at) > 1800 {
        return false;
    }
    let Some(turn) = activity.get(&view.session) else {
        return false;
    };
    if !turn.running || turn.turn_id.as_deref() != Some(view.turn.as_str()) {
        return false;
    }
    if let Some(current) = sessions.get(&(Source::Codex, view.session.clone())) {
        if current.ts > view.at
            && !(current.state.status == Status::Reading && current.state.reading_kind.is_none())
        {
            return false;
        }
    }
    // This enriches the reading animation. Hook events remain authoritative for the conversation lifecycle.
    apply(
        sessions,
        Event {
            source: Source::Codex,
            session: view.session,
            status: Status::Reading,
            tool_event: true,
            starts_work: false,
            turn_id: Some(view.turn),
            write_completed: false,
            reading_kind: Some(ReadingKind::Image),
            ts: view.at.max(turn.ts).min(wall_time),
        },
        now,
        revision,
    )
}

fn normalize_codex_title(title: &str) -> Option<String> {
    let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
    (!title.is_empty()).then(|| title.chars().take(300).collect())
}

fn read_codex_names(index: &Path, len: u64) -> io::Result<BTreeMap<String, String>> {
    #[derive(Deserialize)]
    struct IndexEntry {
        id: String,
        thread_name: String,
    }

    let mut file = File::open(index)?;
    let start = len.saturating_sub(CODEX_INDEX_WINDOW);
    file.seek(SeekFrom::Start(start))?;
    let mut reader = BufReader::new(file.take(CODEX_INDEX_WINDOW));
    let mut line = Vec::new();
    if start > 0 {
        reader.read_until(b'\n', &mut line)?;
    }
    let mut names = BTreeMap::new();
    loop {
        line.clear();
        if reader.read_until(b'\n', &mut line)? == 0 {
            break;
        }
        if let Ok(row) = serde_json::from_slice::<IndexEntry>(&line) {
            if valid_codex_id(&row.id) {
                if let Some(title) = normalize_codex_title(&row.thread_name) {
                    names.insert(row.id, title);
                }
            }
        }
    }
    Ok(names)
}

fn codex_home() -> Option<PathBuf> {
    std::env::var_os("CODEX_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
                .map(|home| PathBuf::from(home).join(".codex"))
        })
}

fn restore_codex_turn(
    activity: &mut BTreeMap<String, CodexActivity>,
    completed: &mut BTreeMap<String, CodexCompletion>,
    turn: &codex_rollouts::RunningTurn,
) -> bool {
    use std::collections::btree_map::Entry;

    let Entry::Vacant(entry) = activity.entry(turn.session.clone()) else {
        return activity.get(&turn.session).is_some_and(|existing| {
            existing.running && existing.turn_id.as_deref() == Some(turn.turn_id.as_str())
        });
    };
    if completed
        .get(&turn.session)
        .is_some_and(|completion| completion.at() >= turn.modified_ms)
    {
        return false;
    }
    completed.remove(&turn.session);
    entry.insert(CodexActivity {
        ts: turn.modified_ms,
        turn_id: Some(turn.turn_id.clone()),
        running: true,
        restored: true,
        error_at: None,
    });
    true
}

fn poll_restored_turns(
    turns: &mut Vec<codex_rollouts::RunningTurn>,
    mut on_completion: impl FnMut(Event),
) {
    turns.retain_mut(|turn| {
        let ending = turn.ending().map(|status| match status {
            // The rollout already verified a user thread on startup, but
            // it may have been archived since. Check outside both locks.
            Some(Status::Done) if codex_unread::is_user_thread(&turn.session) == Some(false) => {
                Some(Status::Idle)
            }
            other => other,
        });
        let mut activity = CODEX_ACTIVITY.lock().unwrap();
        if !activity.get(&turn.session).is_some_and(|entry| {
            entry.running && entry.turn_id.as_deref() == Some(turn.turn_id.as_str())
        }) {
            return false;
        }
        let Ok(Some(status)) = ending else {
            return true;
        };
        let event = Event {
            source: Source::Codex,
            session: turn.session.clone(),
            status,
            tool_event: false,
            starts_work: false,
            turn_id: Some(turn.turn_id.clone()),
            write_completed: false,
            reading_kind: None,
            ts: timestamp(),
        };
        let mut completed = completed_codex_threads().lock().unwrap();
        let changed = track_codex_activity(&mut activity, &mut completed, &event) == Some(true);
        if changed {
            save_completed_codex_threads(&completed);
        }
        drop(completed);
        drop(activity);
        if changed && status == Status::Done {
            on_completion(event);
        }
        false
    });
}

fn codex_thread_statuses(
    activity: &BTreeMap<String, CodexActivity>,
    completed: &BTreeMap<String, CodexCompletion>,
    now: u64,
) -> BTreeMap<String, (u64, CodexThreadStatus)> {
    let mut threads: BTreeMap<_, _> = completed
        .iter()
        .map(|(id, completion)| (id.clone(), (completion.at(), CodexThreadStatus::Completed)))
        .collect();
    threads.extend(activity.iter().filter_map(|(id, entry)| {
        if let Some(at) = entry
            .error_at
            .filter(|&at| now.saturating_sub(at) < CODEX_ERROR_FEEDBACK_MS)
        {
            Some((id.clone(), (at, CodexThreadStatus::Error)))
        } else {
            entry
                .running
                .then(|| (id.clone(), (entry.ts, CodexThreadStatus::Running)))
        }
    }));
    threads
}

fn merge_codex_unread(
    threads: &mut BTreeMap<String, (u64, CodexThreadStatus)>,
    activity: &BTreeMap<String, CodexActivity>,
    unread: &[codex_unread::ManualUnread],
) {
    for mark in unread {
        let current_turn = activity
            .get(&mark.id)
            .and_then(|entry| entry.turn_id.as_deref());
        let unread_entry = (mark.marked_at, CodexThreadStatus::Unread);
        threads
            .entry(mark.id.clone())
            .and_modify(|entry| {
                if entry.1 == CodexThreadStatus::Completed
                    && current_turn.is_none_or(|turn| turn == mark.turn)
                {
                    *entry = unread_entry;
                }
            })
            .or_insert(unread_entry);
    }
}

fn merge_codex_failures(
    threads: &mut BTreeMap<String, (u64, CodexThreadStatus)>,
    activity: &BTreeMap<String, CodexActivity>,
    failures: &BTreeMap<String, codex_unread::PublishedFailure>,
) {
    for (id, failure) in failures {
        let newer_turn = activity.get(id).is_some_and(|entry| {
            entry.ts >= failure.at
                && entry
                    .turn_id
                    .as_ref()
                    .is_some_and(|turn| *turn != failure.turn)
        });
        if !newer_turn {
            threads.insert(id.clone(), (failure.at, CodexThreadStatus::Failed));
        }
    }
}

fn current_codex_thread_statuses(
    unread: &[codex_unread::ManualUnread],
    failures: &BTreeMap<String, codex_unread::PublishedFailure>,
) -> BTreeMap<String, (u64, CodexThreadStatus)> {
    let activity = CODEX_ACTIVITY.lock().unwrap();
    let completed = completed_codex_threads().lock().unwrap();
    let mut threads = codex_thread_statuses(&activity, &completed, timestamp());
    merge_codex_unread(&mut threads, &activity, unread);
    merge_codex_failures(&mut threads, &activity, failures);
    threads
}

fn codex_display_title<'a>(
    indexed: Option<&'a String>,
    local: Option<&'a codex_unread::LocalThread>,
    unread: Option<&'a String>,
) -> Option<&'a String> {
    let local_name = match local {
        Some(codex_unread::LocalThread::Hidden) => return None,
        Some(codex_unread::LocalThread::User(name)) => name.as_ref(),
        None => None,
    };
    indexed.or(local_name).or(unread)
}

// Startup recovery and the desktop session list rely on Codex's local history.
// Other providers currently report activity only through hooks or HTTP.
fn codex_threads() -> Vec<CodexThread> {
    if !get_codex_hook_verified() || crate::input_hook::password_privacy_active() {
        return Vec::new();
    }
    let local = codex_unread::snapshot();
    let threads = current_codex_thread_statuses(&local.unread, &local.failures);
    if threads.is_empty() {
        return Vec::new();
    }
    let unread_titles: BTreeMap<_, _> = local
        .unread
        .iter()
        .filter_map(|mark| Some((mark.id.as_str(), normalize_codex_title(&mark.title)?)))
        .collect();
    let mut titles = CODEX_TITLES.lock().unwrap();
    if let Some(index) = codex_home().map(|home| home.join("session_index.jsonl")) {
        if let Ok(metadata) = std::fs::metadata(&index) {
            if let Ok(modified) = metadata.modified() {
                let len = metadata.len();
                if !titles.as_ref().is_some_and(|cached| {
                    cached.index == index && cached.len == len && cached.modified == modified
                }) {
                    if let Ok(names) = read_codex_names(&index, len) {
                        *titles = Some(CodexTitles {
                            index,
                            len,
                            modified,
                            names,
                        });
                    }
                }
            }
        }
    }
    let mut threads: Vec<_> = threads.into_iter().collect();
    threads.sort_unstable_by(|(left_id, (left_time, _)), (right_id, (right_time, _))| {
        right_time
            .cmp(left_time)
            .then_with(|| left_id.cmp(right_id))
    });
    threads
        .into_iter()
        .filter_map(|(id, (_, status))| {
            let title = codex_display_title(
                titles.as_ref().and_then(|cached| cached.names.get(&id)),
                local.threads.get(&id),
                unread_titles.get(id.as_str()),
            )?
            .clone();
            let compaction_count = local.compactions.get(&id).copied().filter(|count| *count > 0);
            let mode = local.modes.get(&id).copied().unwrap_or_default();
            Some(CodexThread {
                id,
                title,
                status,
                compaction_count,
                effort: mode.effort,
                fast: mode.fast,
            })
        })
        .collect()
}

fn publish(app: &AppHandle) -> Option<Instant> {
    let state = snapshot();
    let _ = app.emit("kuro-companion", &state);
    if let Ok(json) = serde_json::to_string(&state) {
        crate::obs::broadcast_raw("companion", &json);
    }
    SESSIONS
        .lock()
        .unwrap()
        .values()
        .map(|session| session.expires)
        .min()
}

fn sync(app: &AppHandle, enabled: bool) -> io::Result<()> {
    let mut server = SERVER.lock().unwrap();
    if enabled && server.is_none() {
        let listener = TcpListener::bind(address())?;
        listener.set_nonblocking(true)?;
        let app = app.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        let (outcome_tx, outcome_rx) = std::sync::mpsc::channel::<codex_unread::ObservedOutcome>();
        let worker = thread::Builder::new()
            .name("companion-hook".into())
            .spawn(move || {
                let (restored_tx, restored_rx) = std::sync::mpsc::channel();
                let mut restore_pending = Some(restored_tx);
                let mut revision = 0;
                let mut next_expiry = None;
                let mut next_thread_poll = Instant::now();
                let mut next_restored_poll = Instant::now();
                let mut restored_turns = Vec::new();
                let mut last_threads = Vec::new();
                let mut image_views = None;
                while rx.recv_timeout(Duration::from_millis(25))
                    == Err(std::sync::mpsc::RecvTimeoutError::Timeout)
                {
                    if get_codex_hook_verified() {
                        if let Some(restored_tx) = restore_pending.take() {
                            if let Some(home) = codex_home() {
                                image_views = Some(codex_unread::ImageViews::new(&home));
                                let _ = thread::Builder::new()
                                    .name("codex-session-restore".into())
                                    .spawn(move || {
                                        let _ = restored_tx.send(codex_rollouts::recover(
                                            &home.join("sessions"), SystemTime::now(),
                                        ));
                                    });
                            }
                        }
                    }
                    for outcome in outcome_rx.try_iter() {
                        // Hooks and startup recovery are applied on this same worker.
                        let Some(mut event) = outcome.into_event(&CODEX_ACTIVITY.lock().unwrap()) else {
                            continue;
                        };
                        filter_codex_completion(&mut event, codex_unread::is_user_thread);
                        revision += 1;
                        if apply_hook(event, Instant::now(), revision) {
                            next_expiry = publish(&app);
                        }
                    }
                    if let Ok(mut turns) = restored_rx.try_recv() {
                        let mut activity = CODEX_ACTIVITY.lock().unwrap();
                        let mut completed = completed_codex_threads().lock().unwrap();
                        let previous_completions = completed.len();
                        turns
                            .retain(|turn| restore_codex_turn(&mut activity, &mut completed, turn));
                        if completed.len() != previous_completions {
                            save_completed_codex_threads(&completed);
                        }
                        restored_turns = turns;
                        next_restored_poll = Instant::now();
                    }
                    if !restored_turns.is_empty() && Instant::now() >= next_restored_poll {
                        next_restored_poll = Instant::now() + Duration::from_secs(2);
                        poll_restored_turns(&mut restored_turns, |event| {
                            revision += 1;
                            if apply(&mut SESSIONS.lock().unwrap(), event, Instant::now(), revision) {
                                next_expiry = publish(&app);
                            }
                        });
                    }
                    if Instant::now() >= next_thread_poll {
                        next_thread_poll = Instant::now() + Duration::from_millis(350);
                        if let Some(views) = &mut image_views {
                            if let Ok(views) = views.poll() {
                                let now = Instant::now();
                                let wall_time = timestamp();
                                let mut changed = false;
                                for view in views {
                                    revision += 1;
                                    changed |= apply_image_view(
                                        &CODEX_ACTIVITY.lock().unwrap(),
                                        &mut SESSIONS.lock().unwrap(),
                                        view,
                                        now,
                                        wall_time,
                                        revision,
                                    );
                                }
                                if changed {
                                    next_expiry = publish(&app);
                                }
                            }
                        }
                        let threads = codex_threads();
                        if threads != last_threads {
                            let _ = app.emit_to("main", "kuro-codex-threads", &threads);
                            last_threads = threads;
                        }
                    }
                    if next_expiry.is_some_and(|expiry| Instant::now() >= expiry) {
                        next_expiry = publish(&app);
                    }
                    let Ok((mut stream, _)) = listener.accept() else {
                        continue;
                    };
                    let _ = stream.set_nonblocking(false);
                    let _ = stream.set_write_timeout(Some(TIMEOUT));
                    let code = match read_event(&mut stream) {
                        Ok(Some((mut event, hook_delivery))) => {
                            confirm_codex_hook(&app, &event, hook_delivery);
                            if hook_delivery {
                                filter_codex_completion(&mut event, codex_unread::is_user_thread);
                            }
                            revision += 1;
                            if apply_hook(event, Instant::now(), revision) {
                                next_expiry = publish(&app);
                            }
                            "204 No Content".into()
                        }
                        Ok(None) => "204 No Content".into(),
                        Err(code) => format!("{code} Rejected"),
                    };
                    let _ = write!(
                        stream,
                        "HTTP/1.1 {code}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    );
                }
            })?;
        let codex_observer = codex_home().and_then(|home| {
            let (stop, rx) = std::sync::mpsc::channel();
            thread::Builder::new()
                .name("codex-local-state".into())
                .spawn(move || codex_unread::observe(&home, rx, outcome_tx))
                .ok()
                .map(|worker| (stop, worker))
        });
        *server = Some(Server {
            worker,
            stop: tx,
            codex_observer,
        });
    } else if !enabled {
        if let Some(server) = server.take() {
            let _ = server.stop.send(());
            if let Some((stop, worker)) = server.codex_observer {
                let _ = stop.send(());
                let _ = worker.join();
            }
            let _ = server.worker.join();
            SESSIONS.lock().unwrap().clear();
            CODEX_ACTIVITY.lock().unwrap().clear();
            *CODEX_TITLES.lock().unwrap() = None;
            let _ = app.emit_to("main", "kuro-codex-threads", &[] as &[CodexThread]);
            let _ = publish(app);
        }
    }
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum StartError {
    AddressInUse { port: u16 },
    Unavailable,
}

impl From<io::ErrorKind> for StartError {
    fn from(kind: io::ErrorKind) -> Self {
        match kind {
            io::ErrorKind::AddrInUse => Self::AddressInUse { port: PORT },
            _ => Self::Unavailable,
        }
    }
}

pub(crate) fn sync_setting(app: &AppHandle, requested: bool) -> bool {
    let error = match sync(app, requested) {
        Ok(()) if !requested => return false,
        Ok(()) => None,
        Err(err) => {
            eprintln!("Could not start the AI Integration Mode server: {err}");
            Some(StartError::from(err.kind()))
        }
    };
    let previous = std::mem::replace(&mut *START_ERROR.lock().unwrap(), error);
    if previous != error || error.is_some() {
        let _ = app.emit("kuro-companion-start-error", error);
    }
    error.is_none()
}

#[tauri::command]
pub(crate) fn get_companion_start_error() -> Option<StartError> {
    *START_ERROR.lock().unwrap()
}

#[tauri::command]
pub(crate) async fn get_companion_state() -> Result<Value, String> {
    // A cold snapshot can read several MiB of session_index.jsonl or wait for
    // the observer's title cache. Never take those locks on the event loop.
    tauri::async_runtime::spawn_blocking(|| {
        json!({
            "privacy": crate::input_hook::password_privacy_active(),
            "statuses": snapshot(),
            "threads": codex_threads(),
        })
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) async fn open_codex_thread(id: String) -> Result<(), String> {
    if !valid_codex_id(&id) {
        return Err("Invalid Codex conversation ID".into());
    }
    let completion = completed_codex_threads().lock().unwrap().get(&id).cloned();
    let unread_revision = codex_unread::visible_revision(&id);
    let url = format!("codex://threads/{id}");
    tauri::async_runtime::spawn_blocking(move || crate::updater::open_external_url(&url, true))
        .await
        .map_err(|err| err.to_string())?
        .map_err(|err| err.to_string())?;
    if let Some(revision) = unread_revision {
        codex_unread::dismiss(&id, &revision);
    }
    let mut threads = completed_codex_threads().lock().unwrap();
    if completion.is_some() && threads.get(&id) == completion.as_ref() {
        threads.remove(&id);
        save_completed_codex_threads(&threads);
    }
    Ok(())
}

#[cfg(any(windows, test))]
fn windows_codex_hook_command(path: &str, event: &str) -> String {
    // PowerShell needs a call operator to invoke a quoted executable path.
    format!("&'{}' --hook codex {event}", path.replace('\'', "''"))
}

fn hook_command(path: &str, provider: &str, event: &str) -> Result<String, String> {
    #[cfg(windows)]
    if provider == "codex" {
        return Ok(windows_codex_hook_command(path, event));
    }
    #[cfg(windows)]
    let quoted = {
        if path.contains(['%', '!', '"', '\r', '\n']) {
            return Err("Unsupported character in KuroFufu installation path".into());
        }
        format!("\"{path}\"")
    };
    #[cfg(not(windows))]
    let quoted = format!("'{}'", path.replace('\'', "'\\''"));
    Ok(format!("{quoted} --hook {provider} {event}"))
}

#[tauri::command]
pub(crate) fn get_companion_setup(provider: &str) -> Result<String, String> {
    // Codex is the only verified client in this beta. Other templates are available for testing.
    let exe = std::env::current_exe().map_err(|err| err.to_string())?;
    // An AppImage unmounts its inner executable after exiting.
    #[cfg(target_os = "linux")]
    let exe = std::env::var_os("APPIMAGE")
        .map(std::path::PathBuf::from)
        .filter(|path| path.is_absolute())
        .unwrap_or(exe);
    let path = exe.to_string_lossy();
    const COMMON_EVENTS: &[&str] = &[
        "UserPromptSubmit",
        "PreToolUse",
        "PostToolUse",
        "PostToolUseFailure",
        "Notification",
        "PermissionRequest",
        "Stop",
        "SessionEnd",
    ];
    let events: &[&str] = match provider {
        "codex" => &[
            "UserPromptSubmit",
            "PreToolUse",
            "PostToolUse",
            "Stop",
            "Interrupt",
            "SessionEnd",
        ],
        "claude" | "qwen" | "workbuddy" => COMMON_EVENTS,
        "deepseek" => &["UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"],
        "cursor" => &[
            "beforeSubmitPrompt",
            "preToolUse",
            "postToolUse",
            "postToolUseFailure",
            "stop",
            "sessionEnd",
        ],
        "antigravity" => &["PreInvocation", "PreToolUse", "PostToolUse", "Stop"],
        "http" | "doubao" => {
            let source = Source::parse(provider);
            return Ok(format!(
                "KuroFufu AI Integration Mode\nPOST http://127.0.0.1:{PORT}/agent/event\nContent-Type: application/json\n\n{}\n\nSend the matching status when a local task changes: reading, working, running, waiting, error, done, idle. Use the same non-sensitive session ID for one task. Send only source, session and status. If your client has lifecycle hooks, configure them to send these events; otherwise use a local command. A failed delivery should never stop the task.",
                json!({"source": source, "session": "example", "status": "working"})
            ));
        }
        _ => return Err("Unknown AI Integration Mode provider".into()),
    };
    let mut hooks = Map::new();
    for event in events {
        let command = hook_command(&path, provider, event)?;
        let handler = json!({ "type": "command", "command": command, "timeout": 3 });
        let handlers = match (provider, *event) {
            ("cursor", _) => json!([{ "command": command, "timeout": 3 }]),
            ("antigravity", "PreInvocation" | "Stop") => json!([handler]),
            _ => json!([{ "hooks": [handler] }]),
        };
        hooks.insert((*event).into(), handlers);
    }
    let config = match provider {
        "cursor" => json!({ "version": 1, "hooks": hooks }),
        "antigravity" => json!({ "kurofufu": hooks }),
        _ => json!({ "hooks": hooks }),
    };
    serde_json::to_string_pretty(&config).map_err(|err| err.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn occupied_companion_port_has_an_actionable_start_error() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let error = TcpListener::bind(listener.local_addr().unwrap()).unwrap_err();
        assert_eq!(
            serde_json::to_value(StartError::from(error.kind())).unwrap(),
            json!({ "kind": "addressInUse", "port": PORT })
        );
        assert_eq!(StartError::from(io::ErrorKind::PermissionDenied), StartError::Unavailable);
    }

    #[test]
    fn published_failure_overrides_a_completion_and_survives_dismissal_until_new_work() {
        let mut activity = BTreeMap::new();
        let mut completed = BTreeMap::from([("chat".into(), CodexCompletion::Timestamp(5))]);
        let failures = BTreeMap::from([(
            "chat".into(),
            codex_unread::PublishedFailure {
                turn: "failed".into(),
                at: 5,
            },
        )]);
        let visible = |activity: &_, completed: &_| {
            let mut threads = codex_thread_statuses(activity, completed, 4000);
            merge_codex_failures(&mut threads, activity, &failures);
            threads["chat"].1
        };
        assert_eq!(visible(&activity, &completed), CodexThreadStatus::Failed);
        completed.remove("chat");
        assert_eq!(visible(&activity, &completed), CodexThreadStatus::Failed);

        let retry = codex_hook("UserPromptSubmit", "chat", "retry", 4000);
        track_codex_activity(&mut activity, &mut completed, &retry);
        assert_eq!(visible(&activity, &completed), CodexThreadStatus::Running);
    }

    #[test]
    fn manual_unread_is_distinct_from_completion_and_keeps_new_turn_status() {
        let mut activity = BTreeMap::new();
        let mut completed = BTreeMap::new();
        let unread = [codex_unread::ManualUnread {
            id: "chat".into(),
            turn: "turn-1".into(),
            marked_at: 40,
            title: "Chat".into(),
        }];
        let statuses = |activity: &_, completed: &_, now| {
            let mut threads = codex_thread_statuses(activity, completed, now);
            merge_codex_unread(&mut threads, activity, &unread);
            threads
        };

        assert_eq!(
            statuses(&activity, &completed, 40)["chat"],
            (40, CodexThreadStatus::Unread)
        );
        for (hook, turn, time) in [("UserPromptSubmit", "turn-1", 1), ("Stop", "turn-1", 5)] {
            track_codex_activity(
                &mut activity,
                &mut completed,
                &codex_hook(hook, "chat", turn, time),
            );
        }
        assert_eq!(
            codex_thread_statuses(&activity, &completed, 5)["chat"],
            (5, CodexThreadStatus::Completed)
        );
        assert_eq!(
            statuses(&activity, &completed, 40)["chat"],
            (40, CodexThreadStatus::Unread)
        );

        let next = codex_hook("UserPromptSubmit", "chat", "turn-2", 10);
        track_codex_activity(&mut activity, &mut completed, &next);
        assert_eq!(
            statuses(&activity, &completed, 40)["chat"],
            (10, CodexThreadStatus::Running)
        );
        let done = codex_hook("Stop", "chat", "turn-2", 15);
        track_codex_activity(&mut activity, &mut completed, &done);
        assert_eq!(
            statuses(&activity, &completed, 40)["chat"],
            (15, CodexThreadStatus::Completed)
        );
    }

    #[test]
    fn codex_chat_list_survives_animation_expiry_capacity_and_tool_failure() {
        let mut sessions = BTreeMap::new();
        let mut activity = BTreeMap::new();
        let mut completed = BTreeMap::new();
        let start = Instant::now();
        for i in 0..=MAX_SESSIONS {
            let event = codex_hook("UserPromptSubmit", &format!("chat-{i:02}"), "turn-1", 1);
            track_codex_activity(&mut activity, &mut completed, &event);
            apply(&mut sessions, event, start, i as u64);
        }
        assert_eq!(sessions.len(), MAX_SESSIONS);
        assert!(!sessions.contains_key(&(Source::Codex, "chat-00".into())));
        let after_expiry = 181_000;
        let mut failed = codex_hook("PostToolUse", "chat-00", "turn-1", after_expiry);
        failed.status = Status::Error;
        track_codex_activity(&mut activity, &mut completed, &failed);
        apply(
            &mut sessions,
            failed,
            start + Duration::from_millis(after_expiry),
            30,
        );
        assert_eq!(sessions.len(), 1);
        let rows = codex_thread_statuses(&activity, &completed, after_expiry);
        assert_eq!(rows.len(), MAX_SESSIONS + 1);
        assert_eq!(rows["chat-00"].1, CodexThreadStatus::Error);
        let repeated = normalize(
            json!({"session_id":"chat-00", "turn_id":"turn-1", "tool_name":"Bash",
                "tool_response":{"exit_code":1}, "ts":after_expiry + 500}),
            Some("codex"),
            Some("PostToolUse"),
        )
        .unwrap();
        assert_eq!(repeated.status, Status::Error);
        track_codex_activity(&mut activity, &mut completed, &repeated);
        let progress = codex_hook("PreToolUse", "chat-00", "turn-1", after_expiry + 600);
        track_codex_activity(&mut activity, &mut completed, &progress);
        let end_of_feedback = after_expiry + CODEX_ERROR_FEEDBACK_MS;
        assert_eq!(
            codex_thread_statuses(&activity, &completed, end_of_feedback - 1)["chat-00"].1,
            CodexThreadStatus::Error
        );
        assert_eq!(
            codex_thread_statuses(&activity, &completed, end_of_feedback)["chat-00"].1,
            CodexThreadStatus::Running
        );
        let done = codex_hook("Stop", "chat-00", "turn-1", end_of_feedback + 1);
        assert_eq!(
            track_codex_activity(&mut activity, &mut completed, &done),
            Some(true)
        );
        assert_eq!(
            codex_thread_statuses(&activity, &completed, done.ts)["chat-00"].1,
            CodexThreadStatus::Completed
        );
    }

    fn codex_hook(hook: &str, chat: &str, turn: &str, ts: u64) -> Event {
        normalize(
            json!({"session_id": chat, "turn_id": turn, "ts": ts}),
            Some("codex"),
            Some(hook),
        )
        .unwrap()
    }

    #[test]
    fn image_history_updates_the_current_turn_but_cannot_replace_newer_work() {
        let mut activity = BTreeMap::new();
        let mut sessions = BTreeMap::new();
        let mut completions = BTreeMap::new();
        let now = Instant::now();
        let prompt = codex_hook("UserPromptSubmit", "chat", "new-turn", 10_000);
        track_codex_activity(&mut activity, &mut completions, &prompt);
        apply(&mut sessions, prompt, now, 1);
        let image = |turn: &str| codex_unread::ImageView {
            session: "chat".into(),
            turn: turn.into(),
            at: 10_500,
        };
        assert!(!apply_image_view(
            &activity,
            &mut sessions,
            image("old-turn"),
            now,
            10_600,
            2
        ));
        assert!(apply_image_view(
            &activity,
            &mut sessions,
            image("new-turn"),
            now,
            10_600,
            3
        ));
        let id = (Source::Codex, "chat".into());
        assert_eq!(sessions[&id].state.reading_kind, Some(ReadingKind::Image));

        let write = codex_hook("PreToolUse", "chat", "new-turn", 10_700);
        track_codex_activity(&mut activity, &mut completions, &write);
        apply(&mut sessions, write, now, 4);
        assert!(!apply_image_view(
            &activity,
            &mut sessions,
            image("new-turn"),
            now,
            10_800,
            5
        ));
        assert_eq!(sessions[&id].state.status, Status::Working);
    }

    #[test]
    fn canceled_stops_never_announce_completion() {
        for status in ["cancelled", "Canceled", "Interrupted", "aborted"] {
            let event = normalize(
                json!({"session_id": "chat", "status": status}),
                Some("codex"),
                Some("Stop"),
            ).unwrap();
            assert_eq!(event.status, Status::Idle);
        }
    }

    #[test]
    fn codex_chat_ignores_old_turn_endings_and_late_tool_results() {
        let mut activity = BTreeMap::new();
        let mut completed = BTreeMap::new();
        let mut deliver = |hook, turn, ts| {
            track_codex_activity(
                &mut activity,
                &mut completed,
                &codex_hook(hook, "chat", turn, ts),
            )
        };
        assert_eq!(deliver("Stop", "unseen", 1), None);
        assert_eq!(deliver("PreToolUse", "unseen", 2), None);
        assert_eq!(deliver("UserPromptSubmit", "turn-1", 2), Some(false));
        assert_eq!(deliver("UserPromptSubmit", "turn-2", 3), Some(false));
        assert_eq!(deliver("Stop", "turn-1", 4), None);
        assert_eq!(deliver("Stop", "turn-2", 5), Some(true));
        assert_eq!(deliver("PostToolUse", "turn-2", 6), None);
        assert_eq!(deliver("PreToolUse", "turn-2", 6), None);
        assert_eq!(deliver("Stop", "turn-2", 7), None);
        assert_eq!(deliver("PreToolUse", "turn-3", 8), Some(true));
        assert_eq!(deliver("Interrupt", "turn-3", 9), Some(false));
        assert_eq!(deliver("Stop", "turn-3", 10), None);
        assert!(codex_thread_statuses(&activity, &completed, 9).is_empty());
        let prompt = codex_hook("UserPromptSubmit", "chat", "", 10);
        track_codex_activity(&mut activity, &mut completed, &prompt);
        assert!(activity["chat"].turn_id.is_none());
        assert!(activity["chat"].running);
    }

    #[test]
    fn codex_index_uses_the_latest_valid_title_and_ignores_partial_lines() {
        let path = std::env::temp_dir().join(format!(
            "kurofufu-codex-index-{}-{}.jsonl",
            std::process::id(),
            timestamp()
        ));
        let index = concat!(
            "{\"id\":\"thread-1\",\"thread_name\":\"Original name\"}\n",
            "{\"id\":\"thread-1\",\"thread_name\":\"世界で一番\"}\n",
            "{\"id\":\"../../another/file\",\"thread_name\":\"Ignored\"}\n",
            "{\"id\":\"thread-2\""
        );
        std::fs::write(&path, index).unwrap();
        let result = read_codex_names(&path, index.len() as u64);
        std::fs::remove_file(path).unwrap();
        assert_eq!(
            result.unwrap(),
            BTreeMap::from([("thread-1".into(), "世界で一番".into())])
        );
    }

    #[test]
    fn codex_list_waits_for_a_title_and_excludes_hidden_threads() {
        use codex_unread::LocalThread;

        let real_title = "Named chat".to_owned();
        let index_title = "Latest indexed name".to_owned();
        let unnamed = LocalThread::User(None);
        let named = LocalThread::User(Some(real_title.clone()));
        assert_eq!(codex_display_title(None, None, None), None);
        assert_eq!(codex_display_title(None, Some(&unnamed), None), None);
        assert_eq!(
            codex_display_title(None, Some(&named), None),
            Some(&real_title)
        );
        assert_eq!(
            codex_display_title(Some(&index_title), Some(&named), None),
            Some(&index_title)
        );
        assert_eq!(
            codex_display_title(None, None, Some(&real_title)),
            Some(&real_title)
        );
        assert_eq!(
            codex_display_title(
                Some(&index_title),
                Some(&LocalThread::Hidden),
                Some(&real_title)
            ),
            None
        );
    }

    #[test]
    fn provider_hooks_map_to_the_six_visible_states() {
        for (provider, hook, tool, status) in [
            ("codex", "UserPromptSubmit", "", Status::Reading),
            ("qwen", "PreToolUse", "read_file", Status::Reading),
            ("codex", "PreToolUse", "apply_patch", Status::Working),
            ("cursor", "preToolUse", "Shell", Status::Running),
            ("claude", "PermissionRequest", "Bash", Status::Waiting),
            ("claude", "PostToolUseFailure", "Bash", Status::Error),
            ("codex", "Stop", "", Status::Done),
            ("codex", "Interrupt", "", Status::Idle),
        ] {
            let event = normalize(
                json!({"tool_name": tool, "session_id": "test-session", "prompt": "secret prompt"}),
                Some(provider),
                Some(hook),
            )
            .unwrap();
            assert_eq!(event.status, status, "{provider}/{hook}/{tool}");
            assert_eq!(event.session, "test-session");
            assert!(!serde_json::to_string(&event)
                .unwrap()
                .contains("secret prompt"));
        }
        let antigravity = normalize(
            json!({
                "hookEventName": "PreToolUse", "conversationId": "task",
                "toolCall": { "name": "run_command", "args": { "CommandLine": "npm test" } }
            }),
            Some("antigravity"),
            None,
        )
        .unwrap();
        assert_eq!(
            (antigravity.source, antigravity.status),
            (Source::Antigravity, Status::Running)
        );
        assert_eq!(antigravity.session, "task");
        let failed = normalize(
            json!({
                "hookEventName": "PostToolUse", "error": "exit status 1"
            }),
            Some("antigravity"),
            None,
        )
        .unwrap();
        assert_eq!(failed.status, Status::Error);
        let shell_read = normalize(
            json!({
                "hook_event_name": "PreToolUse", "tool_name": "Bash",
                "tool_input": { "command": "rg note src" }
            }),
            Some("codex"),
            None,
        )
        .unwrap();
        assert_eq!(shell_read.status, Status::Reading);
        assert!(normalize(json!({"event": "custom_unknown"}), None, None).is_none());
    }

    #[test]
    fn reading_boards_follow_tool_kind_and_survive_generic_tool_completion() {
        let hook = |phase, tool, input| {
            normalize(
                json!({"session_id": "chat", "tool_name": tool, "tool_input": input}),
                Some("codex"),
                Some(phase),
            )
            .unwrap()
        };
        let mut sessions = BTreeMap::new();
        let now = Instant::now();
        let id = (Source::Codex, "chat".to_owned());
        for (index, (phase, tool, input, kind)) in [
            (
                "PreToolUse",
                "view_image",
                json!({"path": "asset.png"}),
                ReadingKind::Image,
            ),
            ("PostToolUse", "exec", json!({}), ReadingKind::Image),
            (
                "PreToolUse",
                "mcp__filesystem__read_file",
                json!({"path": "README.md"}),
                ReadingKind::File,
            ),
            (
                "PostToolUse",
                "read_file",
                json!({"file_path": "src/main.ts"}),
                ReadingKind::Code,
            ),
            (
                "PreToolUse",
                "Bash",
                json!({"command": "head -n 5 README.md"}),
                ReadingKind::File,
            ),
            (
                "PreToolUse",
                "exec_command",
                json!({"command": "nl src/main.rs"}),
                ReadingKind::Code,
            ),
        ]
        .into_iter()
        .enumerate()
        {
            let event = hook(phase, tool, input);
            assert_eq!(event.status, Status::Reading);
            let wire = serde_json::to_value(event).unwrap();
            assert!(wire.get("tool_input").is_none());
            let forwarded = normalize(wire, None, None).unwrap();
            assert!(apply(&mut sessions, forwarded, now, index as u64 + 1));
            assert_eq!(sessions[&id].state.reading_kind, Some(kind));
        }
        let run = hook(
            "PreToolUse",
            "Bash",
            json!({"command": "cat README.md | head"}),
        );
        assert_eq!(run.status, Status::Running);
        assert_eq!(run.reading_kind, None);
    }

    #[test]
    fn a_successful_codex_edit_survives_the_hook_forwarding_with_its_own_revision() {
        let edit = |hook, failed| {
            normalize(json!({"session_id": "chat", "tool_name": "apply_patch", "tool_response": {"isError": failed}, "ts": 1}), Some("codex"), Some(hook)).unwrap()
        };
        let mut sessions = BTreeMap::new();
        let now = Instant::now();
        let id = (Source::Codex, "chat".into());
        apply(&mut sessions, edit("PreToolUse", false), now, 1);
        assert_eq!(sessions[&id].state.status, Status::Working);
        assert!(!sessions[&id].state.write_completed);

        let completed = edit("PostToolUse", false);
        let forwarded = normalize(serde_json::to_value(completed).unwrap(), None, None).unwrap();
        apply(&mut sessions, forwarded, now + Duration::from_millis(25), 2);
        let updated = &sessions[&id].state;
        assert_eq!(updated.status, Status::Working);
        assert_eq!(updated.revision, 2);
        assert!(updated.write_completed);

        let failure = edit("PostToolUse", true);
        assert_eq!(failure.status, Status::Error);
        assert!(!failure.write_completed);
        let reading = normalize(
            json!({"tool_name": "Bash", "tool_input": {"command": "rg text src"}}),
            Some("codex"),
            Some("PostToolUse"),
        )
        .unwrap();
        assert_eq!(reading.status, Status::Reading);
        assert!(!reading.write_completed);
    }

    #[test]
    fn codex_permission_hooks_do_not_turn_running_commands_into_user_prompts() {
        let mut activity = BTreeMap::new();
        let mut completed = BTreeMap::new();
        let running = codex_hook("PreToolUse", "chat", "turn", 1);
        track_codex_activity(&mut activity, &mut completed, &running);
        for phase in ["PermissionRequest", "PermissionDenied", "Notification"] {
            let payload = json!({
                "hook_event_name": phase, "session_id": "chat", "turn_id": "turn", "ts": 2,
                "tool_name": "Bash", "permission_mode": "default",
                "approvals_reviewer": "auto_review",
                "tool_input": { "description": "May need approval" }, "status": "waiting",
            });
            assert!(normalize(payload.clone(), Some("codex"), Some(phase)).is_none());
            assert!(normalize(payload, Some("codex"), None).is_none());
        }
        let legacy = json!({"source": "Codex", "session": "chat", "turn_id": "turn", "ts": 3,
            "status": "waiting", "interaction_candidate": true});
        assert!(normalize(legacy, None, None).is_none());
        assert_eq!(
            codex_thread_statuses(&activity, &completed, 3)["chat"].1,
            CodexThreadStatus::Running
        );
    }

    #[test]
    fn codex_question_events_leave_the_running_session_unchanged() {
        let mut activity = BTreeMap::new();
        let mut completed = BTreeMap::new();
        let running = codex_hook("UserPromptSubmit", "chat", "turn", 1);
        track_codex_activity(&mut activity, &mut completed, &running);

        for tool in ["request_user_input", "request_user_input_async"] {
            for phase in ["PreToolUse", "PostToolUse"] {
                let raw = json!({
                    "hook_event_name": phase, "tool_name": tool,
                    "session_id": "chat", "turn_id": "turn", "ts": 2,
                    "tool_input": {"questions": [
                        {"id": "choice", "header": "Choice", "question": "Choose an option", "options": [
                            {"label": "First", "description": "Use the first option"},
                            {"label": "Second", "description": "Use the second option"}
                        ]}
                    ]}
                });
                assert!(
                    normalize(raw, Some("codex"), None).is_none(),
                    "{phase} {tool}"
                );
            }
        }
        for status in ["waiting", "approval"] {
            let wire = json!({"source": "Codex", "session": "chat", "turn_id": "turn",
                "ts": 3, "status": status, "user_input_candidate": true});
            assert!(normalize(wire, None, None).is_none());
        }
        assert_eq!(
            codex_thread_statuses(&activity, &completed, 3)["chat"].1,
            CodexThreadStatus::Running
        );
        let done = codex_hook("Stop", "chat", "turn", 4);
        track_codex_activity(&mut activity, &mut completed, &done);
        assert_eq!(
            codex_thread_statuses(&activity, &completed, done.ts)["chat"].1,
            CodexThreadStatus::Completed
        );
    }

    #[test]
    fn sessions_ignore_old_events_and_deduplicate_status_without_losing_other_sessions() {
        let mut sessions = BTreeMap::new();
        let now = Instant::now();
        let event = |session, status, ts, tool_event| Event {
            source: Source::Codex,
            session: String::from(session),
            status,
            ts,
            tool_event,
            starts_work: false,
            turn_id: None,
            write_completed: false,
            reading_kind: None,
        };
        assert!(apply(
            &mut sessions,
            event("a", Status::Working, 10, true),
            now,
            1
        ));
        assert!(apply(
            &mut sessions,
            event("b", Status::Running, 11, true),
            now,
            2
        ));
        assert!(apply(
            &mut sessions,
            event("a", Status::Done, 15, false),
            now,
            3
        ));
        assert!(!apply(
            &mut sessions,
            event("a", Status::Running, 12, true),
            now,
            4
        ));
        assert!(!apply(
            &mut sessions,
            event("a", Status::Working, 16, true),
            now,
            5
        ));
        assert!(apply(
            &mut sessions,
            event("a", Status::Done, 17, false),
            now,
            6
        ));
        assert_eq!(sessions[&(Source::Codex, "a".into())].state.revision, 3);
        assert_eq!(sessions[&(Source::Codex, "a".into())].state.session_key, 1);
        assert_eq!(sessions[&(Source::Codex, "b".into())].state.session_key, 2);
        assert_eq!(
            sessions[&(Source::Codex, "b".into())].state.status,
            Status::Running
        );
        assert!(apply(
            &mut sessions,
            event("a", Status::Reading, 18, false),
            now,
            7
        ));
        assert_eq!(sessions[&(Source::Codex, "a".into())].state.revision, 7);
    }

    #[test]
    fn only_a_codex_hook_delivery_for_a_real_session_confirms_setup() {
        for (source, session, header, expected) in [
            ("Codex", "codex-session", "X-KuroFufu-Delivery: hook\r\n", true),
            ("Codex", "codex-session", "", false),
            ("Codex", "kurofufu-setup", "X-KuroFufu-Delivery: hook\r\n", false),
            ("Claude Code", "claude-session", "X-KuroFufu-Delivery: hook\r\n", false),
        ] {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
            let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
            let body = json!({ "source": source, "session": session, "status": "reading" }).to_string();
            write!(client, "POST /agent/event HTTP/1.1\r\nHost: 127.0.0.1:{PORT}\r\nContent-Type: application/json\r\n{header}Content-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            let delivery = read_event(&mut listener.accept().unwrap().0).unwrap();
            if session == SETUP_TEST_SESSION {
                assert!(delivery.is_none(), "the setup probe must not trigger a reaction");
            }
            let confirmed = delivery.is_some_and(|(event, hook)| confirms_codex_hook(&event, hook));
            assert_eq!(confirmed, expected, "{source}/{session}");
        }
    }

    #[test]
    fn http_validates_loopback_host_origin_body_and_method() {
        let request = |method, path, host, extra, body: &str| {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
            let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
            write!(client, "{method} {path} HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\n{extra}Content-Length: {}\r\n\r\n{body}", body.len()).unwrap();
            read_event(&mut listener.accept().unwrap().0)
                .map(|event| event.map(|(event, _)| event.status))
        };
        let body = r#"{"status":"waiting","source":"WorkBuddy"}"#;
        for route in ["/hook", "/agent/event"] {
            assert_eq!(
                request("POST", route, "127.0.0.1:27422", "", body),
                Ok(Some(Status::Waiting))
            );
        }
        assert_eq!(
            request("POST", "/hook", "evil.invalid:27422", "", body),
            Err(403)
        );
        assert_eq!(
            request(
                "POST",
                "/hook",
                "127.0.0.1:27422",
                "Origin: https://example.com\r\n",
                body
            ),
            Err(403)
        );
        assert_eq!(
            request("GET", "/hook", "127.0.0.1:27422", "", body),
            Err(405)
        );
        assert_eq!(
            request("POST", "/hook", "127.0.0.1:27422", "", "not-json"),
            Err(400)
        );
        assert_eq!(
            request(
                "POST",
                "/hook",
                "127.0.0.1:27422",
                "",
                &"x".repeat(REQUEST_MAX + 1)
            ),
            Err(413)
        );
    }

    #[test]
    fn windows_codex_hook_invokes_the_quoted_path_in_powershell() {
        assert_eq!(
            windows_codex_hook_command(r"C:\Program Files\Fufu's $Desk\KuroFufu.exe", "UserPromptSubmit"),
            r"&'C:\Program Files\Fufu''s $Desk\KuroFufu.exe' --hook codex UserPromptSubmit"
        );
    }

    #[test]
    fn copied_setup_uses_each_clients_hook_schema() {
        let codex: Value = serde_json::from_str(&get_companion_setup("codex").unwrap()).unwrap();
        let command = codex["hooks"]["PreToolUse"][0]["hooks"][0]["command"]
            .as_str()
            .unwrap();
        assert!(command.ends_with("--hook codex PreToolUse"));
        #[cfg(windows)]
        assert!(command.starts_with("&'"));
        assert!(codex["hooks"]["PermissionRequest"].is_null());
        let cursor: Value = serde_json::from_str(&get_companion_setup("cursor").unwrap()).unwrap();
        assert_eq!(cursor["version"], 1);
        let antigravity: Value =
            serde_json::from_str(&get_companion_setup("antigravity").unwrap()).unwrap();
        assert!(antigravity["kurofufu"]["PreInvocation"][0]["command"].is_string());
        assert!(antigravity["kurofufu"]["PreToolUse"][0]["hooks"][0]["command"].is_string());
        let deepseek: Value =
            serde_json::from_str(&get_companion_setup("deepseek").unwrap()).unwrap();
        assert!(deepseek["hooks"]["Stop"][0]["hooks"][0]["command"].is_string());
        assert!(deepseek["hooks"]["PermissionRequest"].is_null());

        assert!(cursor["hooks"]["stop"][0]["command"]
            .as_str()
            .unwrap()
            .ends_with("--hook cursor stop"));
    }
}
