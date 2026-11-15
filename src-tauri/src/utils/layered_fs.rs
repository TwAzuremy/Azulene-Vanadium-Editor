//! Two-layer file access.
//!
//! The writable user layer ([`tauri::path::PathResolver::app_data_dir`]) shadows
//! the read-only resource layer ([`BaseDirectory::Resource`]) bundled with the
//! app. All paths are relative: absolute paths, `..` segments, NUL bytes and any
//! `:` (Windows drive letters / URL schemes) are rejected up front so a caller
//! cannot escape either root.
//!
//! ## Example
//!
//! Not compiled: [`LayeredFs`] is crate-private, so a doctest (an external
//! crate) cannot name it. The snippet documents the call shape.
//!
//! ```ignore
//! # use tauri::AppHandle;
//! # use crate::error::FsError;
//! # use crate::utils::layered_fs::LayeredFs;
//! # fn demo(app: AppHandle) -> Result<(), FsError> {
//! let fs = LayeredFs::new(app);
//!
//! // Reads "$APPDATA/config.json" if it exists, otherwise the bundled
//! // "<resource_dir>/config.json".
//! let cfg: serde_json::Value = fs.read_json("config.json")?;
//!
//! // Writes always go to the user layer.
//! fs.write_user_json("config.json", &cfg)?;
//! # Ok(())
//! # }
//! ```

use serde::de::DeserializeOwned;
use std::path::{Path, PathBuf};
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager};
use tauri_plugin_log::log;

use crate::error::FsError;

/// Tauri-managed state holding the shared [`LayeredFs`] handle.
///
/// A dedicated new type gives this module its own `State<FsState>` slot, so the
/// handle stays reusable and fields can be added without breaking existing
/// `State` injections.
pub struct FsState(pub LayeredFs);

/// Builds an [`FsError::Io`] carrying the offending path, for a consistent
/// diagnostic at every call site.
#[inline]
fn io_err(path: &Path, e: std::io::Error) -> FsError {
    FsError::Io(path.display().to_string(), e)
}

/// Removes a leading UTF-8 BOM, which Windows-written files often carry and
/// which would break strict JSON parsing. No reallocation when absent.
fn strip_bom(mut s: String) -> String {
    if s.starts_with('\u{feff}') {
        s.drain(..'\u{feff}'.len_utf8());
    }
    s
}

/// Reads `path` as UTF-8 text and strips a leading BOM, if any.
fn read_text(path: &Path) -> Result<String, FsError> {
    std::fs::read_to_string(path)
        .map(strip_bom)
        .map_err(|e| io_err(path, e))
}

/// Validates that `rel` is safe to join onto a trusted base directory: non-empty
/// and free of a leading `/` or `\`, any `..` segment, NUL bytes and any `:`
/// (Windows drive letters, URL schemes).
fn check_rel(rel: &str) -> Result<(), FsError> {
    let bad = rel.is_empty()
        || rel.starts_with('/')
        || rel.starts_with('\\')
        || rel.contains('\0')
        || rel.contains(':')
        || rel.split(['/', '\\']).any(|seg| seg == "..");
    if bad {
        log::debug!("rejected an unsafe relative path: {rel:?}");
        Err(FsError::Forbidden(rel.into()))
    } else {
        Ok(())
    }
}

/// Two-layer filesystem: user-writable files in `$APPDATA` shadow read-only
/// bundled resources.
///
/// Reads prefer the user copy ([`LayeredFs::locate`]); writes and deletions
/// always target the user layer. Not `Clone` on purpose: create one instance and
/// share it.
pub struct LayeredFs {
    app: AppHandle,
}

#[allow(dead_code)]
impl LayeredFs {
    /// Wraps an [`AppHandle`]; directories are resolved on demand, so no I/O
    /// happens here.
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }

    /// Resolves `rel` against `$APPDATA` without checking that it exists.
    ///
    /// # Errors
    /// [`FsError::Forbidden`] if [`check_rel`] rejects `rel`, [`FsError::Io`] if
    /// the platform cannot provide `app_data_dir`.
    fn user_path(&self, rel: &str) -> Result<PathBuf, FsError> {
        check_rel(rel)?;
        let base = self
            .app
            .path()
            .app_data_dir()
            // Tauri's error type, wrapped as a generic I/O error to keep
            // `FsError` small.
            .map_err(|e| {
                log::error!("failed to resolve the app data directory: {e}");
                FsError::Io("app_data_dir".into(), std::io::Error::other(e))
            })?;
        let path = base.join(rel);
        log::debug!("user path for {rel:?}: {}", path.display());

        Ok(path)
    }

    /// Resolves `rel` against the bundled resource directory.
    ///
    /// # Errors
    /// [`FsError::Forbidden`] if `rel` fails [`check_rel`], or [`FsError::Io`] if
    /// resolution fails (e.g. resource dir unknown).
    fn resource_path(&self, rel: &str) -> Result<PathBuf, FsError> {
        check_rel(rel)?;

        let path = self
            .app
            .path()
            .resolve(rel, BaseDirectory::Resource)
            .map_err(|e| {
                log::error!("failed to resolve the resource path {rel:?}: {e}");
                FsError::Io(format!("resolve resource {rel}"), std::io::Error::other(e))
            })?;

        log::debug!("resource path for {rel:?}: {}", path.display());

        Ok(path)
    }

    /// Returns the path to read from: user layer first, resource layer as
    /// fallback.
    ///
    /// Unlike [`Self::resolve`], it preserves rich errors, so callers can tell
    /// "unsafe path" from "missing file".
    ///
    /// # Errors
    /// [`FsError::Forbidden`] for an invalid `rel`, [`FsError::Io`] if a base
    /// directory cannot be resolved, [`FsError::NotFound`] if neither layer has a
    /// regular file.
    fn locate(&self, rel: &str) -> Result<PathBuf, FsError> {
        let user = self.user_path(rel)?;
        if user.is_file() {
            log::debug!("{rel:?} resolved in the user layer");
            return Ok(user);
        }

        let res = self.resource_path(rel)?;
        if res.is_file() {
            log::debug!("{rel:?} resolved in the resource layer");
            return Ok(res);
        }

        log::debug!("{rel:?} was not found in either layer");
        Err(FsError::NotFound(rel.into()))
    }

    /// Debug helper: the path that would be read for `rel`, or `None` on any
    /// error. Prefer the typed `read_*` methods when the error kind matters.
    pub fn resolve(&self, rel: &str) -> Option<PathBuf> {
        self.locate(rel).ok()
    }

    /// Reads `rel` as raw bytes from the first layer that contains it.
    ///
    /// # Errors
    /// Any [`FsError`] from [`Self::locate`], or [`FsError::Io`] from the read.
    pub fn read_bytes(&self, rel: &str) -> Result<Vec<u8>, FsError> {
        let path = self.locate(rel)?;

        let bytes = std::fs::read(&path).map_err(|e| {
            log::error!("failed to read {}: {e}", path.display());
            io_err(&path, e)
        })?;

        log::debug!("read {} byte(s) from {}", bytes.len(), path.display());

        Ok(bytes)
    }

    /// Reads `rel` as UTF-8 text (BOM stripped) from the first layer that
    /// contains it. [`Self::locate`] errors propagate; a decoding failure is an
    /// [`FsError::Io`].
    pub fn read_string(&self, rel: &str) -> Result<String, FsError> {
        let path = self.locate(rel)?;

        let text = read_text(&path)?;
        log::debug!(
            "read {} byte(s) as text from {}",
            text.len(),
            path.display()
        );

        Ok(text)
    }

    /// Reads `rel` as JSON into `T`; a leading UTF-8 BOM is tolerated (see
    /// [`strip_bom`]).
    ///
    /// # Errors
    /// Any [`FsError`] from [`Self::locate`], [`FsError::Io`] on a read failure,
    /// or [`FsError::Parse`] if the content is not valid JSON for `T`.
    pub fn read_json<T: DeserializeOwned>(&self, rel: &str) -> Result<T, FsError> {
        let path = self.locate(rel)?;
        let raw = read_text(&path)?;
        let value = serde_json::from_str(&raw)
            .map_err(|e| FsError::Parse(path.display().to_string(), e.to_string()))?;

        log::debug!("parsed JSON from {}", path.display());

        Ok(value)
    }

    /// Writes `bytes` to `$APPDATA/<rel>`, creating parent directories as needed,
    /// and returns the full path written.
    ///
    /// Only the user layer is ever written; bundled resources stay read-only.
    ///
    /// The write is atomic: bytes go to a sibling `<name>.tmp` first, which is then
    /// renamed over the target. A crash mid-write therefore leaves either the old
    /// file or the new one on disk — never a half-written JSON that would poison
    /// the next `load`. Callers must not write the same `rel` concurrently; the
    /// fixed `.tmp` name assumes serialized writers (which `ConfigState`'s mutex
    /// already guarantees for the config file).
    ///
    /// # Errors
    /// [`FsError::Forbidden`] for an invalid `rel`, [`FsError::Io`] for any
    /// filesystem failure (directory creation, temp write or rename).
    pub fn write_user(&self, rel: &str, bytes: &[u8]) -> Result<PathBuf, FsError> {
        let path = self.user_path(rel)?;

        log::debug!("writing {} byte(s) to {}", bytes.len(), path.display());

        if let Some(parent) = path.parent() {
            // `rel` is non-empty and relative, so `parent()` is always `Some`;
            // the guard keeps the code total.
            std::fs::create_dir_all(parent).map_err(|e| {
                log::error!(
                    "failed to create the parent directory {}: {e}",
                    parent.display()
                );
                io_err(parent, e)
            })?;
        }

        // Same-directory rename is atomic on POSIX and Windows (MOVEFILE_REPLACE_EXISTING).
        let mut tmp_os = path.clone().into_os_string();
        tmp_os.push(".tmp");
        let tmp = PathBuf::from(tmp_os);

        std::fs::write(&tmp, bytes).map_err(|e| {
            log::error!("failed to write the temporary file {}: {e}", tmp.display());
            io_err(&tmp, e)
        })?;
        if let Err(e) = std::fs::rename(&tmp, &path) {
            // Don't leave a stray `.tmp` behind if the rename is rejected
            // (e.g. the target is locked on Windows).
            log::error!(
                "failed to move the temporary file over {}: {e}",
                path.display()
            );
            if let Err(cleanup) = std::fs::remove_file(&tmp) {
                log::warn!(
                    "failed to remove the leftover temporary file {}: {cleanup}",
                    tmp.display()
                );
            }
            return Err(io_err(&path, e));
        }

        log::debug!("wrote {} byte(s) to {}", bytes.len(), path.display());

        Ok(path)
    }

    /// Moves `$APPDATA/<rel>` to `$APPDATA/<backup_rel>` if it exists.
    ///
    /// Returns `Ok(Some(path))` when a file was moved aside, `Ok(None)` when the
    /// user layer has no such file (e.g. only the bundled resource layer is
    /// corrupt), so the caller can tell "backed up" from "nothing to back up"
    /// without a pre-`is_file` race. A pre-existing backup is overwritten.
    ///
    /// # Errors
    /// [`FsError::Forbidden`] for an invalid `rel`/`backup_rel`, [`FsError::Io`]
    /// on directory-creation or rename failure.
    pub fn rename_user_to(&self, rel: &str, backup_rel: &str) -> Result<Option<PathBuf>, FsError> {
        let src = self.user_path(rel)?;
        if !src.is_file() {
            log::debug!("nothing to back up for {rel:?}");
            return Ok(None);
        }
        let dst = self.user_path(backup_rel)?;
        if let Some(parent) = dst.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                log::error!(
                    "failed to create the backup directory {}: {e}",
                    parent.display()
                );
                io_err(parent, e)
            })?;
        }
        std::fs::rename(&src, &dst).map_err(|e| {
            log::error!("failed to move {} to {}: {e}", src.display(), dst.display());
            io_err(&src, e)
        })?;

        log::debug!("backed up {} to {}", src.display(), dst.display());

        Ok(Some(dst))
    }

    /// Serializes `v` as pretty-printed JSON and writes it to `$APPDATA/<rel>`
    /// via [`Self::write_user`]. [`FsError::Parse`] if `v` cannot be serialized.
    pub fn write_user_json<T: serde::Serialize>(
        &self,
        rel: &str,
        v: &T,
    ) -> Result<PathBuf, FsError> {
        let s = serde_json::to_string_pretty(v)
            .map_err(|e| FsError::Parse(rel.into(), e.to_string()))?;
        self.write_user(rel, s.as_bytes())
    }

    /// Deletes `$APPDATA/<rel>` from the user layer: `Ok(true)` if removed,
    /// `Ok(false)` if it did not exist (idempotent). Bundled resources are never
    /// touched — this only un-shadows a bundled file.
    ///
    /// # Errors
    /// [`FsError::Forbidden`] for an invalid `rel`, [`FsError::Io`] for any other
    /// filesystem failure.
    pub fn remove_user(&self, rel: &str) -> Result<bool, FsError> {
        let path = self.user_path(rel)?;
        match std::fs::remove_file(&path) {
            Ok(()) => {
                log::debug!("removed {}", path.display());
                Ok(true)
            }
            // Missing user override is a no-op, so callers can delete
            // defensively without checking existence first.
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                log::debug!("no user file to remove at {}", path.display());
                Ok(false)
            }
            Err(e) => {
                log::error!("failed to remove {}: {e}", path.display());
                Err(io_err(&path, e))
            }
        }
    }
}
