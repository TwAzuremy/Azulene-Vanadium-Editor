//! Explorer filesystem commands.
//!
//! Unlike [`crate::utils::layered_fs`], which only exposes app-relative paths in
//! the user and resource layers, the explorer browses arbitrary **absolute**
//! paths on the local machine. [`list_dir`] therefore uses [`std::fs`] directly
//! and only validates that the requested path is absolute.

use std::path::{Path, PathBuf};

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

/// Outcome of a paste, for refreshing the explorer and reporting what happened.
///
/// Mirrors the `PasteResult` interface in `src/types/explorer/fs.ts`.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
#[specta(inline)]
pub struct PasteResult {
    /// Absolute paths of the entries that were created, in source order.
    pub paths: Vec<String>,

    /// Directories whose listings changed: the destination and the parent of
    /// every source (a cut removes from there, a copy leaves it unchanged but
    /// re-listing it is cheap and keeps one code path).
    pub folders: Vec<String>,
}

/// Copies or moves the clipboard entries into `target`.
///
/// `target` is the path that was right-clicked. When `target_is_folder` is
/// `false` the entries are pasted **beside** that file, i.e. into its parent
/// directory — pasting onto a file would otherwise have no meaning.
///
/// `cut` selects the operation: `true` moves (`rename`, falling back to a
/// recursive copy plus delete across volumes), `false` copies recursively.
///
/// Conflicts are rejected up front, before anything is written: pasting onto an
/// existing name fails with [`AppError::Validation`] instead of overwriting
/// silently or leaving a half-copied folder behind.
///
/// # Errors
/// [`AppError::Validation`] for a relative or missing target directory, a
/// nonexistent or colliding destination entry, or a paste into the source
/// itself; [`AppError::NotFound`] for a source that vanished; [`AppError::Io`]
/// for a failing copy or move.
///
/// # Blocking
/// A paste can copy a folder of several gigabytes or move one across volumes,
/// which takes far longer than a frame. The command is therefore `async` and
/// hands the work to the blocking pool: a synchronous command would run on the
/// main thread and freeze the whole window for the duration. The explorer's
/// file watcher later reports the new entries, so no progress events are
/// needed yet.
#[tauri::command]
#[specta::specta]
pub async fn paste_files(
    target: String,
    target_is_folder: bool,
    paths: Vec<String>,
    cut: bool,
) -> Result<PasteResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        paste_files_blocking(target, target_is_folder, paths, cut)
    })
    .await
    .map_err(|error| AppError::Internal(format!("the paste task failed: {error}")))?
}

/// The blocking half of [`paste_files`], kept separate so the filesystem work
/// is plain synchronous code that unit tests can call directly.
fn paste_files_blocking(
    target: String,
    target_is_folder: bool,
    paths: Vec<String>,
    cut: bool,
) -> Result<PasteResult, AppError> {
    let started = std::time::Instant::now();
    log::debug!(
        "paste_files: {} path(s) into {target:?} (folder = {target_is_folder}, cut = {cut})",
        paths.len()
    );

    let target_path = PathBuf::from(&target);

    if !target_path.is_absolute() {
        return Err(AppError::Validation(format!(
            "target must be absolute: {target}"
        )));
    }

    // Pasting onto a file means "next to that file"; only a right-clicked
    // folder is itself the destination.
    let destination = if target_is_folder {
        target_path
    } else {
        target_path.parent().map(PathBuf::from).ok_or_else(|| {
            AppError::Validation(format!("cannot paste beside {target}: it has no parent"))
        })?
    };

    match std::fs::metadata(&destination) {
        Ok(meta) if meta.is_dir() => {}
        Ok(_) => {
            return Err(AppError::Validation(format!(
                "not a directory: {}",
                destination.display()
            )));
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(AppError::NotFound(
                destination.to_string_lossy().into_owned(),
            ));
        }
        Err(error) => {
            return Err(AppError::Io(format!("{}: {error}", destination.display())));
        }
    }

    // Resolve and validate every source first: a bad clipboard entry must not
    // leave the earlier entries already copied.
    let mut sources = Vec::with_capacity(paths.len());

    for raw in &paths {
        let source = PathBuf::from(raw);

        if !source.is_absolute() {
            return Err(AppError::Validation(format!(
                "source must be absolute: {raw}"
            )));
        }

        if !source.exists() {
            return Err(AppError::NotFound(raw.clone()));
        }

        sources.push(source);
    }

    // Pair each source with its destination and reject collisions before
    // touching the filesystem.
    let mut plan = Vec::with_capacity(sources.len());

    for source in sources {
        let name = source.file_name().ok_or_else(|| {
            AppError::Validation(format!(
                "cannot paste {}: it has no file name",
                source.display()
            ))
        })?;
        let target = destination.join(name);

        // Pasting into the folder the entry already sits in is a no-op, not a
        // conflict with itself.
        if target == source {
            continue;
        }

        if target.exists() {
            return Err(AppError::Validation(format!(
                "already exists: {}",
                target.display()
            )));
        }

        // Copying or moving a folder into its own subtree would recurse forever.
        if target.starts_with(&source) {
            return Err(AppError::Validation(format!(
                "cannot paste {} into itself: {}",
                source.display(),
                destination.display()
            )));
        }

        plan.push((source, target));
    }

    let mut folders = vec![destination.to_string_lossy().into_owned()];
    let mut created = Vec::with_capacity(plan.len());

    for (source, target) in plan {
        if let Some(parent) = source.parent() {
            let parent = parent.to_string_lossy().into_owned();

            if !folders.contains(&parent) {
                folders.push(parent);
            }
        }

        let result = if cut {
            move_entry(&source, &target)
        } else {
            copy_entry(&source, &target)
        };

        if let Err(error) = result {
            log::error!(
                "paste_files: failed to {} {} to {}: {error}",
                if cut { "move" } else { "copy" },
                source.display(),
                target.display()
            );
            return Err(AppError::Io(format!("{}: {error}", source.display())));
        }

        created.push(target.to_string_lossy().into_owned());
    }

    log::debug!(
        "paste_files: {} entries {} into {:?} in {:?}",
        created.len(),
        if cut { "moved" } else { "copied" },
        destination,
        started.elapsed()
    );

    Ok(PasteResult {
        paths: created,
        folders,
    })
}

/// Recursively copies `source` to `target`, which must not exist yet.
fn copy_entry(source: &Path, target: &Path) -> std::io::Result<()> {
    let meta = std::fs::metadata(source)?;

    if meta.is_dir() {
        std::fs::create_dir(target)?;

        for entry in std::fs::read_dir(source)? {
            let entry = entry?;
            copy_entry(&entry.path(), &target.join(entry.file_name()))?;
        }

        Ok(())
    } else {
        std::fs::copy(source, target).map(|_| ())
    }
}

/// Moves `source` to `target`, falling back to copy-and-delete across volumes.
///
/// `rename` fails with `EXDEV` when the destination is on another drive; the
/// fallback then copies the tree and removes the original only after the copy
/// succeeded, so a failure never loses data.
fn move_entry(source: &Path, target: &Path) -> std::io::Result<()> {
    match std::fs::rename(source, target) {
        Ok(()) => Ok(()),
        Err(_) => {
            copy_entry(source, target)?;

            let meta = std::fs::metadata(source)?;

            if meta.is_dir() {
                std::fs::remove_dir_all(source)
            } else {
                std::fs::remove_file(source)
            }
        }
    }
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

    #[test]
    fn copies_a_file_into_a_folder() {
        let dir = temp_dir("paste-file");
        let source = dir.join("note.txt");
        std::fs::write(&source, b"hello").unwrap();
        let destination = dir.join("dest");
        std::fs::create_dir(&destination).unwrap();

        let result = paste_files_blocking(
            destination.to_string_lossy().into_owned(),
            true,
            vec![source.to_string_lossy().into_owned()],
            false,
        )
        .unwrap();

        assert_eq!(
            std::fs::read(destination.join("note.txt")).unwrap(),
            b"hello"
        );
        assert!(source.exists(), "a copy must leave the source in place");
        assert_eq!(result.paths.len(), 1);
        assert!(
            result
                .folders
                .iter()
                .any(|folder| folder == &destination.to_string_lossy())
        );

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn moves_a_folder_recursively() {
        let dir = temp_dir("paste-move");
        let source = dir.join("Folder");
        std::fs::create_dir(&source).unwrap();
        std::fs::write(source.join("child.txt"), b"x").unwrap();
        let destination = dir.join("dest");
        std::fs::create_dir(&destination).unwrap();

        let result = paste_files_blocking(
            destination.to_string_lossy().into_owned(),
            true,
            vec![source.to_string_lossy().into_owned()],
            true,
        )
        .unwrap();

        assert!(result.paths[0].ends_with("Folder"));
        assert!(destination.join("Folder").join("child.txt").exists());
        assert!(!source.exists(), "a cut must remove the source");
        // The source's parent is refreshed as well, so the moved row disappears.
        assert!(
            result
                .folders
                .iter()
                .any(|folder| folder == &dir.to_string_lossy())
        );

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn pastes_beside_a_file_target() {
        let dir = temp_dir("paste-beside");
        // The source must live outside the target's folder, otherwise the
        // planner recognises it as the same entry and skips it.
        let source = dir.join("Source").join("note.txt");
        std::fs::create_dir_all(source.parent().unwrap()).unwrap();
        std::fs::write(&source, b"hello").unwrap();
        let target = dir.join("existing.txt");
        std::fs::write(&target, b"x").unwrap();

        // The target is a *file*, so the paste lands in its parent folder.
        let result = paste_files_blocking(
            target.to_string_lossy().into_owned(),
            false,
            vec![source.to_string_lossy().into_owned()],
            false,
        )
        .unwrap();

        assert_eq!(result.paths.len(), 1);
        assert_eq!(PathBuf::from(&result.paths[0]), dir.join("note.txt"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_an_existing_destination() {
        let dir = temp_dir("paste-conflict");
        let source = dir.join("note.txt");
        std::fs::write(&source, b"hello").unwrap();
        let destination = dir.join("dest");
        std::fs::create_dir(&destination).unwrap();
        std::fs::write(destination.join("note.txt"), b"old").unwrap();

        let err = paste_files_blocking(
            destination.to_string_lossy().into_owned(),
            true,
            vec![source.to_string_lossy().into_owned()],
            false,
        )
        .expect_err("an existing target must be rejected");

        assert!(matches!(err, AppError::Validation(_)), "{err:?}");
        // The conflict is detected before anything is written.
        assert_eq!(std::fs::read(destination.join("note.txt")).unwrap(), b"old");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_pasting_a_folder_into_itself() {
        let dir = temp_dir("paste-self");
        let source = dir.join("Folder");
        std::fs::create_dir(&source).unwrap();

        let err = paste_files_blocking(
            source.to_string_lossy().into_owned(),
            true,
            vec![source.to_string_lossy().into_owned()],
            false,
        )
        .expect_err("pasting a folder into itself must be rejected");

        assert!(matches!(err, AppError::Validation(_)), "{err:?}");
        assert!(!source.join("Folder").exists());

        std::fs::remove_dir_all(&dir).unwrap();
    }
}
