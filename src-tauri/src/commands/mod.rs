// src/commands/mod.rs
use tauri_specta::Commands;

pub mod user;

pub fn all_commands() -> Commands<tauri::Wry> {
    let cmds = user::commands();

    // cmds += new commands

    cmds
}
