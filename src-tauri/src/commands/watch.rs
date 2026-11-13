//! Recursive filesystem watcher backing the explorer's automatic refresh.
//!
//! The explorer lists folders on demand and otherwise caches them, so a file
//! created, renamed or removed in Explorer (or by any other program) is
//! invisible until the folder is collapsed and expanded again. This module
//! watches the open workspace and emits [`FS_CHANGED_EVENT`] with the parent
//! folders of the changed entries; the explorer re-lists exactly those folders.
//!
//! The watcher is per workspace, not per folder: a single recursive
//! `ReadDirectoryChangesW` handle covers the whole tree, and the notebook-style
//! refresh stays cheap because only the reported parents are re-read.
//!
//! Events are debounced: a burst (copying a folder, extracting an archive)
//! produces many notifications within a few milliseconds, and one event per
//! burst is enough to refresh the affected folders.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_log::log;

use crate::error::AppError;

/// Event carrying the folders whose listings changed.
///
/// Payload shape: `{ folders: string[] }`, mirrored by the `FsChanged`
/// interface in `src/types/explorer/fs.ts`.
pub const FS_CHANGED_EVENT: &str = "fs-changed";

/// Payload of [`FS_CHANGED_EVENT`].
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FsChanged {
    /// Parent folders of the changed entries, deduplicated and in arrival
    /// order. Paths use the platform's separators, like [`super::fs::FileEntry`].
    pub folders: Vec<String>,
}

/// Managed state holding the watcher of the current workspace.
///
/// Only one workspace is watched at a time: opening another one replaces the
/// previous watcher inside this lock.
pub struct WatcherState {
    running: Mutex<Option<platform::Running>>,
}

impl Default for WatcherState {
    fn default() -> Self {
        Self {
            running: Mutex::new(None),
        }
    }
}

impl Drop for WatcherState {
    fn drop(&mut self) {
        // Teardown must not leave a thread blocked on a handle that is about to
        // disappear; `stop` cancels the pending read before joining.
        let running = match self.running.get_mut() {
            Ok(slot) => slot.take(),
            Err(poisoned) => poisoned.into_inner().take(),
        };

        if let Some(running) = running {
            running.stop();
        }
    }
}

/// Starts watching `path` (recursively), replacing any previous watch.
///
/// The command returns as soon as the watcher threads are running; changes
/// arrive afterwards through [`FS_CHANGED_EVENT`].
///
/// # Errors
/// [`AppError::Validation`] if `path` is not absolute, [`AppError::Io`] if the
/// directory cannot be opened for watching, [`AppError::Internal`] if the
/// watcher threads cannot be started (or on platforms without an implementation).
#[tauri::command]
#[specta::specta]
pub fn watch_workspace(app: AppHandle, path: String) -> Result<(), AppError> {
    let root = PathBuf::from(&path);

    if !root.is_absolute() {
        return Err(AppError::Validation(format!(
            "path must be absolute: {path}"
        )));
    }

    let state = app.state::<WatcherState>();
    let mut slot = state
        .running
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    if let Some(previous) = slot.take() {
        previous.stop();
    }

    *slot = Some(platform::start(app.clone(), root)?);

    log::debug!("watch_workspace: watching {path:?}");
    Ok(())
}

/// Stops the watcher of the current workspace, if any.
#[tauri::command]
#[specta::specta]
pub fn unwatch_workspace(app: AppHandle) -> Result<(), AppError> {
    let state = app.state::<WatcherState>();
    let mut slot = state
        .running
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    if let Some(running) = slot.take() {
        running.stop();
        log::debug!("unwatch_workspace: watcher stopped");
    }

    Ok(())
}

/// Windows implementation, built on `ReadDirectoryChangesW`.
#[cfg(windows)]
mod platform {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::{Arc, mpsc};
    use std::thread::{self, JoinHandle};
    use std::time::Duration;

    use tauri::{AppHandle, Emitter};
    use tauri_plugin_log::log;

    use crate::error::AppError;

    use super::{FS_CHANGED_EVENT, FsChanged};

    /// `FILE_LIST_DIRECTORY`: permission to enumerate the watched directory.
    const FILE_LIST_DIRECTORY: u32 = 0x0001;
    /// `FILE_SHARE_READ`: other processes may still read the directory.
    const FILE_SHARE_READ: u32 = 0x0000_0001;
    /// `FILE_SHARE_WRITE`: other processes may still write in it.
    const FILE_SHARE_WRITE: u32 = 0x0000_0002;
    /// `FILE_SHARE_DELETE`: renames and deletions keep working while watched.
    const FILE_SHARE_DELETE: u32 = 0x0000_0004;
    /// `OPEN_EXISTING`: the directory must already be there.
    const OPEN_EXISTING: u32 = 3;
    /// `FILE_FLAG_BACKUP_SEMANTICS`: required to open a directory handle.
    const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;

    /// `FILE_NOTIFY_CHANGE_FILE_NAME`: files created, deleted or renamed.
    const FILE_NOTIFY_CHANGE_FILE_NAME: u32 = 0x0000_0001;
    /// `FILE_NOTIFY_CHANGE_DIR_NAME`: same, for folders.
    const FILE_NOTIFY_CHANGE_DIR_NAME: u32 = 0x0000_0002;
    /// `FILE_NOTIFY_CHANGE_SIZE`: a write changed a file's size.
    const FILE_NOTIFY_CHANGE_SIZE: u32 = 0x0000_0008;
    /// `FILE_NOTIFY_CHANGE_LAST_WRITE`: in-place edits of the same length.
    const FILE_NOTIFY_CHANGE_LAST_WRITE: u32 = 0x0000_0010;

    /// `ERROR_OPERATION_ABORTED`: `CancelIoEx` interrupted the pending read.
    const ERROR_OPERATION_ABORTED: u32 = 995;

    /// `INVALID_HANDLE_VALUE`, returned by `CreateFileW` on failure.
    const INVALID_HANDLE_VALUE: *mut c_void = usize::MAX as *mut c_void;

    /// One read buffer per watch; large enough that a burst of notifications
    /// does not overflow it and force a full re-list from the API's docs.
    const BUFFER_BYTES: usize = 64 * 1024;

    /// How long to collect further notifications before emitting an event.
    const DEBOUNCE: Duration = Duration::from_millis(200);

    // Both functions are stable, documented Win32 entry points; the crate is
    // not a direct dependency, so they are declared here like in
    // [`super::super::clipboard`].
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateFileW(
            file_name: *const u16,
            desired_access: u32,
            share_mode: u32,
            security: *mut c_void,
            creation_disposition: u32,
            flags: u32,
            template: *mut c_void,
        ) -> *mut c_void;
        fn ReadDirectoryChangesW(
            handle: *mut c_void,
            buffer: *mut c_void,
            buffer_bytes: u32,
            watch_subtree: i32,
            filter: u32,
            returned_bytes: *mut u32,
            overlapped: *mut c_void,
            completion: *mut c_void,
        ) -> i32;
        fn CancelIoEx(handle: *mut c_void, overlapped: *mut c_void) -> i32;
        fn CloseHandle(handle: *mut c_void) -> i32;
        fn GetLastError() -> u32;
    }

    /// A running watcher: the stop flag, the raw directory handle and the two
    /// threads (reader and emitter).
    pub(super) struct Running {
        stop: Arc<AtomicBool>,
        handle: Arc<AtomicUsize>,
        threads: Vec<JoinHandle<()>>,
    }

    impl Running {
        /// Cancels the pending read and waits for both threads to finish.
        pub(super) fn stop(self) {
            self.stop.store(true, Ordering::SeqCst);

            // `CancelIoEx` wakes the blocking `ReadDirectoryChangesW`; without
            // it the join below would wait for the next change to happen.
            let handle = self.handle.load(Ordering::SeqCst);

            if handle != 0 {
                unsafe { CancelIoEx(handle as *mut c_void, std::ptr::null_mut()) };
            }

            for thread in self.threads {
                let _ = thread.join();
            }
        }
    }

    /// Opens the directory and spawns the reader and emitter threads.
    pub(super) fn start(app: AppHandle, root: PathBuf) -> Result<Running, AppError> {
        let wide: Vec<u16> = root
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let handle = unsafe {
            CreateFileW(
                wide.as_ptr(),
                FILE_LIST_DIRECTORY,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                std::ptr::null_mut(),
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS,
                std::ptr::null_mut(),
            )
        };

        if handle.is_null() || handle == INVALID_HANDLE_VALUE {
            let code = unsafe { GetLastError() };
            return Err(AppError::Io(format!(
                "cannot watch {}: win32 error {code}",
                root.display()
            )));
        }

        let stop = Arc::new(AtomicBool::new(false));
        let handle_bits = Arc::new(AtomicUsize::new(handle as usize));
        let (sender, receiver) = mpsc::channel::<Vec<String>>();

        let thread_stop = Arc::clone(&stop);
        let thread_handle = Arc::clone(&handle_bits);
        let thread_root = root.clone();
        let thread_handle_bits = handle as usize;

        let reader = match thread::Builder::new()
            .name("ave-fs-watcher".into())
            .spawn(move || {
                read_changes(
                    thread_handle_bits,
                    &thread_root,
                    &thread_stop,
                    &thread_handle,
                    sender,
                );
            }) {
            Ok(reader) => reader,
            Err(error) => {
                unsafe { CloseHandle(handle) };
                return Err(AppError::Internal(format!(
                    "cannot start the filesystem watcher: {error}"
                )));
            }
        };

        let emitter = match thread::Builder::new()
            .name("ave-fs-watcher-emitter".into())
            .spawn(move || emit_changes(app, receiver))
        {
            Ok(emitter) => emitter,
            Err(error) => {
                stop.store(true, Ordering::SeqCst);
                unsafe { CancelIoEx(handle, std::ptr::null_mut()) };
                let _ = reader.join();
                return Err(AppError::Internal(format!(
                    "cannot start the filesystem watcher: {error}"
                )));
            }
        };

        Ok(Running {
            stop,
            handle: handle_bits,
            threads: vec![reader, emitter],
        })
    }

    /// Reads change batches until cancelled, forwarding the affected folders.
    fn read_changes(
        handle_bits: usize,
        root: &Path,
        stop: &AtomicBool,
        handle_slot: &AtomicUsize,
        sender: mpsc::Sender<Vec<String>>,
    ) {
        let handle = handle_bits as *mut c_void;
        let mut buffer = vec![0u8; BUFFER_BYTES];

        loop {
            if stop.load(Ordering::SeqCst) {
                break;
            }

            let mut returned = 0u32;

            let read = unsafe {
                ReadDirectoryChangesW(
                    handle,
                    buffer.as_mut_ptr().cast(),
                    buffer.len() as u32,
                    1,
                    FILE_NOTIFY_CHANGE_FILE_NAME
                        | FILE_NOTIFY_CHANGE_DIR_NAME
                        | FILE_NOTIFY_CHANGE_SIZE
                        | FILE_NOTIFY_CHANGE_LAST_WRITE,
                    &mut returned,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                )
            };

            if read == 0 {
                let code = unsafe { GetLastError() };

                if code == ERROR_OPERATION_ABORTED || stop.load(Ordering::SeqCst) {
                    break;
                }

                log::warn!("filesystem watcher stopped: win32 error {code}");
                break;
            }

            let folders = folders_from_buffer(&buffer[..returned as usize], root);

            if !folders.is_empty() && sender.send(folders).is_err() {
                break;
            }
        }

        // Publish "no handle" before closing so `Running::stop` never cancels a
        // handle that has already been reused by another open.
        handle_slot.store(0, Ordering::SeqCst);
        unsafe { CloseHandle(handle) };
    }

    /// Coalesces notifications and emits one event per burst.
    fn emit_changes(app: AppHandle, receiver: mpsc::Receiver<Vec<String>>) {
        let mut pending: Vec<String> = Vec::new();

        loop {
            match receiver.recv_timeout(DEBOUNCE) {
                Ok(folders) => {
                    for folder in folders {
                        if !pending.contains(&folder) {
                            pending.push(folder);
                        }
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if pending.is_empty() {
                        continue;
                    }

                    let folders = std::mem::take(&mut pending);

                    if let Err(error) = app.emit(FS_CHANGED_EVENT, FsChanged { folders }) {
                        log::warn!("failed to emit the {FS_CHANGED_EVENT} event: {error}");
                    }
                }
                // The reader thread ended (cancelled or failed); flush and exit.
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    if !pending.is_empty() {
                        let folders = std::mem::take(&mut pending);

                        if let Err(error) = app.emit(FS_CHANGED_EVENT, FsChanged { folders }) {
                            log::warn!("failed to emit the {FS_CHANGED_EVENT} event: {error}");
                        }
                    }

                    break;
                }
            }
        }
    }

    /// Turns one `ReadDirectoryChangesW` buffer into the parents of the changed
    /// entries.
    ///
    /// Every record describes a path relative to the watched root; refreshing
    /// its parent is what makes the row disappear, appear or change size. The
    /// record's action (`added`, `removed`, `renamed`, …) does not matter: all
    /// of them change the parent's listing.
    pub(super) fn folders_from_buffer(buffer: &[u8], root: &Path) -> Vec<String> {
        let mut folders: Vec<String> = Vec::new();
        let mut offset = 0usize;

        // `FILE_NOTIFY_INFORMATION` is `next` (u32), `action` (u32),
        // `name_length` (u32) and the name in UTF-16 (not NUL-terminated).
        while offset + 12 <= buffer.len() {
            let next = u32::from_le_bytes([
                buffer[offset],
                buffer[offset + 1],
                buffer[offset + 2],
                buffer[offset + 3],
            ]) as usize;
            let name_length = u32::from_le_bytes([
                buffer[offset + 8],
                buffer[offset + 9],
                buffer[offset + 10],
                buffer[offset + 11],
            ]) as usize;

            let name_start = offset + 12;

            // A truncated record means the buffer was overrun; stop instead of
            // reading past its end.
            if name_start + name_length > buffer.len() {
                break;
            }

            let units: Vec<u16> = buffer[name_start..name_start + name_length]
                .chunks_exact(2)
                .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
                .collect();
            let name = String::from_utf16_lossy(&units);

            if let Some(parent) = root.join(&name).parent() {
                let folder = parent.to_string_lossy().into_owned();

                if !folders.contains(&folder) {
                    folders.push(folder);
                }
            }

            if next == 0 {
                break;
            }

            offset += next;
        }

        folders
    }

    #[cfg(test)]
    mod tests {
        use super::folders_from_buffer;
        use std::path::Path;

        /// Builds one `FILE_NOTIFY_INFORMATION` record.
        fn record(name: &str, next: usize) -> Vec<u8> {
            let mut name_bytes: Vec<u8> = name
                .encode_utf16()
                .flat_map(|unit| unit.to_le_bytes())
                .collect();

            // Real records pad the name to a 4-byte boundary.
            while name_bytes.len() % 4 != 0 {
                name_bytes.push(0);
            }

            let mut bytes = Vec::new();
            bytes.extend_from_slice(&(next as u32).to_le_bytes());
            bytes.extend_from_slice(&1u32.to_le_bytes()); // FILE_ACTION_ADDED
            bytes.extend_from_slice(&((name.encode_utf16().count() * 2) as u32).to_le_bytes());
            bytes.extend_from_slice(&name_bytes);
            bytes
        }

        #[test]
        fn maps_a_notification_to_its_parent_folder() {
            let buffer = record("sub/a.txt", 0);
            let folders = folders_from_buffer(&buffer, Path::new(r"C:\work"));

            assert_eq!(folders, vec![r"C:\work\sub".to_string()]);
        }

        #[test]
        fn walks_chained_records_and_deduplicates_folders() {
            let first = record("sub/a.txt", 0);
            let next = first.len();
            let buffer: Vec<u8> = [record("sub/a.txt", next), record("sub/b.txt", 0)].concat();

            let folders = folders_from_buffer(&buffer, Path::new(r"C:\work"));

            assert_eq!(folders, vec![r"C:\work\sub".to_string()]);
        }

        #[test]
        fn ignores_a_truncated_record() {
            let mut buffer = record("sub/a.txt", 0);
            buffer.truncate(14);

            assert!(folders_from_buffer(&buffer, Path::new(r"C:\work")).is_empty());
        }
    }
}

/// Platforms without a watcher implementation: the command fails explicitly.
#[cfg(not(windows))]
mod platform {
    use std::path::PathBuf;

    use tauri::AppHandle;

    use crate::error::AppError;

    /// Placeholder so [`super::WatcherState`] compiles on every platform.
    pub(super) struct Running;

    impl Running {
        pub(super) fn stop(self) {}
    }

    pub(super) fn start(_app: AppHandle, _root: PathBuf) -> Result<Running, AppError> {
        Err(AppError::Internal(
            "the filesystem watcher is only implemented on Windows".into(),
        ))
    }
}
