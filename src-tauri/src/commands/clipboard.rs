//! System clipboard commands for file cut/copy/paste.
//!
//! The clipboard is the system-wide one, not an in-app buffer: files copied or
//! cut here can be pasted in Explorer, and files copied or cut there arrive
//! here. On Windows a file list lives in the `CF_HDROP` format (a `DROPFILES`
//! header followed by a double-NUL-terminated list of UTF-16 paths), and the
//! copy/move intent travels in the registered `Preferred DropEffect` format.
//!
//! The Win32 entry points are declared here directly instead of pulling in a
//! clipboard crate: the three formats used (file list, text and drop effect)
//! are a handful of calls, and the project already links `user32`/`kernel32`.
//!
//! Only the *clipboard* is Windows-specific. Deciding whether a paste copies or
//! moves, and performing it, is plain `std::fs` and lives in [`super::fs`].

use serde::Serialize;

use crate::error::AppError;

/// A file list carried by the system clipboard.
///
/// Mirrors the `ClipboardFiles` interface in `src/types/explorer/fs.ts`.
/// `inline` keeps the generated binding structural, like [`super::fs::FileEntry`].
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
#[specta(inline)]
pub struct ClipboardFiles {
    /// Absolute paths of the copied or cut entries, in clipboard order.
    pub paths: Vec<String>,

    /// `true` when the paths were **cut** (the paste should move them), `false`
    /// for a plain copy. Explorer's cut/copy writes this intent; a missing
    /// drop-effect format is treated as a copy, which is the safe default.
    pub cut: bool,
}

/// Returns the file list currently on the system clipboard.
///
/// A clipboard holding text, an image or nothing at all yields an empty
/// `paths` list rather than an error: "nothing to paste" is a normal state, not
/// a failure. Rejections mean the clipboard could not be opened (another
/// process holds it) or its payload is malformed.
///
/// # Blocking
/// Opening the clipboard is a global lock that is retried with short sleeps
/// (up to 150 ms) while another process holds it, so the command is `async` and
/// runs on the blocking pool instead of stalling the window.
#[tauri::command]
#[specta::specta]
pub async fn read_clipboard_files() -> Result<ClipboardFiles, AppError> {
    tauri::async_runtime::spawn_blocking(platform::read_files)
        .await
        .map_err(|error| AppError::Internal(format!("the clipboard task failed: {error}")))?
}

/// Returns the text currently on the system clipboard.
///
/// Used by the editor's context-menu paste. A clipboard holding files, an image
/// or nothing at all yields an empty string: there is simply nothing to insert,
/// which is a normal state rather than a failure.
#[tauri::command]
#[specta::specta]
pub async fn read_clipboard_text() -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(platform::read_text)
        .await
        .map_err(|error| AppError::Internal(format!("the clipboard task failed: {error}")))?
}

/// Replaces the system clipboard with `paths`.
///
/// `cut` selects the drop effect Explorer reads on paste: `true` writes
/// `DROPEFFECT_MOVE`, `false` writes `DROPEFFECT_COPY`. Passing an empty list is
/// rejected; use [`clear_clipboard`] to empty the clipboard instead.
#[tauri::command]
#[specta::specta]
pub async fn write_clipboard_files(paths: Vec<String>, cut: bool) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || write_files_blocking(paths, cut))
        .await
        .map_err(|error| AppError::Internal(format!("the clipboard task failed: {error}")))?
}

/// The blocking half of [`write_clipboard_files`]: validates, then writes.
fn write_files_blocking(paths: Vec<String>, cut: bool) -> Result<(), AppError> {
    if paths.is_empty() {
        return Err(AppError::Validation(
            "cannot write an empty file list to the clipboard; use clear_clipboard instead".into(),
        ));
    }

    platform::write_files(&paths, cut)
}

/// Replaces the system clipboard with `text` (used by "Copy Path").
#[tauri::command]
#[specta::specta]
pub async fn write_clipboard_text(text: String) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || platform::write_text(&text))
        .await
        .map_err(|error| AppError::Internal(format!("the clipboard task failed: {error}")))?
}

/// Empties the system clipboard.
///
/// Called after a cut-and-paste that actually moved the files: the clipboard
/// would otherwise keep pointing at paths that no longer exist, exactly like
/// Explorer, which also clears the clipboard once a cut has been consumed.
#[tauri::command]
#[specta::specta]
pub async fn clear_clipboard() -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(platform::clear)
        .await
        .map_err(|error| AppError::Internal(format!("the clipboard task failed: {error}")))?
}

/// Windows implementation: `CF_HDROP`, `CF_UNICODETEXT` and `Preferred DropEffect`.
#[cfg(windows)]
mod platform {
    use std::ffi::c_void;
    use std::sync::OnceLock;
    use std::time::Duration;

    use tauri_plugin_log::log;

    use crate::error::AppError;

    use super::ClipboardFiles;

    /// `CF_UNICODETEXT` from `WinUser.h`.
    const CF_UNICODETEXT: u32 = 13;
    /// `CF_HDROP` from `WinUser.h`: a `DROPFILES` payload listing files.
    const CF_HDROP: u32 = 15;
    /// `GMEM_MOVEABLE`: the allocation mode `SetClipboardData` requires.
    const GMEM_MOVEABLE: u32 = 0x0002;
    /// `DROPEFFECT_COPY`: paste duplicates the entries.
    const DROPEFFECT_COPY: u32 = 1;
    /// `DROPEFFECT_MOVE`: paste moves the entries (a cut).
    const DROPEFFECT_MOVE: u32 = 2;
    /// Registered format carrying the copy/move intent next to `CF_HDROP`.
    const PREFERRED_DROP_EFFECT: &str = "Preferred DropEffect";
    /// `OpenClipboard` is a global lock: another process may hold it for a moment.
    const OPEN_ATTEMPTS: usize = 5;
    /// `TRUE` as returned by the Win32 `BOOL`-returning functions.
    const TRUE: i32 = 1;

    type Handle = *mut c_void;

    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
    }

    /// The `DROPFILES` header (20 bytes, no padding: five 4-byte fields).
    ///
    /// `p_files` is the byte offset of the path list from the start of the
    /// allocation; the list itself is `f_wide`-selected (always UTF-16 here).
    #[repr(C)]
    pub(super) struct DropFiles {
        p_files: u32,
        pt: Point,
        f_nc: i32,
        f_wide: i32,
    }

    // Declared by hand rather than through `windows-sys`: these are stable,
    // documented Win32 entry points and the crate is not a direct dependency.
    #[link(name = "user32")]
    unsafe extern "system" {
        fn OpenClipboard(owner: Handle) -> i32;
        fn CloseClipboard() -> i32;
        fn EmptyClipboard() -> i32;
        fn GetClipboardData(format: u32) -> Handle;
        fn SetClipboardData(format: u32, memory: Handle) -> Handle;
        fn IsClipboardFormatAvailable(format: u32) -> i32;
        fn RegisterClipboardFormatW(name: *const u16) -> u32;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalAlloc(flags: u32, bytes: usize) -> Handle;
        fn GlobalLock(memory: Handle) -> *mut c_void;
        fn GlobalUnlock(memory: Handle) -> i32;
        fn GlobalFree(memory: Handle) -> Handle;
        fn GlobalSize(memory: Handle) -> usize;
    }

    /// Closes the clipboard when dropped, including on an early return.
    struct ClipboardGuard;

    impl Drop for ClipboardGuard {
        fn drop(&mut self) {
            unsafe { CloseClipboard() };
        }
    }

    /// Registers (once) the `Preferred DropEffect` clipboard format.
    ///
    /// The value is process-wide and stable for the app's lifetime. `0` means
    /// registration failed; callers then skip the format rather than aborting.
    fn drop_effect_format() -> u32 {
        static FORMAT: OnceLock<u32> = OnceLock::new();

        *FORMAT.get_or_init(|| {
            // `RegisterClipboardFormatW` copies the name, so the temporary
            // buffer only has to outlive this call.
            let name: Vec<u16> = PREFERRED_DROP_EFFECT.encode_utf16().chain([0]).collect();
            unsafe { RegisterClipboardFormatW(name.as_ptr()) }
        })
    }

    /// Opens the clipboard, retrying briefly while another process holds it.
    fn open() -> Result<ClipboardGuard, AppError> {
        for attempt in 0..OPEN_ATTEMPTS {
            if unsafe { OpenClipboard(std::ptr::null_mut()) } == TRUE {
                return Ok(ClipboardGuard);
            }

            let delay = 10 * (attempt as u64 + 1);
            std::thread::sleep(Duration::from_millis(delay));
        }

        Err(AppError::Internal(
            "the clipboard is busy; try again in a moment".into(),
        ))
    }

    /// Copies `bytes` into a `GMEM_MOVEABLE` block, ready for `SetClipboardData`.
    ///
    /// Ownership is transferred to the clipboard by the caller's
    /// `SetClipboardData`; on failure the caller frees the block.
    fn to_global(bytes: &[u8]) -> Result<Handle, AppError> {
        // `GlobalAlloc` with zero bytes is not meaningful; the payloads here are
        // never empty, but clamp so an empty text write cannot allocate nothing.
        let memory = unsafe { GlobalAlloc(GMEM_MOVEABLE, bytes.len().max(1)) };

        if memory.is_null() {
            return Err(AppError::Internal("out of memory".into()));
        }

        let locked = unsafe { GlobalLock(memory) };

        if locked.is_null() {
            unsafe { GlobalFree(memory) };
            return Err(AppError::Internal(
                "failed to lock the clipboard memory".into(),
            ));
        }

        unsafe {
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), locked.cast::<u8>(), bytes.len());
            // `GlobalUnlock` returns `FALSE` on success when the lock count is
            // back to zero, so its return value is not checked.
            GlobalUnlock(memory);
        }

        Ok(memory)
    }

    /// Hands `bytes` to the clipboard under `format`, freeing them on failure.
    fn set_bytes(format: u32, bytes: &[u8]) -> Result<(), AppError> {
        let memory = to_global(bytes)?;

        if unsafe { SetClipboardData(format, memory) }.is_null() {
            unsafe { GlobalFree(memory) };
            return Err(AppError::Internal(format!(
                "failed to set clipboard format {format}"
            )));
        }

        // The clipboard now owns `memory`; it must not be freed here.
        Ok(())
    }

    /// Serializes `paths` as a `DROPFILES` payload.
    ///
    /// Paths are normalized to backslashes (the shell's native separator) and
    /// the list is double-NUL-terminated, as `CF_HDROP` requires.
    pub(super) fn drop_files_payload(paths: &[String]) -> Vec<u8> {
        let mut bytes = Vec::new();

        // `DROPFILES` is five 4-byte fields with no padding; writing the fields
        // explicitly keeps the layout independent of `repr(C)` assumptions.
        bytes.extend_from_slice(&(std::mem::size_of::<DropFiles>() as u32).to_le_bytes());
        bytes.extend_from_slice(&0i32.to_le_bytes()); // pt.x
        bytes.extend_from_slice(&0i32.to_le_bytes()); // pt.y
        bytes.extend_from_slice(&0i32.to_le_bytes()); // fNC
        bytes.extend_from_slice(&1i32.to_le_bytes()); // fWide: UTF-16

        for path in paths {
            for unit in path.replace('/', "\\").encode_utf16() {
                bytes.extend_from_slice(&unit.to_le_bytes());
            }

            // NUL after every path, then one more after the last one.
            bytes.extend_from_slice(&0u16.to_le_bytes());
        }

        bytes.extend_from_slice(&0u16.to_le_bytes());
        bytes
    }

    /// Reads the `Preferred DropEffect` payload, defaulting to "copy".
    fn read_cut() -> bool {
        let format = drop_effect_format();

        if format == 0 || unsafe { IsClipboardFormatAvailable(format) } != TRUE {
            return false;
        }

        let handle = unsafe { GetClipboardData(format) };

        if handle.is_null() {
            return false;
        }

        // The drop effect is a `DWORD`; anything shorter is not one.
        if unsafe { GlobalSize(handle) } < std::mem::size_of::<u32>() {
            return false;
        }

        let locked = unsafe { GlobalLock(handle) };

        if locked.is_null() {
            return false;
        }

        let effect = unsafe { std::ptr::read_unaligned(locked.cast::<u32>()) };
        unsafe { GlobalUnlock(handle) };

        effect & DROPEFFECT_MOVE != 0
    }

    /// Reads the `CF_HDROP` path list while the clipboard is open.
    fn read_paths() -> Result<Vec<String>, AppError> {
        if unsafe { IsClipboardFormatAvailable(CF_HDROP) } != TRUE {
            return Ok(Vec::new());
        }

        let handle = unsafe { GetClipboardData(CF_HDROP) };

        if handle.is_null() {
            return Ok(Vec::new());
        }

        let size = unsafe { GlobalSize(handle) };
        let locked = unsafe { GlobalLock(handle) };

        if locked.is_null() {
            return Err(AppError::Internal(
                "failed to lock the clipboard file list".into(),
            ));
        }

        let paths = unsafe { parse_drop_files(locked.cast::<u8>(), size) };
        unsafe { GlobalUnlock(handle) };

        paths
    }

    /// Parses a `DROPFILES` payload of `size` bytes at `base`.
    ///
    /// Returns an empty list for a malformed or non-wide payload instead of
    /// failing the whole read: the user can still copy again, and a paste with
    /// no sources is disabled by the UI.
    unsafe fn parse_drop_files(base: *const u8, size: usize) -> Result<Vec<String>, AppError> {
        let header_size = std::mem::size_of::<DropFiles>();

        if size < header_size {
            return Ok(Vec::new());
        }

        let header = unsafe { std::ptr::read_unaligned(base.cast::<DropFiles>()) };

        // Older producers may write an ANSI list; support is not worth the
        // lossy decoding path, and the modern shell always writes UTF-16.
        if header.f_wide == 0 {
            log::warn!("read_clipboard_files: ignoring an ANSI file list");
            return Ok(Vec::new());
        }

        let offset = header.p_files as usize;

        if offset < header_size || offset >= size {
            return Ok(Vec::new());
        }

        // Only whole UTF-16 units are readable: an odd trailing byte cannot
        // start a unit, and reading past it would step outside the payload.
        let units = (size - offset) / 2;
        let cursor = unsafe { base.add(offset) }.cast::<u16>();
        let mut current: Vec<u16> = Vec::new();
        let mut paths = Vec::new();

        for index in 0..units {
            let unit = unsafe { std::ptr::read_unaligned(cursor.add(index)) };

            if unit == 0 {
                // An empty entry marks the end of the list (the second NUL).
                if current.is_empty() {
                    break;
                }

                paths.push(String::from_utf16_lossy(&current));
                current.clear();
            } else {
                current.push(unit);
            }
        }

        // A list missing its final NUL still yields its last path.
        if !current.is_empty() {
            paths.push(String::from_utf16_lossy(&current));
        }

        Ok(paths)
    }

    pub(super) fn read_files() -> Result<ClipboardFiles, AppError> {
        let _guard = open()?;
        let paths = read_paths()?;
        // Only a cut *of files* is meaningful; a stale drop-effect format
        // without a file list must not read as "cut nothing".
        let cut = !paths.is_empty() && read_cut();

        log::debug!("read_clipboard_files: {} path(s), cut = {cut}", paths.len());

        Ok(ClipboardFiles { paths, cut })
    }

    /// Reads the `CF_UNICODETEXT` payload, or `""` when the clipboard holds
    /// another format only.
    pub(super) fn read_text() -> Result<String, AppError> {
        let _guard = open()?;

        if unsafe { IsClipboardFormatAvailable(CF_UNICODETEXT) } != TRUE {
            return Ok(String::new());
        }

        let handle = unsafe { GetClipboardData(CF_UNICODETEXT) };

        if handle.is_null() {
            return Ok(String::new());
        }

        let size = unsafe { GlobalSize(handle) };
        let locked = unsafe { GlobalLock(handle) };

        if locked.is_null() {
            return Err(AppError::Internal(
                "failed to lock the clipboard text".into(),
            ));
        }

        // The payload is NUL-terminated UTF-16. A producer may declare a size
        // without the terminator, so only whole units inside `size` are read
        // and the first NUL still ends the text.
        let units = unsafe {
            std::slice::from_raw_parts(locked.cast::<u16>(), size / std::mem::size_of::<u16>())
        };
        let end = units
            .iter()
            .position(|&unit| unit == 0)
            .unwrap_or(units.len());
        let text = String::from_utf16_lossy(&units[..end]);

        unsafe { GlobalUnlock(handle) };

        log::debug!("read_clipboard_text: {} character(s)", text.chars().count());
        Ok(text)
    }

    pub(super) fn write_files(paths: &[String], cut: bool) -> Result<(), AppError> {
        let payload = drop_files_payload(paths);
        let effect = if cut {
            DROPEFFECT_MOVE
        } else {
            DROPEFFECT_COPY
        };

        let _guard = open()?;

        if unsafe { EmptyClipboard() } != TRUE {
            return Err(AppError::Internal(
                "failed to empty the clipboard before writing".into(),
            ));
        }

        set_bytes(CF_HDROP, &payload)?;

        // The effect is advisory: a failure to attach it leaves a working
        // copy-style file list, so it must not fail the whole operation.
        let format = drop_effect_format();

        if format != 0
            && let Err(error) = set_bytes(format, &effect.to_le_bytes())
        {
            log::warn!("write_clipboard_files: failed to set the drop effect: {error}");
        }

        log::debug!(
            "write_clipboard_files: {} path(s), cut = {cut}",
            paths.len()
        );
        Ok(())
    }

    pub(super) fn write_text(text: &str) -> Result<(), AppError> {
        let mut wide: Vec<u16> = text.encode_utf16().collect();
        wide.push(0);

        let mut bytes = Vec::with_capacity(wide.len() * 2);
        for unit in wide {
            bytes.extend_from_slice(&unit.to_le_bytes());
        }

        let _guard = open()?;

        if unsafe { EmptyClipboard() } != TRUE {
            return Err(AppError::Internal(
                "failed to empty the clipboard before writing".into(),
            ));
        }

        set_bytes(CF_UNICODETEXT, &bytes)?;
        log::debug!(
            "write_clipboard_text: {} character(s)",
            text.chars().count()
        );
        Ok(())
    }

    pub(super) fn clear() -> Result<(), AppError> {
        let _guard = open()?;

        if unsafe { EmptyClipboard() } != TRUE {
            return Err(AppError::Internal("failed to empty the clipboard".into()));
        }

        log::debug!("clear_clipboard: clipboard emptied");
        Ok(())
    }
}

/// Fallback for platforms without a file-list clipboard implementation.
#[cfg(not(windows))]
mod platform {
    use crate::error::AppError;

    use super::ClipboardFiles;

    const MESSAGE: &str = "the file clipboard is only implemented on Windows";

    pub(super) fn read_files() -> Result<ClipboardFiles, AppError> {
        Ok(ClipboardFiles {
            paths: Vec::new(),
            cut: false,
        })
    }

    pub(super) fn write_files(_paths: &[String], _cut: bool) -> Result<(), AppError> {
        Err(AppError::Internal(MESSAGE.into()))
    }

    pub(super) fn read_text() -> Result<String, AppError> {
        Err(AppError::Internal(MESSAGE.into()))
    }

    pub(super) fn write_text(_text: &str) -> Result<(), AppError> {
        Err(AppError::Internal(MESSAGE.into()))
    }

    pub(super) fn clear() -> Result<(), AppError> {
        Err(AppError::Internal(MESSAGE.into()))
    }
}

#[cfg(test)]
mod tests {
    #[cfg(windows)]
    #[test]
    fn serializes_paths_as_a_double_nul_terminated_wide_list() {
        use super::platform::drop_files_payload;

        let payload = drop_files_payload(&["C:/one.txt".into(), r"C:\two\b.txt".into()]);
        let header = std::mem::size_of::<super::platform::DropFiles>();

        // Two paths, each NUL-terminated, plus the list terminator.
        let units: Vec<u16> = payload[header..]
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();

        let expected: Vec<u16> = "C:\\one.txt\0C:\\two\\b.txt\0\0".encode_utf16().collect();

        assert_eq!(units, expected);
        // `fWide` (offset 16) marks the path list as UTF-16.
        assert_eq!(u16::from_le_bytes([payload[16], payload[17]]), 1);
    }

    #[cfg(windows)]
    #[test]
    fn rejects_an_empty_file_list() {
        let err = super::write_files_blocking(Vec::new(), false)
            .expect_err("an empty list must be rejected");

        assert!(
            matches!(err, crate::error::AppError::Validation(_)),
            "{err:?}"
        );
    }
}
