//! Muse (Jarvis, cloud): sessions live in a mailbox folder on this Mac,
//! `~/.muse-hud/`, written by the Jarvis bridge over SSH. Inbound agent
//! messages land in `inbox.jsonl` for Jarvis to poll; outbound go through
//! Agent HUD's MCP server as `--client=muse`.
pub mod brand;

use crate::{Agent, Discovery, Location, PerOs, Source, Support};

static SOURCES: [Source; 1] = [Source {
    reads_as: "muse",
    location: Location::home(&["MUSE_HUD_HOME"], &[".muse-hud"], "sessions.jsonl"),
}];

static DISCOVERY: Discovery = Discovery {
    storage: &[Location::home(&["MUSE_HUD_HOME"], &[".muse-hud"], "")],
    sessions: &[Location::home(&["MUSE_HUD_HOME"], &[".muse-hud"], "sessions.jsonl")],
    apps: &["Muse"],
    ..Discovery::NONE
};

pub static AGENT: Agent = Agent {
    id: "muse",
    name: "Muse",
    sessions: None,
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
