//! # Layered filesystem
//!
//! A small helper that reads application files from a **two-layer** store:
//!
//! 1. **User layer** — a writable directory under `$APPDATA` (i.e.
//!    [`tauri::path::PathResolver::app_data_dir`]). Files here take precedence.
//! 2. **Resource layer** — a read-only directory bundled with the application
//!    (i.e. [`BaseDirectory::Resource`]). Used as a fallback.
//!
//! All access is performed through *relative* paths. Absolute paths, `..`
//! segments, NUL bytes, and any `:` (Windows drive letters / URL schemes) are
//! rejected up-front so that a caller cannot escape the two roots.
//!
//! ## Example
//!
//! ```no_run
//! # use tauri::AppHandle;
//! # use my_crate::fs::LayeredFs;
//! # fn demo(app: AppHandle) -> Result<(), my_crate::error::FsError> {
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

use crate::error::FsError;

impl std::fmt::Display for FsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            FsError::Forbidden(p) => write!(f, "forbidden path: {p}"),
            FsError::NotFound(p) => write!(f, "file not found (user or resource): {p}"),
            FsError::Io(p, e) => write!(f, "io error at {p}: {e}"),
            FsError::Parse(p, e) => write!(f, "parse error at {p}: {e}"),
        }
    }
}

impl std::error::Error for FsError {}

/// Builds an [`FsError::Io`] while attaching the offending path to the error.
///
/// Centralised here so every I/O call site reports a consistent diagnostic.
#[inline]
fn io_err(path: &Path, e: std::io::Error) -> FsError {
    FsError::Io(path.display().to_string(), e)
}

/// Removes a leading UTF-8 BOM from `s`.
///
/// Files written on Windows often carry a BOM, which would otherwise break
/// strict JSON parsing. Returns `s` untouched (no reallocation) when no BOM is
/// present.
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

/// Validates that `rel` is a safe relative path.
///
/// Rejected inputs:
/// - empty strings,
/// - paths starting with `/` or `\` (absolute),
/// - any segment equal to `..` (path traversal),
/// - NUL bytes (interior C-string truncation),
/// - any `:` (Windows drive letters like `C:`, or URL schemes).
///
/// On success the caller may safely `join` the relative path onto a trusted
/// base directory.
fn check_rel(rel: &str) -> Result<(), FsError> {
    let bad = rel.is_empty()
        || rel.starts_with('/')
        || rel.starts_with('\\')
        || rel.contains('\0')
        || rel.contains(':')
        || rel.split(['/', '\\']).any(|seg| seg == "..");
    if bad {
        Err(FsError::Forbidden(rel.into()))
    } else {
        Ok(())
    }
}

/// Two-layer filesystem: user-writable files in `$APPDATA` shadow
/// read-only bundled resources in the app's resource directory.
///
/// Reads go through [`LayeredFs::locate`], which prefers the user copy and
/// falls back to the bundled resource. Writes and deletions always target the
/// user layer, never the bundled resources.
///
/// Cloning is not implemented on purpose: each instance holds an
/// [`AppHandle`] and should be created once and shared by reference (or
/// wrapped in `Arc`).
pub struct LayeredFs {
    app: AppHandle,
}

impl LayeredFs {
    /// Creates a new facade over the given Tauri [`AppHandle`].
    ///
    /// The handle is only used to resolve `app_data_dir()` and the bundled
    /// resource directory on demand, so no I/O happens here.
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }

    /// Resolves `rel` against `$APPDATA`, without checking that the file
    /// exists.
    ///
    /// # Errors
    /// - [`FsError::Forbidden`] if `rel` fails [`check_rel`].
    /// - [`FsError::Io`] if the platform cannot provide `app_data_dir`.
    fn user_path(&self, rel: &str) -> Result<PathBuf, FsError> {
        check_rel(rel)?;
        let base = self
            .app
            .path()
            .app_data_dir()
            // `app_data_dir` returns a Tauri-specific error type; wrap it as
            // a generic I/O error to keep `FsError` small.
            .map_err(|e| FsError::Io("app_data_dir".into(), std::io::Error::other(e)))?;
        Ok(base.join(rel))
    }

    /// Resolves `rel` against the bundled resource directory.
    ///
    /// # Errors
    /// - [`FsError::Forbidden`] if `rel` fails [`check_rel`].
    /// - [`FsError::Io`] if resolution fails (e.g. resource dir unknown).
    fn resource_path(&self, rel: &str) -> Result<PathBuf, FsError> {
        check_rel(rel)?;

        self.app
            .path()
            .resolve(rel, BaseDirectory::Resource)
            .map_err(|e| FsError::Io(format!("resolve resource {rel}"), std::io::Error::other(e)))
    }

    /// Returns the final path to read from: user layer first, resource layer
    /// as fallback.
    ///
    /// Unlike [`Self::resolve`], this preserves rich errors such as
    /// [`FsError::Forbidden`] from [`Self::user_path`] / [`Self::resource_path`]
    /// so that callers can distinguish "unsafe path" from "missing file".
    ///
    /// # Errors
    /// - [`FsError::Forbidden`] if `rel` is invalid.
    /// - [`FsError::Io`] if either base directory cannot be resolved.
    /// - [`FsError::NotFound`] if neither layer contains a regular file.
    fn locate(&self, rel: &str) -> Result<PathBuf, FsError> {
        let user = self.user_path(rel)?;
        if user.is_file() {
            return Ok(user);
        }

        let res = self.resource_path(rel)?;
        if res.is_file() {
            return Ok(res);
        }

        Err(FsError::NotFound(rel.into()))
    }

    /// Debug helper: returns the path that would be read for `rel`, or
    /// `None` on any error (unsafe path, missing file, I/O failure).
    ///
    /// Intended for logging/diagnostics; prefer the typed `read_*` methods for
    /// real work so that callers can react to the specific error kind.
    pub fn resolve(&self, rel: &str) -> Option<PathBuf> {
        self.locate(rel).ok()
    }

    /// Reads `rel` as raw bytes from the first layer that contains it.
    ///
    /// # Errors
    /// Propagates any [`FsError`] from [`Self::locate`] and, on a successful
    /// locate, any [`FsError::Io`] from the actual read.
    pub fn read_bytes(&self, rel: &str) -> Result<Vec<u8>, FsError> {
        let path = self.locate(rel)?;

        std::fs::read(&path).map_err(|e| io_err(&path, e))
    }

    /// Reads `rel` as UTF-8 text (BOM stripped) from the first layer that
    /// contains it.
    ///
    /// # Errors
    /// Same as [`Self::read_bytes`], plus the underlying UTF-8 decoding error
    /// is reported as [`FsError::Io`].
    pub fn read_string(&self, rel: &str) -> Result<String, FsError> {
        let path = self.locate(rel)?;

        read_text(&path)
    }

    /// Reads `rel` as JSON and deserializes it into `T`.
    ///
    /// A leading UTF-8 BOM is tolerated (see [`strip_bom`]).
    ///
    /// # Errors
    /// - Any [`FsError`] from [`Self::locate`].
    /// - [`FsError::Io`] if the file cannot be read.
    /// - [`FsError::Parse`] if the content is not valid JSON for `T`.
    pub fn read_json<T: DeserializeOwned>(&self, rel: &str) -> Result<T, FsError> {
        let path = self.locate(rel)?;
        let raw = read_text(&path)?;
        serde_json::from_str(&raw)
            .map_err(|e| FsError::Parse(path.display().to_string(), e.to_string()))
    }

    /// Writes `bytes` to `$APPDATA/<rel>`, creating parent directories as
    /// needed.
    ///
    /// Only the user layer is ever written; bundled resources remain
    /// read-only. Returns the full path that was written.
    ///
    /// # Errors
    /// - [`FsError::Forbidden`] if `rel` is invalid.
    /// - [`FsError::Io`] for any filesystem failure (directory creation or
    ///   write).
    pub fn write_user(&self, rel: &str, bytes: &[u8]) -> Result<PathBuf, FsError> {
        let path = self.user_path(rel)?;
        if let Some(parent) = path.parent() {
            // `rel` is validated to be non-empty and relative, so `parent()`
            // is always `Some`; the guard keeps the code total and defensive.
            std::fs::create_dir_all(parent).map_err(|e| io_err(parent, e))?;
        }
        std::fs::write(&path, bytes).map_err(|e| io_err(&path, e))?;
        Ok(path)
    }

    /// Serializes `v` as pretty-printed JSON and writes it to
    /// `$APPDATA/<rel>` via [`Self::write_user`].
    ///
    /// # Errors
    /// - [`FsError::Parse`] if `v` cannot be serialized.
    /// - Any error from [`Self::write_user`].
    pub fn write_user_json<T: serde::Serialize>(
        &self,
        rel: &str,
        v: &T,
    ) -> Result<PathBuf, FsError> {
        let s = serde_json::to_string_pretty(v)
            .map_err(|e| FsError::Parse(rel.into(), e.to_string()))?;
        self.write_user(rel, s.as_bytes())
    }

    /// Deletes `$APPDATA/<rel>` from the user layer.
    ///
    /// Returns `Ok(true)` if a file was removed, `Ok(false)` if it did not
    /// exist (idempotent delete). Bundled resources are never touched — this
    /// only un-shadows a bundled file, restoring the resource-layer view.
    ///
    /// # Errors
    /// - [`FsError::Forbidden`] if `rel` is invalid.
    /// - [`FsError::Io`] for any other filesystem failure.
    pub fn remove_user(&self, rel: &str) -> Result<bool, FsError> {
        let path = self.user_path(rel)?;
        match std::fs::remove_file(&path) {
            Ok(()) => Ok(true),
            // Treat a missing user override as a no-op so callers can delete
            // defensively without checking existence first.
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(e) => Err(io_err(&path, e)),
        }
    }
}
