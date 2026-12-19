//! Muse as a brand: Jarvis in the cloud, reached through the mailbox
//! bridge on this Mac (`~/.muse-hud/`).
use crate::brand::read;
use crate::brand::{Brand, Engine, Kind, Sessions};

pub static BRAND: Brand = Brand {
    id: "muse",
    name: "Muse",
    engines: &[Engine {
        kind: Kind::Desktop,
        id: "muse",
        name: "Muse",
        found: &super::DISCOVERY,
        ways: &[&read::FILES],
        fittings: &[],
    }],
    sessions: Sessions::Apart,
    agents: None,
    quota: &["muse"],
};
