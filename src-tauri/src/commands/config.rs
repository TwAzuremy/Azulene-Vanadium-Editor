//! # Configuration commands
//!
//! Frontend-facing commands for reading and mutating the persisted
//! application configuration (see [`crate::config`] for the underlying
//! [`AppConfig`], [`ConfigPatch`], and [`ConfigState`] types).
//!
//! Two pieces of state are kept in sync by every mutating command:
//!
//! 1. **The in-memory snapshot** behind [`ConfigState`]'s [`Mutex`] — what
//!    subsequent commands read.
//! 2. **The on-disk file** in the user layer of the layered filesystem —
//!    what survives a restart.
//!
//! Both mutating commands follow the same invariant: **persist first, then
//! commit in memory**. If [`crate::config::save`] fails, the in-memory state
//! is left untouched and the caller receives the error, so a failed write
//! can never leave the running app believing a change that is not actually
//! on disk.
//!
//! ## Command summary
//!
//! - [`get_config`] — returns a clone of the current configuration.
//! - [`set_config`] — replaces the whole configuration with a caller-supplied
//!   [`AppConfig`].
//! - [`update_config`] — applies a [`ConfigPatch`] on top of the current
//!   configuration and returns the merged result.
//!
//! [`Mutex`]: std::sync::Mutex

use tauri::{AppHandle, State};

use crate::config::{AppConfig, ConfigPatch, ConfigState};
use crate::error::AppError;

/// Returns a clone of the current in-memory configuration.
///
/// The guard is released before this function returns: the value is cloned
/// out under the lock and the lock is dropped at the end of the statement, so
/// callers never hold it across IPC serialisation or any later work.
///
/// # Errors
/// Currently infallible; the `Result` exists so the signature stays stable if
/// future validation (e.g. schema migration on read) needs to fail.
#[tauri::command]
#[specta::specta]
pub fn get_config(state: State<'_, ConfigState>) -> Result<AppConfig, AppError> {
    // Clone under the lock, release immediately. Do not return the guard.
    Ok(state.lock().clone())
}

/// Replaces the whole configuration with `config`.
///
/// Ordering matters: the file is written **before** the in-memory state is
/// updated. If [`crate::config::save`] fails, the error is propagated and the
/// in-memory configuration is left untouched, keeping the two layers
/// consistent from the caller's perspective.
///
/// Use [`update_config`] instead when the frontend only wants to change a
/// subset of fields — this command overwrites everything, so any field the
/// caller omits will be reset to whatever `config` contains.
///
/// # Errors
/// - Propagates any [`AppError`] from [`crate::config::save`] (typically
///   [`AppError::Internal`] on a write failure).
///
/// # Concurrency
/// The lock is acquired *after* the save completes, so a concurrent
/// [`get_config`] during to write observes the pre-update value. That is
/// acceptable because the disk write is the slow part; the brief window
/// between save and commit is what makes "persist, then commit" possible
/// without holding the mutex across I/O.
#[tauri::command]
#[specta::specta]
pub fn set_config(
    app: AppHandle,
    state: State<'_, ConfigState>,
    config: AppConfig,
) -> Result<(), AppError> {
    // Persist first: if this fails, `?` returns early and the in-memory
    // state is never touched.
    crate::config::save(&app, &config)?;
    // Commit in memory only after writing succeeds.
    *state.lock() = config;

    Ok(())
}

/// Applies `patch` to the current configuration and returns the merged
/// result.
///
/// Unlike [`set_config`], fields not present in the patch (`None`) are left
/// unchanged. The merge itself is performed by [`AppConfig::apply`].
///
/// # Errors
/// - Propagates any [`AppError`] from [`crate::config::save`]. On failure the
///   in-memory configuration is **not** modified, so the patch is effectively
///   rolled back from the caller's perspective.
///
/// # Concurrency
/// This command deliberately holds the lock across the save. That deviates
/// from the general "release before I/O" guideline documented on
/// [`ConfigState`], and the reason is correctness: read-modify-write must be
/// atomic with respect to other writers, otherwise two concurrent patches
/// could each read the same base, produce different `next` values, and the
/// later save would silently clobber the earlier one (a classic lost-update).
///
/// The alternative — snapshot, release, save, re-lock, verify, retry — is
/// more code and more failure modes for a low-frequency operation. Holding
/// the lock here keeps [`update_config`] straightforwardly atomic at the cost
/// of blocking other config readers/writers for the duration of one file
/// write.
///
/// [`AppConfig::apply`]: crate::config::AppConfig::apply
#[tauri::command]
#[specta::specta]
pub fn update_config(
    app: AppHandle,
    state: State<'_, ConfigState>,
    patch: ConfigPatch,
) -> Result<AppConfig, AppError> {
    // Hold the guard for the whole read-modify-write so concurrent patchers
    // cannot interleave — see the `# Concurrency` note above.
    let mut guard = state.lock();
    // Work on a copy so a failed save leaves `guard` untouched.
    let mut next = guard.clone();
    next.apply(patch);

    // Persist first; `?` bails out on failure, leaving both the disk and the
    // in-memory state as they were.
    crate::config::save(&app, &next)?;
    // Commit only after writing succeeds. `clone_from` reuses the guard's
    // existing allocation instead of moving a fresh `AppConfig` in.
    guard.clone_from(&next);

    Ok(next)
}
