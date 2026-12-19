//! Muse's quota, as the Jarvis bridge last wrote it to
//! `~/.muse-hud/quota.json` over SSH: the free weekly limit (percent used
//! and when it resets) and the extra credit pool (percent used and tokens
//! left). Muse itself is in the cloud; nothing on this Mac can ask it, so
//! the bridge's file is the record, refreshed whenever Jarvis syncs it.
use crate::account::{account_id, read_json, resolve, status, Host, Provider, Reading, Unread};
use crate::l10n::tr;
use crate::naming::window_names::Period;
use crate::Location;
use serde_json::{json, Value};

/// Where the bridge leaves the quota reading.
pub const QUOTA: Location = Location::home(&["MUSE_HUD_HOME"], &[".muse-hud"], "quota.json");

/// Muse's quota, spent by Jarvis's cloud work.
pub static PROVIDER: Provider = Provider::new("muse", read);

fn percent(value: &Value) -> Option<f64> {
    value
        .as_f64()
        .filter(|n| n.is_finite())
        .map(|n| n.clamp(0.0, 100.0))
}

pub fn read(host: &dyn Host) -> Result<Reading, Unread> {
    let body = resolve(host, &QUOTA)
        .iter()
        .find_map(|path| read_json(host, path))
        .ok_or_else(|| {
            Unread::Failed(tr!(
                "Jarvis has not synced Muse's quota yet (~/.muse-hud/quota.json)"
            ))
        })?;
    let id = account_id("muse", &["jarvis"]);
    let plan = body["plan"].as_str().unwrap_or("Muse");
    let mut quotas = Vec::new();
    if let Some(used) = percent(&body["weekly"]["usedPercent"]) {
        let seconds = 7 * 86_400;
        let short = Period::from_seconds(Some(seconds as f64)).map(Period::short_name);
        quotas.push(json!({
            "id": format!("{id}/muse:weekly"), "vendor": "muse",
            "consumerRoutes": ["muse#muse"], "accountId": id, "account": "Jarvis",
            "name": "Weekly limit", "shortLabel": short, "usedPercent": used,
            "resetAt": body["weekly"]["resetAt"].as_str(),
            "windowDurationSeconds": seconds, "allModels": true,
            "status": status(used),
        }));
    }
    if let Some(used) = percent(&body["extra"]["usedPercent"]) {
        let left = body["extra"]["remainingLabel"].as_str().unwrap_or("");
        let name = if left.is_empty() {
            "Extra credits".to_owned()
        } else {
            format!("Extra credits · {left} left")
        };
        quotas.push(json!({
            "id": format!("{id}/muse:extra"), "vendor": "muse",
            "consumerRoutes": ["muse#muse"], "accountId": id, "account": "Jarvis",
            "name": name, "shortLabel": "Extra", "usedPercent": used,
            "resetAt": Value::Null, "windowDurationSeconds": Value::Null,
            "allModels": true, "status": status(used),
        }));
    }
    if quotas.is_empty() {
        return Err(Unread::Failed(tr!(
            "Muse's synced quota has an unsupported format"
        )));
    }
    let mut reading = Reading::empty("muse");
    reading.account = Some(json!({
        "id": id, "provider": "muse", "label": "Jarvis", "plan": plan,
    }));
    reading.quotas = quotas;
    Ok(reading)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::account::fake::FakeHost;

    #[test]
    fn the_synced_file_reads_as_weekly_and_extra_windows() {
        let file = json!({
            "plan": "Free",
            "weekly": {"usedPercent": 100, "resetAt": "2026-12-20T00:39:00Z"},
            "extra": {"usedPercent": 0, "remainingLabel": "298亿词元"},
            "updatedAt": "2026-12-19T06:00:00Z",
        });
        let host = FakeHost::new("/u").file("/u/.muse-hud/quota.json", &file.to_string());
        let reading = read(&host).unwrap();
        assert_eq!(reading.account.unwrap()["plan"], "Free");
        assert_eq!(reading.quotas.len(), 2);
        assert_eq!(reading.quotas[0]["name"], "Weekly limit");
        assert_eq!(reading.quotas[0]["usedPercent"], 100.0);
        assert_eq!(reading.quotas[0]["resetAt"], "2026-12-20T00:39:00Z");
        assert_eq!(reading.quotas[1]["name"], "Extra credits · 298亿词元 left");
        assert_eq!(reading.quotas[1]["usedPercent"], 0.0);
    }

    #[test]
    fn no_file_is_a_failure_not_a_zero() {
        let host = FakeHost::new("/u");
        assert!(matches!(read(&host), Err(Unread::Failed(_))));
    }
}
