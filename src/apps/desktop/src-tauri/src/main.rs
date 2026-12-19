#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // The Muse build carries its own web workbench (upstream's is a closed
    // product extension), so the menu's Open web workbench works here too,
    // Muse timeline included.
    let workbench = std::sync::Arc::new(agent_hud_host::workbench::Workbench::new());
    agent_hud_host::run_with_context(tauri::generate_context!(), Some(workbench));
}
