//! Dragging entries out of the window, to the system file manager or any other
//! application that accepts files.
//!
//! The webview cannot do this on its own: HTML5 drag and drop only ever tells a
//! page *what* was dropped, never starts a drag the OS can route to another
//! application. Windows needs the shell's drag loop (`SHDoDragDrop`) with a
//! data object that names the entries, which is what this module provides.
//!
//! The frontend calls this once the pointer leaves the window while a row is
//! being dragged (see `features/explorer/useFileDrag.ts`), so a drag that stays
//! inside the list keeps running on pointer events and never reaches the shell.

use std::path::Path;

use crate::error::AppError;

/// Starts a native drag carrying `paths` and resolves when the user lets go.
///
/// The drag is offered as a **copy** only: the entries belong to the workspace,
/// and a move performed by the file manager would take them out of it — the
/// explorer never asked for that, and the watcher would then report the files
/// as deleted. The shell shows the copy cursor accordingly.
///
/// `paths` must be absolute and exist; a drag of something that is not on disk
/// would start and then fail in whichever application receives the drop.
///
/// # Errors
/// [`AppError::Validation`] for a relative path, [`AppError::NotFound`] for a
/// path that is gone, [`AppError::Internal`] when the shell refuses to build or
/// run the drag.
///
/// # Blocking
/// The drag loop does not return until the user drops or cancels, which can be
/// an arbitrarily long time. It also has to run on the thread that owns the
/// window: the shell's loop pumps that thread's message queue to follow the
/// mouse, and a drag started from any other thread sits there without ever
/// receiving a mouse message (measured — the window then stops responding to
/// drags of every kind). The loop is therefore handed to the main thread, and
/// this command waits for it to report back.
#[tauri::command]
#[specta::specta]
pub async fn drag_out(app: tauri::AppHandle, paths: Vec<String>) -> Result<(), AppError> {
    if paths.is_empty() {
        return Err(AppError::Validation("nothing to drag".into()));
    }

    for path in &paths {
        let path_buffer = Path::new(path);

        if !path_buffer.is_absolute() {
            return Err(AppError::Validation(format!(
                "path must be absolute: {path}"
            )));
        }

        if !path_buffer.exists() {
            return Err(AppError::NotFound(path.clone()));
        }
    }

    let (sender, receiver) = std::sync::mpsc::sync_channel(1);

    app.run_on_main_thread(move || {
        let _ = sender.send(platform::drag(paths));
    })
    .map_err(|error| AppError::Internal(format!("failed to reach the main thread: {error}")))?;

    tauri::async_runtime::spawn_blocking(move || receiver.recv())
        .await
        .map_err(|error| AppError::Internal(format!("the drag task failed: {error}")))?
        .map_err(|error| AppError::Internal(format!("the drag did not report back: {error}")))?
}

#[cfg(windows)]
mod platform {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    use tauri_plugin_log::log;

    use crate::error::AppError;

    /// `S_OK`: the apartment was initialized by this call.
    const S_OK: i32 = 0;
    /// `S_FALSE`: the thread was already initialized.
    const S_FALSE: i32 = 1;
    /// `DROPEFFECT_COPY`: the entries are read, never taken out of the workspace.
    const DROPEFFECT_COPY: u32 = 1;
    /// `CF_HDROP`: the file list a drop target reads.
    const CF_HDROP: u16 = 15;
    /// `DVASPECT_CONTENT`: the entry itself, not a thumbnail or an icon.
    const DVASPECT_CONTENT: u32 = 1;
    /// `TYMED_HGLOBAL`: the drop data travels as a global memory block.
    const TYMED_HGLOBAL: u32 = 1;

    /// `FORMATETC`: which format to ask for, and the aspects allowed.
    #[repr(C)]
    struct FormatEtc {
        format: u16,
        target_device: *mut c_void,
        aspect: u32,
        index: i32,
        medium: u32,
    }

    /// `IID_IDataObject`, the interface `SHCreateDataObject` hands back.
    const IID_IDATAOBJECT: Guid = Guid {
        data1: 0x0000_010e,
        data2: 0x0000,
        data3: 0x0000,
        data4: [0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
    };

    /// A COM GUID: 8, 4, 4 and 8 bytes, in the order `REFIID` expects.
    #[repr(C)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    // Declared by hand rather than through the `windows` crate: these are
    // stable, documented entry points and the crate is not a direct dependency
    // (the same reasoning as `commands/clipboard.rs`).
    #[link(name = "ole32")]
    unsafe extern "system" {
        fn OleInitialize(reserved: *mut c_void) -> i32;
        fn OleUninitialize();
        fn CoTaskMemFree(pointer: *mut c_void);
    }

    #[link(name = "shell32")]
    unsafe extern "system" {
        fn SHParseDisplayName(
            name: *const u16,
            bind_context: *mut c_void,
            pidl: *mut *mut c_void,
            attributes_in: u32,
            attributes_out: *mut u32,
        ) -> i32;
        fn SHCreateDataObject(
            folder: *const c_void,
            count: u32,
            children: *const *const c_void,
            inner: *mut c_void,
            format: *const Guid,
            data_object: *mut *mut c_void,
        ) -> i32;
        fn SHDoDragDrop(
            window: *mut c_void,
            data_object: *mut c_void,
            source: *mut c_void,
            allowed: u32,
            performed: *mut u32,
        ) -> i32;
    }

    /// Uninitializes OLE when dropped, including on an early return.
    struct Apartment;

    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { OleUninitialize() };
        }
    }

    /// An `ITEMIDLIST` from `SHParseDisplayName`, freed with the shell's allocator.
    ///
    /// The drag data refers to these ids while it is alive, so they outlive it
    /// (see [`DragData`]).
    struct ItemIdList(*mut c_void);

    impl Drop for ItemIdList {
        fn drop(&mut self) {
            unsafe { CoTaskMemFree(self.0) };
        }
    }

    /// Runs the drag on the calling thread, which must be the window's.
    ///
    /// `SHDoDragDrop` blocks for as long as the user holds the mouse and pumps
    /// the messages of the thread it runs on to follow it; on any other thread
    /// those messages never arrive.
    ///
    /// `OleInitialize` rather than `CoInitializeEx`: an apartment alone is not
    /// enough for the drag loop, which answers `CO_E_NOTINITIALIZED`
    /// (`0x800401F0`) on a thread that only went through COM — measured, not
    /// guessed, and it fails instantly rather than at the drop.
    pub(super) fn drag(paths: Vec<String>) -> Result<(), AppError> {
        let initialized = unsafe { OleInitialize(std::ptr::null_mut()) };

        if initialized != S_OK && initialized != S_FALSE {
            return Err(AppError::Internal(format!(
                "failed to initialize OLE for the drag: 0x{initialized:08X}"
            )));
        }

        // Only the call that initialized OLE may uninitialize it; `S_FALSE`
        // means the thread already was initialized and owes nothing back.
        let _apartment = (initialized == S_OK).then_some(Apartment);

        // The shell builds the drag data out of one folder plus ids relative to
        // it; full ids are rejected, and a null folder yields an empty object
        // that is accepted but carries no formats at all.
        let drag = file_data_object(&paths)?;

        log::debug!("drag_out: handing {} entr(y/ies) to the shell", paths.len());

        let mut performed = 0u32;
        let dropped = unsafe {
            SHDoDragDrop(
                std::ptr::null_mut(),
                drag.object,
                // No source object: the shell uses its default, which tracks the
                // mouse and reports the effect without any of our own feedback.
                std::ptr::null_mut(),
                DROPEFFECT_COPY,
                &mut performed,
            )
        };

        if dropped < 0 {
            return Err(AppError::Internal(format!(
                "the drag failed: 0x{dropped:08X}"
            )));
        }

        log::debug!(
            "drag_out finished: {} entr(y/ies) | effect = {performed}",
            paths.len()
        );

        Ok(())
    }

    /// Resolves `paths` to shell item ids, keeping every allocation alive.
    fn item_id_lists(paths: &[String]) -> Result<Vec<ItemIdList>, AppError> {
        let mut ids = Vec::with_capacity(paths.len());

        for path in paths {
            // `SHParseDisplayName` copies the name, so the temporary buffer only
            // has to outlive this call.
            let name: Vec<u16> = Path::new(path)
                .as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();

            let mut pidl: *mut c_void = std::ptr::null_mut();
            let parsed = unsafe {
                SHParseDisplayName(
                    name.as_ptr(),
                    std::ptr::null_mut(),
                    &mut pidl,
                    0,
                    std::ptr::null_mut(),
                )
            };

            if parsed < 0 || pidl.is_null() {
                return Err(AppError::Validation(format!("not a shell item: {path}")));
            }

            ids.push(ItemIdList(pidl));
        }

        Ok(ids)
    }

    /// The trailing item of a full id: exactly what a folder's child list holds.
    ///
    /// `SHCreateDataObject` wants a parent id plus ids relative to that parent,
    /// so a full id has to be split back into the two.
    ///
    /// # Safety
    /// `pidl` must be a valid, null-terminated absolute item id list.
    unsafe fn last_item(pidl: *const c_void) -> *const c_void {
        let mut cursor = pidl.cast::<u8>();
        let mut last = cursor;

        loop {
            // Every item begins with its own size in bytes; a zero ends the list.
            let size = u16::from_le_bytes(unsafe { [*cursor, *cursor.add(1)] });

            if size == 0 {
                return last.cast();
            }

            last = cursor;
            cursor = unsafe { cursor.add(size as usize) };
        }
    }

    /// The folder that holds every entry, as the shell needs it to name them.
    fn folder_of(paths: &[String]) -> Result<String, AppError> {
        let folder = Path::new(&paths[0])
            .parent()
            .ok_or_else(|| AppError::Validation(format!("{} has no folder", paths[0])))?
            .to_string_lossy()
            .into_owned();

        for path in &paths[1..] {
            let parent = Path::new(path)
                .parent()
                .map(|parent| parent.to_string_lossy().into_owned());

            if !parent.is_some_and(|parent| parent.eq_ignore_ascii_case(&folder)) {
                return Err(AppError::Validation(
                    "entries from different folders cannot be dragged together".into(),
                ));
            }
        }

        Ok(folder)
    }

    /// Whether the object really carries a file list.
    ///
    /// A shell data object can be created from ids it cannot resolve and still
    /// report success; the drag would then start, cross the screen and drop
    /// nothing. Asking for `CF_HDROP` up front turns that into an error.
    ///
    /// # Safety
    /// `data_object` must be a live `IDataObject`.
    unsafe fn offers_files(data_object: *mut c_void) -> bool {
        let vtable = unsafe { *(data_object as *const *const usize) };
        // `QueryGetData` sits at slot five: three `IUnknown` entries first.
        let query: unsafe extern "system" fn(*mut c_void, *const FormatEtc) -> i32 =
            unsafe { std::mem::transmute(*vtable.add(5)) };

        let format = FormatEtc {
            format: CF_HDROP,
            target_device: std::ptr::null_mut(),
            aspect: DVASPECT_CONTENT,
            index: -1,
            medium: TYMED_HGLOBAL,
        };

        (unsafe { query(data_object, &format) }) == S_OK
    }

    /// The drag data plus the ids it was built from.
    ///
    /// The object is released **before** the ids: dropping the ids first would
    /// free the memory the object still refers to.
    struct DragData {
        object: *mut c_void,
        /// Kept only so the ids outlive the object.
        _children: Vec<ItemIdList>,
        /// Kept only so the folder id outlives the object.
        _folder: Vec<ItemIdList>,
    }

    impl Drop for DragData {
        fn drop(&mut self) {
            if self.object.is_null() {
                return;
            }

            let vtable = unsafe { *(self.object as *const *const usize) };
            // `Release` is the third `IUnknown` entry.
            let release: unsafe extern "system" fn(*mut c_void) -> u32 =
                unsafe { std::mem::transmute(*vtable.add(2)) };

            unsafe { release(self.object) };
        }
    }

    /// Builds a data object that publishes `paths` as a file drop.
    fn file_data_object(paths: &[String]) -> Result<DragData, AppError> {
        let folder = folder_of(paths)?;
        let folder_id = item_id_lists(std::slice::from_ref(&folder))?;
        let ids = item_id_lists(paths)?;
        let children: Vec<*const c_void> =
            ids.iter().map(|id| unsafe { last_item(id.0) }).collect();

        let mut object: *mut c_void = std::ptr::null_mut();
        let created = unsafe {
            SHCreateDataObject(
                folder_id[0].0,
                children.len() as u32,
                children.as_ptr(),
                std::ptr::null_mut(),
                &IID_IDATAOBJECT,
                &mut object,
            )
        };

        if created < 0 || object.is_null() {
            return Err(AppError::Internal(format!(
                "the shell refused the drag data: 0x{created:08X}"
            )));
        }

        let drag = DragData {
            object,
            _children: ids,
            _folder: folder_id,
        };

        if !unsafe { offers_files(drag.object) } {
            return Err(AppError::Internal(
                "the shell did not publish the entries for a drop".into(),
            ));
        }

        Ok(drag)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// `DragQueryFileW`'s "how many files" index.
        const DRAG_QUERY_ALL: u32 = 0xFFFF_FFFF;

        /// `STGMEDIUM`: the transfer medium, a union plus an ownership pointer.
        #[repr(C)]
        struct Medium {
            kind: u32,
            // `HGLOBAL` for `TYMED_HGLOBAL`; the union is pointer sized.
            handle: *mut c_void,
            unknown: *mut c_void,
        }

        #[link(name = "shell32")]
        unsafe extern "system" {
            fn DragQueryFileW(drop: *mut c_void, index: u32, buffer: *mut u16, length: u32) -> u32;
        }

        #[link(name = "ole32")]
        unsafe extern "system" {
            fn ReleaseStgMedium(medium: *mut Medium);
        }

        /// Reads whatever `format` the data object publishes, through
        /// `IDataObject::GetData` (vtable slot three, after `IUnknown`).
        unsafe fn get_data(data_object: *mut c_void, format: &FormatEtc) -> Result<Medium, i32> {
            let mut medium = Medium {
                kind: 0,
                handle: std::ptr::null_mut(),
                unknown: std::ptr::null_mut(),
            };

            let vtable = unsafe { *(data_object as *const *const usize) };
            let get_data: unsafe extern "system" fn(
                *mut c_void,
                *const FormatEtc,
                *mut Medium,
            ) -> i32 = unsafe { std::mem::transmute(*vtable.add(3)) };

            let result = unsafe { get_data(data_object, format, &mut medium) };

            if result < 0 {
                return Err(result);
            }

            Ok(medium)
        }

        /// The frontend cannot check this one: that the shell really publishes
        /// the entries as a file list, rather than accepting the ids and then
        /// offering a drop that carries nothing.
        #[test]
        fn publishes_the_entries_as_a_file_drop() {
            let initialized = unsafe { OleInitialize(std::ptr::null_mut()) };
            assert!(
                initialized == S_OK || initialized == S_FALSE,
                "OleInitialize failed: 0x{initialized:08X}"
            );
            let _apartment = (initialized == S_OK).then_some(Apartment);

            let directory = std::env::temp_dir().join("azulene-vanadium-drag-out-test");
            std::fs::create_dir_all(&directory).expect("the temp directory should be creatable");
            let file = directory.join("dragged.txt");
            std::fs::write(&file, b"payload").expect("the temp file should be writable");

            let path = file.to_string_lossy().into_owned();
            let drag = file_data_object(std::slice::from_ref(&path))
                .expect("the shell should accept the entry");
            let format = FormatEtc {
                format: CF_HDROP,
                target_device: std::ptr::null_mut(),
                aspect: DVASPECT_CONTENT,
                index: -1,
                medium: TYMED_HGLOBAL,
            };

            let mut medium = unsafe { get_data(drag.object, &format) }
                .unwrap_or_else(|error| panic!("GetData failed: 0x{error:08X}"));

            assert_eq!(
                medium.kind, TYMED_HGLOBAL,
                "the drop data should be a global block"
            );

            let count =
                unsafe { DragQueryFileW(medium.handle, DRAG_QUERY_ALL, std::ptr::null_mut(), 0) };
            assert_eq!(count, 1, "the drop should list exactly the dragged entry");

            let mut buffer = vec![0u16; 1024];
            let length = unsafe {
                DragQueryFileW(medium.handle, 0, buffer.as_mut_ptr(), buffer.len() as u32)
            };
            let dropped = String::from_utf16_lossy(&buffer[..length as usize]);

            unsafe { ReleaseStgMedium(&mut medium) };

            assert!(
                dropped.ends_with("dragged.txt"),
                "the drop should name the file, got {dropped:?}"
            );

            let _ = std::fs::remove_file(&file);
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use crate::error::AppError;

    /// Non-Windows platforms have no drop source wired up yet.
    pub(super) fn drag(_paths: Vec<String>) -> Result<(), AppError> {
        Err(AppError::Internal(
            "dragging files out is only implemented on Windows".into(),
        ))
    }
}
