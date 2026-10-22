//! # Language-pack commands
//!
//! Exposes reading of localization / language resources to the frontend.
//!
//! A language pack is a flat JSON object mapping *keys* to *localized
//! strings* (see [`LangPack`]). Packs are stored in the layered filesystem
//! under `lang/<code>.json`, so a user-supplied pack in `$APPDATA` can
//! override a bundled default without touching the shipped resources.
//!
//! ## Trust boundary
//!
//! [`read_lang`] is callable from the frontend, so `code` is **untrusted**.
//! It is interpolated into a relative path and handed to [`LayeredFs`], which
//! rejects traversal (`..`), absolute paths, drive letters, and NUL bytes via
//! its path-safety checks. Any such input therefore surfaces as
//! [`AppError::Forbidden`] rather than escaping the layered roots — this
//! module relies on that check instead of duplicating it.

use crate::error::AppError;
use crate::utils::layered_fs::LayeredFs;
use std::collections::HashMap;
use tauri::State;

/// A parsed language pack: key → localized string.
///
/// Intentionally flat (`String` keys, `String` values) so the same shape can
/// be produced by any backend — JSON files today, a translation service or
/// embedded tables later — without changing the frontend contract.
pub type LangPack = HashMap<String, String>;

/// Tauri-managed state holding the shared [`LayeredFs`] handle.
///
/// Wrapped in a dedicated new type (rather than managing `LayeredFs` directly)
/// so that this module owns a distinct `State<FsState>` slot. That keeps the
/// filesystem handle reusable by other commands without coupling them to
/// `LayeredFs` at the type level, and lets future fields be added alongside
/// it without breaking existing `State` injections.
pub struct FsState(pub LayeredFs);

/// Builds the layered-filesystem path for the pack identified by `code`.
///
/// `code` is interpolated verbatim and is **not** validated here — the
/// resulting path is passed to [`LayeredFs`], whose [`check_rel`]-style
/// validation rejects unsafe inputs. Callers must not assume this helper
/// produces a safe path on its own.
///
/// [`check_rel`]: crate::utils::layered_fs
fn rel(code: &str) -> String {
    format!("lang/{code}.json")
}

/// Reads the language pack for `code` and returns it as a [`LangPack`].
///
/// Resolution follows the usual layered-filesystem rules: the user layer
/// (`$APPDATA/lang/<code>.json`) takes precedence, falling back to a bundled
/// resource of the same relative path if no user copy exists.
///
/// # Errors
/// - [`AppError::Forbidden`] if `code` produces an unsafe relative path
///   (traversal, absolute path, drive letter, …).
/// - [`AppError::NotFound`] if no pack exists in either layer.
/// - [`AppError::Io`] if the file exists but cannot be read.
/// - [`AppError::Parse`] if the file is not valid JSON matching
///   [`LangPack`].
#[tauri::command]
#[specta::specta]
pub fn read_lang(fs: State<'_, FsState>, code: String) -> Result<LangPack, AppError> {
    // `Into::into` converts `FsError` → `AppError` at the IPC boundary; the
    // raw error keeps its structured context until this point.
    fs.0.read_json(&rel(&code)).map_err(Into::into)
}
