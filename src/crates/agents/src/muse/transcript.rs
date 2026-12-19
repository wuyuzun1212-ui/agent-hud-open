//! Muse mailbox session reducer (`~/.muse-hud/sessions.jsonl`).
//!
//! The Jarvis bridge writes one JSON object per line naming a cloud session:
//! its id, title and when it last moved. Field spellings are the bridge's to
//! choose, so the common ones are all read (`id`/`sessionId`, `title`/`name`,
//! `updated`/`updatedAt`/`timestamp`, as an ISO date or epoch seconds or
//! milliseconds). An id may already carry its `muse:` prefix.
//!
//! The file is one log to the engine, so it surfaces one session: the line
//! with the latest `updated` wins, and a later line for that same session
//! refreshes its title and clock. A line with no id is not a session.
use crate::sessions::There;
use crate::transcript::live::newer;
use crate::transcript::{first, text};
use crate::Log;
use serde_json::{json, Value};

/// The raw id in a line, without the `muse:` prefix it may already carry.
fn raw_id(value: &Value) -> Option<&str> {
    let id = text(first(
        value,
        &["id", "sessionId", "session_id", "sessionID", "sid"],
    )?)?;
    Some(id.strip_prefix("muse:").unwrap_or(id))
}

/// A time as epoch milliseconds: an ISO date, or epoch seconds or
/// milliseconds, as a number or a numeric string.
fn moment(value: &Value) -> Option<i64> {
    if let Some(date) = text(value) {
        if let Some(at) = crate::transcript::metering::date_ms(date) {
            return Some(at);
        }
    }
    let number = value
        .as_f64()
        .or_else(|| text(value).and_then(|s| s.parse().ok()))
        .filter(|n| n.is_finite() && *n > 0.0)?;
    // Epoch seconds for any plausible session date stay below 10^11;
    // epoch milliseconds are above it.
    Some(if number < 100_000_000_000.0 {
        (number * 1000.0) as i64
    } else {
        number as i64
    })
}

fn flag(value: &Value, keys: &[&str], status: &str) -> bool {
    keys.iter().any(|key| value[*key] == true)
        || text(&value["status"]).is_some_and(|s| s.eq_ignore_ascii_case(status))
        || text(&value["state"]).is_some_and(|s| s.eq_ignore_ascii_case(status))
}

impl Log {
    pub fn muse(&mut self, v: &Value) {
        let Some(raw) = raw_id(v) else {
            return;
        };
        let at = first(
            v,
            &[
                "updated",
                "updatedAt",
                "updated_at",
                "lastUpdated",
                "last_updated",
                "modified",
                "lastMessageAt",
                "last_message_at",
                "timestamp",
                "ts",
                "time",
                "createdAt",
                "created_at",
                "created",
            ],
        )
        .and_then(moment);
        // One log, one session: another session's line takes over only when
        // it moved later than the one already read.
        let mine = format!("muse:{raw}");
        if self.observed && self.id != mine {
            let known = self.source_state["museUpdatedMs"].as_i64();
            if at.is_none_or(|at| known.is_some_and(|known| at <= known)) {
                return;
            }
            self.naming.clear_name();
        }
        self.own_id(raw);
        self.observed = true;
        self.naming.fallback(format!("Muse · {raw}"));
        if let Some(title) = first(
            v,
            &["title", "name", "sessionTitle", "thread_name", "label"],
        ) {
            self.naming.name(0, text(title));
        }
        if let Some(model) = first(v, &["model", "modelId", "model_id"]).and_then(text) {
            self.model = model.into();
        }
        if let Some(cwd) = first(v, &["cwd", "workingDirectory", "working_directory", "workspace"])
            .and_then(text)
        {
            self.cwd = Some(cwd.into());
        }
        if let Some(parent) =
            first(v, &["parentId", "parent_id", "parentSessionId"]).and_then(text)
        {
            let parent = parent.strip_prefix("muse:").unwrap_or(parent);
            self.live.is_subagent = true;
            self.live.parent_id = Some(format!("muse:{parent}"));
        }
        self.set_there(if flag(v, &["deleted", "isDeleted"], "deleted") {
            There::Deleted
        } else if flag(v, &["archived", "isArchived"], "archived") {
            There::Archived(at)
        } else {
            There::Listed
        });
        if let Some(at) = at {
            self.clock(at);
            newer(&mut self.live.last_event, at);
            newer(&mut self.live.last_message_at, at);
            let known = self.source_state["museUpdatedMs"].as_i64().unwrap_or(0);
            self.source_state["museUpdatedMs"] = json!(known.max(at));
            // Workflow lines: the bridge appends one line per step Jarvis
            // takes (`text`/`event`, optionally `role`), so the web
            // workbench timeline shows Muse's flow beside the local
            // clients instead of a bare session row.
            if let Some(step) = first(v, &["text", "event", "message", "summary"])
                .and_then(text)
                .filter(|step| !step.trim().is_empty())
            {
                let running = flag(v, &["running"], "running");
                let turn_id = first(v, &["turnId", "turn_id", "stepId"])
                    .and_then(text)
                    .map(str::to_owned)
                    .unwrap_or_else(|| format!("muse-step-{at}"));
                self.live.observe_source(
                    &turn_id,
                    running,
                    Some(at),
                    at,
                    (!running).then_some("completed"),
                );
                if let Some(turn) = self.live.turns.back_mut() {
                    turn.message = Some(step.into());
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::Log;
    use serde_json::json;
    use std::path::PathBuf;

    fn mailbox() -> Log {
        Log::new(PathBuf::from("/home/x/.muse-hud/sessions.jsonl"), "muse")
    }

    #[test]
    fn a_bridge_line_names_the_jarvis_session() {
        let mut log = mailbox();
        log.parse(&json!({
            "id": "jarvis-main",
            "title": "Jarvis 主会话",
            "updated": "2026-12-19T01:00:00+08:00",
            "model": "muse-spark",
        }));
        assert_eq!(log.id, "muse:jarvis-main");
        assert!(log.observed);
        assert_eq!(log.title(), "Jarvis 主会话");
        assert_eq!(log.updated, "2026-12-18T17:00:00+00:00");
        assert_eq!(log.model, "muse-spark");
    }

    #[test]
    fn prefixed_ids_and_other_spellings_read_the_same() {
        let mut log = mailbox();
        // Epoch seconds, a prefixed id, `name`/`updatedAt` spellings.
        log.parse(&json!({
            "sessionId": "muse:jarvis-main",
            "name": "Jarvis",
            "updatedAt": 1_796_800_000,
        }));
        assert_eq!(log.id, "muse:jarvis-main");
        assert_eq!(log.title(), "Jarvis");
        assert_eq!(log.live.last_message_at, Some(1_796_800_000_000));

        let mut log = mailbox();
        // Epoch milliseconds as a string.
        log.parse(&json!({"session_id": "jarvis-main", "ts": "1796800000000"}));
        assert_eq!(log.id, "muse:jarvis-main");
        assert_eq!(log.title(), "Muse · jarvis-main");
        assert_eq!(log.live.last_event, Some(1_796_800_000_000));
    }

    #[test]
    fn the_latest_line_wins_and_a_refresh_keeps_the_session() {
        let mut log = mailbox();
        log.parse(&json!({"id": "jarvis-main", "title": "Main", "updated": 1_796_800_000_000i64}));
        // An older line for another session does not take the log over.
        log.parse(&json!({"id": "side-chat", "title": "Side", "updated": 1_796_700_000_000i64}));
        assert_eq!(log.id, "muse:jarvis-main");
        assert_eq!(log.title(), "Main");
        // A refresh of the same session renames it and moves its clock.
        log.parse(&json!({"id": "jarvis-main", "title": "Main, renamed", "updated": 1_796_900_000_000i64}));
        assert_eq!(log.id, "muse:jarvis-main");
        assert_eq!(log.title(), "Main, renamed");
        assert_eq!(log.live.last_message_at, Some(1_796_900_000_000));
        // A newer line for another session does take over, title and all.
        log.parse(&json!({"id": "side-chat", "title": "Side", "updated": 1_797_000_000_000i64}));
        assert_eq!(log.id, "muse:side-chat");
        assert_eq!(log.title(), "Side");
    }

    #[test]
    fn a_line_without_a_clock_still_names_the_session() {
        // The bridge's first mailbox line carried no timestamp; the id
        // must still be the session's, not the file's stem (`sessions`),
        // or replies addressed to `muse:jarvis-main` find no session.
        let mut log = mailbox();
        assert_eq!(log.id, "sessions");
        log.parse(&json!({
            "id": "muse:jarvis-main",
            "client": "muse",
            "title": "Jarvis · Muse 主会话",
            "state": "idle",
        }));
        assert_eq!(log.id, "muse:jarvis-main");
        assert!(log.observed);
    }

    #[test]
    fn a_line_without_an_id_is_not_a_session() {
        let mut log = mailbox();
        log.parse(&json!({"title": "Jarvis", "updated": "2026-12-19T01:00:00Z"}));
        assert!(!log.observed);
    }

    #[test]
    fn archived_and_deleted_lines_say_so() {
        let mut log = mailbox();
        log.parse(&json!({"id": "jarvis-main", "archived": true, "updated": 1_796_800_000_000i64}));
        assert!(log.archived && !log.deleted);
        log.parse(&json!({"id": "jarvis-main", "status": "deleted", "updated": 1_796_900_000_000i64}));
        assert!(log.deleted);
    }

    #[test]
    fn a_workflow_line_becomes_a_timeline_turn() {
        let mut log = mailbox();
        log.parse(&json!({"id": "jarvis-main", "title": "Jarvis", "updated": 1_796_800_000_000i64}));
        log.parse(&json!({"id": "jarvis-main", "updated": 1_796_800_060_000i64,
            "text": "同步 Agent HUD 0.7.12 并构建安装"}));
        let turn = log.live.turns.back().expect("a turn");
        assert_eq!(turn.message.as_deref(), Some("同步 Agent HUD 0.7.12 并构建安装"));
        assert!(!turn.running);
        assert_eq!(turn.outcome.as_deref(), Some("completed"));
    }
}
