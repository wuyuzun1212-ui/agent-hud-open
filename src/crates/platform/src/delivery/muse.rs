//! Muse delivery: a message is appended as one JSON line to Muse's inbox
//! file, `~/.muse-hud/inbox.jsonl`, which Muse polls. There is no
//! acknowledgement channel, so a sent message reads `Queued` until Muse
//! takes it; cancelling appends a cancel marker for the same request and
//! marks the receipt `Cancelled` (best effort: Muse may have taken the
//! message already). `MUSE_HUD_INBOX` overrides the inbox path (tests).
use super::*;
use std::{
    fs::OpenOptions,
    io::Write,
    path::PathBuf,
};

/// Muse's inbox file: `$MUSE_HUD_INBOX`, else `inbox.jsonl` in
/// `$MUSE_HUD_HOME` (the bridge folder, as `agents::muse` reads it), else
/// `~/.muse-hud/inbox.jsonl`.
pub(super) fn inbox_path() -> Result<PathBuf> {
    if let Some(path) = std::env::var_os("MUSE_HUD_INBOX").filter(|path| !path.is_empty()) {
        return Ok(PathBuf::from(path));
    }
    if let Some(folder) = std::env::var_os("MUSE_HUD_HOME").filter(|path| !path.is_empty()) {
        return Ok(PathBuf::from(folder).join("inbox.jsonl"));
    }
    let home = crate::os::home_dir().map_err(Failure::Unavailable)?;
    Ok(home.join(".muse-hud").join("inbox.jsonl"))
}

fn append(line: &serde_json::Value) -> Result<()> {
    let path = inbox_path()?;
    if let Some(parent) = path.parent().filter(|parent| !parent.as_os_str().is_empty()) {
        private_dir(parent)?;
    }
    let mut text = serde_json::to_string(line).map_err(|e| Failure::Protocol(e.to_string()))?;
    text.push('\n');
    let mut file = OpenOptions::new().create(true).append(true).open(&path)?;
    file.write_all(text.as_bytes())?;
    file.flush()?;
    Ok(())
}

/// Appends `request` to Muse's inbox; queued there until Muse takes it.
pub(super) fn leave(request: &SendRequest, now: SystemTime) -> Result<DeliveryState> {
    append(&serde_json::json!({
        "sessionId": request.session_id,
        "requestId": request.request_id,
        "text": request.text,
        "at": millis(now),
    }))?;
    Ok(DeliveryState::Queued)
}

/// Marks `request_id` cancelled in Muse's inbox, for Muse to skip it if
/// it has not taken the message yet.
pub(super) fn cancel(session_id: &str, request_id: &str) -> Result<DeliveryState> {
    append(&serde_json::json!({
        "sessionId": session_id,
        "requestId": request_id,
        "cancel": true,
        "at": millis(SystemTime::now()),
    }))?;
    Ok(DeliveryState::Cancelled)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_message_and_its_cancel_are_appended_as_json_lines() {
        let temp = tempfile::tempdir().unwrap();
        let inbox = temp.path().join("nested").join("inbox.jsonl");
        // SAFETY of the test process only: no other test reads this variable.
        std::env::set_var("MUSE_HUD_INBOX", &inbox);
        let request = SendRequest {
            provider: Provider::Muse,
            session_id: "s-1".into(),
            request_id: "m-1".into(),
            text: "hello \"muse\"\nsecond line".into(),
            form: PromptForm::default(),
            operation: Operation::default(),
            expected_turn_id: None,
            model: None,
            reasoning_effort: None,
            permission: None,
            images: Vec::new(),
        };
        let now = UNIX_EPOCH + Duration::from_millis(1_700_000_000_000);
        assert_eq!(leave(&request, now).unwrap(), DeliveryState::Queued);
        assert_eq!(cancel("s-1", "m-1").unwrap(), DeliveryState::Cancelled);
        std::env::remove_var("MUSE_HUD_INBOX");
        let lines: Vec<serde_json::Value> = std::fs::read_to_string(&inbox)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0]["sessionId"], "s-1");
        assert_eq!(lines[0]["requestId"], "m-1");
        assert_eq!(lines[0]["text"], "hello \"muse\"\nsecond line");
        assert_eq!(lines[0]["at"], 1_700_000_000_000u64);
        assert_eq!(lines[1]["sessionId"], "s-1");
        assert_eq!(lines[1]["requestId"], "m-1");
        assert_eq!(lines[1]["cancel"], true);
        assert!(lines[1]["at"].as_u64().is_some());
    }
}
