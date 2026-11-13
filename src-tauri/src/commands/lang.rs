//! Language-pack commands: a flat key → localized-string JSON object
//! ([`LangPack`]) at `lang/<code>.json`, where a user pack in `$APPDATA`
//! overrides a bundled default.
//!
//! `code` is untrusted frontend input interpolated into that path; [`LayeredFs`]'s
//! path checks reject traversal, absolute paths, drive letters and NUL bytes as
//! [`AppError::Forbidden`], so this module needs no check of its own.

use crate::error::AppError;
use crate::utils::layered_fs::FsState;
use std::collections::HashMap;
use tauri::State;
use tauri_plugin_log::log;

/// A parsed language pack: key → localized string.
///
/// Deliberately flat so any backend — JSON files today, a translation service
/// later — can produce it without changing the frontend contract.
pub type LangPack = HashMap<String, String>;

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
    let started = std::time::Instant::now();
    log::debug!("read_lang: loading language pack {code:?}");

    // `FsError` keeps its structured context until this IPC boundary.
    match fs.0.read_json::<LangPack>(&rel(&code)) {
        Ok(pack) => {
            log::debug!(
                "read_lang: loaded {code:?} ({} keys) in {:?}",
                pack.len(),
                started.elapsed()
            );
            Ok(pack)
        }
        Err(error) => {
            log::error!("read_lang: failed to load {code:?}: {error}");
            Err(error.into())
        }
    }
}
