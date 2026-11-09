//! Shared vocabulary of the file search backends.
//!
//! `everything` and `native_search` answer the same query with the same
//! matching rules. The options, the error type and the matchers live here so
//! the two backends cannot drift apart: a search that finds a file with one
//! backend finds it with the other.
//!
//! Both backends also drop the paths the searched folder's `.gitignore`
//! excludes and the folders on the user's exclusion list (see
//! [`crate::utils::gitignore`] and [`crate::search_exclusions`]), so they agree
//! on what does not belong to the workspace either.

use std::path::{Path, PathBuf};

use regex::Regex;

use crate::error::AppError;

/// Upper bound for the matches one search reports.
///
/// The file list is virtualized, so a broad query could otherwise hand the
/// frontend thousands of rows it will never scroll to; a search stops once this
/// many files matched.
pub const MAX_RESULTS: usize = 512;

/// Options for a file search.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SearchOptions {
    /// Match the query's casing exactly; `false` (the default) ignores case.
    pub match_case: bool,
    /// Match the query as a whole word instead of as a fuzzy subsequence.
    pub match_whole_word: bool,
    /// Treat the query as a regular expression.
    pub use_regex: bool,
}

/// Errors produced by a search backend.
///
/// Converted to [`AppError`] at the command boundary so IPC clients only ever
/// see the application's error shape.
#[derive(Debug, thiserror::Error)]
pub enum SearchError {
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
    /// No Everything client is reachable; only the Everything backend produces
    /// this error.
    #[error("Everything is not running; start Everything and try again")]
    NotRunning,
    /// Loading the Everything SDK or calling into it failed.
    #[error("{0}")]
    Sdk(String),
}

impl From<SearchError> for AppError {
    fn from(error: SearchError) -> Self {
        match error {
            SearchError::Invalid(message) | SearchError::Regex(message) => {
                AppError::Validation(message)
            }
            SearchError::NotFound(message) => AppError::NotFound(message),
            SearchError::Io(message) => AppError::Io(message),
            // Everything being closed is an environment problem, not a bad
            // request: the frontend can retry with the native backend (or after
            // the client starts).
            SearchError::NotRunning | SearchError::Sdk(_) => AppError::Internal(error.to_string()),
        }
    }
}

/// Canonicalizes `folder` to its on-disk casing.
///
/// Two reasons: `match_case` must not reject a folder term the caller spelled
/// with different casing than the file system stores, and canonical paths have
/// no `.`/`..` segments for the search to trip over.
pub(crate) fn canonical_folder(folder: &Path) -> Result<PathBuf, SearchError> {
    if !folder.is_absolute() {
        return Err(SearchError::Invalid(format!(
            "path must be absolute: {}",
            folder.display()
        )));
    }

    let canonical = std::fs::canonicalize(folder).map_err(|error| match error.kind() {
        std::io::ErrorKind::NotFound => SearchError::NotFound(folder.display().to_string()),
        _ => SearchError::Io(format!("{}: {error}", folder.display())),
    })?;

    if !canonical.is_dir() {
        return Err(SearchError::Invalid(format!(
            "not a directory: {}",
            folder.display()
        )));
    }

    Ok(canonical)
}

/// Strips the verbatim `\\?\` prefix `canonicalize` produces on Windows.
///
/// The prefix means "no path parsing", but paths returned over IPC are used by
/// the frontend and by APIs that expect the plain form; the `UNC` variant is
/// expanded back to `\\server\share`.
pub(crate) fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();

    if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{unc}"))
    } else if let Some(plain) = text.strip_prefix(r"\\?\") {
        PathBuf::from(plain)
    } else {
        path.to_path_buf()
    }
}

/// Whether `ch` can be embedded in a fuzzy needle or wildcard term.
pub(crate) fn is_plain_char(ch: char) -> bool {
    ch.is_alphanumeric() || matches!(ch, '_' | '-' | '.')
}

/// The characters of `query` that take part in fuzzy matching.
///
/// Characters that could act as search syntax (whitespace, quotes, `:`,
/// wildcards, ...) are dropped: they cannot appear literally in the query's
/// intended subsequence, and keeping them would change its meaning.
pub(crate) fn fuzzy_needle(query: &str) -> String {
    query.chars().filter(|ch| is_plain_char(*ch)).collect()
}

/// Whether `name` contains the characters of `needle` in order.
///
/// The fuzzy default: `abc` matches `a-b-c.txt`, `ABC.md` and `xaybzc`, but not
/// `acb.txt`.
pub(crate) fn fuzzy_match(name: &str, needle: &str, case_sensitive: bool) -> bool {
    if needle.is_empty() {
        return false;
    }

    let mut name = name.chars();
    needle.chars().all(|needle| {
        name.by_ref()
            .any(|name| chars_equal(name, needle, case_sensitive))
    })
}

/// Compares two characters under the requested case rule.
fn chars_equal(a: char, b: char, case_sensitive: bool) -> bool {
    if case_sensitive {
        a == b
    } else {
        a.to_lowercase().eq(b.to_lowercase())
    }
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
pub(crate) fn compile_matcher(query: &str, options: SearchOptions) -> Result<Regex, SearchError> {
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
        .map_err(|error| SearchError::Regex(format!("invalid regular expression: {error}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fuzzy_needle_drops_search_syntax() {
        assert_eq!(fuzzy_needle("abc"), "abc");
        assert_eq!(fuzzy_needle("A b"), "Ab");
        assert_eq!(fuzzy_needle("a*b?c\"d"), "abcd");
        assert_eq!(fuzzy_needle("   "), "");
    }

    #[test]
    fn fuzzy_match_requires_the_characters_in_order() {
        let needle = fuzzy_needle("abc");

        assert!(fuzzy_match("a-b-c.txt", &needle, false));
        assert!(fuzzy_match("ABC.md", &needle, false));
        assert!(!fuzzy_match("ABC.md", &needle, true));
        assert!(!fuzzy_match("acb.txt", &needle, false));
        // An empty needle matches nothing, not everything.
        assert!(!fuzzy_match("abc.txt", "", false));
    }

    #[test]
    fn fuzzy_match_keeps_unicode_names() {
        let needle = fuzzy_needle("报告");

        assert!(fuzzy_match("年度报告.docx", &needle, false));
        assert!(!fuzzy_match("报告书.docx", &fuzzy_needle("告报"), false));
    }
}
