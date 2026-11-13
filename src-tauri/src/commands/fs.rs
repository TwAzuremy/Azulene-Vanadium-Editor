//! Explorer filesystem commands.
//!
//! Unlike [`crate::utils::layered_fs`], which only exposes app-relative paths in
//! the user and resource layers, the explorer browses arbitrary **absolute**
//! paths on the local machine. [`list_dir`] therefore uses [`std::fs`] directly
//! and only validates that the requested path is absolute.

use std::path::PathBuf;

use serde::Serialize;
use tauri_plugin_log::log;

use crate::error::AppError;

/// One direct child of a directory.
///
/// Mirrors the `FileEntry` interface in `src/types/explorer/fs.ts` field for
/// field. `inline` keeps the generated bindings structural, so that hand-written
/// interface stays the single named `FileEntry` on the frontend instead of being
/// shadowed by a second generated one.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
#[specta(inline)]
pub struct FileEntry {
    /// File or directory name, without its parent path.
    pub name: String,

    /// `true` for directories. Symlinks are resolved to their target.
    pub is_folder: bool,

    /// Extension without the leading dot; empty for directories and files
    /// without an extension.
    pub ext: String,

    /// Absolute path of the entry.
    pub path: String,

    /// Size in bytes; `0` for directories.
    ///
    /// `metadata.len()` is a `u64`, which `specta-typescript` refuses to export
    /// (it would become a lossy `bigint`) and which it renders as
    /// `number | null` for `f64`. Declaring it as `u32` just for the generated
    /// type keeps the frontend field a plain `number`; Serde still sends the
    /// full `u64` as a JSON number.
    #[specta(type = u32)]
    pub size: u64,
}

/// Lists the direct children of `path`, folders first and then by name
/// (case-insensitive). The walk is **not** recursive.
///
/// `path` must be absolute: this is the explorer's view of the local
/// filesystem, not the sandboxed relative layer used for app data.
///
/// # Errors
/// [`AppError::Validation`] if `path` is not absolute or not a directory,
/// [`AppError::NotFound`] if it does not exist, and [`AppError::Io`] if it
/// cannot be read.
///
/// # Blocking
/// Uses synchronous [`std::fs`] calls; a directory listing is short-lived, and
/// the command runs off the IPC serialisation path like the other commands.
#[tauri::command]
#[specta::specta]
pub fn list_dir(path: String) -> Result<Vec<FileEntry>, AppError> {
    let started = std::time::Instant::now();
    log::debug!("list_dir: listing {path:?}");

    let dir = PathBuf::from(&path);

    if !dir.is_absolute() {
        log::debug!("list_dir: rejected a relative path: {path:?}");
        return Err(AppError::Validation(format!(
            "path must be absolute: {path}"
        )));
    }

    // Check up front so "missing" and "not a directory" produce distinct,
    // actionable errors instead of the platform's bare `read_dir` failure.
    match std::fs::metadata(&dir) {
        Ok(meta) if meta.is_dir() => {}
        Ok(_) => {
            log::debug!("list_dir: {path:?} is not a directory");
            return Err(AppError::Validation(format!("not a directory: {path}")));
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            log::warn!("list_dir: path not found: {path:?}");
            return Err(AppError::NotFound(path));
        }
        Err(e) => {
            log::error!("list_dir: failed to read the metadata of {path:?}: {e}");
            return Err(AppError::Io(format!("{path}: {e}")));
        }
    }

    let read = match std::fs::read_dir(&dir) {
        Ok(read) => read,
        Err(e) => {
            log::error!("list_dir: failed to read the directory {path:?}: {e}");
            return Err(AppError::Io(format!("{path}: {e}")));
        }
    };
    let mut entries = Vec::new();

    for entry in read {
        // One unreadable child (permissions, a file that vanished mid-listing,
        // …) must not hide every other entry; log it and keep going.
        let entry = match entry {
            Ok(entry) => entry,
            Err(e) => {
                log::warn!("Skipping an unreadable entry in {path}: {e}");
                continue;
            }
        };

        let entry_path = entry.path();
        // Follow symlinks so a link to a directory is navigable and a link to a
        // file reports the target's size. A broken link is skipped below.
        let meta = match std::fs::metadata(&entry_path) {
            Ok(meta) => meta,
            Err(e) => {
                log::warn!("Skipping {}: {e}", entry_path.display());
                continue;
            }
        };

        let is_folder = meta.is_dir();
        let ext = if is_folder {
            String::new()
        } else {
            entry_path
                .extension()
                .map(|ext| ext.to_string_lossy().into_owned())
                .unwrap_or_default()
        };

        entries.push(FileEntry {
            name: entry.file_name().to_string_lossy().into_owned(),
            is_folder,
            ext,
            path: entry_path.to_string_lossy().into_owned(),
            size: if is_folder { 0 } else { meta.len() },
        });
    }

    // Directories first, then case-insensitive name order. Caching the key
    // avoids re-allocating the lowercase name on every comparison.
    entries.sort_by_cached_key(|entry| (!entry.is_folder, entry.name.to_lowercase()));

    let folders = entries.iter().filter(|entry| entry.is_folder).count();
    log::debug!(
        "list_dir: {path:?} -> {} entries ({} folder(s), {} file(s)) in {:?}",
        entries.len(),
        folders,
        entries.len() - folders,
        started.elapsed()
    );

    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Creates (or recreates) an isolated directory under the system temp dir.
    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("azulene-vanadium-fs-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create test directory");
        dir
    }

    #[test]
    fn rejects_relative_paths() {
        let err = list_dir("relative/path".into()).expect_err("relative path must be rejected");

        assert!(matches!(err, AppError::Validation(_)), "{err:?}");
    }

    #[test]
    fn rejects_missing_paths() {
        let dir = temp_dir("missing").join("nope");
        let err = list_dir(dir.to_string_lossy().into_owned())
            .expect_err("missing path must be rejected");

        assert!(matches!(err, AppError::NotFound(_)), "{err:?}");
    }

    #[test]
    fn maps_entries_and_sorts_folders_first() {
        let dir = temp_dir("entries");
        std::fs::create_dir(dir.join("Folder")).unwrap();
        std::fs::write(dir.join("A"), b"").unwrap();
        std::fs::write(dir.join("b.txt"), b"hello").unwrap();
        std::fs::write(dir.join("archive.tar.gz"), b"x").unwrap();

        let entries = list_dir(dir.to_string_lossy().into_owned()).unwrap();

        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["Folder", "A", "archive.tar.gz", "b.txt"]);

        // Directories carry no extension and no size.
        assert!(entries[0].is_folder);
        assert_eq!(entries[0].ext, "");
        assert_eq!(entries[0].size, 0);

        let b_txt = entries.iter().find(|e| e.name == "b.txt").unwrap();
        assert!(!b_txt.is_folder);
        assert_eq!(b_txt.ext, "txt");
        assert_eq!(b_txt.size, 5);
        assert_eq!(PathBuf::from(&b_txt.path), dir.join("b.txt"));

        // Extensionless files get an empty extension; only the last suffix counts.
        assert_eq!(entries[1].ext, "");
        assert_eq!(entries[2].ext, "gz");

        std::fs::remove_dir_all(&dir).unwrap();
    }
}
