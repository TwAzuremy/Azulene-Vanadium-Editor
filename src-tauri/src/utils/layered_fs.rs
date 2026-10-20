use std::path::PathBuf;
use serde::de::DeserializeOwned;
use tauri::{AppHandle, Manager};
use tauri::path::BaseDirectory;

use crate::error::FsError;

impl std::fmt::Display for FsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            FsError::Forbidden(p)   => write!(f, "forbidden path: {p}"),
            FsError::NotFound(p)    => write!(f, "file not found (user or resource): {p}"),
            FsError::Io(p, e)       => write!(f, "io error at {p}: {e}"),
            FsError::Parse(p, e)    => write!(f, "parse error at {p}: {e}"),
        }
    }
}

impl std::error::Error for FsError {}

/// Two-layer filesystem: user-writable files in `$APPDATA` shadow
/// read-only bundled resources in the app's resource directory.
pub struct LayeredFs {
    app: AppHandle,
}

impl LayeredFs {
    /// Creates a new layered filesystem bound to the given Tauri app handle.
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }

    /// Resolves the user-writable location for `rel`, i.e. `$APPDATA/<rel>`.
    ///
    /// Returns [`FsError::Forbidden`] if `rel` is not a safe relative path.
    fn user_path(&self, rel: &str) -> Result<PathBuf, FsError> {
        self.check_rel(rel)?;
        let base = self.app.path().app_data_dir()
            .map_err(|e| FsError::Io("app_data_dir".into(), std::io::Error::other(e)))?;
        Ok(base.join(rel))
    }

    /// Resolves the bundled read-only resource location for `rel`,
    /// i.e. `<resource_dir>/<rel>`.
    ///
    /// Returns [`FsError::Forbidden`] if `rel` is not a safe relative path.
    fn resource_path(&self, rel: &str) -> Result<PathBuf, FsError> {
        self.check_rel(rel)?;
        self.app.path()
            .resolve(rel, BaseDirectory::Resource)
            .map_err(|e| FsError::Io("resource_dir".into(), std::io::Error::other(e)))
    }

    /// Validates that `rel` is a safe relative path.
    ///
    /// Rejects empty paths, absolute paths, `..` segments, embedded NUL bytes,
    /// and any `:` (Windows drive letters / URL schemes).
    fn check_rel(&self, rel: &str) -> Result<(), FsError> {
        if rel.is_empty()
            || rel.starts_with('/')
            || rel.starts_with('\\')
            || rel.contains('\0')
            || rel.split(['/', '\\']).any(|seg| seg == "..")
            || rel.contains(':')
        {
            return Err(FsError::Forbidden(rel.into()));
        }
        Ok(())
    }

    /// Resolves the path that would be read for `rel` without actually reading it.
    ///
    /// Checks the user layer first, then the resource layer. Intended for debugging.
    pub fn resolve(&self, rel: &str) -> Option<PathBuf> {
        let user = self.user_path(rel).ok()?;
        if user.is_file() { return Some(user); }
        let res = self.resource_path(rel).ok()?;
        if res.is_file() { return Some(res); }
        None
    }

    /// Reads the raw bytes of the file at `rel`.
    ///
    /// Returns [`FsError::NotFound`] if neither layer contains the file.
    pub fn read_bytes(&self, rel: &str) -> Result<Vec<u8>, FsError> {
        let path = self.resolve(rel).ok_or_else(|| FsError::NotFound(rel.into()))?;
        std::fs::read(&path)
            .map_err(|e| FsError::Io(path.display().to_string(), e))
    }

    /// Reads the file at `rel` as UTF-8 text, stripping a leading BOM.
    ///
    /// Stripping the BOM prevents serde from failing on the first token.
    /// Returns [`FsError::NotFound`] if neither layer contains the file.
    pub fn read_string(&self, rel: &str) -> Result<String, FsError> {
        let path = self.resolve(rel).ok_or_else(|| FsError::NotFound(rel.into()))?;
        let s = std::fs::read_to_string(&path)
            .map_err(|e| FsError::Io(path.display().to_string(), e))?;
        Ok(s.trim_start_matches('\u{feff}').to_string())
    }

    /// Deserializes the JSON file at `rel`, tolerating a leading BOM.
    ///
    /// Returns [`FsError::NotFound`] if neither layer contains the file, or
    /// [`FsError::Parse`] if the contents are not valid JSON.
    pub fn read_json<T: DeserializeOwned>(&self, rel: &str) -> Result<T, FsError> {
        let path = self.resolve(rel).ok_or_else(|| FsError::NotFound(rel.into()))?;
        let raw = std::fs::read_to_string(&path)
            .map_err(|e| FsError::Io(path.display().to_string(), e))?;
        let raw = raw.trim_start_matches('\u{feff}');
        serde_json::from_str(raw)
            .map_err(|e| FsError::Parse(path.display().to_string(), e.to_string()))
    }

    /// Writes `bytes` to the user layer only; never touches the resource layer.
    ///
    /// Creates missing parent directories as needed and returns the written path.
    pub fn write_user(&self, rel: &str, bytes: &[u8]) -> Result<PathBuf, FsError> {
        let path = self.user_path(rel)?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| FsError::Io(parent.display().to_string(), e))?;
        }
        std::fs::write(&path, bytes)
            .map_err(|e| FsError::Io(path.display().to_string(), e))?;
        Ok(path)
    }

    /// Serializes `v` as pretty-printed JSON and writes it to the user layer.
    ///
    /// Returns the written path.
    pub fn write_user_json<T: serde::Serialize>(&self, rel: &str, v: &T) -> Result<PathBuf, FsError> {
        let s = serde_json::to_string_pretty(v)
            .map_err(|e| FsError::Parse(rel.into(), e.to_string()))?;
        self.write_user(rel, s.as_bytes())
    }

    /// Deletes the user-layer override for `rel`.
    ///
    /// Returns `true` if a file was actually removed, `false` if it did not exist.
    pub fn remove_user(&self, rel: &str) -> Result<bool, FsError> {
        let path = self.user_path(rel)?;
        if path.exists() {
            std::fs::remove_file(&path)
                .map_err(|e| FsError::Io(path.display().to_string(), e))?;
            Ok(true)
        } else {
            Ok(false)
        }
    }
}