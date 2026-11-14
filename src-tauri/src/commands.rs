//! Central registry for every Tauri command exposed to the frontend.
//!
//! One [`collect_commands!`] list feeds both runtime registration and
//! `tauri-specta` bindings generation, so the app and the generated
//! `bindings.ts` cannot disagree about which commands exist.

use tauri::Wry;
use tauri_specta::{Builder, collect_commands};

mod clipboard;
mod config;
mod drag;
mod fs;
pub(crate) mod lang;
mod search;
pub(crate) mod watch;

/// Registers every frontend-callable command on `builder`.
///
/// Returns the same [`Builder`] with the command list appended, so it chains
/// with other `tauri-specta` configuration. Entry order is preserved in the
/// generated bindings — group by domain rather than alphabetically.
pub fn register_all(builder: Builder<Wry>) -> Builder<Wry> {
    builder.commands(collect_commands![
        config::get_config,
        config::set_config,
        config::update_config,
        lang::read_lang,
        fs::list_dir,
        fs::paste_files,
        fs::plan_paste,
        fs::plan_move,
        fs::move_path,
        fs::create_entry,
        fs::rename_entry,
        fs::delete_entry,
        clipboard::read_clipboard_files,
        clipboard::write_clipboard_files,
        clipboard::write_clipboard_text,
        clipboard::clear_clipboard,
        drag::drag_out,
        watch::watch_workspace,
        watch::unwatch_workspace,
        search::search_files,
    ])
}
