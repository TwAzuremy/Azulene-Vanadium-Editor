//! File search exposed to the frontend, backed by Everything or a native walk.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_log::log;

use crate::error::AppError;
use crate::search_exclusions::SearchExclusions;
use crate::utils::everything::{EverythingState, EverythingStatus};
use crate::utils::hidden;
use crate::utils::layered_fs::FsState;
use crate::utils::native_search;
use crate::utils::search::SearchOptions;

/// Which backend answers a search.
///
/// `Everything` asks the Everything service through its SDK; `Native` walks the
/// folder with the file system APIs. The native backend exists for systems where
/// Everything is missing, closed, or unsupported — it is slower, so Everything
/// stays the default.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SearchBackend {
    #[default]
    Everything,
    Native,
}

/// Arguments for [`search_files`].
///
/// One struct instead of four positional arguments: `tauri-specta` renames
/// struct fields according to serde while command arguments keep their Rust
/// names, so a struct is the only shape whose TypeScript names follow
/// `rename_all`.
#[derive(Debug, Clone, Default, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SearchRequest {
    /// Absolute path of the folder to search, recursively.
    pub folder: String,
    /// Text to search for.
    pub query: String,
    /// Which backend answers the search; `everything` when omitted.
    #[serde(default)]
    pub backend: SearchBackend,
    /// Match the query's casing exactly; `false` (the default) ignores case.
    /// Ignored by a regular expression, which opts into casing with `(?i)`.
    #[serde(default)]
    pub match_case: bool,
    /// Match the query as a whole word instead of as a fuzzy subsequence.
    /// Ignored by a regular expression, which delimits with `\b` itself.
    #[serde(default)]
    pub match_whole_word: bool,
    /// Treat the query as a regular expression (matched against file names).
    #[serde(default)]
    pub use_regex: bool,
}

/// One file returned by a search.
///
/// Carries the name next to the path: the list renders the name, and deriving
/// it in the frontend would cost one IPC round trip per match. The hidden flag
/// travels along for the same reason — the list dims a hidden file and the
/// frontend cannot read the attribute from a path.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    /// Absolute path of the file.
    pub path: String,
    /// File name without its parent path.
    pub name: String,
    /// Whether the platform hides the file (see [`crate::utils::hidden`]).
    pub is_hidden: bool,
}

/// Reports whether the Everything client is available for searches.
///
/// Unlike a search, this never scans the index: it checks the client process,
/// its IPC window and the SDK's own status, reusing a 2 s cache. `force` skips
/// the cache so the settings page can offer an explicit refresh.
///
/// Kept `async` for the same reason as [`search_files`]: the probe waits on the
/// SDK mutex a running search holds, so it must not block the main thread.
#[tauri::command]
#[specta::specta]
pub async fn everything_status(
    state: tauri::State<'_, EverythingState>,
    force: bool,
) -> Result<EverythingStatus, AppError> {
    Ok(state.status(force))
}

/// Searches `request.folder` recursively for files matching the query.
///
/// Matching defaults to fuzzy mode: every character of the query must appear in
/// the file name, in order, ignoring case. `match_whole_word` requires the query
/// as one delimited word instead; either way `match_case` decides whether casing
/// matters.
///
/// `use_regex` replaces all of that: the query is compiled as written and the
/// two switches are ignored, because a pattern already states its own casing
/// (`(?i)`) and boundaries (`\b`).
///
/// `request.backend` selects the search service: Everything (default) or the
/// native fallback, which needs no running client.
///
/// Folder names on the user's exclusion list (see [`SearchExclusions`]) are
/// skipped by both backends. The list is re-read here, once per search, so a
/// hand-edited file applies to the next search instead of the next launch.
///
/// Returns at most `MAX_RESULTS` (512) matches, or an empty list when nothing
/// matched. Kept `async` so Tauri runs it off the main thread: enumerating a
/// large folder for a whole-word or regex search can take longer than a single
/// query.
#[tauri::command]
#[specta::specta]
pub async fn search_files(
    app: AppHandle,
    request: SearchRequest,
) -> Result<Vec<SearchMatch>, AppError> {
    tauri::async_runtime::spawn_blocking(move || search_files_blocking(app, request))
        .await
        .map_err(|error| AppError::Internal(format!("the search task failed: {error}")))?
}

/// The blocking half of [`search_files`].
fn search_files_blocking(
    app: AppHandle,
    request: SearchRequest,
) -> Result<Vec<SearchMatch>, AppError> {
    let started = std::time::Instant::now();

    log::debug!(
        "search_files: backend = {:?}, query = {:?}, folder = {}, case = {}, whole_word = {}, regex = {}",
        request.backend,
        request.query,
        request.folder,
        request.match_case,
        request.match_whole_word,
        request.use_regex
    );

    let options = SearchOptions {
        match_case: request.match_case,
        match_whole_word: request.match_whole_word,
        use_regex: request.use_regex,
    };

    let folder = Path::new(&request.folder);
    let state = app.state::<EverythingState>();
    let fs = app.state::<FsState>();
    let excluded = SearchExclusions::load(&fs.0);
    let found = match request.backend {
        SearchBackend::Everything => state.search(folder, &request.query, options, &excluded),
        SearchBackend::Native => native_search::search(folder, &request.query, options, &excluded),
    }
    .map_err(|error| {
        log::error!(
            "search_files: the {:?} backend failed for {:?}: {error}",
            request.backend,
            request.folder
        );
        AppError::from(error)
    })?;

    let matches: Vec<SearchMatch> = found.into_iter().map(to_match).collect();
    log::debug!(
        "search_files: {} match(es) from the {:?} backend in {:?}",
        matches.len(),
        request.backend,
        started.elapsed()
    );

    Ok(matches)
}

/// Converts a matched path into the shape sent over IPC.
fn to_match(path: PathBuf) -> SearchMatch {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();

    SearchMatch {
        is_hidden: hidden::is_hidden(&path),
        path: path.to_string_lossy().into_owned(),
        name,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backend_defaults_to_everything() {
        let request: SearchRequest =
            serde_json::from_str(r#"{"folder":"C:\\tmp","query":"abc"}"#).expect("parse request");

        assert_eq!(request.backend, SearchBackend::Everything);
        assert!(!request.match_case);
        assert!(!request.match_whole_word);
        assert!(!request.use_regex);
    }

    #[test]
    fn backend_accepts_the_bindings_variant_names() {
        let request: SearchRequest = serde_json::from_str(
            r#"{"folder":"C:\\tmp","query":"abc","backend":"native","matchCase":true}"#,
        )
        .expect("parse request");

        assert_eq!(request.backend, SearchBackend::Native);
        assert!(request.match_case);
    }
}
