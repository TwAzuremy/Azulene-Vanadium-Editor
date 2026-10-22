//! # Application configuration
//!
//! This module owns the persisted configuration for the app:
//!
//! - [`AppConfig`] — the full configuration snapshot that is loaded at startup
//!   and written back on change.
//! - [`ConfigPatch`] — a partial update applied on top of an existing
//!   [`AppConfig`] (every field is optional; `None` means "leave unchanged").
//! - [`ConfigState`] — the Tauri-managed shared state that holds the current
//!   configuration behind a [`Mutex`].
//!
//! Configuration is stored as JSON in a single relative file
//! ([`CONFIG_REL`]) and is accessed through [`LayeredFs`], so the user layer
//! (`$APPDATA`) takes precedence while a bundled default may act as a
//! fallback.
//!
//! ## Load strategy
//!
//! [`load`] is intentionally forgiving so that a broken config never prevents
//! the app from starting:
//!
//! - **File exists but is corrupt** — log the parse error and fall back to
//!   [`AppConfig::default`] *without* overwriting the user's file. This keeps
//!   the bad file around for inspection and avoids destroying hand-edited
//!   content.
//! - **Any other error** (missing file, I/O failure, …) — log it, use
//!   [`AppConfig::default`], and attempt to persist those defaults so the next
//!   launch is clean. The write result is deliberately ignored: failing to
//!   seed the file must not abort startup.

use std::sync::{Mutex, MutexGuard};

use serde::{Serialize, Deserialize};
use tauri::{AppHandle};
use tauri_plugin_log::log;
use crate::error::{AppError, FsError};
use crate::utils::layered_fs::LayeredFs;

/// Relative path of the configuration file inside the layered filesystem.
///
/// Kept as a constant so `load` / `save` cannot drift apart and so the
/// filename appears in exactly one place.
const CONFIG_REL: &str = "config.json";

/// Full configuration snapshot persisted to disk.
///
/// This is the type serialized to `config.json` and stored in
/// [`ConfigState`]. It derives `Clone` so snapshots can be handed out from
/// behind the [`Mutex`] without holding the lock longer than necessary.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct AppConfig {
    /// A configurable setting exposed to the frontend.
    pub test: String
}

/// Partial update applied on top of an existing [`AppConfig`].
///
/// Every field is `Option<T>`: `Some(v)` overwrites the current value,
/// `None` leaves it untouched. This makes it safe for the frontend to send
/// only the fields it actually changed. See [`AppConfig::apply`].
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct ConfigPatch {
    /// Optional replacement for the corresponding field on [`AppConfig`].
    pub test: Option<String>
}

/// Default settings used when no valid configuration can be loaded.
///
/// Must produce a fully valid [`AppConfig`] — [`load`] persists this value
/// verbatim when the config file is missing or unreadable.
impl Default for AppConfig {
    fn default() -> Self {
        Self {
            test: "123".to_string()
        }
    }
}

impl AppConfig {
    /// Merges `patch` into `self` in place.
    ///
    /// Each `Some` field in the patch overwrites the matching field here;
    /// `None` fields are skipped. Fields not represented in [`ConfigPatch`]
    /// are left untouched.
    pub fn apply(&mut self, patch: ConfigPatch) {
        if let Some(v) = patch.test { self.test = v; }
    }
}

/// Tauri-managed shared state wrapping the in-memory [`AppConfig`].
///
/// The inner [`Mutex`] serializes reads/writes between command handlers.
/// Prefer cloning the value out under the lock and releasing it before doing
/// I/O, so a slow disk never blocks other handlers.
///
/// Go through [`ConfigState::lock`] rather than touching the `Mutex` directly
/// — the accessor deliberately ignores lock poisoning (see its docs), and
/// using it consistently keeps that policy in one place.
pub struct ConfigState(pub Mutex<AppConfig>);

impl ConfigState {
    /// Acquires the configuration lock, recovering from poison.
    ///
    /// A poisoned mutex means a previous holder panicked while the lock was
    /// held. For configuration state that is not a reason to fail every
    /// subsequent request: the [`AppConfig`] value is still structurally
    /// valid (it is a plain owned struct), so the guard is recovered via
    /// [`PoisonError::into_inner`] and returned as normal.
    ///
    /// This trades strict panic-propagation for availability — deliberate,
    /// because a poisoned config lock would otherwise take down every command
    /// that reads or writes settings until the app is restarted.
    ///
    /// # Panics
    /// Only if the mutex is somehow already held by the *same* thread
    /// (re-entrant lock), which is a programming error and cannot be
    /// recovered from here.
    ///
    /// # Example
    ///
    /// ```ignore
    /// let snapshot = { state.lock().clone() }; // release before I/O
    /// // ... use snapshot without holding the lock ...
    /// ```
    pub fn lock(&self) -> MutexGuard<'_, AppConfig> {
        // `unwrap_or_else(|e| e.into_inner())`: recover the inner guard on
        // poison instead of propagating the panic — see the method docs for
        // the rationale.
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Writes `cfg` to the user layer of [`CONFIG_REL`].
///
/// This always targets the writable user layer; a bundled resource, if any,
/// is never overwritten.
///
/// # Errors
/// Any [`FsError`] from the underlying write is flattened into
/// [`AppError::Internal`], because a failure to persist configuration is
/// considered an unexpected internal condition rather than a user-facing
/// validation error.
pub fn save(app: &AppHandle, cfg: &AppConfig) -> Result<(), AppError> {
    LayeredFs::new(app.clone())
        .write_user_json(CONFIG_REL, cfg)
        // Drop the returned path; callers only care about success.
        .map(|_| ())
        .map_err(|e| AppError::Internal(e.to_string()))
}

/// Loads [`AppConfig`] from disk, falling back to defaults on any problem.
///
/// Never returns an error: startup must succeed even with a broken config.
/// The exact fallback behavior depends on *why* loading failed — see the
/// module-level docs for the two cases.
///
/// A message is written to `stderr` in both fallback branches so the failure
/// is visible during development without disrupting the user.
pub fn load(app: &AppHandle) -> AppConfig {
    let fs = LayeredFs::new(app.clone());

    match fs.read_json::<AppConfig>(CONFIG_REL) {
        Ok(cfg) => cfg,
        // There’s a file but the content is corrupted:
        // stick with the original behavior—not overwriting user files, revert to default values.
        Err(FsError::Parse(path, e)) => {
            log::error!("Failed to parse {path}, using default values: {e}");

            AppConfig::default()
        }

        // Other cases:
        // use the default value and overwrite the original configuration file.
        Err(e) => {
            log::error!("Failed to load config, writing defaults: {e}");

            let cfg = AppConfig::default();
            // Best-effort seed of the user layer; ignore failures so that a
            // read-only or full disk cannot prevent the app from starting.
            let _ = save(app, &cfg);

            cfg
        }
    }
}