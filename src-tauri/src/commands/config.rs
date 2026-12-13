//! Frontend-facing commands for the persisted configuration (see
//! [`crate::config`] for [`AppConfig`], [`ConfigPatch`], and [`ConfigState`]).
//!
//! Both mutating commands follow one invariant: **persist first, then commit in
//! memory**. A failed [`crate::config::save`] leaves the in-memory state
//! untouched and returns the error, so the running app can never believe a change
//! that is not on disk.

use crate::config::{AppConfig, ConfigPatch, ConfigState};
use crate::error::AppError;
use crate::utils::layered_fs::FsState;
use tauri::State;
use tauri_plugin_log::log;

/// Returns a clone of the current in-memory configuration.
///
/// The guard is dropped before returning, so callers never hold it across IPC
/// serialisation.
///
/// # Errors
/// Currently infallible; the `Result` exists so the signature stays stable if a
/// future read-time migration needs to fail.
#[tauri::command]
#[specta::specta]
pub fn get_config(state: State<'_, ConfigState>) -> Result<AppConfig, AppError> {
    log::debug!("get_config: returning the configuration snapshot");

    // Clone under the lock and release it; do not return the guard.
    Ok(state.lock().clone())
}

/// Replaces the whole configuration with `config`.
///
/// Persists before committing in memory, so a failed save leaves disk and memory
/// consistent. Use [`update_config`] when only a subset of fields should change —
/// this command replaces everything, so a field the caller omits is reset to its
/// serde default.
///
/// # Errors
/// Propagates any [`AppError`] from [`crate::config::save`] (typically
/// [`AppError::Internal`]).
///
/// # Concurrency
/// The lock is held across the save, matching [`update_config`]. Saving outside
/// the lock would let a concurrent [`update_config`] interleave between this
/// command's save and its commit, leaving disk and memory with different values:
/// this command saves B, `update_config` reads A, computes A', saves and commits
/// A', then this command commits B — disk holds A' while memory holds B. A
/// plain read can tolerate that window because "persist, then commit" is
/// idempotent there; a write pair cannot, so both steps must be atomic with
/// respect to other writers.
#[tauri::command]
#[specta::specta]
pub fn set_config(
    fs: State<'_, FsState>,
    state: State<'_, ConfigState>,
    config: AppConfig,
) -> Result<(), AppError> {
    log::debug!(
        "set_config: replacing the configuration: is_dark = {}, is_maximized = {}",
        config.is_dark,
        config.is_maximized
    );

    // Hold the guard across the save so a concurrent `update_config` (which
    // also holds the guard) cannot land its save + commit between ours.
    let mut guard = state.lock();

    // Persist first: on failure `?` returns before the in-memory state changes.
    // `fs` is the process-wide `LayeredFs` managed at setup, not a fresh one.
    if let Err(error) = crate::config::save(&fs.0, &config) {
        log::error!("set_config: failed to persist the configuration: {error}");
        return Err(error);
    }

    *guard = config;
    log::info!(
        "configuration saved: is_dark = {}, is_maximized = {}",
        guard.is_dark,
        guard.is_maximized
    );

    Ok(())
}

/// Applies `patch` to the current configuration and returns the merged result.
///
/// Fields absent from the patch (`None`) are left unchanged; the merge is
/// performed by [`AppConfig::apply`].
///
/// # Errors
/// Propagates any [`AppError`] from [`crate::config::save`]. On failure the
/// in-memory configuration is **not** modified, so the patch is effectively
/// rolled back from the caller's perspective.
///
/// # Concurrency
/// Deliberately holds the lock across the save, unlike the general "release
/// before I/O" rule on [`ConfigState`]: read-modify-write must be atomic with
/// respect to other writers, or two concurrent patches could each read the same
/// base and the later save would silently clobber the earlier one (lost update).
/// The snapshot / release / re-lock / retry alternative is more code and more
/// failure modes for a low-frequency operation.
///
/// [`AppConfig::apply`]: crate::config::AppConfig::apply
#[tauri::command]
#[specta::specta]
pub fn update_config(
    fs: State<'_, FsState>,
    state: State<'_, ConfigState>,
    patch: ConfigPatch,
) -> Result<AppConfig, AppError> {
    log::debug!(
        "update_config: applying patch: is_dark = {:?}, is_maximized = {:?}",
        patch.is_dark,
        patch.is_maximized
    );

    // Hold the guard for the whole read-modify-write so concurrent patchers
    // cannot interleave.
    let mut guard = state.lock();
    // Work on a copy so a failed save leaves `guard` untouched.
    let mut next = guard.clone();
    next.apply(patch);

    if let Err(error) = crate::config::save(&fs.0, &next) {
        log::error!("update_config: failed to persist the configuration: {error}");
        return Err(error);
    }

    // `clone_from` reuses the guard's allocation instead of moving a fresh
    // `AppConfig` in.
    guard.clone_from(&next);
    log::info!(
        "configuration updated: is_dark = {}, is_maximized = {}",
        next.is_dark,
        next.is_maximized
    );

    Ok(next)
}

/// Restores every configuration field to its default and returns the result.
///
/// Persists before committing, mirroring [`set_config`]: a failed save leaves the
/// previous configuration on disk and in memory. The frontend is responsible for
/// re-applying the settings that have side effects outside this store (theme,
/// interface language) once the command resolves.
///
/// # Errors
/// Propagates any [`AppError`] from [`crate::config::save`].
#[tauri::command]
#[specta::specta]
pub fn reset_config(
    fs: State<'_, FsState>,
    state: State<'_, ConfigState>,
) -> Result<AppConfig, AppError> {
    log::debug!("reset_config: restoring the default configuration");

    // Same critical section as the other writers: no update may interleave
    // between the save and the commit.
    let mut guard = state.lock();
    let next = AppConfig::default();

    if let Err(error) = crate::config::save(&fs.0, &next) {
        log::error!("reset_config: failed to persist the default configuration: {error}");
        return Err(error);
    }

    guard.clone_from(&next);
    log::info!("configuration reset to defaults");

    Ok(next)
}

/// Settings pages that can be reset on their own, keyed by the tab ids the
/// frontend registry in `src/components/layout/settings/settingsTabs.ts` uses.
const RESETTABLE_SECTIONS: [&str; 4] = ["general", "key-mapping", "appearance", "editor"];

/// Restores only the fields owned by one settings page and returns the merged
/// configuration.
///
/// "One page" means the fields the corresponding panel writes: the general page
/// owns the language, startup workspace, notification duration, history limit and
/// the interface font; key mapping owns [`crate::config::KeymapConfig`];
/// appearance owns the theme fields, [`crate::config::ColorOverrides`] and the
/// background blur (never `is_maximized`, which is window state, not a
/// preference); the editor page owns [`crate::config::EditorConfig`].
///
/// # Errors
/// Returns [`AppError::Validation`] for a section name outside
/// [`RESETTABLE_SECTIONS`] — checked before taking the lock, so a bad caller
/// never blocks other writers. Otherwise propagates any [`AppError`] from
/// [`crate::config::save`].
///
/// # Concurrency
/// Holds the guard across the save, like [`update_config`]: resetting one section
/// is a read-modify-write over the whole configuration, and a concurrent patch
/// interleaving between our read and our save would be lost.
#[tauri::command]
#[specta::specta]
pub fn reset_config_section(
    fs: State<'_, FsState>,
    state: State<'_, ConfigState>,
    section: String,
) -> Result<AppConfig, AppError> {
    log::debug!("reset_config_section: restoring defaults for section {section}");

    if !RESETTABLE_SECTIONS.contains(&section.as_str()) {
        return Err(AppError::Validation(format!(
            "unknown settings section: {section}"
        )));
    }

    let mut guard = state.lock();
    let defaults = AppConfig::default();
    let mut next = guard.clone();

    match section.as_str() {
        "general" => {
            next.language = defaults.language;
            next.startup_workspace = defaults.startup_workspace;
            next.startup_workspace_path = defaults.startup_workspace_path;
            next.restore_open_files = defaults.restore_open_files;
            next.notification_duration_seconds = defaults.notification_duration_seconds;
            next.workspace_history_limit = defaults.workspace_history_limit;
            next.show_hidden_files = defaults.show_hidden_files;
            next.everything_enabled = defaults.everything_enabled;
            next.font_family = defaults.font_family;
        }
        "key-mapping" => next.keymap = defaults.keymap,
        "appearance" => {
            next.is_dark = defaults.is_dark;
            next.follow_system_theme = defaults.follow_system_theme;
            next.colors = defaults.colors;
            next.background_blur = defaults.background_blur;
            next.background_image = defaults.background_image;
            next.background_image_x = defaults.background_image_x;
            next.background_image_y = defaults.background_image_y;
            next.background_opacity = defaults.background_opacity;
            next.background_image_stamp = defaults.background_image_stamp;
        }
        "editor" => next.editor = defaults.editor,
        // Validated above; an explicit arm keeps a future section addition a
        // compile error instead of a silent no-op.
        _ => unreachable!("settings section was validated above"),
    }

    if let Err(error) = crate::config::save(&fs.0, &next) {
        log::error!("reset_config_section: failed to persist the reset configuration: {error}");
        return Err(error);
    }

    guard.clone_from(&next);
    log::info!("configuration section reset to defaults: section = {section}");

    // The appearance reset drops the background image reference, so the stored
    // picture would linger unreferenced; sweep it in the same critical section.
    if section == "appearance" {
        crate::commands::background::sweep_stored_images(&fs.0);
    }

    Ok(next)
}
