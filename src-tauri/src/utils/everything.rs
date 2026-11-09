//! File search backed by the Everything SDK (`Everything64.dll`).
//!
//! The SDK ships as a DLL without an import library, so it is loaded at runtime
//! (see `Everything::load`) and forwards queries to the *running* Everything
//! client over IPC. Everything answers from its index, so searching a folder
//! costs one query; when the client is not running the SDK reports
//! `EVERYTHING_ERROR_IPC` and the search fails with [`EverythingError::NotRunning`].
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

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use libloading::Library;
use regex::Regex;
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager};
use tauri_plugin_log::log;

use crate::error::AppError;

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

/// Upper bound for the matches one search reports.
///
/// The file list is virtualized, so a broad query could otherwise hand the
/// frontend thousands of rows it will never scroll to; the search stops once
/// this many files matched.
pub const MAX_RESULTS: usize = 512;

/// Upper bound for SDK-owned strings. NTFS allows 255-character names and paths
/// up to 32k, so this covers anything the SDK can legitimately return.
const STRING_BUFFER_LEN: usize = 32_768;

/// Options for [`EverythingState::search`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SearchOptions {
    /// Match the query's casing exactly; `false` (the default) ignores case.
    pub match_case: bool,
    /// Match the query as a whole word instead of as a fuzzy subsequence.
    pub match_whole_word: bool,
    /// Treat the query as a regular expression.
    pub use_regex: bool,
}

/// Errors produced by the Everything integration.
///
/// Converted to [`AppError`] at the command boundary so IPC clients only ever
/// see the application's error shape.
#[derive(Debug, thiserror::Error)]
pub enum EverythingError {
    /// The request itself is malformed (relative or non-directory folder).
    #[error("{0}")]
    Invalid(String),
    /// The requested folder does not exist.
    #[error("{0}")]
    NotFound(String),
    /// The folder could not be inspected.
    #[error("{0}")]
    Io(String),
    /// The regular expression did not compile.
    #[error("{0}")]
    Regex(String),
    /// The SDK could reach no Everything client (not running, or its window
    /// class/IPC endpoint is unavailable).
    #[error("Everything is not running; start Everything and try again")]
    NotRunning,
    /// Loading the DLL or calling into it failed.
    #[error("{0}")]
    Sdk(String),
}

impl From<EverythingError> for AppError {
    fn from(error: EverythingError) -> Self {
        match error {
            EverythingError::Invalid(message) | EverythingError::Regex(message) => {
                AppError::Validation(message)
            }
            EverythingError::NotFound(message) => AppError::NotFound(message),
            EverythingError::Io(message) => AppError::Io(message),
            // Everything being closed is an environment problem, not a bad
            // request: the frontend can retry after the client starts.
            EverythingError::NotRunning | EverythingError::Sdk(_) => {
                AppError::Internal(error.to_string())
            }
        }
    }
}

type SetString = unsafe extern "system" fn(*const u16);
type SetBool = unsafe extern "system" fn(i32);
type SetU32 = unsafe extern "system" fn(u32);
type Query = unsafe extern "system" fn(i32) -> i32;
type GetU32 = unsafe extern "system" fn() -> u32;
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
}

impl Everything {
    /// Loads the SDK from `path`.
    fn load(path: &Path) -> Result<Self, EverythingError> {
        // SAFETY: `path` points at the Everything SDK DLL bundled with the app;
        // `_library` keeps it loaded, and every symbol below is fetched with the
        // signature documented in the SDK header.
        unsafe {
            let library = Library::new(path).map_err(|error| {
                EverythingError::Sdk(format!("cannot load {}: {error}", path.display()))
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
                _library: library,
            })
        }
    }

    /// Searches `folder` recursively for files matching `query`.
    ///
    /// Returns up to [`MAX_RESULTS`] matches, in Everything's name order; an
    /// empty vector means nothing matched.
    fn search(
        &self,
        folder: &Path,
        query: &str,
        options: SearchOptions,
    ) -> Result<Vec<PathBuf>, EverythingError> {
        let folder = canonical_folder(folder)?;
        let query = query.trim();
        if query.is_empty() {
            return Ok(Vec::new());
        }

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
                return Err(query_error(unsafe { (self.get_last_error)() }));
            }

            let count = unsafe { (self.get_num_results)() };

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
    fn full_path(&self, index: u32, buffer: &mut [u16]) -> Result<PathBuf, EverythingError> {
        let written = unsafe {
            (self.get_result_full_path_name)(index, buffer.as_mut_ptr(), buffer.len() as u32)
        };
        if written == 0 {
            return Err(EverythingError::Sdk(format!(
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
unsafe fn load_symbol<T: Copy>(library: &Library, name: &[u8]) -> Result<T, EverythingError> {
    // SAFETY: the caller guarantees `T` matches the named export; `library` is
    // alive for at least as long as the returned pointer is used.
    let symbol = unsafe { library.get::<T>(name) }.map_err(|error| {
        EverythingError::Sdk(format!(
            "Everything64.dll does not export {}: {error}",
            String::from_utf8_lossy(&name[..name.len() - 1])
        ))
    })?;
    Ok(*symbol)
}

/// Converts an `Everything_GetLastError` code into a search error.
fn query_error(code: u32) -> EverythingError {
    if code == ERROR_IPC {
        EverythingError::NotRunning
    } else {
        EverythingError::Sdk(format!("Everything query failed (error code {code})"))
    }
}

/// Canonicalizes `folder` to its on-disk casing.
///
/// Two reasons: `match_case` must not reject a folder term the caller spelled
/// with different casing than the file system stores, and canonical paths have
/// no `.`/`..` segments for Everything's path matcher to trip over.
fn canonical_folder(folder: &Path) -> Result<PathBuf, EverythingError> {
    if !folder.is_absolute() {
        return Err(EverythingError::Invalid(format!(
            "path must be absolute: {}",
            folder.display()
        )));
    }

    let canonical = std::fs::canonicalize(folder).map_err(|error| match error.kind() {
        std::io::ErrorKind::NotFound => EverythingError::NotFound(folder.display().to_string()),
        _ => EverythingError::Io(format!("{}: {error}", folder.display())),
    })?;

    if !canonical.is_dir() {
        return Err(EverythingError::Invalid(format!(
            "not a directory: {}",
            folder.display()
        )));
    }

    Ok(canonical)
}

/// Formats a folder path as an Everything path term.
///
/// A trailing separator makes Everything match the folder *and its descendants*;
/// without it `C:\Media` would also match `C:\Media2`. Paths containing
/// whitespace are quoted so Everything keeps them as one term.
fn folder_term(folder: &Path) -> String {
    let canonical = folder.to_string_lossy().into_owned();

    // `canonicalize` returns verbatim `\\?\` paths; Everything parses the plain
    // form, so strip the prefix and re-expand the UNC variant.
    let mut path = if let Some(unc) = canonical.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}")
    } else if let Some(plain) = canonical.strip_prefix(r"\\?\") {
        plain.to_owned()
    } else {
        canonical
    };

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
/// Characters that could act as Everything syntax (whitespace, quotes, `:`,
/// wildcards, ...) are dropped: they cannot appear literally in the query's
/// intended subsequence, and passing them through would change its meaning.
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

/// Whether `ch` can be embedded in a wildcard term without escaping.
fn is_plain_char(ch: char) -> bool {
    ch.is_alphanumeric() || matches!(ch, '_' | '-' | '.')
}

/// Compiles the Rust-side matcher used for whole-word and regex searches.
///
/// Non-regex queries are escaped first, so a literal query such as `report(1)`
/// is matched literally instead of as a group.
///
/// `match_whole_word` requires the match to be delimited by non-word characters
/// (or the ends of the name). `\b` cannot express that for queries that start or
/// end with punctuation — `\b` before `.env` needs a word character *before* the
/// dot — so the pattern consumes the delimiters instead.
fn compile_matcher(query: &str, options: SearchOptions) -> Result<Regex, EverythingError> {
    let pattern = if options.use_regex {
        query.to_owned()
    } else {
        regex::escape(query)
    };

    let pattern = if options.match_whole_word {
        format!(r"(?:^|\W)(?:{pattern})(?:\W|$)")
    } else {
        pattern
    };

    regex::RegexBuilder::new(&pattern)
        .case_insensitive(!options.match_case)
        .build()
        .map_err(|error| EverythingError::Regex(format!("invalid regular expression: {error}")))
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
}

impl EverythingState {
    /// Resolves the SDK DLL once, preferring the bundled resource copy.
    pub fn new(app: &AppHandle) -> Self {
        Self {
            dll: resolve_dll(app),
            client: Mutex::new(None),
        }
    }

    /// Searches `folder` recursively and returns the matching files.
    ///
    /// `Ok(Vec::new())` means "nothing matched"; an invalid folder is an error.
    pub fn search(
        &self,
        folder: &Path,
        query: &str,
        options: SearchOptions,
    ) -> Result<Vec<PathBuf>, EverythingError> {
        let mut client = self
            .client
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        if client.is_none() {
            let dll = self.dll.as_deref().ok_or_else(|| {
                EverythingError::Sdk(
                    "Everything64.dll was not found in the resource directory or in \
                     resources/everything/"
                        .to_owned(),
                )
            })?;
            *client = Some(Everything::load(dll)?);
        }

        client
            .as_ref()
            .expect("the SDK is loaded right above")
            .search(folder, query, options)
    }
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
            Err(EverythingError::Invalid(_))
        ));

        let missing = std::env::temp_dir().join(format!(
            "azulene-vanadium-everything-missing-{}",
            std::process::id()
        ));
        assert!(matches!(
            canonical_folder(&missing),
            Err(EverythingError::NotFound(_))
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
            .search(&folder, "azulene", SearchOptions::default())
            .expect_err("no Everything client is running");
        assert!(
            matches!(error, EverythingError::NotRunning),
            "unexpected error: {error}"
        );
    }
}
