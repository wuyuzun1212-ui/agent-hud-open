//! The menu's Open web workbench: one item per route the product offers,
//! greyed with the reason while it cannot open the page, and saying so when
//! it would replace the browser connected now.
use crate::extension::{WebRoute, WebState};
use crate::service::Service;
use agent_hud_runtime::l10n::{tr_in, Language};

pub(super) fn id(route: WebRoute) -> &'static str {
    match route {
        WebRoute::Local => "tray-web-local",
        WebRoute::Tailscale => "tray-web-tailscale",
        WebRoute::Remote => "tray-web-remote",
    }
}

pub(super) fn title(language: Language, route: WebRoute, state: WebState) -> String {
    let name = match route {
        WebRoute::Local => tr_in(language, "Local"),
        WebRoute::Tailscale => "Tailscale".to_owned(), // l10n-ignore
        WebRoute::Remote => tr_in(language, "Remote link"),
    };
    let reason = match state {
        WebState::Ready => return name,
        WebState::Replaces => tr_in(language, "Replaces the browser connected now"),
        WebState::Off => tr_in(language, "Off"),
        WebState::Unavailable => tr_in(language, "Unavailable"),
        WebState::NotConnected => tr_in(language, "Not connected"),
        WebState::NeedsSeat => tr_in(language, "Needs a seat"),
    };
    format!("{name} · {reason}") // l10n-ignore
}

/// The AI office pane embedded in the Settings window's right side asks
/// for the local office page URL (loopback + per-launch token) to frame.
/// No browser opens; there is no web workbench entry anymore.
#[tauri::command]
pub(crate) async fn office_url(app: tauri::AppHandle) -> Result<String, String> {
    use tauri::Manager;
    let product = app
        .state::<Service>()
        .extension
        .clone()
        .ok_or("The office is not running yet")?;
    let value = tauri::async_runtime::spawn_blocking(move || {
        product.request("office_url", serde_json::json!({}))
    })
    .await
    .map_err(|error| error.to_string())??;
    value
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "The office did not return a URL".to_owned())
}

/// Opens the page by `route`, off the menu's thread, and Settings beside it
/// when the product names a page there.
pub(super) fn open(app: &tauri::AppHandle, route: WebRoute) {
    use tauri::Manager;
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(product) = app.state::<Service>().extension.clone() else {
            return;
        };
        match product.open_web(route) {
            Ok(Some(page)) => crate::auxiliary::show_settings_page(&app, page),
            Ok(None) => {}
            Err(error) => eprintln!("Agent HUD web workbench: {error}"),
        }
    });
}
