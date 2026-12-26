//! Explorer filesystem commands.
//!
//! Unlike [`crate::utils::layered_fs`], which only exposes app-relative paths in
//! the user and resource layers, the explorer browses arbitrary **absolute**
//! paths on the local machine. [`list_dir`] therefore uses [`std::fs`] directly
//! and only validates that the requested path is absolute.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri_plugin_log::log;

use crate::error::AppError;
use crate::utils::hidden;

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

    /// Whether the platform hides the entry: the Windows hidden attribute, or a
    /// name that starts with a dot on the platforms where that means hidden.
    pub is_hidden: bool,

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
/// Directory metadata is blocking I/O — a network drive can stall for seconds —
/// so the command hands the walk to the blocking pool rather than the UI thread.
#[tauri::command]
#[specta::specta]
pub async fn list_dir(path: String) -> Result<Vec<FileEntry>, AppError> {
    tauri::async_runtime::spawn_blocking(move || list_dir_blocking(path))
        .await
        .map_err(|error| {
            AppError::Internal(format!("the directory listing task failed: {error}"))
        })?
}

/// The blocking half of [`list_dir`], kept separate so unit tests can call it.
fn list_dir_blocking(path: String) -> Result<Vec<FileEntry>, AppError> {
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

        let name = entry.file_name().to_string_lossy().into_owned();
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
            is_hidden: hidden::is_hidden_entry(&name, &meta),
            name,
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

/// What a paste would collide with, for asking about overwriting beforehand.
///
/// Mirrors the `PastePlan` interface in `src/types/explorer/fs.ts`.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
#[specta(inline)]
pub struct PastePlan {
    /// Absolute path of the folder the entries would be pasted into.
    pub destination: String,

    /// Destination paths that already exist, in clipboard order.
    ///
    /// A folder pasted over a folder of the same name merges into it, so its
    /// conflicting contents are listed individually rather than the folder.
    /// Pasting an entry into the folder it already sits in is a no-op and is
    /// not reported.
    pub conflicts: Vec<String>,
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
/// existing name fails with [`AppError::AlreadyExistsFile`] instead of
/// overwriting silently or leaving a half-copied folder behind. With
/// `overwrite` set, those entries are replaced instead — the caller asks first,
/// using [`plan_paste`] to learn which names are affected — and a folder merges
/// into a same-name folder rather than replacing it.
///
/// # Errors
/// [`AppError::Validation`] for a relative or missing target directory or a
/// paste into the source itself; [`AppError::AlreadyExistsFile`] for a colliding
/// destination entry; [`AppError::NotFound`] for a source that vanished;
/// [`AppError::Io`] for a failing copy or move.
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
    overwrite: bool,
) -> Result<PasteResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        paste_files_blocking(target, target_is_folder, paths, cut, overwrite)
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
    overwrite: bool,
) -> Result<PasteResult, AppError> {
    let started = std::time::Instant::now();
    log::debug!(
        "paste_files: {} path(s) into {target:?} (folder = {target_is_folder}, cut = {cut}, overwrite = {overwrite})",
        paths.len()
    );

    let (destination, plan) = paste_plan(&target, target_is_folder, &paths)?;

    // Reject every clash before writing anything: a merge can hide collisions
    // deeper inside the folders, so this recurses like the move plan does.
    if !overwrite {
        let mut conflicts = Vec::new();

        for (source, existing) in &plan {
            if existing.exists() {
                collect_conflicts(source, existing, &mut conflicts)?;
            }
        }

        if let Some(first) = conflicts.first() {
            return Err(AppError::AlreadyExistsFile(first.clone()));
        }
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

        let mode = if cut {
            TransferMode::Move
        } else {
            TransferMode::Copy
        };
        let result = transfer(&source, &target, overwrite, mode);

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

/// Destination and pairings of a paste, shared by [`paste_files`] and
/// [`plan_paste`].
fn paste_plan(
    target: &str,
    target_is_folder: bool,
    paths: &[String],
) -> Result<(PathBuf, Vec<(PathBuf, PathBuf)>), AppError> {
    let target_path = PathBuf::from(target);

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

    // Resolving and validating every source first is what keeps a bad clipboard
    // entry from leaving the earlier ones already pasted.
    let mut sources = Vec::with_capacity(paths.len());

    for raw in paths {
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

    let plan = paste_pairs(&destination, sources)?;

    Ok((destination, plan))
}

/// Pairs each source with the path it would be pasted to.
fn paste_pairs(
    destination: &Path,
    sources: Vec<PathBuf>,
) -> Result<Vec<(PathBuf, PathBuf)>, AppError> {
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
        if same_entry(&target, &source) {
            continue;
        }

        // Copying or moving a folder into its own subtree would recurse forever.
        if is_inside(&target, &source) {
            return Err(AppError::Validation(format!(
                "cannot paste {} into itself: {}",
                source.display(),
                destination.display()
            )));
        }

        plan.push((source, target));
    }

    Ok(plan)
}

/// Which way a transfer moves or copies an entry.
#[derive(Clone, Copy)]
enum TransferMode {
    Copy,
    Move,
}

impl TransferMode {
    /// Places `source` at `target`, which must not exist.
    fn place(self, source: &Path, target: &Path) -> std::io::Result<()> {
        match self {
            Self::Copy => copy_entry(source, target),
            Self::Move => move_entry(source, target),
        }
    }

    fn is_move(self) -> bool {
        matches!(self, Self::Move)
    }
}

/// Recursively copies `source` to `target`, which must not exist yet.
///
/// Directory links are followed deliberately — the explorer shows their
/// targets — so `ancestors` remembers the canonical directories on the current
/// branch and rejects a link that points back up the tree.
fn copy_entry(source: &Path, target: &Path) -> std::io::Result<()> {
    copy_entry_inner(source, target, &mut Vec::new())
}

fn copy_entry_inner(
    source: &Path,
    target: &Path,
    ancestors: &mut Vec<PathBuf>,
) -> std::io::Result<()> {
    let meta = std::fs::metadata(source)?;

    if !meta.is_dir() {
        return std::fs::copy(source, target).map(|_| ());
    }

    let canonical = std::fs::canonicalize(source)?;

    if ancestors.contains(&canonical) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!("recursive directory link: {}", source.display()),
        ));
    }

    ancestors.push(canonical);
    std::fs::create_dir(target)?;

    for entry in std::fs::read_dir(source)? {
        let entry = entry?;
        copy_entry_inner(&entry.path(), &target.join(entry.file_name()), ancestors)?;
    }

    ancestors.pop();
    Ok(())
}

/// Moves `source` to `target`, falling back to copy-and-delete across volumes.
///
/// The fallback is limited to `EXDEV` (Windows uses the same code 17 for
/// `ERROR_NOT_SAME_DEVICE`): a sharing or permission error must surface instead
/// of becoming a partial copy. The original is removed only after the copy
/// succeeded, so a failure never loses data.
fn move_entry(source: &Path, target: &Path) -> std::io::Result<()> {
    match std::fs::rename(source, target) {
        Ok(()) => Ok(()),
        Err(error) if error.raw_os_error() == Some(17) => {
            copy_entry(source, target)?;

            let meta = std::fs::metadata(source)?;

            if meta.is_dir() {
                std::fs::remove_dir_all(source)
            } else {
                std::fs::remove_file(source)
            }
        }
        Err(error) => Err(error),
    }
}

/// What a drag-and-drop move would do, so the caller can ask about conflicts
/// before anything is written.
///
/// Mirrors the `MovePlan` interface in `src/types/explorer/fs.ts`.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
#[specta(inline)]
pub struct MovePlan {
    /// Absolute path the dragged entry would end up at.
    pub target: String,

    /// Existing files the move would replace, outermost entries first.
    ///
    /// Empty when nothing collides, including a folder that only merges new
    /// names into an existing one. A file/folder type clash is an error instead
    /// of a conflict: silently replacing a folder with a file would discard a
    /// whole tree.
    pub conflicts: Vec<String>,
}

/// Absolute path of the moved entry and the folders whose listings changed.
///
/// Mirrors the `MoveResult` interface in `src/types/explorer/fs.ts`.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
#[specta(inline)]
pub struct MoveResult {
    /// Absolute path of the moved entry after the move.
    pub target: String,

    /// Directories to re-list: the destination and the source's parent.
    ///
    /// Deduplicated, so dropping an entry inside its own folder reports it once.
    pub folders: Vec<String>,
}

/// Resolves the source and destination of a move into the final target path.
///
/// The destination is always a folder: dropping onto a file means "into that
/// file's folder", which the frontend resolves before calling in.
fn move_paths(source: &str, destination: &str) -> Result<(PathBuf, PathBuf), AppError> {
    let source_path = PathBuf::from(source);

    if !source_path.is_absolute() {
        return Err(AppError::Validation(format!(
            "source must be absolute: {source}"
        )));
    }

    if !source_path.exists() {
        return Err(AppError::NotFound(source.to_string()));
    }

    let destination_path = PathBuf::from(destination);

    if !destination_path.is_absolute() {
        return Err(AppError::Validation(format!(
            "destination must be absolute: {destination}"
        )));
    }

    match std::fs::metadata(&destination_path) {
        Ok(meta) if meta.is_dir() => {}
        Ok(_) => {
            return Err(AppError::Validation(format!(
                "not a directory: {}",
                destination_path.display()
            )));
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(AppError::NotFound(destination.to_string()));
        }
        Err(error) => {
            return Err(AppError::Io(format!(
                "{}: {error}",
                destination_path.display()
            )));
        }
    }

    let name = source_path.file_name().ok_or_else(|| {
        AppError::Validation(format!("cannot move {source}: it has no file name"))
    })?;
    let target = destination_path.join(name);

    // Dropping an entry where it already is looks like a move into its own
    // subtree; let the callers treat that case as the no-op it is.
    if same_entry(&source_path, &target) {
        return Ok((source_path, target));
    }

    // Moving a folder into itself or a descendant would recurse forever.
    if is_inside(&target, &source_path) {
        return Err(AppError::Validation(format!(
            "cannot move {} into itself: {}",
            source_path.display(),
            destination_path.display()
        )));
    }

    Ok((source_path, target))
}

/// Collects the existing files a merge or overwrite would replace.
///
/// A folder over a folder is a merge: only the names inside it collide. Two
/// files collide directly, and a file and a folder with the same name are a
/// type clash the user cannot resolve without deleting one of them.
fn collect_conflicts(
    source: &Path,
    target: &Path,
    conflicts: &mut Vec<String>,
) -> Result<(), AppError> {
    let source_meta = std::fs::metadata(source)
        .map_err(|error| AppError::Io(format!("{}: {error}", source.display())))?;
    let target_meta = std::fs::metadata(target)
        .map_err(|error| AppError::Io(format!("{}: {error}", target.display())))?;

    if source_meta.is_dir() && target_meta.is_dir() {
        let entries = std::fs::read_dir(source)
            .map_err(|error| AppError::Io(format!("{}: {error}", source.display())))?;

        for entry in entries {
            let entry =
                entry.map_err(|error| AppError::Io(format!("{}: {error}", source.display())))?;
            let child_source = entry.path();
            let child_target = target.join(entry.file_name());

            if child_target.exists() {
                collect_conflicts(&child_source, &child_target, conflicts)?;
            }
        }

        return Ok(());
    }

    if source_meta.is_file() && target_meta.is_file() {
        conflicts.push(target.to_string_lossy().into_owned());
        return Ok(());
    }

    Err(AppError::Validation(format!(
        "cannot overwrite {}: a file and a folder share the name",
        target.display()
    )))
}

/// Replaces `target` with `source`, merging folders and replacing a leaf only
/// when `overwrite` is set. A move empties `source`; a copy leaves it in place.
fn transfer(
    source: &Path,
    target: &Path,
    overwrite: bool,
    mode: TransferMode,
) -> std::io::Result<()> {
    let source_meta = std::fs::metadata(source)?;
    let target_meta = match std::fs::metadata(target) {
        Ok(meta) => Some(meta),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error),
    };

    let Some(target_meta) = target_meta else {
        return mode.place(source, target);
    };

    if source_meta.is_dir() && target_meta.is_dir() {
        return merge_into(source, target, overwrite, mode);
    }

    if source_meta.is_dir() != target_meta.is_dir() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "a file and a folder share the name",
        ));
    }

    if !overwrite {
        return Err(std::io::Error::new(
            std::io::ErrorKind::AlreadyExists,
            format!("already exists: {}", target.display()),
        ));
    }

    replace_one(source, target, mode)
}

/// Moves the children of `source` into the existing folder `target`.
///
/// Same-name folders merge; a leaf is replaced only with `overwrite`. The
/// emptied source folder is removed last, so a failure part-way through leaves
/// the remaining entries where they were.
fn merge_into(
    source: &Path,
    target: &Path,
    overwrite: bool,
    mode: TransferMode,
) -> std::io::Result<()> {
    for entry in std::fs::read_dir(source)? {
        let entry = entry?;
        let child_source = entry.path();
        let child_target = target.join(entry.file_name());

        if child_target.exists() {
            let source_meta = std::fs::metadata(&child_source)?;
            let target_meta = std::fs::metadata(&child_target)?;

            if source_meta.is_dir() && target_meta.is_dir() {
                merge_into(&child_source, &child_target, overwrite, mode)?;
                continue;
            }

            if !overwrite {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::AlreadyExists,
                    format!("already exists: {}", child_target.display()),
                ));
            }

            replace_one(&child_source, &child_target, mode)?;
            continue;
        }

        mode.place(&child_source, &child_target)?;
    }

    if mode.is_move() {
        std::fs::remove_dir(source)?;
    }

    Ok(())
}

/// Replaces `target` with `source` through a staging name.
///
/// The old entry is moved aside before the transfer and restored if anything
/// fails, so a failed overwrite never leaves the destination missing.
fn replace_one(source: &Path, target: &Path, mode: TransferMode) -> std::io::Result<()> {
    let aside = if target.exists() {
        Some(move_aside(target)?)
    } else {
        None
    };
    let staging = sibling_temp(target, "new");

    let placed = mode
        .place(source, &staging)
        .and_then(|()| std::fs::rename(&staging, target));

    if let Err(error) = placed {
        let _ = remove_any(&staging);

        if let Some(aside) = aside {
            let _ = std::fs::rename(&aside, target);
        }

        return Err(error);
    }

    if let Some(aside) = aside
        && let Err(error) = remove_any(&aside)
    {
        log::warn!(
            "fs: failed to remove the replaced entry {}: {error}",
            aside.display()
        );
    }

    Ok(())
}

/// Renames `path` to an unused sibling so it can be restored later.
fn move_aside(path: &Path) -> std::io::Result<PathBuf> {
    let aside = sibling_temp(path, "old");
    std::fs::rename(path, &aside)?;
    Ok(aside)
}

/// A unique hidden sibling name for staging or retirement.
fn sibling_temp(path: &Path, kind: &str) -> PathBuf {
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT: AtomicU64 = AtomicU64::new(0);

    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let name = path.file_name().unwrap_or_default().to_string_lossy();

    loop {
        let sequence = NEXT.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(format!(".ave-{kind}-{sequence}-{name}"));

        if !candidate.exists() {
            return candidate;
        }
    }
}

/// Removes a file or a directory tree; a missing path is already removed.
fn remove_any(path: &Path) -> std::io::Result<()> {
    match std::fs::metadata(path) {
        Ok(meta) if meta.is_dir() => std::fs::remove_dir_all(path),
        Ok(_) => std::fs::remove_file(path),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
    }
}

/// Reports what moving `source` into the folder `destination` would collide with.
///
/// Nothing is written: the caller shows a confirmation for a non-empty
/// [`MovePlan::conflicts`] and then calls [`move_path`] with `overwrite = true`.
#[tauri::command]
#[specta::specta]
pub async fn plan_move(source: String, destination: String) -> Result<MovePlan, AppError> {
    tauri::async_runtime::spawn_blocking(move || plan_move_blocking(source, destination))
        .await
        .map_err(|error| AppError::Internal(format!("the move plan task failed: {error}")))?
}

/// The blocking half of [`plan_move`].
fn plan_move_blocking(source: String, destination: String) -> Result<MovePlan, AppError> {
    let (source_path, target) = move_paths(&source, &destination)?;

    if same_entry(&source_path, &target) {
        return Ok(MovePlan {
            target: source,
            conflicts: Vec::new(),
        });
    }

    let mut conflicts = Vec::new();

    if target.exists() {
        collect_conflicts(&source_path, &target, &mut conflicts)?;
    }

    Ok(MovePlan {
        target: target.to_string_lossy().into_owned(),
        conflicts,
    })
}

/// Reports what pasting `paths` into the folder that owns `target` would replace.
///
/// Nothing is written: the caller shows a confirmation for a non-empty
/// [`PastePlan::conflicts`] and then calls [`paste_files`] with
/// `overwrite = true`.
#[tauri::command]
#[specta::specta]
pub async fn plan_paste(
    target: String,
    target_is_folder: bool,
    paths: Vec<String>,
) -> Result<PastePlan, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        plan_paste_blocking(target, target_is_folder, paths)
    })
    .await
    .map_err(|error| AppError::Internal(format!("the paste plan task failed: {error}")))?
}

/// The blocking half of [`plan_paste`].
fn plan_paste_blocking(
    target: String,
    target_is_folder: bool,
    paths: Vec<String>,
) -> Result<PastePlan, AppError> {
    let (destination, plan) = paste_plan(&target, target_is_folder, &paths)?;
    let mut conflicts = Vec::new();

    for (source, existing) in &plan {
        if existing.exists() {
            collect_conflicts(source, existing, &mut conflicts)?;
        }
    }

    Ok(PastePlan {
        destination: destination.to_string_lossy().into_owned(),
        conflicts,
    })
}

/// Moves `source` into the folder `destination`, merging folders.
///
/// Without `overwrite` a colliding file aborts the whole move before anything
/// is written; with it, those files are replaced. Folder names always merge.
#[tauri::command]
#[specta::specta]
pub async fn move_path(
    source: String,
    destination: String,
    overwrite: bool,
) -> Result<MoveResult, AppError> {
    tauri::async_runtime::spawn_blocking(move || move_path_blocking(source, destination, overwrite))
        .await
        .map_err(|error| AppError::Internal(format!("the move task failed: {error}")))?
}

/// The blocking half of [`move_path`].
fn move_path_blocking(
    source: String,
    destination: String,
    overwrite: bool,
) -> Result<MoveResult, AppError> {
    let started = std::time::Instant::now();
    let (source_path, target) = move_paths(&source, &destination)?;

    if same_entry(&source_path, &target) {
        return Ok(MoveResult {
            target: source,
            folders: vec![destination],
        });
    }

    let mut conflicts = Vec::new();

    if target.exists() {
        collect_conflicts(&source_path, &target, &mut conflicts)?;
    }

    if !conflicts.is_empty() && !overwrite {
        // The first blocking file is the useful message; the target itself may
        // be a folder that the merge would otherwise keep.
        return Err(AppError::AlreadyExistsFile(conflicts[0].clone()));
    }

    let result = transfer(&source_path, &target, overwrite, TransferMode::Move);

    if let Err(error) = result {
        log::error!(
            "move_path: failed to move {} to {}: {error}",
            source_path.display(),
            target.display()
        );
        return Err(AppError::Io(format!("{}: {error}", source_path.display())));
    }

    let mut folders = vec![destination];

    if let Some(parent) = source_path.parent() {
        let parent = parent.to_string_lossy().into_owned();
        let already_listed = folders
            .iter()
            .any(|folder| same_entry(Path::new(folder), Path::new(&parent)));

        if !already_listed {
            folders.push(parent);
        }
    }

    let moved = target.to_string_lossy().into_owned();
    log::debug!(
        "move_path: {} -> {moved:?} (overwrite = {overwrite}) in {:?}",
        source_path.display(),
        started.elapsed()
    );

    Ok(MoveResult {
        target: moved,
        folders,
    })
}

/// Device names Windows reserves whatever the extension: `CON.txt` is still
/// the console device, not a file called "CON.txt".
const RESERVED_NAMES: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Whether `character` cannot appear in a Windows file name.
fn is_forbidden_name_character(character: char) -> bool {
    matches!(
        character,
        '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
    ) || character.is_control()
}

/// Validates a user-supplied rename target.
///
/// The frontend filters keystrokes and pastes, but the backend cannot trust it:
/// anything reaching this command has to be a name Windows can actually store.
/// A rejection is only logged here — the validation error is what stops the
/// rename, and the warning explains a bypass attempt in the app log.
fn validate_entry_name(name: &str) -> Result<(), AppError> {
    if name.is_empty() || name == "." || name == ".." {
        log::warn!("rename_entry: rejected an empty or relative name: {name:?}");
        return Err(AppError::Validation(
            "a name cannot be empty, \".\" or \"..\"".into(),
        ));
    }

    if let Some(character) = name
        .chars()
        .find(|character| is_forbidden_name_character(*character))
    {
        log::warn!("rename_entry: rejected the forbidden character {character:?} in {name:?}");
        return Err(AppError::Validation(format!(
            "a name cannot contain {character:?}"
        )));
    }

    // Windows silently strips a trailing dot or space instead of refusing it,
    // which would leave the entry with a different name than the user typed.
    if name.ends_with(' ') || name.ends_with('.') {
        log::warn!("rename_entry: rejected a trailing space or dot in {name:?}");
        return Err(AppError::Validation(
            "a name cannot end with a space or a dot".into(),
        ));
    }

    // Only the part before the first dot names the device.
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();

    if RESERVED_NAMES.contains(&stem.as_str()) {
        log::warn!("rename_entry: rejected the reserved device name {name:?}");
        return Err(AppError::Validation(format!(
            "{name:?} is a reserved device name"
        )));
    }

    Ok(())
}

/// Whether `a` and `b` name the same entry on this filesystem.
///
/// Windows compares paths case-insensitively, so renaming `a.txt` to `A.txt`
/// must not be reported as a conflict with the file itself. Lowercasing both
/// sides is Unicode-aware, which an ASCII-only comparison would not be.
fn same_entry(a: &Path, b: &Path) -> bool {
    comparable(a) == comparable(b)
}

/// Whether `child` sits below `parent` in the tree (equality excluded).
fn is_inside(child: &Path, parent: &Path) -> bool {
    let child = comparable(child);
    let parent = comparable(parent);

    if parent == "/" {
        return child.len() > 1;
    }

    child.len() > parent.len()
        && child.starts_with(&parent)
        && child.as_bytes()[parent.len()] == b'/'
}

/// Canonical form for path comparisons: forward slashes, no trailing slash and,
/// on Windows, lower case.
fn comparable(path: &Path) -> String {
    let raw = path.to_string_lossy().replace('\\', "/");
    let trimmed = raw.trim_end_matches('/');
    let trimmed = if trimmed.is_empty() { "/" } else { trimmed };

    #[cfg(windows)]
    let trimmed = trimmed.to_lowercase();

    #[cfg(not(windows))]
    let trimmed = trimmed.to_string();

    trimmed
}

/// Describes the entry that already owns a destination name.
///
/// Windows keeps files and folders in one namespace, so any existing entry
/// blocks the name. The kind still travels in the error: it is what lets the
/// frontend say whether a file or a folder is in the way.
fn name_conflict(target: &Path) -> AppError {
    let path = target.display().to_string();

    if target.is_dir() {
        AppError::AlreadyExistsFolder(path)
    } else {
        AppError::AlreadyExistsFile(path)
    }
}

/// Renames the entry at `path` to `new_name`, keeping it in the same directory.
///
/// Returns the entry's new absolute path so the caller can rebase the tabs that
/// point at it instead of racing a directory listing.
///
/// # Errors
/// [`AppError::Validation`] for a relative path, a filesystem root or an invalid
/// name; [`AppError::AlreadyExistsFile`] or [`AppError::AlreadyExistsFolder`]
/// when the target name is taken; [`AppError::NotFound`] when `path` is gone;
/// and [`AppError::Io`] when the rename itself fails.
#[tauri::command]
#[specta::specta]
pub async fn rename_entry(path: String, new_name: String) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || rename_entry_blocking(path, new_name))
        .await
        .map_err(|error| AppError::Internal(format!("the rename task failed: {error}")))?
}

/// The blocking half of [`rename_entry`], kept separate so unit tests can call
/// it without a Tauri runtime.
fn rename_entry_blocking(path: String, new_name: String) -> Result<String, AppError> {
    let source = PathBuf::from(&path);

    if !source.is_absolute() {
        return Err(AppError::Validation(format!(
            "path must be absolute: {path}"
        )));
    }

    if !source.exists() {
        return Err(AppError::NotFound(path));
    }

    validate_entry_name(&new_name)?;

    let parent = source
        .parent()
        .ok_or_else(|| AppError::Validation(format!("cannot rename {path}: it has no parent")))?;
    let target = parent.join(&new_name);

    // Renaming to the current name is a no-op, and the target "exists" because
    // it is the source itself. A case-only change (`a.txt` -> `A.txt`) names the
    // same entry too, so it must reach `std::fs::rename` instead of looking like
    // a conflict with the file itself.
    if same_entry(&target, &source) {
        if target == source {
            return Ok(path);
        }
    } else if target.exists() {
        return Err(name_conflict(&target));
    }

    std::fs::rename(&source, &target).map_err(|error| {
        log::error!("rename_entry: failed to rename {path:?}: {error}");
        AppError::Io(format!("{}: {error}", source.display()))
    })?;

    let renamed = target.to_string_lossy().into_owned();
    log::debug!("rename_entry: {path:?} -> {renamed:?}");

    Ok(renamed)
}

/// Creates a new file or directory named `name` inside the directory `parent`.
///
/// Returns the absolute path of the created entry. The frontend shows the name
/// in a draft row before anything exists on disk, so the row is only committed
/// once this succeeds — an invalid or conflicting name never leaves a stray
/// entry behind.
///
/// # Errors
/// [`AppError::Validation`] for a relative path or an invalid name;
/// [`AppError::AlreadyExistsFile`] or [`AppError::AlreadyExistsFolder`] when the
/// name is taken; [`AppError::NotFound`] when `parent` is not a directory; and
/// [`AppError::Io`] when the entry itself cannot be created.
#[tauri::command]
#[specta::specta]
pub async fn create_entry(
    parent: String,
    name: String,
    is_folder: bool,
) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || create_entry_blocking(parent, name, is_folder))
        .await
        .map_err(|error| AppError::Internal(format!("the create task failed: {error}")))?
}

/// The blocking half of [`create_entry`], kept separate so unit tests can call
/// it without a Tauri runtime.
fn create_entry_blocking(
    parent: String,
    name: String,
    is_folder: bool,
) -> Result<String, AppError> {
    let directory = PathBuf::from(&parent);

    if !directory.is_absolute() {
        return Err(AppError::Validation(format!(
            "path must be absolute: {parent}"
        )));
    }

    if !directory.is_dir() {
        return Err(AppError::NotFound(parent));
    }

    validate_entry_name(&name)?;

    let target = directory.join(&name);

    if target.exists() {
        return Err(name_conflict(&target));
    }

    if is_folder {
        std::fs::create_dir(&target)
    } else {
        std::fs::File::create(&target).map(|_| ())
    }
    .map_err(|error| {
        log::error!("create_entry: failed to create {:?}: {error}", target);
        AppError::Io(format!("{}: {error}", target.display()))
    })?;

    let created = target.to_string_lossy().into_owned();
    log::debug!("create_entry: created {created:?}");

    Ok(created)
}

/// The last entry deleted from each workspace, kept only in memory.
///
/// One slot per workspace is enough: Ctrl+Z deliberately restores only the
/// most recent deletion, and only while that workspace is still the active one.
#[derive(Clone, Default)]
pub struct DeleteUndoState(Arc<Mutex<HashMap<PathBuf, trash::TrashItem>>>);

/// Moves the entry at `path` to the recycle bin, without a confirmation prompt.
///
/// When `path` is inside `workspace`, the trash item is remembered so that the
/// most recent deletion from that workspace can be restored with Ctrl+Z.
///
/// # Errors
/// [`AppError::Validation`] for a relative path or a filesystem root,
/// [`AppError::NotFound`] when it does not exist, and [`AppError::Internal`]
/// when the platform refuses the recycle-bin operation (a network share without
/// a recycle bin, for example).
#[tauri::command]
#[specta::specta]
pub async fn delete_entry(
    path: String,
    workspace: String,
    state: tauri::State<'_, DeleteUndoState>,
) -> Result<(), AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || delete_entry_blocking(path, &workspace, &state))
        .await
        .map_err(|error| AppError::Internal(format!("the delete task failed: {error}")))?
}

/// Restores the most recent entry deleted from `workspace`, if there is one.
///
/// Returns the restored absolute path. A different workspace has its own
/// undo slot, so switching workspaces never restores a file from another one.
#[tauri::command]
#[specta::specta]
pub async fn undo_last_delete(
    workspace: String,
    state: tauri::State<'_, DeleteUndoState>,
) -> Result<Option<String>, AppError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || undo_last_delete_blocking(&workspace, &state))
        .await
        .map_err(|error| AppError::Internal(format!("the undo task failed: {error}")))?
}

/// The blocking half of [`delete_entry`].
fn delete_entry_blocking(
    path: String,
    workspace: &str,
    state: &DeleteUndoState,
) -> Result<(), AppError> {
    let target = PathBuf::from(&path);

    if !target.is_absolute() {
        return Err(AppError::Validation(format!(
            "path must be absolute: {path}"
        )));
    }

    if !target.exists() {
        return Err(AppError::NotFound(path));
    }

    // A drive root has no parent and must never be sent to the recycle bin.
    if target.parent().is_none() {
        return Err(AppError::Validation(format!(
            "cannot delete a filesystem root: {path}"
        )));
    }

    let workspace_root = canonical_workspace(workspace).ok();
    let canonical_target = std::fs::canonicalize(&target).ok();
    let track_undo = workspace_root
        .as_ref()
        .zip(canonical_target.as_ref())
        .is_some_and(|(root, target)| target.starts_with(root));

    let before_ids: HashSet<std::ffi::OsString> = if track_undo {
        trash::os_limited::list()
            .map_err(|error| {
                AppError::Internal(format!(
                    "failed to read the recycle bin before deleting {path}: {error}"
                ))
            })?
            .into_iter()
            .map(|item| item.id)
            .collect()
    } else {
        HashSet::new()
    };

    trash::delete(&target).map_err(|error| {
        log::error!("delete_entry: failed to move {path:?} to the recycle bin: {error}");
        AppError::Internal(format!("failed to move {path} to the recycle bin: {error}"))
    })?;
    log::debug!("delete_entry: moved {path:?} to the recycle bin");

    if let (Some(workspace_root), Some(canonical_target)) = (workspace_root, canonical_target) {
        let new_item = trash::os_limited::list().ok().and_then(|items| {
            let mut candidates: Vec<_> = items
                .into_iter()
                .filter(|item| !before_ids.contains(&item.id))
                .collect();
            if candidates.len() > 1 {
                let wanted_name = target.file_name().map(std::ffi::OsStr::to_os_string);
                let matching: Vec<_> = candidates
                    .iter()
                    .filter(|item| item.name == wanted_name.clone().unwrap_or_default())
                    .cloned()
                    .collect();
                if matching.len() == 1 {
                    candidates = matching;
                }
            }
            candidates.pop()
        });

        match new_item {
            Some(item)
                if item.original_path() == target
                    || same_path(&item.original_path(), &canonical_target) =>
            {
                let mut slots = state.0.lock().unwrap_or_else(|poison| poison.into_inner());
                slots.insert(workspace_root, item);
            }
            _ => log::warn!(
                "delete_entry: {path:?} was recycled, but the new trash item could not be recorded for undo"
            ),
        }
    }

    Ok(())
}

fn canonical_workspace(workspace: &str) -> Result<PathBuf, AppError> {
    let root = PathBuf::from(workspace);
    if !root.is_absolute() {
        return Err(AppError::Validation(format!(
            "workspace must be absolute: {workspace}"
        )));
    }
    std::fs::canonicalize(&root)
        .map_err(|error| AppError::NotFound(format!("{workspace}: {error}")))
}

fn same_path(left: &Path, right: &Path) -> bool {
    if left == right {
        return true;
    }
    #[cfg(target_os = "windows")]
    {
        fn comparable(path: &Path) -> String {
            let value = path.to_string_lossy().to_lowercase();
            value.strip_prefix(r"\\?\").unwrap_or(&value).to_string()
        }
        comparable(left) == comparable(right)
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

fn undo_last_delete_blocking(
    workspace: &str,
    state: &DeleteUndoState,
) -> Result<Option<String>, AppError> {
    let workspace_root = canonical_workspace(workspace)?;
    let item = {
        let mut slots = state.0.lock().unwrap_or_else(|poison| poison.into_inner());
        slots.remove(&workspace_root)
    };
    let Some(item) = item else {
        return Ok(None);
    };
    let original_path = item.original_path();

    if let Err(error) = trash::os_limited::restore_all([item.clone()]) {
        // Keep the undo slot on failure (for example a name collision) so the
        // user can retry after freeing the original location.
        let mut slots = state.0.lock().unwrap_or_else(|poison| poison.into_inner());
        slots.insert(workspace_root, item);
        log::error!(
            "undo_last_delete: failed to restore {:?}: {error}",
            original_path
        );
        return Err(AppError::Internal(format!(
            "failed to restore {}: {error}",
            original_path.display()
        )));
    }

    log::debug!("undo_last_delete: restored {:?}", original_path);
    Ok(Some(original_path.to_string_lossy().into_owned()))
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
        let err =
            list_dir_blocking("relative/path".into()).expect_err("relative path must be rejected");

        assert!(matches!(err, AppError::Validation(_)), "{err:?}");
    }

    #[test]
    fn rejects_missing_paths() {
        let dir = temp_dir("missing").join("nope");
        let err = list_dir_blocking(dir.to_string_lossy().into_owned())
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

        let entries = list_dir_blocking(dir.to_string_lossy().into_owned()).unwrap();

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
            false,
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
            false,
        )
        .expect_err("an existing target must be rejected");

        assert!(matches!(err, AppError::AlreadyExistsFile(_)), "{err:?}");
        // The conflict is detected before anything is written.
        assert_eq!(std::fs::read(destination.join("note.txt")).unwrap(), b"old");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn plans_the_entries_a_paste_would_replace() {
        let dir = temp_dir("paste-plan");
        // The source lives outside the destination, so it is a real paste.
        let source = dir.join("Source").join("note.txt");
        std::fs::create_dir_all(source.parent().unwrap()).unwrap();
        std::fs::write(&source, b"hello").unwrap();
        let destination = dir.join("dest");
        std::fs::create_dir(&destination).unwrap();
        std::fs::write(destination.join("note.txt"), b"old").unwrap();
        std::fs::write(destination.join("other.txt"), b"other").unwrap();

        let plan = plan_paste_blocking(
            destination.to_string_lossy().into_owned(),
            true,
            vec![source.to_string_lossy().into_owned()],
        )
        .unwrap();

        assert_eq!(PathBuf::from(&plan.destination), destination);
        assert_eq!(plan.conflicts.len(), 1, "{:?}", plan.conflicts);
        assert_eq!(
            PathBuf::from(&plan.conflicts[0]),
            destination.join("note.txt")
        );
        // Planning writes nothing.
        assert_eq!(std::fs::read(destination.join("note.txt")).unwrap(), b"old");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn overwrites_an_existing_file_when_allowed() {
        let dir = temp_dir("paste-overwrite");
        let source = dir.join("Source").join("note.txt");
        std::fs::create_dir_all(source.parent().unwrap()).unwrap();
        std::fs::write(&source, b"hello").unwrap();
        let destination = dir.join("dest");
        std::fs::create_dir(&destination).unwrap();
        std::fs::write(destination.join("note.txt"), b"old").unwrap();

        paste_files_blocking(
            destination.to_string_lossy().into_owned(),
            true,
            vec![source.to_string_lossy().into_owned()],
            false,
            true,
        )
        .expect("an overwrite must be allowed");

        assert_eq!(
            std::fs::read(destination.join("note.txt")).unwrap(),
            b"hello"
        );
        assert!(source.exists(), "a copy must leave the source in place");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn merges_a_folder_over_a_folder_when_overwriting() {
        let dir = temp_dir("paste-merge");
        let source = dir.join("Source").join("Folder");
        std::fs::create_dir_all(&source).unwrap();
        std::fs::write(source.join("clash.txt"), b"new").unwrap();
        std::fs::write(source.join("extra.txt"), b"extra").unwrap();
        let destination = dir.join("dest");
        let target = destination.join("Folder");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("clash.txt"), b"old").unwrap();
        std::fs::write(target.join("kept.txt"), b"kept").unwrap();

        paste_files_blocking(
            destination.to_string_lossy().into_owned(),
            true,
            vec![source.to_string_lossy().into_owned()],
            false,
            true,
        )
        .expect("a folder must merge rather than replace");

        assert_eq!(std::fs::read(target.join("clash.txt")).unwrap(), b"new");
        assert_eq!(std::fs::read(target.join("extra.txt")).unwrap(), b"extra");
        assert_eq!(std::fs::read(target.join("kept.txt")).unwrap(), b"kept");
        assert!(source.exists());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_forbidden_entry_names() {
        for name in [
            "",
            ".",
            "..",
            "a/b",
            "a\\b",
            "a:b",
            "a*b",
            "a?b",
            "a\"b",
            "a<b",
            "a>b",
            "a|b",
            "trailing ",
            "trailing.",
            "tab\tname",
            "con",
            "CON.txt",
            "nul",
            "lpt9.log",
        ] {
            let err = validate_entry_name(name).expect_err(&format!("{name:?} must be rejected"));
            assert!(matches!(err, AppError::Validation(_)), "{name:?}: {err:?}");
        }
    }

    #[test]
    fn accepts_ordinary_entry_names() {
        for name in [
            "a.txt",
            "archive.tar.gz",
            "space inside",
            "dot.leading",
            ".gitignore",
            "报告.md",
        ] {
            validate_entry_name(name)
                .unwrap_or_else(|error| panic!("{name:?} must be accepted: {error:?}"));
        }
    }

    #[test]
    fn renames_a_file() {
        let dir = temp_dir("rename-file");
        let source = dir.join("old.txt");
        std::fs::write(&source, b"hello").unwrap();

        let renamed =
            rename_entry_blocking(source.to_string_lossy().into_owned(), "new.txt".into()).unwrap();

        assert_eq!(PathBuf::from(&renamed), dir.join("new.txt"));
        assert_eq!(std::fs::read(dir.join("new.txt")).unwrap(), b"hello");
        assert!(!source.exists());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn renames_a_folder_with_its_contents() {
        let dir = temp_dir("rename-folder");
        let source = dir.join("Old");
        std::fs::create_dir(&source).unwrap();
        std::fs::write(source.join("child.txt"), b"x").unwrap();

        let renamed =
            rename_entry_blocking(source.to_string_lossy().into_owned(), "New".into()).unwrap();

        assert_eq!(PathBuf::from(&renamed), dir.join("New"));
        assert!(dir.join("New").join("child.txt").exists());
        assert!(!source.exists());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn renaming_to_the_current_name_is_a_no_op() {
        let dir = temp_dir("rename-same");
        let source = dir.join("same.txt");
        std::fs::write(&source, b"x").unwrap();

        let renamed =
            rename_entry_blocking(source.to_string_lossy().into_owned(), "same.txt".into())
                .unwrap();

        assert_eq!(PathBuf::from(&renamed), source);
        assert!(source.exists());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_renaming_onto_an_existing_entry() {
        let dir = temp_dir("rename-conflict");
        std::fs::write(dir.join("a.txt"), b"a").unwrap();
        std::fs::write(dir.join("b.txt"), b"b").unwrap();

        let err = rename_entry_blocking(
            dir.join("a.txt").to_string_lossy().into_owned(),
            "b.txt".into(),
        )
        .expect_err("an existing target must be rejected");

        assert!(matches!(err, AppError::AlreadyExistsFile(_)), "{err:?}");
        assert_eq!(std::fs::read(dir.join("a.txt")).unwrap(), b"a");
        assert_eq!(std::fs::read(dir.join("b.txt")).unwrap(), b"b");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_a_rename_to_a_forbidden_name_before_touching_the_file() {
        let dir = temp_dir("rename-forbidden");
        let source = dir.join("keep.txt");
        std::fs::write(&source, b"x").unwrap();

        let err = rename_entry_blocking(source.to_string_lossy().into_owned(), "a:b".into())
            .expect_err("a forbidden character must be rejected");

        assert!(matches!(err, AppError::Validation(_)), "{err:?}");
        assert!(source.exists());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn creates_a_file_in_a_folder() {
        let dir = temp_dir("create-file");

        let created =
            create_entry_blocking(dir.to_string_lossy().into_owned(), "new.txt".into(), false)
                .unwrap();

        assert_eq!(PathBuf::from(&created), dir.join("new.txt"));
        assert!(dir.join("new.txt").is_file());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn creates_a_folder_in_a_folder() {
        let dir = temp_dir("create-folder");

        let created =
            create_entry_blocking(dir.to_string_lossy().into_owned(), "New".into(), true).unwrap();

        assert_eq!(PathBuf::from(&created), dir.join("New"));
        assert!(dir.join("New").is_dir());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_creating_over_an_existing_entry() {
        let dir = temp_dir("create-conflict");
        std::fs::write(dir.join("taken.txt"), b"old").unwrap();

        let err = create_entry_blocking(
            dir.to_string_lossy().into_owned(),
            "taken.txt".into(),
            false,
        )
        .expect_err("an existing target must be rejected");

        assert!(matches!(err, AppError::AlreadyExistsFile(_)), "{err:?}");
        // Nothing was truncated by the rejected create.
        assert_eq!(std::fs::read(dir.join("taken.txt")).unwrap(), b"old");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_a_forbidden_name_before_creating_anything() {
        let dir = temp_dir("create-forbidden");

        let err = create_entry_blocking(dir.to_string_lossy().into_owned(), "a:b".into(), false)
            .expect_err("a forbidden character must be rejected");

        assert!(matches!(err, AppError::Validation(_)), "{err:?}");
        assert!(!dir.join("a:b").exists());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_deleting_a_relative_path() {
        let state = DeleteUndoState::default();
        let err = delete_entry_blocking("relative/path".into(), "relative/workspace", &state)
            .expect_err("a relative path must be rejected");

        assert!(matches!(err, AppError::Validation(_)), "{err:?}");
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn recycles_and_restores_last_deleted_entry() {
        let dir = temp_dir("undo-delete");
        let file = dir.join("note.txt");
        std::fs::write(&file, b"keep me").unwrap();
        let workspace = dir.to_string_lossy().into_owned();
        let state = DeleteUndoState::default();

        delete_entry_blocking(file.to_string_lossy().into_owned(), &workspace, &state).unwrap();
        assert!(!file.exists());

        let restored = undo_last_delete_blocking(&workspace, &state)
            .unwrap()
            .expect("the recycled file must be restorable");
        assert!(same_path(Path::new(&restored), &file), "{restored}");
        assert_eq!(std::fs::read(&file).unwrap(), b"keep me");
        assert!(
            undo_last_delete_blocking(&workspace, &state)
                .unwrap()
                .is_none()
        );

        let folder = dir.join("folder");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("child.txt"), b"inside").unwrap();
        delete_entry_blocking(folder.to_string_lossy().into_owned(), &workspace, &state).unwrap();
        assert!(!folder.exists());

        let restored = undo_last_delete_blocking(&workspace, &state)
            .unwrap()
            .expect("the recycled folder must be restorable");
        assert!(same_path(Path::new(&restored), &folder), "{restored}");
        assert_eq!(std::fs::read(folder.join("child.txt")).unwrap(), b"inside");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_creating_a_folder_over_an_existing_folder() {
        let dir = temp_dir("create-folder-conflict");
        std::fs::create_dir(dir.join("Taken")).unwrap();

        let err = create_entry_blocking(dir.to_string_lossy().into_owned(), "Taken".into(), true)
            .expect_err("an existing folder must be rejected");

        assert!(matches!(err, AppError::AlreadyExistsFolder(_)), "{err:?}");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reports_the_kind_that_owns_the_name() {
        // Windows keeps files and folders in one namespace, so a folder request
        // can be blocked by a file; the error names the kind actually in the way.
        let dir = temp_dir("create-kind-conflict");
        std::fs::write(dir.join("taken"), b"x").unwrap();

        let err = create_entry_blocking(dir.to_string_lossy().into_owned(), "taken".into(), true)
            .expect_err("a file with the name must be rejected");

        assert!(matches!(err, AppError::AlreadyExistsFile(_)), "{err:?}");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn plans_a_move_between_folders() {
        let dir = temp_dir("move-plan");
        let source = dir.join("note.txt");
        std::fs::write(&source, b"hello").unwrap();
        let destination = dir.join("dest");
        std::fs::create_dir(&destination).unwrap();

        let plan = plan_move_blocking(
            source.to_string_lossy().into_owned(),
            destination.to_string_lossy().into_owned(),
        )
        .unwrap();

        assert_eq!(PathBuf::from(&plan.target), destination.join("note.txt"));
        assert!(plan.conflicts.is_empty());
        assert!(source.exists(), "planning must not touch the filesystem");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn plans_no_conflicts_for_a_folder_merge() {
        let dir = temp_dir("move-plan-merge");
        let source = dir.join("Folder");
        std::fs::create_dir_all(source.join("Sub")).unwrap();
        std::fs::write(source.join("Sub").join("new.txt"), b"x").unwrap();
        let target = dir.join("dest").join("Folder");
        std::fs::create_dir_all(target.join("Sub")).unwrap();

        let plan = plan_move_blocking(
            source.to_string_lossy().into_owned(),
            dir.join("dest").to_string_lossy().into_owned(),
        )
        .unwrap();

        assert!(plan.conflicts.is_empty(), "{plan:?}");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn plans_conflicts_for_files_inside_a_merged_folder() {
        let dir = temp_dir("move-plan-collisions");
        let source = dir.join("Folder");
        std::fs::create_dir_all(source.join("Sub")).unwrap();
        std::fs::write(source.join("Sub").join("taken.txt"), b"new").unwrap();
        std::fs::write(source.join("fresh.txt"), b"new").unwrap();
        let target = dir.join("dest").join("Folder");
        std::fs::create_dir_all(target.join("Sub")).unwrap();
        std::fs::write(target.join("Sub").join("taken.txt"), b"old").unwrap();

        let plan = plan_move_blocking(
            source.to_string_lossy().into_owned(),
            dir.join("dest").to_string_lossy().into_owned(),
        )
        .unwrap();

        assert_eq!(plan.conflicts.len(), 1, "{plan:?}");
        assert!(plan.conflicts[0].ends_with("taken.txt"));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_moving_a_folder_into_itself() {
        let dir = temp_dir("move-into-self");
        let folder = dir.join("Folder");
        std::fs::create_dir_all(folder.join("Sub")).unwrap();

        let err = plan_move_blocking(
            folder.to_string_lossy().into_owned(),
            folder.join("Sub").to_string_lossy().into_owned(),
        )
        .expect_err("a folder cannot move into its own subtree");

        assert!(matches!(err, AppError::Validation(_)), "{err:?}");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn moves_a_file_between_folders() {
        let dir = temp_dir("move-file");
        let source = dir.join("note.txt");
        std::fs::write(&source, b"hello").unwrap();
        let destination = dir.join("dest");
        std::fs::create_dir(&destination).unwrap();

        let result = move_path_blocking(
            source.to_string_lossy().into_owned(),
            destination.to_string_lossy().into_owned(),
            false,
        )
        .unwrap();

        assert_eq!(PathBuf::from(&result.target), destination.join("note.txt"));
        assert!(destination.join("note.txt").exists());
        assert!(!source.exists());
        // Both the destination and the source's parent are refreshed.
        assert_eq!(result.folders.len(), 2, "{result:?}");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn refuses_to_overwrite_a_file_without_permission() {
        let dir = temp_dir("move-refuse");
        let source = dir.join("note.txt");
        std::fs::write(&source, b"new").unwrap();
        let destination = dir.join("dest");
        std::fs::create_dir(&destination).unwrap();
        std::fs::write(destination.join("note.txt"), b"old").unwrap();

        let err = move_path_blocking(
            source.to_string_lossy().into_owned(),
            destination.to_string_lossy().into_owned(),
            false,
        )
        .expect_err("a collision must be refused");

        assert!(matches!(err, AppError::AlreadyExistsFile(_)), "{err:?}");
        // Nothing moved and the existing file kept its bytes.
        assert_eq!(std::fs::read(destination.join("note.txt")).unwrap(), b"old");
        assert!(source.exists());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn overwrites_a_file_when_allowed() {
        let dir = temp_dir("move-overwrite");
        let source = dir.join("note.txt");
        std::fs::write(&source, b"new").unwrap();
        let destination = dir.join("dest");
        std::fs::create_dir(&destination).unwrap();
        std::fs::write(destination.join("note.txt"), b"old").unwrap();

        move_path_blocking(
            source.to_string_lossy().into_owned(),
            destination.to_string_lossy().into_owned(),
            true,
        )
        .unwrap();

        assert_eq!(std::fs::read(destination.join("note.txt")).unwrap(), b"new");
        assert!(!source.exists());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn merges_folders_and_keeps_unrelated_entries() {
        let dir = temp_dir("move-merge");
        let source = dir.join("Folder");
        std::fs::create_dir_all(source.join("Sub")).unwrap();
        std::fs::write(source.join("fresh.txt"), b"new").unwrap();
        std::fs::write(source.join("Sub").join("inner.txt"), b"inner").unwrap();
        let target = dir.join("dest").join("Folder");
        std::fs::create_dir_all(target.join("Sub")).unwrap();
        std::fs::write(target.join("kept.txt"), b"old").unwrap();

        move_path_blocking(
            source.to_string_lossy().into_owned(),
            dir.join("dest").to_string_lossy().into_owned(),
            false,
        )
        .unwrap();

        assert!(target.join("fresh.txt").exists());
        assert!(target.join("Sub").join("inner.txt").exists());
        assert!(target.join("kept.txt").exists());
        assert!(!source.exists(), "the emptied source folder is removed");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn merging_overwrites_the_nested_file_only_when_allowed() {
        let dir = temp_dir("move-merge-nested");
        let source = dir.join("Folder");
        std::fs::create_dir_all(&source).unwrap();
        std::fs::write(source.join("taken.txt"), b"new").unwrap();
        let target = dir.join("dest").join("Folder");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("taken.txt"), b"old").unwrap();

        let err = move_path_blocking(
            source.to_string_lossy().into_owned(),
            dir.join("dest").to_string_lossy().into_owned(),
            false,
        )
        .expect_err("the nested collision must be refused");

        assert!(matches!(err, AppError::AlreadyExistsFile(_)), "{err:?}");
        assert_eq!(std::fs::read(target.join("taken.txt")).unwrap(), b"old");

        move_path_blocking(
            source.to_string_lossy().into_owned(),
            dir.join("dest").to_string_lossy().into_owned(),
            true,
        )
        .unwrap();

        assert_eq!(std::fs::read(target.join("taken.txt")).unwrap(), b"new");
        assert!(!source.exists());

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn treats_a_drop_in_the_same_folder_as_a_no_op() {
        let dir = temp_dir("move-noop");
        let source = dir.join("note.txt");
        std::fs::write(&source, b"hello").unwrap();

        let result = move_path_blocking(
            source.to_string_lossy().into_owned(),
            dir.to_string_lossy().into_owned(),
            false,
        )
        .unwrap();

        assert_eq!(PathBuf::from(&result.target), source);
        assert_eq!(std::fs::read(&source).unwrap(), b"hello");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_a_file_replacing_a_folder() {
        let dir = temp_dir("move-type-clash");
        let source = dir.join("thing");
        std::fs::write(&source, b"new").unwrap();
        let destination = dir.join("dest");
        std::fs::create_dir_all(destination.join("thing")).unwrap();

        let err = plan_move_blocking(
            source.to_string_lossy().into_owned(),
            destination.to_string_lossy().into_owned(),
        )
        .expect_err("a file must not replace a folder");

        assert!(matches!(err, AppError::Validation(_)), "{err:?}");

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn renaming_only_the_case_reaches_the_rename() {
        let dir = temp_dir("rename-case");
        let source = dir.join("file.txt");
        std::fs::write(&source, b"x").unwrap();

        let renamed =
            rename_entry_blocking(source.to_string_lossy().into_owned(), "File.txt".into())
                .unwrap();

        assert_eq!(PathBuf::from(&renamed), dir.join("File.txt"));
        // The entry kept its contents and its name now has the typed casing.
        assert_eq!(std::fs::read(dir.join("File.txt")).unwrap(), b"x");

        let names: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();

        assert_eq!(names, vec!["File.txt".to_string()]);

        std::fs::remove_dir_all(&dir).unwrap();
    }
}
