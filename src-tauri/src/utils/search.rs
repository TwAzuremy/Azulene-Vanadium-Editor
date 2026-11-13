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
use tauri_plugin_log::log;

use crate::error::AppError;

/// Upper bound for the matches one search reports.
///
/// The file list is virtualized, so a broad query could otherwise hand the
/// frontend thousands of rows it will never scroll to; a search stops once this
/// many files matched.
pub const MAX_RESULTS: usize = 512;

/// Options for a file search.
///
/// `match_case` and `match_whole_word` describe a literal query: they decide how
/// the typed text is matched. A regular expression spells out its own casing and
/// boundaries, so both are ignored when `use_regex` is set.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SearchOptions {
    /// Match the query's casing exactly; `false` (the default) ignores case.
    /// Ignored by a regular expression, which opts into casing with `(?i)`.
    pub match_case: bool,
    /// Match the query as a whole word instead of as a fuzzy subsequence.
    /// Ignored by a regular expression, which delimits with `\b` itself.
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
        log::debug!(
            "search folder rejected: the path is not absolute: {}",
            folder.display()
        );
        return Err(SearchError::Invalid(format!(
            "path must be absolute: {}",
            folder.display()
        )));
    }

    let canonical = std::fs::canonicalize(folder).map_err(|error| match error.kind() {
        std::io::ErrorKind::NotFound => {
            log::debug!("search folder not found: {}", folder.display());
            SearchError::NotFound(folder.display().to_string())
        }
        _ => {
            log::error!(
                "failed to canonicalize the search folder {}: {error}",
                folder.display()
            );
            SearchError::Io(format!("{}: {error}", folder.display()))
        }
    })?;

    if !canonical.is_dir() {
        log::debug!("search folder is not a directory: {}", folder.display());
        return Err(SearchError::Invalid(format!(
            "not a directory: {}",
            folder.display()
        )));
    }

    log::debug!("search folder resolved to {}", canonical.display());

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
/// A regular expression is compiled exactly as the user wrote it: the case and
/// whole-word switches describe a literal query, so neither is applied to a
/// pattern that spells out its own casing (`(?i)`) and boundaries (`\b`).
///
/// A literal query is escaped first, so `report(1)` is matched literally instead
/// of as a group. The case switch then decides whether the match ignores case —
/// a whole-word match is still a literal match, so it follows the switch too.
/// `match_whole_word` requires the match to be delimited by non-word characters
/// (or the ends of the name). `\b` cannot express that for queries that start or
/// end with punctuation — `\b` before `.env` needs a word character *before* the
/// dot — so the pattern consumes the delimiters instead.
pub(crate) fn compile_matcher(query: &str, options: SearchOptions) -> Result<Regex, SearchError> {
    let invalid =
        |error: regex::Error| SearchError::Regex(format!("invalid regular expression: {error}"));

    if options.use_regex {
        log::debug!("compiling a regex matcher for {query:?}");
        return Regex::new(query).map_err(invalid);
    }

    log::debug!(
        "compiling a literal matcher for {query:?} (case = {}, whole word = {})",
        options.match_case,
        options.match_whole_word
    );

    let body = regex::escape(query);
    let pattern = if options.match_whole_word {
        format!(r"(?:^|\W)(?:{body})(?:\W|$)")
    } else {
        body
    };

    regex::RegexBuilder::new(&pattern)
        .case_insensitive(!options.match_case)
        .build()
        .map_err(invalid)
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
    fn whole_word_follows_the_case_toggle() {
        let insensitive = SearchOptions {
            match_whole_word: true,
            ..SearchOptions::default()
        };
        assert!(
            compile_matcher("readme", insensitive)
                .unwrap()
                .is_match("README.md")
        );
        assert!(
            compile_matcher("README", insensitive)
                .unwrap()
                .is_match("readme.md")
        );

        let sensitive = SearchOptions {
            match_whole_word: true,
            match_case: true,
            ..SearchOptions::default()
        };
        assert!(
            !compile_matcher("readme", sensitive)
                .unwrap()
                .is_match("README.md")
        );
        assert!(
            compile_matcher("README", sensitive)
                .unwrap()
                .is_match("README.md")
        );
    }

    #[test]
    fn regex_queries_ignore_the_case_and_whole_word_toggles() {
        let options = SearchOptions {
            use_regex: true,
            match_case: false,
            match_whole_word: true,
        };

        // The toggles do not make a pattern case-insensitive...
        assert!(!compile_matcher("foo", options).unwrap().is_match("FOO.txt"));
        // ...and do not delimit it as a whole word either.
        assert!(
            compile_matcher("foo", options)
                .unwrap()
                .is_match("foobar.txt")
        );
        // The pattern decides for itself; inline flags still apply.
        assert!(
            compile_matcher("(?i)foo", options)
                .unwrap()
                .is_match("FOO.txt")
        );
    }

    #[test]
    fn fuzzy_match_keeps_unicode_names() {
        let needle = fuzzy_needle("报告");

        assert!(fuzzy_match("年度报告.docx", &needle, false));
        assert!(!fuzzy_match("报告书.docx", &fuzzy_needle("告报"), false));
    }
}
