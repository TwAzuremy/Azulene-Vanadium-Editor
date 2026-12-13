//! File search backed by the Everything SDK (`Everything64.dll`).
//!
//! The SDK ships as a DLL without an import library, so it is loaded at runtime
//! (see `Everything::load`) and forwards queries to the *running* Everything
//! client over IPC. Everything answers from its index, so searching a folder
//! costs one query; when the client is not running the SDK reports
//! `EVERYTHING_ERROR_IPC` and the search fails with [`SearchError::NotRunning`].
//!
//! Matching is mapped to the cheapest Everything query with the same semantics:
//!
//! * fuzzy (the default) — any file name containing the query's characters in
//!   order, expressed as the wildcard pattern `*a*b*c*` and filtered by
//!   Everything itself;
//! * whole word — the query must match a whole word. Everything's whole-word
//!   option targets file-name terms and cannot be relied on to leave the folder
//!   path term alone, so the folder is enumerated and filtered here instead;
//! * regex — same enumeration, filtered with the `regex` crate, because
//!   Everything's regex mode disables the search syntax (including folder path
//!   terms) that scopes a query to a folder.
//!
//! Everything's regex mode would also be a poor fit for folder scoping: a global
//! regex matches files anywhere on the disk, so scoping would cost O(matches on
//! all volumes) instead of O(entries in the requested folder).
//!
//! Everything knows nothing about the workspace's `.gitignore`, so the rules are
//! applied to each returned path, together with the folders that are never
//! source (see [`crate::utils::gitignore`]). Skipped results do not count toward
//! [`MAX_RESULTS`], so paging continues until enough unignored matches are
//! collected.

use std::mem::size_of;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use libloading::Library;
use serde::{Deserialize, Serialize};
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager};
use tauri_plugin_log::log;

use crate::search_exclusions::SearchExclusions;
use crate::utils::gitignore::GitIgnore;
use crate::utils::search::{
    MAX_RESULTS, SearchError, SearchOptions, canonical_folder, compile_matcher, is_plain_char,
    strip_verbatim_prefix,
};

/// `Everything_GetLastError` value for "the client could not be reached".
const ERROR_IPC: u32 = 2;

/// `EVERYTHING_REQUEST_FILE_NAME`: needed by `Everything_GetResultFileNameW`.
const REQUEST_FILE_NAME: u32 = 0x0000_0001;
/// `EVERYTHING_REQUEST_PATH`: requested together with the file name, i.e. the
/// SDK's default `VERSION 1` query flags (`0x3`). Anything else makes the SDK
/// try its `VERSION 2` query first, which older clients do not answer.
const REQUEST_PATH: u32 = 0x0000_0002;

/// `EVERYTHING_SORT_NAME_ASCENDING`: a stable, client-side order so paging does
/// not skip or repeat results between `Everything_SetOffset` calls.
const SORT_NAME_ASCENDING: u32 = 1;

/// Results requested per `Everything_QueryW` round trip. Enumerating a folder
/// for whole-word/regex matching can touch many entries and one unbounded reply
/// would allocate the whole result list; this keeps memory flat while the
/// matches are collected across pages.
const PAGE_SIZE: u32 = 1024;

/// Upper bound for SDK-owned strings. NTFS allows 255-character names and paths
/// up to 32k, so this covers anything the SDK can legitimately return.
const STRING_BUFFER_LEN: usize = 32_768;

type SetString = unsafe extern "system" fn(*const u16);
type SetBool = unsafe extern "system" fn(i32);
type SetU32 = unsafe extern "system" fn(u32);
type Query = unsafe extern "system" fn(i32) -> i32;
type GetU32 = unsafe extern "system" fn() -> u32;
type GetBool = unsafe extern "system" fn() -> i32;
type GetResultFullPath = unsafe extern "system" fn(u32, *mut u16, u32) -> u32;
type GetResultFileName = unsafe extern "system" fn(u32) -> *const u16;
type IsFolderResult = unsafe extern "system" fn(u32) -> i32;

/// A loaded `Everything64.dll`.
///
/// Exports are resolved once at load time and stored as plain function
/// pointers; the owning [`Library`] is kept in `_library` so the code stays
/// mapped for as long as any pointer can be called.
struct Everything {
    _library: Library,

    set_search: SetString,
    set_match_case: SetBool,
    set_match_path: SetBool,
    set_match_whole_word: SetBool,
    set_regex: SetBool,
    set_max: SetU32,
    set_offset: SetU32,
    set_request_flags: SetU32,
    set_sort: SetU32,
    query: Query,
    get_num_results: GetU32,
    get_result_full_path_name: GetResultFullPath,
    get_result_file_name: GetResultFileName,
    is_folder_result: IsFolderResult,
    get_last_error: GetU32,
    reset: unsafe extern "system" fn(),
    is_db_loaded: GetBool,
}

impl Everything {
    /// Loads the SDK from `path`.
    fn load(path: &Path) -> Result<Self, SearchError> {
        // SAFETY: `path` points at the Everything SDK DLL bundled with the app;
        // `_library` keeps it loaded, and every symbol below is fetched with the
        // signature documented in the SDK header.
        unsafe {
            let library = Library::new(path).map_err(|error| {
                SearchError::Sdk(format!("cannot load {}: {error}", path.display()))
            })?;

            Ok(Self {
                set_search: load_symbol(&library, b"Everything_SetSearchW\0")?,
                set_match_case: load_symbol(&library, b"Everything_SetMatchCase\0")?,
                set_match_path: load_symbol(&library, b"Everything_SetMatchPath\0")?,
                set_match_whole_word: load_symbol(&library, b"Everything_SetMatchWholeWord\0")?,
                set_regex: load_symbol(&library, b"Everything_SetRegex\0")?,
                set_max: load_symbol(&library, b"Everything_SetMax\0")?,
                set_offset: load_symbol(&library, b"Everything_SetOffset\0")?,
                set_request_flags: load_symbol(&library, b"Everything_SetRequestFlags\0")?,
                set_sort: load_symbol(&library, b"Everything_SetSort\0")?,
                query: load_symbol(&library, b"Everything_QueryW\0")?,
                get_num_results: load_symbol(&library, b"Everything_GetNumResults\0")?,
                get_result_full_path_name: load_symbol(
                    &library,
                    b"Everything_GetResultFullPathNameW\0",
                )?,
                get_result_file_name: load_symbol(&library, b"Everything_GetResultFileNameW\0")?,
                is_folder_result: load_symbol(&library, b"Everything_IsFolderResult\0")?,
                get_last_error: load_symbol(&library, b"Everything_GetLastError\0")?,
                reset: load_symbol(&library, b"Everything_Reset\0")?,
                is_db_loaded: load_symbol(&library, b"Everything_IsDBLoaded\0")?,
                _library: library,
            })
        }
    }

    /// Asks the client whether it answers IPC and whether its index is loaded.
    ///
    /// Only side-effect-free calls are used: `Everything_Reset` clears local
    /// state and `Everything_IsDBLoaded` is a status read, so a probe never
    /// starts a query or disturbs a search that follows.
    fn probe(&self) -> (bool, u32) {
        // SAFETY: every pointer was resolved from the SDK and the caller holds
        // the process-wide search mutex, so no query can interleave.
        unsafe {
            (self.reset)();
            let loaded = (self.is_db_loaded)() != 0;
            (loaded, (self.get_last_error)())
        }
    }

    /// Searches `folder` recursively for files matching `query`.
    ///
    /// Returns up to [`MAX_RESULTS`] matches, in Everything's name order; an
    /// empty vector means nothing matched. Paths the `.gitignore` or the user's
    /// exclusion list (see [`crate::search_exclusions`]) excludes are dropped
    /// before they count toward that limit.
    fn search(
        &self,
        folder: &Path,
        query: &str,
        options: SearchOptions,
        excluded: &SearchExclusions,
    ) -> Result<Vec<PathBuf>, SearchError> {
        let folder = canonical_folder(folder)?;
        let query = query.trim();
        if query.is_empty() {
            log::debug!("Everything search skipped: the query is empty");
            return Ok(Vec::new());
        }

        // Read once per search; the result loop only matches paths against it.
        let ignore = GitIgnore::load(&folder, excluded);

        // Whole-word and regex both need the file name in Rust: Everything only
        // offers a global regex mode, and its whole-word option also applies to
        // the folder term that scopes the query. Fuzzy matching needs neither:
        // Everything's wildcard syntax expresses it directly.
        let matcher = if options.use_regex || options.match_whole_word {
            Some(compile_matcher(query, options)?)
        } else {
            None
        };

        let scope = folder_term(&folder);
        let search = match &matcher {
            Some(_) => scope,
            None => {
                let pattern = fuzzy_pattern(query);
                if pattern.is_empty() {
                    log::debug!("Everything search skipped: the query has no searchable pattern");
                    return Ok(Vec::new());
                }
                format!("{scope} {pattern}")
            }
        };

        let mut matches = Vec::new();
        let mut offset: u32 = 0;
        let mut buffer = vec![0u16; STRING_BUFFER_LEN];

        loop {
            self.configure(&search, options, matcher.is_none(), offset);
            log::debug!(
                "Everything query (offset {offset}): {search} [case = {}, whole word = {}, regex = {}]",
                options.match_case,
                options.match_whole_word,
                options.use_regex
            );

            // `true` = wait for the reply. The reply is capped at `PAGE_SIZE`
            // entries, so a folder holding hundreds of thousands of files never
            // materializes its whole result list in one go; the remaining
            // matches are fetched page by page until `MAX_RESULTS` is reached.
            let ok = unsafe { (self.query)(1) };
            if ok == 0 {
                let code = unsafe { (self.get_last_error)() };
                log::debug!("Everything query failed with error code {code}");
                return Err(query_error(code));
            }

            let count = unsafe { (self.get_num_results)() };
            log::debug!(
                "Everything page: offset {offset}, {count} result(s), {} match(es) so far",
                matches.len()
            );

            for index in 0..count {
                // `file:` is Everything 1.5 syntax; filtering folder results
                // here keeps behaviour identical on 1.4 clients.
                if unsafe { (self.is_folder_result)(index) } != 0 {
                    continue;
                }

                if let Some(matcher) = &matcher {
                    let name = unsafe { wide_string((self.get_result_file_name)(index)) };
                    match name {
                        Some(name) if matcher.is_match(&name) => {}
                        _ => continue,
                    }
                }

                // One unreadable path must not drop the rest of the matches.
                match self.full_path(index, &mut buffer) {
                    // Everything matched the name; the workspace's `.gitignore`
                    // decides whether the file is part of the search.
                    Ok(path) if ignore.is_ignored(&path, false) => {}
                    Ok(path) => matches.push(path),
                    Err(error) => {
                        log::warn!("Everything result {index} has no readable path: {error}");
                    }
                }

                if matches.len() >= MAX_RESULTS {
                    return Ok(matches);
                }
            }

            // A short page means the folder is exhausted: `SetMax` caps every
            // reply at `PAGE_SIZE`, so `count < PAGE_SIZE` is the last page.
            offset = offset.saturating_add(count);
            if count < PAGE_SIZE {
                return Ok(matches);
            }
        }
    }

    /// Resets the SDK's process-global search state and applies `options`.
    ///
    /// Everything keeps the search string and match options in a single global
    /// slot, so every query starts from [`Everything_Reset`](Self::reset) and
    /// sets every option explicitly; otherwise a previous search's flags would
    /// leak into this one.
    fn configure(&self, search: &str, options: SearchOptions, native: bool, offset: u32) {
        let search = wide(search);
        unsafe {
            (self.reset)();
            (self.set_search)(search.as_ptr());
            // In enumeration mode the matcher applies case and whole-word
            // semantics; Everything must stay case-insensitive so it does not
            // hide candidates before Rust sees them.
            (self.set_match_case)(i32::from(options.match_case && native));
            (self.set_match_path)(0);
            (self.set_match_whole_word)(0);
            (self.set_regex)(0);
            (self.set_request_flags)(REQUEST_FILE_NAME | REQUEST_PATH);
            (self.set_sort)(SORT_NAME_ASCENDING);
            (self.set_max)(PAGE_SIZE);
            (self.set_offset)(offset);
        }
    }

    /// Copies result `index`'s absolute path into `buffer`.
    fn full_path(&self, index: u32, buffer: &mut [u16]) -> Result<PathBuf, SearchError> {
        let written = unsafe {
            (self.get_result_full_path_name)(index, buffer.as_mut_ptr(), buffer.len() as u32)
        };
        if written == 0 {
            return Err(SearchError::Sdk(format!(
                "cannot read the path of result {index}"
            )));
        }

        let len = buffer
            .iter()
            .position(|unit| *unit == 0)
            .unwrap_or((written as usize).min(buffer.len()));
        Ok(PathBuf::from(String::from_utf16_lossy(&buffer[..len])))
    }
}

/// Resolves a symbol to its typed function pointer.
///
/// # Safety
/// `T` must be the exact signature of the named export; calling a pointer with
/// a mismatched signature is undefined behaviour.
unsafe fn load_symbol<T: Copy>(library: &Library, name: &[u8]) -> Result<T, SearchError> {
    // SAFETY: the caller guarantees `T` matches the named export; `library` is
    // alive for at least as long as the returned pointer is used.
    let symbol = unsafe { library.get::<T>(name) }.map_err(|error| {
        SearchError::Sdk(format!(
            "Everything64.dll does not export {}: {error}",
            String::from_utf8_lossy(&name[..name.len() - 1])
        ))
    })?;
    Ok(*symbol)
}

/// Converts an `Everything_GetLastError` code into a search error.
fn query_error(code: u32) -> SearchError {
    if code == ERROR_IPC {
        SearchError::NotRunning
    } else {
        SearchError::Sdk(format!("Everything query failed (error code {code})"))
    }
}

/// Formats a folder path as an Everything path term.
///
/// A trailing separator makes Everything match the folder *and its descendants*;
/// without it `C:\Media` would also match `C:\Media2`. Paths containing
/// whitespace are quoted so Everything keeps them as one term.
fn folder_term(folder: &Path) -> String {
    // `canonicalize` returns verbatim `\\?\` paths; Everything parses the plain
    // form.
    let mut path = strip_verbatim_prefix(folder).to_string_lossy().into_owned();

    if !path.ends_with('\\') {
        path.push('\\');
    }

    if path.contains(char::is_whitespace) {
        format!("\"{path}\"")
    } else {
        path
    }
}

/// Turns a query into an Everything wildcard pattern matching file names that
/// contain the query's characters in order (`abc` → `*a*b*c*`).
///
/// The same characters feed [`crate::utils::search::fuzzy_match`] in the native
/// backend, so both backends agree on what the query means.
fn fuzzy_pattern(query: &str) -> String {
    let mut pattern = String::with_capacity(query.len() + 1);

    for ch in query.chars().filter(|ch| is_plain_char(*ch)) {
        pattern.push('*');
        pattern.push(ch);
    }

    if !pattern.is_empty() {
        pattern.push('*');
    }

    pattern
}

/// Copies an SDK-owned, NUL-terminated UTF-16 string.
///
/// # Safety
/// `ptr` must be null or point at a NUL-terminated string that stays valid for
/// the duration of the call.
unsafe fn wide_string(ptr: *const u16) -> Option<String> {
    if ptr.is_null() {
        return None;
    }

    // SAFETY: `ptr` is non-null and, per the caller contract, points at a
    // NUL-terminated string; the cap keeps a malformed string from running off
    // the end of the buffer.
    let mut len = 0;
    while len < STRING_BUFFER_LEN && unsafe { *ptr.add(len) } != 0 {
        len += 1;
    }

    // SAFETY: the prefix `0..len` was just verified to be readable.
    let units = unsafe { std::slice::from_raw_parts(ptr, len) };
    Some(String::from_utf16_lossy(units))
}

/// Encodes a string as a NUL-terminated UTF-16 buffer for the wide SDK APIs.
fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

/// How long a probe result is reused before another probe is allowed.
const PROBE_TTL: Duration = Duration::from_secs(2);

/// Availability of the Everything client, as the settings page reports it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum EverythingStatusKind {
    /// No client process is running (or this platform has no Everything).
    NotRunning,
    /// The process exists but its IPC endpoint has not appeared yet.
    Starting,
    /// IPC answers, but the index is still loading: searches work on partial data.
    Indexing,
    /// Process, IPC and index are all ready.
    Running,
    /// The process is visible but IPC is refused (elevation or another session).
    Unreachable,
}

/// Result of one Everything availability probe.
#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EverythingStatus {
    /// Classified state; the UI explains the difference between the failure kinds.
    pub kind: EverythingStatusKind,
    /// Whether a search can be sent right now (`running` or `indexing`).
    pub usable: bool,
    /// Whether the index finished loading; meaningful only while `usable`.
    pub db_loaded: bool,
    /// Short reason for a non-ready state, for the tooltip under the indicator.
    pub detail: Option<String>,
    /// Probe duration, shown as "checked in N ms" in debug builds. `f64`
    /// because Specta cannot export 64-bit integers to TypeScript.
    pub elapsed_ms: f64,
    /// Unix milliseconds of the probe, so the UI can tell how fresh it is.
    pub checked_at_ms: f64,
}

/// Managed state for the Everything integration.
///
/// Holds the resolved DLL path and lazily loads the SDK on the first search, so
/// startup pays nothing when the feature is unused and a missing DLL only
/// affects searches. The mutex is held for the whole query because the SDK
/// keeps its search state in process-global memory: concurrent queries would
/// overwrite each other's options.
pub struct EverythingState {
    dll: Option<PathBuf>,
    client: Mutex<Option<Everything>>,
    /// Last probe and when it ran; searched before touching the system again.
    probe_cache: Mutex<Option<(Instant, EverythingStatus)>>,
    /// Single-flight gate: concurrent probes wait for the first one's answer.
    probe_gate: Mutex<()>,
}

impl EverythingState {
    /// Resolves the SDK DLL once, preferring the bundled resource copy.
    pub fn new(app: &AppHandle) -> Self {
        let dll = resolve_dll(app);

        match &dll {
            Some(path) => log::debug!("Everything SDK resolved to {}", path.display()),
            None => log::warn!(
                "Everything64.dll was not found; the Everything search backend is unavailable"
            ),
        }

        Self {
            dll,
            client: Mutex::new(None),
            probe_cache: Mutex::new(None),
            probe_gate: Mutex::new(()),
        }
    }

    /// Reports whether the Everything client can answer searches right now.
    ///
    /// The probe is cached for [`PROBE_TTL`], so opening the settings page or
    /// toggling a switch costs one cheap check at most; `force` bypasses the
    /// cache for an explicit refresh. Concurrent probes share one result: the
    /// SDK state is process-global, so probes must not overlap a search either.
    pub fn status(&self, force: bool) -> EverythingStatus {
        if !force {
            if let Some(status) = self.cached_status() {
                return status;
            }
        }

        let _gate = self
            .probe_gate
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        // The waiter that arrives while another probe is running reads that
        // probe's fresh result instead of probing a second time.
        if !force {
            if let Some(status) = self.cached_status() {
                return status;
            }
        }

        let status = self.probe_uncached();
        log::debug!(
            "Everything probe: {:?}, usable = {}, db loaded = {}, {} ms",
            status.kind,
            status.usable,
            status.db_loaded,
            status.elapsed_ms
        );

        *self
            .probe_cache
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some((Instant::now(), status.clone()));

        status
    }

    fn cached_status(&self) -> Option<EverythingStatus> {
        let cache = self
            .probe_cache
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        cache
            .as_ref()
            .filter(|(at, _)| at.elapsed() < PROBE_TTL)
            .map(|(_, status)| status.clone())
    }

    fn probe_uncached(&self) -> EverythingStatus {
        let started = Instant::now();
        let status = self.classify();
        let elapsed_ms = started.elapsed().as_millis() as f64;

        EverythingStatus {
            elapsed_ms,
            checked_at_ms: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|elapsed| elapsed.as_millis() as f64)
                .unwrap_or(0.0),
            ..status
        }
    }

    fn classify(&self) -> EverythingStatus {
        if !client_process_running() {
            return not_ready(EverythingStatusKind::NotRunning, "process", false);
        }

        if !ipc_window_present() {
            return not_ready(EverythingStatusKind::Starting, "window", false);
        }

        let Some((db_loaded, error)) = self.sdk_probe() else {
            return not_ready(EverythingStatusKind::Unreachable, "dll", false);
        };

        match error {
            // 0: the client answered; the index may still be loading.
            0 if db_loaded => ready(EverythingStatusKind::Running, true),
            0 => ready(EverythingStatusKind::Indexing, false),
            // 2 (EVERYTHING_ERROR_IPC): the process exists but has not opened IPC.
            ERROR_IPC => not_ready(EverythingStatusKind::Starting, "ipc", false),
            // 5 (EVERYTHING_ERROR_ACCESS_DENIED): elevated or another session.
            _ => not_ready(EverythingStatusKind::Unreachable, "ipc", false),
        }
    }

    /// Loads the SDK if needed and reads its status; `None` when the DLL is absent.
    fn sdk_probe(&self) -> Option<(bool, u32)> {
        let mut client = self
            .client
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        if client.is_none() {
            let dll = self.dll.as_deref()?;
            match Everything::load(dll) {
                Ok(loaded) => *client = Some(loaded),
                Err(error) => {
                    log::warn!("cannot load the Everything SDK for a status probe: {error}");
                    return None;
                }
            }
        }

        let (db_loaded, error) = client.as_ref()?.probe();
        Some((db_loaded, error))
    }

    /// Searches `folder` recursively and returns the matching files.
    ///
    /// `Ok(Vec::new())` means "nothing matched"; an invalid folder is an error.
    /// `excluded` is the user's folder list, applied to every result.
    pub fn search(
        &self,
        folder: &Path,
        query: &str,
        options: SearchOptions,
        excluded: &SearchExclusions,
    ) -> Result<Vec<PathBuf>, SearchError> {
        let mut client = self
            .client
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        if client.is_none() {
            let dll = self.dll.as_deref().ok_or_else(|| {
                log::error!("Everything search requested, but Everything64.dll is unavailable");
                SearchError::Sdk(
                    "Everything64.dll was not found in the resource directory or in \
                     resources/everything/"
                        .to_owned(),
                )
            })?;

            log::debug!("loading the Everything SDK from {}", dll.display());
            *client = Some(Everything::load(dll).map_err(|error| {
                log::error!(
                    "failed to load the Everything SDK from {}: {error}",
                    dll.display()
                );
                error
            })?);
        }

        let started = std::time::Instant::now();
        let result = client
            .as_ref()
            .expect("the SDK is loaded right above")
            .search(folder, query, options, excluded);

        match &result {
            Ok(matches) => log::debug!(
                "Everything search returned {} match(es) in {:?}",
                matches.len(),
                started.elapsed()
            ),
            Err(error) => log::warn!("Everything search failed: {error}"),
        }

        result
    }
}

/// Builds a ready status: `running` and `indexing` are both usable.
fn ready(kind: EverythingStatusKind, db_loaded: bool) -> EverythingStatus {
    EverythingStatus {
        kind,
        usable: true,
        db_loaded,
        detail: None,
        elapsed_ms: 0.0,
        checked_at_ms: 0.0,
    }
}

/// Builds a not-yet-usable status with a short machine-readable reason.
fn not_ready(kind: EverythingStatusKind, detail: &str, db_loaded: bool) -> EverythingStatus {
    EverythingStatus {
        kind,
        usable: false,
        db_loaded,
        detail: Some(detail.to_owned()),
        elapsed_ms: 0.0,
        checked_at_ms: 0.0,
    }
}

/// Whether an `Everything.exe` process is visible to a process snapshot.
#[cfg(windows)]
fn client_process_running() -> bool {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
        TH32CS_SNAPPROCESS,
    };

    // SAFETY: the snapshot handle is closed before returning on every path.
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return false;
        };

        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };

        let mut found = false;
        if Process32FirstW(snapshot, &mut entry).is_ok() {
            loop {
                let name: Vec<u16> = entry
                    .szExeFile
                    .iter()
                    .take_while(|unit| **unit != 0)
                    .copied()
                    .collect();

                if String::from_utf16_lossy(&name).eq_ignore_ascii_case("everything.exe") {
                    found = true;
                    break;
                }

                if Process32NextW(snapshot, &mut entry).is_err() {
                    break;
                }
            }
        }

        let _ = CloseHandle(snapshot);
        found
    }
}

#[cfg(not(windows))]
fn client_process_running() -> bool {
    false
}

/// Whether the Everything taskbar-notification window exists.
///
/// The window is the IPC endpoint, and it survives minimising to the tray; a
/// missing window means the SDK call would have nothing to answer it.
#[cfg(windows)]
fn ipc_window_present() -> bool {
    use windows::core::PCWSTR;
    use windows::Win32::UI::WindowsAndMessaging::FindWindowW;

    let class = wide("EVERYTHING_TASKBAR_NOTIFICATION");

    // SAFETY: `class` is a NUL-terminated UTF-16 string that outlives the call.
    unsafe { FindWindowW(PCWSTR::from_raw(class.as_ptr()), PCWSTR::null()).is_ok() }
}

#[cfg(not(windows))]
fn ipc_window_present() -> bool {
    false
}

/// Resolves `Everything64.dll` from the bundle, falling back to the source tree.
///
/// Installed builds get the DLL from `bundle.resources`; `cargo test` and a
/// plain `cargo run` have no bundle, so the checkout's copy is used instead.
fn resolve_dll(app: &AppHandle) -> Option<PathBuf> {
    let bundled = app
        .path()
        .resolve("everything/Everything64.dll", BaseDirectory::Resource)
        .ok()
        .filter(|path| path.is_file());

    bundled.or_else(|| {
        let dev = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("everything")
            .join("Everything64.dll");
        dev.is_file().then_some(dev)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dll_path() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("everything")
            .join("Everything64.dll")
    }

    #[test]
    fn fuzzy_pattern_is_a_subsequence_wildcard() {
        assert_eq!(fuzzy_pattern("abc"), "*a*b*c*");
        assert_eq!(fuzzy_pattern("A b"), "*A*b*");
        // Everything syntax characters never reach the pattern.
        assert_eq!(fuzzy_pattern("a*b?c\"d"), "*a*b*c*d*");
        assert_eq!(fuzzy_pattern("   "), "");
    }

    #[test]
    fn folder_term_gets_a_trailing_separator_and_quotes_whitespace() {
        assert_eq!(
            folder_term(Path::new(r"C:\Games\Media")),
            r"C:\Games\Media\"
        );
        assert_eq!(
            folder_term(Path::new(r"C:\Program Files")),
            "\"C:\\Program Files\\\""
        );
        // Verbatim prefixes from `canonicalize` are not Everything syntax.
        assert_eq!(folder_term(Path::new(r"\\?\C:\Games")), r"C:\Games\");
        assert_eq!(
            folder_term(Path::new(r"\\?\UNC\server\share")),
            r"\\server\share\"
        );
    }

    #[test]
    fn folder_validation_rejects_relative_and_missing_paths() {
        assert!(matches!(
            canonical_folder(Path::new("relative")),
            Err(SearchError::Invalid(_))
        ));

        let missing = std::env::temp_dir().join(format!(
            "azulene-vanadium-everything-missing-{}",
            std::process::id()
        ));
        assert!(matches!(
            canonical_folder(&missing),
            Err(SearchError::NotFound(_))
        ));
    }

    #[test]
    fn matcher_honours_case_and_whole_word_options() {
        let plain = SearchOptions::default();
        assert!(compile_matcher("foo", plain).unwrap().is_match("FOO.txt"));

        let case = SearchOptions {
            match_case: true,
            ..Default::default()
        };
        assert!(!compile_matcher("foo", case).unwrap().is_match("FOO.txt"));

        let word = SearchOptions {
            match_whole_word: true,
            ..Default::default()
        };
        assert!(
            compile_matcher("foo", word)
                .unwrap()
                .is_match("foo bar.txt")
        );
        assert!(!compile_matcher("foo", word).unwrap().is_match("foobar.txt"));
        // Punctuation-edged queries are still delimited by the name's edges.
        assert!(compile_matcher(".env", word).unwrap().is_match(".env"));
        assert!(!compile_matcher(".env", word).unwrap().is_match("x.env"));
    }

    #[test]
    fn regex_queries_are_not_escaped() {
        let regex = SearchOptions {
            use_regex: true,
            ..Default::default()
        };
        assert!(
            compile_matcher(r"^\d+\.md$", regex)
                .unwrap()
                .is_match("12.md")
        );
        assert!(
            !compile_matcher(r"^\d+\.md$", regex)
                .unwrap()
                .is_match("12.md.bak")
        );

        // A literal query must not be treated as a pattern.
        assert!(
            compile_matcher(r"\d", SearchOptions::default())
                .unwrap()
                .is_match(r"\d.txt")
        );
    }

    #[test]
    fn bundled_dll_exposes_every_symbol_we_call() {
        let client = Everything::load(&dll_path()).expect("bundled Everything64.dll should load");
        drop(client);
    }

    /// Exercises the live path against the real SDK. Ignored by default because
    /// it only holds while the Everything client is closed: with a client
    /// running, the same query succeeds instead of failing with `IPC`.
    #[test]
    #[ignore = "requires the Everything client to be closed"]
    fn search_without_a_running_client_reports_not_running() {
        let client = Everything::load(&dll_path()).expect("bundled Everything64.dll should load");
        let folder = std::env::temp_dir();

        let error = client
            .search(
                &folder,
                "azulene",
                SearchOptions::default(),
                &SearchExclusions::default(),
            )
            .expect_err("no Everything client is running");
        assert!(
            matches!(error, SearchError::NotRunning),
            "unexpected error: {error}"
        );
    }
}
