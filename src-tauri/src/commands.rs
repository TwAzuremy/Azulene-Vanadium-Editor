//! Central registry for every Tauri command exposed to the frontend.
//!
//! One [`collect_commands!`] list feeds both runtime registration and
//! `tauri-specta` bindings generation, so the app and the generated
//! `bindings.ts` cannot disagree about which commands exist.

use tauri::Wry;
use tauri_specta::{Builder, collect_commands};

mod background;
mod clipboard;
pub(crate) mod color_picker;
mod config;
mod drag;
pub(crate) mod fs;
pub(crate) mod io;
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
        config::reset_config,
        config::reset_config_section,
        background::import_background_image,
        background::remove_background_image,
        lang::read_lang,
        fs::list_dir,
        fs::paste_files,
        fs::plan_paste,
        fs::plan_move,
        fs::move_path,
        fs::create_entry,
        fs::rename_entry,
        fs::delete_entry,
        fs::undo_last_delete,
        io::stat_file,
        io::save_begin,
        io::save_commit,
        io::save_abort,
        io::line_window,
        clipboard::read_clipboard_files,
        clipboard::read_clipboard_text,
        clipboard::write_clipboard_files,
        clipboard::write_clipboard_text,
        clipboard::clear_clipboard,
        color_picker::start_color_pick,
        color_picker::stop_color_pick,
        drag::drag_out,
        watch::watch_workspace,
        watch::unwatch_workspace,
        search::search_files,
        search::everything_status,
    ])
}

/// Composes the generated handler with the raw-body commands that cannot live
/// in `collect_commands!`.
///
/// `tauri::ipc::Request` / `tauri::ipc::Response` are not specta types, so
/// `read_file_bytes`, `encode_chunk` and `save_chunk` are registered only at
/// runtime. Both handlers share the same [`tauri::ipc::Invoke`]: the raw
/// handler is tried first with the original invoke, and the generated one runs
/// against a clone when the command is not one of the raw commands.
pub fn invoke_handler<R: tauri::Runtime>(
    typed: impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    let raw: Box<dyn Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync> =
        Box::new(tauri::generate_handler![
            io::read_file_bytes,
            io::encode_chunk,
            io::save_chunk
        ]);

    move |invoke| {
        let clone = tauri::ipc::Invoke {
            message: invoke.message.clone(),
            resolver: invoke.resolver.clone(),
            acl: invoke.acl.clone(),
        };

        raw(invoke) || typed(clone)
    }
}
