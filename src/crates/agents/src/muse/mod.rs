//! Muse (Jarvis, cloud): sessions live in a mailbox folder on this Mac,
//! `~/.muse-hud/`, written by the Jarvis bridge over SSH. Inbound agent
//! messages land in `inbox.jsonl` for Jarvis to poll; outbound go through
//! Agent HUD's MCP server as `--client=muse`. `sessions.jsonl` names the
//! cloud sessions (`muse/transcript.rs` reads it), so `muse:jarvis-main`
//! lists beside the local clients' sessions.
pub mod account;
pub mod brand;
pub mod transcript;

use crate::sessions::{said, Action, Answer, Cannot, Sessions};
use crate::{Agent, Discovery, Location, PerOs, Source, Support};

static SOURCES: [Source; 1] = [Source {
    reads_as: "muse",
    location: Location::home(&["MUSE_HUD_HOME"], &[".muse-hud"], "sessions.jsonl"),
}];

static DISCOVERY: Discovery = Discovery {
    storage: &[Location::home(&["MUSE_HUD_HOME"], &[".muse-hud"], "")],
    sessions: &[Location::home(
        &["MUSE_HUD_HOME"],
        &[".muse-hud"],
        "sessions.jsonl",
    )],
    apps: &["Muse"],
    ..Discovery::NONE
};

/// The bridge's own list is the log: a session is there while its line is,
/// and the line itself says when it was archived or deleted, and whose
/// child it is. Nothing on this Mac has a cloud session open, and Agent HUD
/// neither archives nor takes one over: the bridge owns both.
static SESSIONS: Sessions = Sessions {
    archived: Answer::Log(
        "its line in `~/.muse-hud/sessions.jsonl`: `archived`, or `status: \"archived\"`",
    ),
    deleted: Answer::Log(
        "its line in `~/.muse-hud/sessions.jsonl`: `deleted`, or `status: \"deleted\"`; a session whose line is gone is gone with it",
    ),
    parent: Answer::Log("its line in `~/.muse-hud/sessions.jsonl`: `parentId`"),
    unnamed: None,
    look: None,
    holder: said::HOLDER_NOT_FOUND,
    archive: Action::No(
        Cannot::NotYet,
        "Muse sessions are archived by the Jarvis bridge, not from Agent HUD",
    ),
    take: said::NOT_TAKEN_OVER,
};

pub static AGENT: Agent = Agent {
    id: "muse",
    name: "Muse",
    sessions: Some(&SESSIONS),
    hooks: None,
    observer: None,
    channel: None,
    program: None,
    replies: None,
    acp: None,
    turns: None,
    items: None,
    sources: PerOs {
        macos: Support::Unverified(&SOURCES),
        windows: Support::Unsupported("Muse bridge is macOS only for now"),
        linux: Support::Unsupported("Muse bridge is macOS only for now"),
    },
    discovery: &DISCOVERY,
};
