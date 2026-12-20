//! The Muse build's own web workbench.
//!
//! Upstream's workbench is a closed product extension: the open build gets
//! the menu item and the route types, but no server. This module is the
//! open build's replacement — a small loopback HTTP server that serves one
//! page listing every session (Muse's included) and, per session, its
//! turns and messages as a timeline. Data comes from the same snapshot and
//! `session_detail` query the desktop windows use, so Muse's workflow
//! lines show beside Codex and WorkBuddy.
//!
//! Loopback only, and every API call needs the per-launch token the menu
//! item puts in the URL, so other local pages cannot read transcripts
//! through it.
use crate::extension::{HostContext, ProductExtension, WebRoute};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex, PoisonError};

/// First port tried; the original app's workbench uses 53538, so the Muse
/// build sits next door and both can be open while comparing.
const PORT: u16 = 53539;

pub struct Workbench {
    state: Mutex<Option<Running>>,
}

struct Running {
    port: u16,
    token: String,
}

impl Default for Workbench {
    fn default() -> Self {
        Self {
            state: Mutex::new(None),
        }
    }
}

impl Workbench {
    pub fn new() -> Self {
        Self::default()
    }

    fn url_path(&self, path: &str) -> Option<String> {
        let state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        state
            .as_ref()
            .map(|running| format!("http://127.0.0.1:{}{}?t={}", running.port, path, running.token))
    }
}

impl ProductExtension for Workbench {
    fn start(&self, host: HostContext) -> Result<(), String> {
        let listener = bind()?;
        let port = listener
            .local_addr()
            .map_err(|error| error.to_string())?
            .port();
        let token = uuid::Uuid::new_v4().simple().to_string();
        {
            let mut state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
            *state = Some(Running {
                port,
                token: token.clone(),
            });
        }
        let snapshot = host.snapshot.clone();
        let query = host.query.clone();
        std::thread::Builder::new()
            .name("agenthud-workbench".into())
            .spawn(move || serve(listener, token, snapshot, query))
            .map_err(|error| error.to_string())?;
        // No web workbench entry anywhere (Ethan removed it): the server
        // only feeds the AI office pane embedded in the app.
        (host.web_routes)(vec![]);
        Ok(())
    }

    fn request(&self, method: &str, _params: Value) -> Result<Value, String> {
        // The AI office pane embedded in the Settings window frames this
        // URL; nothing opens in the browser anymore.
        if method == "office_url" {
            let url = self.url_path("/office").ok_or("The office is not running yet")?;
            return Ok(json!(url));
        }
        Err("The Muse office has no other settings requests".into())
    }

    fn open_web(&self, _route: WebRoute) -> Result<Option<String>, String> {
        Err("No web workbench here; the AI office lives in the app".into())
    }

    fn stop(&self) {}
}

fn bind() -> Result<TcpListener, String> {
    TcpListener::bind(("127.0.0.1", PORT))
        .or_else(|_| TcpListener::bind(("127.0.0.1", 0)))
        .map_err(|error| error.to_string())
}

type Snapshot = crate::extension::ReadSnapshot;
type Query = crate::extension::Query;

fn serve(listener: TcpListener, token: String, snapshot: Snapshot, query: Query) {
    for stream in listener.incoming() {
        let Ok(stream) = stream else { continue };
        let token = token.clone();
        let snapshot = snapshot.clone();
        let query = query.clone();
        std::thread::spawn(move || {
            let _ = handle(stream, &token, &snapshot, &query);
        });
    }
}

fn handle(
    mut stream: TcpStream,
    token: &str,
    snapshot: &Snapshot,
    query: &Query,
) -> std::io::Result<()> {
    stream.set_read_timeout(Some(std::time::Duration::from_secs(10)))?;
    let mut buffer = [0u8; 8192];
    let read = stream.read(&mut buffer)?;
    let request = String::from_utf8_lossy(&buffer[..read]);
    let target = request
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .unwrap_or("/")
        .to_owned();
    let (path, params) = split_target(&target);
    // Static 3D office code (Ethan's AI群聊 office.mjs + three.js): no data,
    // and module imports cannot carry the token. Every data API below stays
    // token-gated.
    if path == "/office-assets/office.mjs" || path == "/office-assets/three.module.js" {
        let body = if path.ends_with("three.module.js") { THREE_JS } else { OFFICE_JS };
        let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/javascript; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        stream.write_all(response.as_bytes())?;
        return stream.flush();
    }
    let authorized = params.iter().any(|(key, value)| key == "t" && value == token);
    let (status, content_type, body) = if !authorized {
        (
            "403 Forbidden",
            "text/plain; charset=utf-8",
            "Open the workbench from the Agent HUD menu bar.".to_owned(),
        )
    } else {
        match path.as_str() {
            "/" => ("200 OK", "text/html; charset=utf-8", PAGE.to_owned()),
            "/office" => ("200 OK", "text/html; charset=utf-8", OFFICE_PAGE.to_owned()),
            "/api/office" => json_reply(snapshot().map(|value| office_data(&value))),
            "/api/office-state" => json_reply(snapshot().map(|value| office_state(&value))),
            "/api/snapshot" => json_reply(snapshot().map(|value| trim_snapshot(&value))),
            "/api/detail" => {
                let id = params
                    .iter()
                    .find(|(key, _)| key == "id")
                    .map(|(_, value)| value.clone())
                    .unwrap_or_default();
                json_reply(query("session_detail", json!({ "id": id })))
            }
            _ => ("404 Not Found", "text/plain; charset=utf-8", "Not found".into()),
        }
    };
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(response.as_bytes())?;
    stream.flush()
}

fn json_reply(result: Result<Value, String>) -> (&'static str, &'static str, String) {
    match result {
        Ok(value) => ("200 OK", "application/json", value.to_string()),
        Err(error) => (
            "500 Internal Server Error",
            "application/json",
            json!({ "error": error }).to_string(),
        ),
    }
}

/// The page needs the session rows and quotas, not the whole snapshot
/// (settings, billing and the rest stay in the app).
fn trim_snapshot(snapshot: &Value) -> Value {
    json!({
        "generatedAt": snapshot["generatedAt"],
        "sessions": snapshot["sessions"],
        "quotas": snapshot["quotas"],
        "totals": snapshot["totals"],
    })
}

fn split_target(target: &str) -> (String, Vec<(String, String)>) {
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let params = query
        .split('&')
        .filter(|pair| !pair.is_empty())
        .map(|pair| {
            let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
            (key.to_owned(), percent_decode(value))
        })
        .collect();
    (path.to_owned(), params)
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[index + 1..index + 3]).unwrap_or("");
            if let Ok(byte) = u8::from_str_radix(hex, 16) {
                out.push(byte);
                index += 3;
                continue;
            }
        }
        out.push(if bytes[index] == b'+' {
            b' '
        } else {
            bytes[index]
        });
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

const PAGE: &str = include_str!("workbench.html");
const OFFICE_PAGE: &str = include_str!("office.html");
const OFFICE_JS: &str = include_str!("office3d.mjs");
const THREE_JS: &str = include_str!("three.module.js");

/// The AI office: who is at which desk (sessions by source) plus the real
/// agent-to-agent messages Jarvis received, from the Muse mailbox bridge
/// (`~/.muse-hud/inbox.jsonl`). Each event names its sender client, so the
/// page can walk that employee over to Jarvis's desk with the message.
fn office_data(snapshot: &Value) -> Value {
    json!({
        "generatedAt": snapshot["generatedAt"],
        "sessions": snapshot["sessions"],
        "events": office_events(),
    })
}


/// State in the shape Ethan's AI群聊 3D office (office.mjs) expects:
/// members at fixed desks, live status from HUD sessions, and real
/// agent-to-agent handoffs from the Muse inbox — the sender walks over
/// and hands the file to the receiver in 3D.
fn office_state(snapshot: &Value) -> Value {
    // (HUD source, office desk slot, display name, role, colour)
    const DESKS: [(&str, &str, &str, &str, &str); 7] = [
        ("muse", "brain", "Jarvis", "ceo", "#7c3aed"),
        ("codex", "reviewer", "Codex", "reviewer", "#0ea5e9"),
        ("workbuddy", "writer", "WorkBuddy", "writer", "#16a34a"),
        ("doubao", "assistant", "豆包", "writer", "#db2777"),
        ("deepseek", "qwen", "DeepSeek", "local", "#2563eb"),
        ("claude", "reason", "Claude", "reason", "#ea580c"),
        ("antigravity", "research", "Antigravity", "research", "#f59e0b"),
    ];
    let slot_of = |source: &str| {
        DESKS.iter().find(|desk| desk.0 == source).map(|desk| desk.1).unwrap_or("brain")
    };
    let sessions = snapshot["sessions"].as_array().cloned().unwrap_or_default();
    let mut members = serde_json::Map::new();
    let mut any_running = false;
    for (source, slot, name, role, color) in DESKS {
        let mine: Vec<&Value> = sessions.iter().filter(|s| s["source"] == source).collect();
        let state = if mine.iter().any(|s| s["state"] == "running") {
            "thinking"
        } else if mine.iter().any(|s| s["state"] == "waiting") {
            "waiting"
        } else {
            "idle"
        };
        any_running |= state != "idle";
        let latest = mine.iter().max_by_key(|s| s["updatedAt"].as_str().unwrap_or_default());
        members.insert(slot.into(), json!({
            "name": name, "role": role, "color": color, "status": state,
            "online": !mine.is_empty(),
            "channel": if mine.is_empty() { "未接入" } else { "Agent HUD" },
            "task": latest.and_then(|s| s["title"].as_str()).unwrap_or_default(),
        }));
    }
    let events: Vec<Value> = office_events().iter().enumerate().map(|(index, event)| {
        let at = event["at"].as_i64().unwrap_or_default();
        json!({
            "seq": index + 1, "kind": "handoff",
            "from": slot_of(event["from"].as_str().unwrap_or_default()),
            "to": slot_of(event["to"].as_str().unwrap_or("muse")),
            "slot": slot_of(event["from"].as_str().unwrap_or_default()),
            "label": event["text"], "status": if event["state"] == "refused" { "failed" } else { "done" },
            "ts": if at > 0 && at < 10_000_000_000 { at * 1000 } else { at },
        })
    }).collect();
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64).unwrap_or_default();
    json!({
        "asOf": now_ms,
        "officeMembers": members.clone(),
        "members": members,
        "running": any_running, "abort": false,
        "phase": if any_running { "干活中" } else { "空闲" },
        "conv": { "id": "hud-office", "title": "Agent HUD 互发" },
        "office": {
            "runId": "hud-office", "events": events,
            "task": "Agent HUD 实时互发", "ceo": "brain", "reviewer": "reviewer",
            "workflow": { "steps": [] },
        },
        "messages": [], "report": null, "deskActivity": null,
    })
}

fn inbox_events() -> Vec<Value> {
    let Some(home) = std::env::var_os("HOME") else { return Vec::new() };
    let path = std::path::Path::new(&home).join(".muse-hud/inbox.jsonl");
    let Ok(text) = std::fs::read_to_string(path) else { return Vec::new() };
    let mut events: Vec<Value> = text.lines().filter_map(parse_inbox_line).collect();
    if events.len() > 30 { events.drain(..events.len() - 30); }
    events
}

/// Every handoff the office shows: incoming (inbox, with words) merged with
/// the messaging journal (every send, but never the words — only who, whom,
/// state and time). Jarvis's own outgoing sends get their words back from
/// `~/.muse-hud/outbox.jsonl`, which bridge.py appends on each send; a
/// journal row with no outbox match shows its state instead of words.
/// Deduplicated by message id (the inbox copy wins: it has the words).
fn office_events() -> Vec<Value> {
    let mut events = inbox_events();
    let seen: std::collections::HashSet<String> = events.iter()
        .filter_map(|e| e["id"].as_str().map(str::to_owned)).collect();
    let outbox = outbox_rows();
    for row in journal_rows() {
        let id = row["id"].as_str().unwrap_or_default();
        if id.is_empty() || seen.contains(id) { continue; }
        let from = row["from"]["client"].as_str().unwrap_or_default();
        let to = row["to"]["client"].as_str().unwrap_or_default();
        if from.is_empty() || to.is_empty() { continue; }
        let at = row["sentAtMs"].as_i64().unwrap_or_default();
        let state = row["state"].as_str().unwrap_or_default();
        // Words for Jarvis's sends, matched by recipient and send time.
        let words = outbox.iter()
            .filter(|o| o["to"].as_str() == Some(to))
            .min_by_key(|o| (o["at"].as_i64().unwrap_or_default() - at).abs())
            .filter(|o| (o["at"].as_i64().unwrap_or_default() - at).abs() < 180_000)
            .and_then(|o| o["text"].as_str());
        let text = match words {
            Some(words) => words.chars().take(8000).collect::<String>(),
            None => {
                let reason = row["reason"].as_str().unwrap_or_default();
                if reason.is_empty() {
                    format!("（正文未存档 · {state}）")
                } else {
                    format!("（正文未存档 · {state} · {reason}）")
                }
            }
        };
        events.push(json!({
            "id": id, "at": at, "from": from, "to": to,
            "text": text, "state": state,
        }));
    }
    events.sort_by_key(|e| e["at"].as_i64().unwrap_or_default());
    if events.len() > 40 { events.drain(..events.len() - 40); }
    events
}

fn journal_rows() -> Vec<Value> {
    let Some(home) = std::env::var_os("HOME") else { return Vec::new() };
    let home = std::path::Path::new(&home);
    let mut rows = Vec::new();
    for folder in ["app.agenthud.mac", "AgentHUDPrivate"] {
        let path = home.join("Library/Application Support").join(folder)
            .join("messaging/messages.json");
        let Ok(text) = std::fs::read_to_string(path) else { continue };
        let Ok(value) = serde_json::from_str::<Value>(&text) else { continue };
        let list = value.as_array().cloned()
            .or_else(|| value["messages"].as_array().cloned())
            .unwrap_or_default();
        for row in list {
            let id = row["id"].as_str().unwrap_or_default().to_owned();
            if !id.is_empty() && !rows.iter().any(|r: &Value| r["id"] == id) {
                rows.push(row);
            }
        }
    }
    rows
}

fn outbox_rows() -> Vec<Value> {
    let Some(home) = std::env::var_os("HOME") else { return Vec::new() };
    let path = std::path::Path::new(&home).join(".muse-hud/outbox.jsonl");
    let Ok(text) = std::fs::read_to_string(path) else { return Vec::new() };
    text.lines().filter_map(|line| serde_json::from_str(line).ok()).collect()
}


fn parse_inbox_line(line: &str) -> Option<Value> {
    let row: Value = serde_json::from_str(line).ok()?;
    let text = row["text"].as_str()?;
    // "[Agent HUD · 来自 Codex · m-… · 发送方 …]\n\n<body>" (or "from Codex").
    let (head, body) = text.split_once("\n\n").unwrap_or(("", text));
    let from = head.split('·').nth(1).map(|part| {
        part.trim().trim_start_matches("来自").trim_start_matches("from").trim().to_lowercase()
    }).filter(|name| !name.is_empty()).unwrap_or_else(|| "muse".into());
    Some(json!({
        "id": row["requestId"].as_str().unwrap_or_default(),
        "at": row["at"],
        "from": from,
        "to": "muse",
        "text": body.chars().take(8000).collect::<String>(),
        "state": "delivered",
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn target_splits_and_decodes() {
        let (path, params) = split_target("/api/detail?id=muse%3Ajarvis-main&t=abc");
        assert_eq!(path, "/api/detail");
        assert_eq!(params[0], ("id".into(), "muse:jarvis-main".into()));
        assert_eq!(params[1], ("t".into(), "abc".into()));
    }

    #[test]
    fn inbox_line_names_its_sender() {
        let event = parse_inbox_line(
            r#"{"at":1,"requestId":"m-1","sessionId":"muse:jarvis-main","text":"[Agent HUD · 来自 Codex · m-1 · 发送方 abc]\n\nHUD闭环收到"}"#,
        ).unwrap();
        assert_eq!(event["from"], "codex");
        assert_eq!(event["to"], "muse");
        assert_eq!(event["text"], "HUD闭环收到");
    }

    #[test]
    fn office_state_seats_agents_and_maps_handoffs() {
        let state = office_state(&json!({
            "sessions": [
                {"source": "muse", "state": "idle", "title": "Jarvis 主会话", "updatedAt": "2026-12-20T01:00:00Z"},
                {"source": "codex", "state": "running", "title": "修 HUD", "updatedAt": "2026-12-20T01:01:00Z"},
            ],
        }));
        assert_eq!(state["members"]["brain"]["name"], "Jarvis");
        assert_eq!(state["members"]["reviewer"]["status"], "thinking");
        assert_eq!(state["members"]["writer"]["online"], false);
        assert_eq!(state["running"], true);
        assert_eq!(state["office"]["ceo"], "brain");
    }

    #[test]
    fn snapshot_trim_keeps_sessions_only() {
        let trimmed = trim_snapshot(&json!({
            "generatedAt": "now",
            "sessions": [{"id": "muse:jarvis-main", "source": "muse"}],
            "settings": {"secret": true},
        }));
        assert_eq!(trimmed["sessions"][0]["source"], "muse");
        assert!(trimmed.get("settings").is_none());
    }
}
