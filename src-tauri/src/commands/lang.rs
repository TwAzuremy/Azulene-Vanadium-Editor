//! Language-pack commands: a flat key → localized-string JSON object
//! ([`LangPack`]) at `lang/<code>.json`, where a user pack in `$APPDATA`
//! overrides a bundled default.
//!
//! `code` is untrusted frontend input interpolated into that path; [`LayeredFs`]'s
//! path checks reject traversal, absolute paths, drive letters and NUL bytes as
//! [`AppError::Forbidden`], so this module needs no check of its own.

use crate::error::AppError;
use crate::utils::layered_fs::LayeredFs;
use std::collections::HashMap;
use tauri::State;

/// A parsed language pack: key → localized string.
///
/// Deliberately flat so any backend — JSON files today, a translation service
/// later — can produce it without changing the frontend contract.
pub type LangPack = HashMap<String, String>;

/// Tauri-managed state holding the shared [`LayeredFs`] handle.
///
/// A dedicated new type gives this module its own `State<FsState>` slot, so the
/// handle stays reusable and fields can be added without breaking existing
/// `State` injections.
pub struct FsState(pub LayeredFs);

/// Builds `lang/<code>.json` for `code`.
///
/// `code` is interpolated verbatim and **not** validated here; [`LayeredFs`]
/// rejects an unsafe result, so callers must not assume this path is safe.
fn rel(code: &str) -> String {
    format!("lang/{code}.json")
}

/// Reads the language pack for `code`; the user layer takes precedence over a
/// bundled resource with the same relative path.
///
/// # Errors
/// [`AppError::Forbidden`] for an unsafe `code`, otherwise `NotFound` / `Io` /
/// `Parse` from the underlying read.
#[tauri::command]
#[specta::specta]
pub fn read_lang(fs: State<'_, FsState>, code: String) -> Result<LangPack, AppError> {
    // `FsError` keeps its structured context until this IPC boundary.
    fs.0.read_json(&rel(&code)).map_err(Into::into)
}
