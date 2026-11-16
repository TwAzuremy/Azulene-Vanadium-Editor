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
//! burst is enough to refresh the affected folders. When a batch cannot be
//! attributed to folders — the change buffer overflowed, the read failed or the
//! root disappeared — the event carries `full: true` instead, which makes the
//! explorer re-list everything rather than lose those changes.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_log::log;

use crate::error::AppError;

/// Event carrying the folders whose listings changed.
///
/// Payload shape: `{ folders: string[], full: boolean }`, mirrored by the
/// `FsChanged` interface in `src/types/explorer/fs.ts`.
pub const FS_CHANGED_EVENT: &str = "fs-changed";

/// Payload of [`FS_CHANGED_EVENT`].
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FsChanged {
    /// Parent folders of the changed entries, deduplicated and in arrival
    /// order. Paths use the platform's separators, like [`super::fs::FileEntry`].
    pub folders: Vec<String>,
    /// `true` when the watcher cannot name the affected folders — the change
    /// buffer overflowed, the read failed or the watched root disappeared — so
    /// the explorer should re-list everything rather than lose the changes.
    pub full: bool,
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
pub async fn watch_workspace(app: AppHandle, path: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || watch_workspace_blocking(app, path))
        .await
        .map_err(|error| AppError::Internal(format!("the watch task failed: {error}")))?
}

/// The blocking half of [`watch_workspace`].
fn watch_workspace_blocking(app: AppHandle, path: String) -> Result<(), AppError> {
    let root = PathBuf::from(&path);

    if !root.is_absolute() {
        return Err(AppError::Validation(format!(
            "path must be absolute: {path}"
        )));
    }

    // `ReadDirectoryChangesW` would accept a file handle, but the explorer
    // only ever watches folders; rejecting here keeps the error actionable.
    match std::fs::metadata(&root) {
        Ok(meta) if meta.is_dir() => {}
        Ok(_) => {
            return Err(AppError::Validation(format!("not a directory: {path}")));
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(AppError::NotFound(path));
        }
        Err(error) => {
            return Err(AppError::Io(format!("{path}: {error}")));
        }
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
pub async fn unwatch_workspace(app: AppHandle) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || unwatch_workspace_blocking(app))
        .await
        .map_err(|error| AppError::Internal(format!("the unwatch task failed: {error}")))?
}

/// The blocking half of [`unwatch_workspace`].
fn unwatch_workspace_blocking(app: AppHandle) -> Result<(), AppError> {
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

    use tauri::{AppHandle, Emitter, Manager};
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
    /// `FILE_FLAG_OVERLAPPED`: the reads are issued asynchronously, which is what
    /// makes them cancellable while they are still pending.
    const FILE_FLAG_OVERLAPPED: u32 = 0x4000_0000;

    /// `FILE_NOTIFY_CHANGE_FILE_NAME`: files created, deleted or renamed.
    const FILE_NOTIFY_CHANGE_FILE_NAME: u32 = 0x0000_0001;
    /// `FILE_NOTIFY_CHANGE_DIR_NAME`: same, for folders.
    const FILE_NOTIFY_CHANGE_DIR_NAME: u32 = 0x0000_0002;

    /// `FILE_NOTIFY_CHANGE_SIZE`: the file's byte length changed.
    const FILE_NOTIFY_CHANGE_SIZE: u32 = 0x0000_0008;

    /// `FILE_NOTIFY_CHANGE_LAST_WRITE`: the file's mtime changed.
    const FILE_NOTIFY_CHANGE_LAST_WRITE: u32 = 0x0000_0010;

    /// Changes that can alter what an open document needs to know.
    ///
    /// File-name and directory changes refresh listings; size and last-write
    /// changes are what tell an open document that its file was modified from
    /// outside the app. Our own autosaves would trigger the latter on every
    /// keystroke, which is why [`super::io::IoState::suppresses`] drops the
    /// burst while a save session for that folder is in flight.
    const NOTIFY_FILTERS: u32 = FILE_NOTIFY_CHANGE_FILE_NAME
        | FILE_NOTIFY_CHANGE_DIR_NAME
        | FILE_NOTIFY_CHANGE_SIZE
        | FILE_NOTIFY_CHANGE_LAST_WRITE;

    /// `ERROR_IO_PENDING`: the overlapped read is in flight.
    const ERROR_IO_PENDING: u32 = 997;
    /// `ERROR_OPERATION_ABORTED`: `CancelIoEx` interrupted the pending read.
    const ERROR_OPERATION_ABORTED: u32 = 995;

    /// `INFINITE`: wait until one of the handles is signalled.
    const INFINITE: u32 = 0xFFFF_FFFF;
    /// `WAIT_OBJECT_0`: the first handle handed to `WaitForMultipleObjects` was
    /// signalled — in `read_changes` that is the stop event.
    const WAIT_OBJECT_0: u32 = 0;

    /// `INVALID_HANDLE_VALUE`, returned by `CreateFileW` on failure.
    const INVALID_HANDLE_VALUE: *mut c_void = usize::MAX as *mut c_void;

    /// One read buffer per watch; large enough that a burst of notifications
    /// does not overflow it and force a full re-list from the API's docs.
    const BUFFER_BYTES: usize = 64 * 1024;

    /// How long to collect further notifications before emitting an event.
    const DEBOUNCE: Duration = Duration::from_millis(200);

    /// `OVERLAPPED`, as Win32 lays it out.
    ///
    /// `ReadDirectoryChangesW` fills `internal`/`internal_high`. The
    /// `offset`/`offset_high` pair aliases the `Pointer` arm of the C union;
    /// spelling both `DWORD`s instead of a pointer keeps the struct the same
    /// size on 32-bit targets, where that union is eight bytes wide.
    #[repr(C)]
    struct Overlapped {
        internal: usize,
        internal_high: usize,
        offset: u32,
        offset_high: u32,
        event: *mut c_void,
    }

    /// What the reader thread reports to the emitter thread.
    enum Change {
        /// Parent folders whose listings changed.
        Folders(Vec<String>),
        /// The batch could not be parsed, or the OS dropped it; the explorer
        /// has to re-list everything instead.
        Full,
    }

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
            overlapped: *mut Overlapped,
            completion: *mut c_void,
        ) -> i32;
        fn GetOverlappedResult(
            handle: *mut c_void,
            overlapped: *mut Overlapped,
            transferred: *mut u32,
            wait: i32,
        ) -> i32;
        fn CancelIoEx(handle: *mut c_void, overlapped: *mut Overlapped) -> i32;
        fn CreateEventW(
            attributes: *mut c_void,
            manual_reset: i32,
            initial_state: i32,
            name: *const u16,
        ) -> *mut c_void;
        fn SetEvent(handle: *mut c_void) -> i32;
        fn ResetEvent(handle: *mut c_void) -> i32;
        fn WaitForMultipleObjects(
            count: u32,
            handles: *const *mut c_void,
            wait_all: i32,
            milliseconds: u32,
        ) -> u32;
        fn CloseHandle(handle: *mut c_void) -> i32;
        fn GetLastError() -> u32;
    }

    /// A running watcher: the stop flag, the stop event and the two threads
    /// (reader and emitter).
    pub(super) struct Running {
        stop: Arc<AtomicBool>,
        stop_event: Arc<AtomicUsize>,
        threads: Vec<JoinHandle<()>>,
    }

    impl Running {
        /// Signals the stop event and joins both threads.
        ///
        /// The reader parks in `WaitForMultipleObjects` — a pending overlapped
        /// read, not a blocking call — so the signalled event returns from that
        /// wait immediately even when nothing is happening in the tree. The
        /// reader then cancels and drains its own request. Nothing here touches
        /// the directory handle, so a stop that races a reader which already
        /// failed cannot hit a closed handle.
        pub(super) fn stop(self) {
            self.stop.store(true, Ordering::SeqCst);

            let stop_event = self.stop_event.load(Ordering::SeqCst) as *mut c_void;

            if !stop_event.is_null() {
                unsafe { SetEvent(stop_event) };
            }

            for thread in self.threads {
                let _ = thread.join();
            }

            if !stop_event.is_null() {
                unsafe { CloseHandle(stop_event) };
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
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED,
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
        let stop_event = unsafe { CreateEventW(std::ptr::null_mut(), 1, 0, std::ptr::null()) };

        if stop_event.is_null() {
            let code = unsafe { GetLastError() };
            unsafe { CloseHandle(handle) };
            return Err(AppError::Internal(format!(
                "cannot create the filesystem watcher's stop event: win32 error {code}"
            )));
        }

        let stop_event_bits = Arc::new(AtomicUsize::new(stop_event as usize));
        let (sender, receiver) = mpsc::channel::<Change>();

        let thread_stop = Arc::clone(&stop);
        let thread_root = root.clone();
        let thread_handle_bits = handle as usize;
        let thread_stop_event = stop_event as usize;

        let reader = match thread::Builder::new()
            .name("ave-fs-watcher".into())
            .spawn(move || {
                read_changes(
                    thread_handle_bits,
                    &thread_root,
                    &thread_stop,
                    thread_stop_event,
                    sender,
                );
            }) {
            Ok(reader) => reader,
            Err(error) => {
                unsafe { CloseHandle(handle) };
                unsafe { CloseHandle(stop_event) };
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
                unsafe { SetEvent(stop_event) };
                let _ = reader.join();
                unsafe { CloseHandle(stop_event) };
                return Err(AppError::Internal(format!(
                    "cannot start the filesystem watcher: {error}"
                )));
            }
        };

        Ok(Running {
            stop,
            stop_event: stop_event_bits,
            threads: vec![reader, emitter],
        })
    }

    /// Reads change batches until the stop event is signalled or the read
    /// fails, forwarding what changed.
    ///
    /// The read is overlapped: between requests the thread parks in
    /// `WaitForMultipleObjects`, waiting for either the stop event or the
    /// completed read. Stopping is therefore immediate even when nothing happens
    /// in the watched tree. A synchronous read could only be interrupted by the
    /// next change — or by cancelling the thread's I/O — and `unwatch_workspace`
    /// runs on the main thread, so that wait would freeze the window.
    fn read_changes(
        handle_bits: usize,
        root: &Path,
        stop: &AtomicBool,
        stop_event_bits: usize,
        sender: mpsc::Sender<Change>,
    ) {
        let handle = handle_bits as *mut c_void;
        let stop_event = stop_event_bits as *mut c_void;
        let mut buffer = vec![0u8; BUFFER_BYTES];

        // Manual-reset: the I/O event stays signalled until the next request.
        let event = unsafe { CreateEventW(std::ptr::null_mut(), 1, 0, std::ptr::null()) };

        if event.is_null() {
            let code = unsafe { GetLastError() };
            log::warn!("filesystem watcher stopped: cannot create its event (win32 error {code})");
            let _ = sender.send(Change::Full);
            unsafe { CloseHandle(handle) };
            return;
        }

        loop {
            if stop.load(Ordering::SeqCst) {
                break;
            }

            let mut overlapped = Overlapped {
                internal: 0,
                internal_high: 0,
                offset: 0,
                offset_high: 0,
                event,
            };
            let mut returned = 0u32;

            let read = unsafe {
                ReadDirectoryChangesW(
                    handle,
                    buffer.as_mut_ptr().cast(),
                    buffer.len() as u32,
                    1,
                    NOTIFY_FILTERS,
                    std::ptr::null_mut(),
                    &mut overlapped,
                    std::ptr::null_mut(),
                )
            };

            // A nonzero return only reports that the request was queued: with an
            // overlapped handle the call returns before the read completes and
            // fills the buffer asynchronously, so the return value says nothing
            // about the result. Treating it as "already completed" made every
            // watcher die on its first read: `GetOverlappedResult(..., 0)` on a
            // still-pending request reports `ERROR_IO_INCOMPLETE` (996).
            if read == 0 {
                let code = unsafe { GetLastError() };

                if code != ERROR_IO_PENDING {
                    log::warn!("filesystem watcher stopped: win32 error {code}");
                    let _ = sender.send(Change::Full);
                    break;
                }
            }

            // Waits for whichever comes first: the stop request or the read's
            // completion event. A read that finished synchronously has already
            // signalled the event, so this returns immediately for it as well.
            let handles = [stop_event, event];
            let wait = unsafe { WaitForMultipleObjects(2, handles.as_ptr(), 0, INFINITE) };

            // Anything but the I/O event means the wait was abandoned:
            // cancel and drain the request so the buffer is not written
            // after this function returns.
            if wait != WAIT_OBJECT_0 + 1 {
                unsafe { CancelIoEx(handle, &mut overlapped) };
                unsafe { GetOverlappedResult(handle, &mut overlapped, &mut returned, 1) };
                break;
            }

            // Covers both paths: a read that completed synchronously still has
            // to publish its byte count through the overlapped structure.
            let completed =
                unsafe { GetOverlappedResult(handle, &mut overlapped, &mut returned, 0) } != 0;

            if !completed {
                let code = unsafe { GetLastError() };

                if code != ERROR_OPERATION_ABORTED {
                    log::warn!("filesystem watcher stopped: win32 error {code}");
                    let _ = sender.send(Change::Full);
                }

                break;
            }

            unsafe { ResetEvent(event) };

            // A successful read with no bytes means the buffer overflowed: the
            // OS dropped the batch, so no folder can be named. Ask for a full
            // re-list instead of silently losing those changes.
            if returned == 0 {
                if sender.send(Change::Full).is_err() {
                    break;
                }

                continue;
            }

            let folders = folders_from_buffer(&buffer[..returned as usize], root);

            if !folders.is_empty() && sender.send(Change::Folders(folders)).is_err() {
                break;
            }
        }

        unsafe { CloseHandle(event) };
        // The pending read has been drained above; only now is the handle safe
        // to close.
        unsafe { CloseHandle(handle) };
    }

    /// Coalesces notifications and emits one event per burst.
    fn emit_changes(app: AppHandle, receiver: mpsc::Receiver<Change>) {
        let mut pending: Vec<String> = Vec::new();
        let mut full = false;

        loop {
            match receiver.recv_timeout(DEBOUNCE) {
                Ok(Change::Folders(folders)) => {
                    for folder in folders {
                        if !pending.contains(&folder) {
                            pending.push(folder);
                        }
                    }
                }
                Ok(Change::Full) => full = true,
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if !full && pending.is_empty() {
                        continue;
                    }

                    emit_now(&app, &mut pending, &mut full);
                }
                // The reader thread ended (cancelled or failed); flush and exit.
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    if full || !pending.is_empty() {
                        emit_now(&app, &mut pending, &mut full);
                    }

                    break;
                }
            }
        }
    }

    /// Emits the collected batch and clears it.
    fn emit_now(app: &AppHandle, pending: &mut Vec<String>, full: &mut bool) {
        let folders = std::mem::take(pending);
        let is_full = std::mem::replace(full, false);

        // A save session writes its temp file next to the target, so watching
        // size and mtime would otherwise turn every autosave into a re-list and
        // an external-change check. Echo suppression is exact: the session table
        // knows which folders are being written right now (file-io §9.1).
        if !folders.is_empty() {
            let state = app.state::<crate::commands::io::IoState>();
            if state.suppresses(&folders) {
                log::debug!("suppressed fs-changed caused by an active save");
                return;
            }
        }

        let payload = FsChanged {
            folders,
            full: is_full,
        };

        if let Err(error) = app.emit(FS_CHANGED_EVENT, payload) {
            log::warn!("failed to emit the {FS_CHANGED_EVENT} event: {error}");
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
        use super::*;
        use std::os::windows::ffi::OsStrExt;
        use std::path::Path;
        use std::sync::atomic::AtomicBool;
        use std::sync::mpsc;
        use std::time::Duration;

        /// Builds one `FILE_NOTIFY_INFORMATION` record.
        fn record(name: &str, next: usize) -> Vec<u8> {
            let mut name_bytes: Vec<u8> = name
                .encode_utf16()
                .flat_map(|unit| unit.to_le_bytes())
                .collect();

            // Real records pad the name to a 4-byte boundary.
            while !name_bytes.len().is_multiple_of(4) {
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
        fn serializes_the_payload_with_the_full_flag() {
            let payload = super::super::FsChanged {
                folders: vec![r"C:\work".to_string()],
                full: true,
            };

            let json = serde_json::to_value(&payload).expect("serialize the payload");

            assert_eq!(
                json,
                serde_json::json!({ "folders": [r"C:\work"], "full": true })
            );
        }

        #[test]
        fn ignores_a_truncated_record() {
            let mut buffer = record("sub/a.txt", 0);
            buffer.truncate(14);

            assert!(folders_from_buffer(&buffer, Path::new(r"C:\work")).is_empty());
        }

        /// Drives the real read loop against a temporary directory.
        ///
        /// Regression test for the watcher exiting on its first read: a queued
        /// overlapped request has not completed yet, so the loop must wait for
        /// the event instead of treating a nonzero return as completion.
        #[test]
        fn reads_a_real_directory_until_stopped() {
            let root = std::env::temp_dir().join("ave-watch-loop-test");
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(&root).expect("create the test directory");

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
                    FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED,
                    std::ptr::null_mut(),
                )
            };
            assert!(!handle.is_null() && handle != INVALID_HANDLE_VALUE);

            let stop_event = unsafe { CreateEventW(std::ptr::null_mut(), 1, 0, std::ptr::null()) };
            assert!(!stop_event.is_null());

            let stop = AtomicBool::new(false);
            let (sender, receiver) = mpsc::channel();
            let thread_root = root.clone();

            // Bits instead of pointers: the reader only needs the handles as
            // integers, and raw pointers are not `Send`.
            let handle_bits = handle as usize;
            let stop_event_bits = stop_event as usize;

            let reader = std::thread::spawn(move || {
                // `read_changes` closes the directory handle when it returns.
                read_changes(handle_bits, &thread_root, &stop, stop_event_bits, sender);
            });

            std::thread::sleep(Duration::from_millis(100));
            std::fs::write(root.join("appeared.txt"), b"x")
                .expect("write a file into the watched tree");

            let batch = receiver
                .recv_timeout(Duration::from_secs(10))
                .expect("the watcher reports the new file");

            match batch {
                Change::Folders(folders) => {
                    assert_eq!(folders, vec![root.to_string_lossy().into_owned()]);
                }
                Change::Full => panic!("expected the parent folder of the new file"),
            }

            unsafe { SetEvent(stop_event) };
            reader.join().expect("the reader thread stops");
            unsafe { CloseHandle(stop_event) };

            std::fs::remove_dir_all(&root).expect("remove the test directory");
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
