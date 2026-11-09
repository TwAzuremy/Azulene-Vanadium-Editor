//! Everything-backed file search, exposed to the frontend.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::State;
use tauri_plugin_log::log;

use crate::error::AppError;
use crate::utils::everything::{EverythingState, SearchOptions};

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
    /// Match the query's casing exactly; `false` (the default) ignores case.
    #[serde(default)]
    pub match_case: bool,
    /// Match the query as a whole word instead of as a fuzzy subsequence.
    #[serde(default)]
    pub match_whole_word: bool,
    /// Treat the query as a regular expression (matched against file names).
    #[serde(default)]
    pub use_regex: bool,
}

/// One file returned by a search.
///
/// Carries the name next to the path: the list renders the name, and deriving
/// it in the frontend would cost one IPC round trip per match.
#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct SearchMatch {
    /// Absolute path of the file.
    pub path: String,
    /// File name without its parent path.
    pub name: String,
}

/// Searches `request.folder` recursively for files matching the query.
///
/// Matching defaults to Everything's fuzzy mode: every character of the query
/// must appear in the file name, in order, ignoring case.
///
/// Returns at most `MAX_RESULTS` (512) matches in Everything's name order, or
/// an empty list when nothing matched. Kept `async` so Tauri runs it off the
/// main thread: enumerating a large folder for a whole-word or regex search can
/// take longer than a single query.
#[tauri::command]
#[specta::specta]
pub async fn search_files(
    state: State<'_, EverythingState>,
    request: SearchRequest,
) -> Result<Vec<SearchMatch>, AppError> {
    log::debug!(
        "search_files: query = {:?}, folder = {}, case = {}, whole_word = {}, regex = {}",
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

    let found = state.search(Path::new(&request.folder), &request.query, options)?;
    Ok(found.into_iter().map(to_match).collect())
}

/// Converts a matched path into the shape sent over IPC.
fn to_match(path: PathBuf) -> SearchMatch {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();

    SearchMatch {
        path: path.to_string_lossy().into_owned(),
        name,
    }
}
