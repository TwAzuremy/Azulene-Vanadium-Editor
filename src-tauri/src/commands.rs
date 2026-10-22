//! # IPC command registry
//!
//! Central registration point for every Tauri command exposed to the
//! frontend. All `#[tauri::command]` handlers are collected here in a single
//! [`collect_commands!`] invocation, which serves two purposes:
//!
//! 1. **Runtime registration** — the returned [`Builder`] wires the commands
//!    into the Tauri app so the frontend can `invoke(...)` them.
//! 2. **Bindings generation** — `tauri-specta` uses the same list to emit
//!    `bindings.ts`, giving the frontend fully typed `invoke` wrappers and
//!    payload/return types that stay in sync with the Rust signatures.
//!
//! Keeping this list in exactly one place means adding a command is a
//! single-line change, and it is impossible for the runtime and the generated
//! bindings to disagree about which commands exist.

use tauri::Wry;
use tauri_specta::{Builder, collect_commands};

mod config;
pub(crate) mod lang;
mod user;

/// Registers every frontend-callable command on `builder`.
///
/// The returned [`Builder`] is the same one that was passed in, with the
/// command list appended — so this can be chained with other
/// `tauri-specta` configuration (e.g. `.events(...)`, `.typ::<T>()`).
///
/// # Order of commands
///
/// The order inside [`collect_commands!`] is preserved in the generated
/// bindings. Group entries by domain (as below) rather than alphabetically so
/// related commands stay visually together and future additions have an
/// obvious place to go.
pub fn register_all(builder: Builder<Wry>) -> Builder<Wry> {
    builder.commands(collect_commands![
        user::greet,
        config::get_config,
        config::set_config,
        config::update_config,
        lang::read_lang,
    ])
}
