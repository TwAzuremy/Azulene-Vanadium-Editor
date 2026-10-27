//! Persisted application configuration: [`AppConfig`] is the full snapshot,
//! [`ConfigPatch`] a partial update, [`ConfigState`] the Tauri-managed `Mutex`
//! around the current value. Access goes through [`LayeredFs`], so a user copy of
//! [`CONFIG_REL`] in `$APPDATA` shadows the bundled default.

use std::sync::{Mutex, MutexGuard};

use crate::error::{AppError, FsError};
use crate::utils::layered_fs::LayeredFs;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_plugin_log::log;

/// Generates a config snapshot, its patch type, `Default`, and `apply` from a
/// single field list — one line per setting instead of four hand-maintained
/// edits (snapshot field, patch field, default, merge arm) that can drift.
///
/// Emitted serde attributes, and why:
/// - `#[serde(default)]` on both structs — a hand-edited file missing a field
///   still parses, and a frontend patch may send any subset of fields.
/// - `#[serde(skip_serializing_if = "Option::is_none")]` on each patch field —
///   `None` fields are omitted, so the wire form matches exactly what was set.
///
/// Invocation shape:
///
/// ```ignore
/// config_pair! {
///     /// docs for the snapshot struct
///     pub struct AppConfig;
///     /// docs for the patch struct
///     pub struct ConfigPatch;
///     {
///         /// docs for the field
///         field_name: FieldType = default_value;
///         // … more fields …
///     }
/// }
/// ```
macro_rules! config_pair {
    (
        $(#[$app_doc:meta])*
        $app_vis:vis struct $app:ident;
        $(#[$patch_doc:meta])*
        $patch_vis:vis struct $patch:ident;
        {
            $(
                $(#[$field_doc:meta])*
                $field:ident : $ty:ty = $default:expr;
            )*
        }
    ) => {
        $(#[$app_doc])*
        #[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
        #[serde(default)]
        $app_vis struct $app {
            $(
                $(#[$field_doc])*
                pub $field: $ty,
            )*
        }

        impl Default for $app {
            fn default() -> Self {
                Self {
                    $($field: $default),*
                }
            }
        }

        $(#[$patch_doc])*
        #[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
        #[serde(default)]
        $patch_vis struct $patch {
            $(
                $(#[$field_doc])*
                #[serde(skip_serializing_if = "Option::is_none")]
                pub $field: Option<$ty>,
            )*
        }

        impl $app {
            /// Merges `patch`: each `Some` field overwrites the matching field,
            /// a `None` field leaves the current value untouched.
            pub fn apply(&mut self, patch: $patch) {
                $(
                    if let Some(v) = patch.$field {
                        self.$field = v;
                    }
                )*
            }
        }
    };
}

/// Relative path of the config file in the layered filesystem; defined once so
/// `load` and `save` cannot drift apart.
const CONFIG_REL: &str = "config.json";

// Single source of truth for the config fields; adding a setting is a one-line
// change in the block below.
config_pair! {
    /// Full configuration snapshot persisted to disk.
    pub struct AppConfig;
    /// Partial update applied on top of an existing [`AppConfig`].
    pub struct ConfigPatch;
    {
        is_dark: bool = false;
        is_maximized: bool = false;
    }
}

/// Tauri-managed shared state wrapping the in-memory [`AppConfig`].
///
/// Go through [`ConfigState::lock`] rather than the `Mutex` directly: it
/// ignores lock poisoning, and routing every access through it keeps that policy
/// in one place. Clone the value out under the lock and release it before I/O.
pub struct ConfigState(pub Mutex<AppConfig>);

impl ConfigState {
    /// Acquires the configuration lock, recovering from poison.
    ///
    /// A poisoned mutex means a previous holder panicked. [`AppConfig`] is a
    /// plain owned struct and still valid, so the guard is recovered via
    /// [`PoisonError::into_inner`] instead of failing every later settings
    /// command until restart — deliberately trading panic propagation for
    /// availability.
    ///
    /// # Panics
    /// Only on a re-entrant lock by the *same* thread, which is a programming
    /// error and cannot be recovered from here.
    ///
    /// # Example
    ///
    /// ```ignore
    /// let snapshot = { state.lock().clone() }; // release before I/O
    /// // ... use snapshot without holding the lock ...
    /// ```
    ///
    /// [`PoisonError::into_inner`]: std::sync::PoisonError::into_inner
    pub fn lock(&self) -> MutexGuard<'_, AppConfig> {
        // Recover the guard on poison instead of propagating the panic — see
        // the method docs for the rationale.
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Writes `cfg` to the user layer at [`CONFIG_REL`].
///
/// Only the writable user layer is targeted; a bundled resource is never
/// overwritten.
///
/// # Errors
/// Any [`FsError`] is flattened into [`AppError::Internal`]: failing to persist
/// config is an internal condition, not a user-facing validation error.
pub fn save(app: &AppHandle, cfg: &AppConfig) -> Result<(), AppError> {
    LayeredFs::new(app.clone())
        .write_user_json(CONFIG_REL, cfg)
        .map(|_| ())
        .map_err(|e| AppError::Internal(e.to_string()))
}

/// Loads [`AppConfig`], falling back to defaults on any problem — startup must
/// succeed even with a broken config.
///
/// - Corrupt file: log the parse error and use defaults *without* rewriting the
///   file, so hand-edited content survives for inspection.
/// - Any other error (missing file, I/O): log, use defaults, then best-effort
///   seed them to disk so the next launch is clean.
///
/// Both branches log at `error`, so failures stay visible to the user.
pub fn load(app: &AppHandle) -> AppConfig {
    let fs = LayeredFs::new(app.clone());

    match fs.read_json::<AppConfig>(CONFIG_REL) {
        Ok(cfg) => cfg,
        // File exists but is corrupt: use defaults without touching the file.
        Err(FsError::Parse(path, e)) => {
            log::error!("Failed to parse {path}, using default values: {e}");

            AppConfig::default()
        }

        // Anything else: seed the user layer with defaults.
        Err(e) => {
            log::error!("Failed to load config, writing defaults: {e}");

            let cfg = AppConfig::default();
            // Best effort: a read-only or full disk must not prevent startup.
            let _ = save(app, &cfg);

            cfg
        }
    }
}