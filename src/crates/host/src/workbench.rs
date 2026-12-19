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
use crate::extension::{HostContext, ProductExtension, WebRoute, WebState};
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

    fn url(&self) -> Option<String> {
        let state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        state
            .as_ref()
            .map(|running| format!("http://127.0.0.1:{}/?t={}", running.port, running.token))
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
        (host.web_routes)(vec![(WebRoute::Local, WebState::Ready)]);
        Ok(())
    }

    fn request(&self, _method: &str, _params: Value) -> Result<Value, String> {
        Err("The Muse workbench has no settings requests".into())
    }

    fn open_web(&self, route: WebRoute) -> Result<Option<String>, String> {
        if route != WebRoute::Local {
            return Err("Only the local route is served by the Muse build".into());
        }
        let url = self.url().ok_or("The workbench is not running yet")?;
        open_browser(&url)?;
        Ok(None)
    }

    fn stop(&self) {}
}

fn bind() -> Result<TcpListener, String> {
    TcpListener::bind(("127.0.0.1", PORT))
        .or_else(|_| TcpListener::bind(("127.0.0.1", 0)))
        .map_err(|error| error.to_string())
}

fn open_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = std::process::Command::new("open");
        command.arg(url);
        command
    };
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = std::process::Command::new("cmd");
        command.args(["/C", "start", "", url]);
        command
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let mut command = {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(url);
        command
    };
    command
        .spawn()
        .map(|_| ())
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
