//! Persisted application configuration: [`AppConfig`] is the full snapshot,
//! [`ConfigPatch`] a partial update, [`ConfigState`] the Tauri-managed `Mutex`
//! around the current value. Access goes through [`LayeredFs`], so a user copy of
//! [`CONFIG_REL`] in `$APPDATA` shadows the bundled default.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};

use crate::error::{AppError, FsError};
use crate::utils::layered_fs::LayeredFs;
use serde::{Deserialize, Serialize};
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

/// Window-level keyboard shortcuts.
///
/// Each field is a list of DOM `KeyboardEvent.code` values, so a layout-specific
/// character (`KeyS` on QWERTY) is stored instead of the produced letter: the
/// binding keeps working when the user switches to another layout, and the
/// frontend can match it against `event.code` directly.
///
/// An empty list disables that shortcut.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(default, rename_all = "camelCase")]
pub struct KeymapConfig {
    /// Save the active document.
    pub save: Vec<String>,

    /// Close the active tab.
    pub close_tab: Vec<String>,

    /// Activate the next tab.
    pub next_tab: Vec<String>,

    /// Activate the previous tab.
    pub previous_tab: Vec<String>,

    /// Open or close the in-editor search panel.
    pub find: Vec<String>,
}

impl Default for KeymapConfig {
    fn default() -> Self {
        Self {
            save: vec!["ControlLeft".into(), "KeyS".into()],
            close_tab: vec!["ControlLeft".into(), "KeyW".into()],
            next_tab: vec!["ControlLeft".into(), "Tab".into()],
            previous_tab: vec!["ControlLeft".into(), "ShiftLeft".into(), "Tab".into()],
            find: vec!["ControlLeft".into(), "KeyF".into()],
        }
    }
}

/// Per-mode interface colour overrides.
///
/// Each mode maps a colour id (for example `"brand"`) to a CSS colour string
/// such as `"rgb(20, 100, 200)"`. A missing id falls back to the palette value
/// compiled into the stylesheet, so an empty map means "use the defaults" and
/// resetting colours is just clearing them.
#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(default, rename_all = "camelCase")]
pub struct ColorOverrides {
    /// Overrides applied while the light theme is active.
    pub light: HashMap<String, String>,

    /// Overrides applied while the dark theme is active.
    pub dark: HashMap<String, String>,
}

/// Editor, autosave and tab-cache limits.
///
/// Thresholds are byte counts; `state_cache_bytes` is an estimate of the text
/// held by cached CodeMirror states, not exact memory. Times are milliseconds.
/// The autosave bounds are deliberately conservative (debounce plus a maximum
/// wait) so a burst of typing cannot postpone a save indefinitely.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(default, rename_all = "camelCase")]
pub struct EditorConfig {
    /// Files up to this size load with the full editor experience.
    pub medium_file_bytes: u32,

    /// Above this size CodeMirror opens read-only by default.
    pub large_file_bytes: u32,

    /// Above this size the windowed read-only viewer is used.
    pub huge_file_bytes: u32,

    /// Files above this size are not opened at all.
    pub max_open_bytes: u32,

    /// Files above this size are read-only regardless of the tier default.
    pub read_only_above_bytes: u32,

    pub autosave_enabled: bool,
    pub autosave_debounce_ms: u32,
    pub autosave_max_wait_ms: u32,
    pub autosave_on_blur: bool,
    pub autosave_fsync: bool,

    /// Number of cached CodeMirror states kept for fast tab switches.
    pub state_cache_count: u32,

    /// Estimated text bytes allowed across all cached states.
    pub state_cache_bytes: u32,

    pub restore_scroll: bool,
    pub focus_on_switch: bool,
    pub cold_switch_reload: bool,

    /// How many documents may load at once.
    pub open_concurrency: u32,

    /// How long closing a dirty tab waits for the autosave before asking.
    pub close_wait_ms: u32,

    /// Word-wrap policy: `"auto"` follows the tier decision (a very long line
    /// turns wrapping off), `"on"` always wraps and `"off"` never does.
    pub wrap_mode: String,

    /// Whether line numbers are drawn in the gutter.
    pub line_numbers: bool,

    /// Indentation inserted by Tab and auto-indent: `"auto"` follows the file
    /// being opened, `"space"` / `"tab"` force one style.
    pub indent_style: String,

    /// Width of one indentation unit when `indent_style` resolves to spaces.
    pub indent_size: u32,

    /// Column width of a literal tab character.
    pub tab_size: u32,

    /// CSS font-family list for the editor pane.
    pub font_family: String,

    /// Editor font size in CSS pixels.
    pub font_size: u32,

    /// Whether the editor font may draw ligatures (e.g. `<=`, `!=` as one
    /// glyph). Only fonts that ship them — JetBrains Mono, Fira Code — show a
    /// difference; the CSS toggles `liga` and `calt` so both designs react.
    pub ligatures: bool,
}

impl Default for EditorConfig {
    fn default() -> Self {
        Self {
            medium_file_bytes: 1024 * 1024,
            large_file_bytes: 10 * 1024 * 1024,
            huge_file_bytes: 50 * 1024 * 1024,
            max_open_bytes: 500 * 1024 * 1024,
            read_only_above_bytes: 10 * 1024 * 1024,
            autosave_enabled: true,
            autosave_debounce_ms: 1000,
            autosave_max_wait_ms: 2000,
            autosave_on_blur: true,
            autosave_fsync: false,
            state_cache_count: 5,
            state_cache_bytes: 128 * 1024 * 1024,
            restore_scroll: true,
            focus_on_switch: true,
            cold_switch_reload: true,
            open_concurrency: 2,
            close_wait_ms: 3000,
            wrap_mode: String::from("auto"),
            line_numbers: true,
            indent_style: String::from("auto"),
            indent_size: 4,
            tab_size: 4,
            font_family: String::from("JetBrains Mono, Source Han Sans CN"),
            font_size: 14,
            ligatures: true,
        }
    }
}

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

        /// UI language pack code, matching `lang/<code>.json` and the frontend's
        /// `code` union (`"zh_cn" | "en_us"`). The frontend falls back to
        /// `"en_us"` when a hand-edited value names a pack this build lacks.
        language: String = String::from("en_us");

        /// Workspace to open on launch: `"empty"`, `"last"` (most recent
        /// entry of the workspace history) or `"path"` (the fixed
        /// `startup_workspace_path`). Unknown values fall back to `"empty"`.
        startup_workspace: String = String::from("empty");

        /// Workspace directory loaded when `startup_workspace` is `"path"`.
        startup_workspace_path: String = String::new();

        /// Keep the open tabs and caret positions of each workspace, so opening
        /// a workspace again restores its files. `false` stops recording.
        restore_open_files: bool = true;

        /// Seconds a notification stays visible when the caller passes none.
        notification_duration_seconds: u32 = 3;

        /// How many entries the recent-workspaces list keeps; `0` stops
        /// recording new workspaces.
        workspace_history_limit: u32 = 5;

        /// Whether the explorer and the search results list entries the platform
        /// marks as hidden. Turning this off only filters the views; nothing is
        /// deleted from disk.
        show_hidden_files: bool = true;

        /// Whether file search may use the Everything client. `false` forces
        /// the built-in walk, which needs no external program and honours the
        /// same ignore rules but is slower on large trees.
        everything_enabled: bool = true;

        /// Whether the light/dark theme follows the operating system.
        follow_system_theme: bool = false;

        /// Interface font family applied to `--font-family-sans`. Empty keeps
        /// the stylesheet default (Poppins with a CJK fallback).
        font_family: String = String::new();

        /// Custom colours, stored separately for each theme mode.
        colors: ColorOverrides = ColorOverrides::default();

        /// Blur radius in pixels applied to the layout panels while the layout
        /// background colour is translucent; `0` disables the blur.
        background_blur: u32 = 8;

        /// File name of the custom background image, resolved next to
        /// `config.json`; an empty string means no image is configured.
        background_image: String = String::new();

        /// Horizontal focus of the background image as a percentage. The image
        /// is painted with `cover`, so the value selects which part survives the
        /// crop: `0` shows the left edge, `50` centres it and `100` the right one.
        background_image_x: u32 = 50;

        /// Vertical focus of the background image as a percentage; see
        /// [`Self::background_image_x`].
        background_image_y: u32 = 50;

        /// Opacity of the background image, in percent; `100` keeps it opaque.
        background_opacity: u32 = 100;

        /// Monotonic stamp of the last upload, used as a cache-busting query on
        /// the asset URL. Replacing the picture keeps the file name (`background.<ext>`),
        /// so without a stamp the webview would keep showing the cached bytes.
        ///
        /// `f64` rather than `u64`: Specta refuses 64-bit integers in the
        /// TypeScript bindings, and a millisecond timestamp stays far below the
        /// 2^53 integer range a JavaScript number can hold exactly.
        background_image_stamp: f64 = 0.0;

        /// Window-level keyboard shortcuts.
        keymap: KeymapConfig = KeymapConfig::default();

        editor: EditorConfig = EditorConfig::default();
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
pub fn save(fs: &LayeredFs, cfg: &AppConfig) -> Result<(), AppError> {
    log::debug!(
        "saving the configuration: is_dark = {}, is_maximized = {}, language = {}",
        cfg.is_dark,
        cfg.is_maximized,
        cfg.language
    );

    match fs.write_user_json(CONFIG_REL, cfg) {
        Ok(path) => {
            log::debug!("configuration written to {}", path.display());
            Ok(())
        }
        Err(error) => Err(AppError::Internal(error.to_string())),
    }
}

/// Loads [`AppConfig`], falling back to defaults on any problem — startup must
/// succeed even with a broken config.
///
/// - Corrupt file: back it up to `config.json.bak`, then reseed defaults so the
///   next launch is clean. Without the reseed, a single crash-time truncation
///   would make every subsequent launch use defaults forever ("settings keep
///   disappearing"); without the backup, the user loses the edited file.
/// - Any other error (missing file, I/O): log, use defaults, then best-effort
///   seed them to disk so the next launch is clean.
///
/// Both branches log at `error`, so failures stay visible to the user.
pub fn load(fs: &LayeredFs) -> AppConfig {
    match fs.read_json::<AppConfig>(CONFIG_REL) {
        Ok(cfg) => {
            log::debug!(
                "configuration loaded: is_dark = {}, is_maximized = {}, language = {}",
                cfg.is_dark,
                cfg.is_maximized,
                cfg.language
            );
            cfg
        }
        Err(FsError::Parse(path, e)) => {
            log::error!("Failed to parse {path}, using default values: {e}");

            // Move the corrupt user-layer file aside (keeps it for inspection,
            // stops it from shadowing the fresh defaults below).
            let backup_rel = format!("{CONFIG_REL}.bak");
            match fs.rename_user_to(CONFIG_REL, &backup_rel) {
                Ok(Some(dst)) => {
                    log::warn!("Backed up corrupt config to {}", dst.display())
                }
                // Corrupt file lives in the read-only resource layer — nothing
                // to back up; the defaults written below will shadow it.
                Ok(None) => {
                    log::warn!("Corrupt config is bundled; shadowing with defaults")
                }
                Err(be) => {
                    // Backup failed (permissions?); still reseed below — a
                    // working default beats looping on a broken file forever.
                    log::error!("Failed to back up corrupt config, overwriting: {be}")
                }
            }

            let cfg = AppConfig::default();
            if let Err(error) = save(fs, &cfg) {
                log::warn!("Failed to seed the default configuration: {error}");
            }
            log::debug!("using the default configuration after a parse failure");
            cfg
        }
        // Anything else: seed the user layer with defaults.
        Err(e) => {
            log::error!("Failed to load config, writing defaults: {e}");
            let cfg = AppConfig::default();
            if let Err(error) = save(fs, &cfg) {
                log::warn!("Failed to seed the default configuration: {error}");
            }
            log::debug!("using the default configuration after a load failure");
            cfg
        }
    }
}
