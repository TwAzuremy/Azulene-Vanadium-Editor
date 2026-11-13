//! File search that walks the file system itself.
//!
//! The fallback for systems where Everything is missing, closed, or not
//! supported. It answers the same query with the same matching rules as the
//! Everything backend (see [`crate::utils::search`]), but it has no index and
//! reads every directory on demand, so large trees are noticeably slower —
//! which is why the Everything backend stays the default.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};

use tauri_plugin_log::log;

use crate::search_exclusions::SearchExclusions;
use crate::utils::gitignore::GitIgnore;
use crate::utils::search::{
    MAX_RESULTS, SearchError, SearchOptions, canonical_folder, compile_matcher, fuzzy_match,
    fuzzy_needle, strip_verbatim_prefix,
};

/// Searches `folder` and its subfolders for files matching `query`.
///
/// Returns at most [`MAX_RESULTS`] paths, in a deterministic order: directories
/// are visited breadth-first and the entries of each directory are sorted by
/// name, ignoring case. An empty vector means nothing matched.
///
/// Directories that cannot be read are skipped with a warning; only a failure to
/// read `folder` itself is an error.
///
/// The folder's `.gitignore`, when it has one, and the user's exclusion list
/// (see [`crate::search_exclusions`]) decide what is skipped as well (see
/// [`crate::utils::gitignore`]): an ignored directory is not walked at all.
pub fn search(
    folder: &Path,
    query: &str,
    options: SearchOptions,
    excluded: &SearchExclusions,
) -> Result<Vec<PathBuf>, SearchError> {
    let started = std::time::Instant::now();
    let folder = canonical_folder(folder)?;
    let query = query.trim();

    log::debug!(
        "native search: folder = {}, query = {query:?}, case = {}, whole word = {}, regex = {}",
        folder.display(),
        options.match_case,
        options.match_whole_word,
        options.use_regex
    );

    if query.is_empty() {
        log::debug!("native search skipped: the query is empty");
        return Ok(Vec::new());
    }

    // Same split as the Everything backend: whole-word and regex filter names in
    // Rust; fuzzy compares characters directly and needs no regex.
    let matcher = if options.use_regex || options.match_whole_word {
        Some(compile_matcher(query, options)?)
    } else {
        None
    };

    let needle = if matcher.is_some() {
        String::new()
    } else {
        fuzzy_needle(query)
    };
    // A query of pure search syntax has no characters left to match, and an
    // empty needle would otherwise match nothing anyway; stop before walking.
    if matcher.is_none() && needle.is_empty() {
        log::debug!("native search skipped: the query has no searchable characters");
        return Ok(Vec::new());
    }

    // The folder's own `.gitignore` says what its author does not consider
    // source. Loading it once here keeps the walk's inner loop free of I/O.
    let ignore = GitIgnore::load(&folder, excluded);

    let mut matches = Vec::new();
    let mut pending = VecDeque::from([folder.clone()]);
    let mut directories = 0usize;
    let mut entries_scanned = 0usize;
    let mut skipped = 0usize;

    while let Some(directory) = pending.pop_front() {
        directories += 1;

        let read = match std::fs::read_dir(&directory) {
            Ok(read) => read,
            Err(error) if directory.as_path() == folder.as_path() => {
                log::error!(
                    "native search: cannot read the search root {}: {error}",
                    directory.display()
                );
                return Err(SearchError::Io(format!("{}: {error}", directory.display())));
            }
            Err(error) => {
                log::warn!("cannot read {}: {error}", directory.display());
                continue;
            }
        };

        let mut entries = Vec::new();
        for entry in read {
            match entry {
                Ok(entry) => {
                    entries_scanned += 1;
                    entries.push(entry);
                }
                Err(error) => {
                    log::warn!("cannot read an entry of {}: {error}", directory.display())
                }
            }
        }

        // `read_dir` hands out the OS order; sorting makes the walk, and with it
        // the reported matches, reproducible.
        entries.sort_by_cached_key(|entry| entry.file_name().to_string_lossy().to_lowercase());

        for entry in entries {
            let path = entry.path();
            let file_type = match entry.file_type() {
                Ok(file_type) => file_type,
                Err(error) => {
                    log::warn!("cannot inspect {}: {error}", path.display());
                    continue;
                }
            };

            if file_type.is_dir() {
                // An ignored directory is never entered, so a single
                // `node_modules/` line hides everything inside it instead of
                // every file in it.
                if ignore.is_ignored(&path, true) {
                    skipped += 1;
                    continue;
                }

                // Following a link or junction can revisit a directory that is
                // already queued, or walk into another volume, so the walk stops
                // at reparse points.
                if is_reparse_point(&entry) {
                    skipped += 1;
                } else {
                    pending.push_back(path);
                }
                continue;
            }

            // Files only. A symlink reports neither `is_file` nor `is_dir`; it
            // counts when it resolves to a file, so fall back to the target.
            if !file_type.is_file() && !path.is_file() {
                skipped += 1;
                continue;
            }

            if ignore.is_ignored(&path, false) {
                skipped += 1;
                continue;
            }

            let name = entry.file_name().to_string_lossy().into_owned();
            let matched = match &matcher {
                Some(matcher) => matcher.is_match(&name),
                None => fuzzy_match(&name, &needle, options.match_case),
            };

            if matched {
                matches.push(strip_verbatim_prefix(&path));
                if matches.len() >= MAX_RESULTS {
                    log::debug!(
                        "native search reached the {MAX_RESULTS}-match cap after {directories} director(ies) and {entries_scanned} entr(ies) in {:?}",
                        started.elapsed()
                    );
                    return Ok(matches);
                }
            }
        }
    }

    log::debug!(
        "native search finished: {} match(es) from {directories} director(ies) and {entries_scanned} entr(ies) in {:?}; skipped {skipped} ignored item(s)",
        matches.len(),
        started.elapsed()
    );

    Ok(matches)
}

/// Whether `entry` is a reparse point (symlink, junction, mount point).
///
/// Their targets are not part of the folder tree being searched, and on Windows
/// a junction can point back at an ancestor, so the walk does not follow them.
fn is_reparse_point(entry: &std::fs::DirEntry) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;

        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;

        entry
            .metadata()
            .is_ok_and(|metadata| metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0)
    }

    #[cfg(not(windows))]
    {
        entry
            .file_type()
            .is_ok_and(|file_type| file_type.is_symlink())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "azulene-vanadium-native-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    fn write_file(path: &Path, contents: &str) {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).expect("create parent dir");
        }
        std::fs::write(path, contents).expect("write file");
    }

    fn names(matches: &[PathBuf]) -> Vec<String> {
        matches
            .iter()
            .map(|path| {
                path.file_name()
                    .expect("match has a file name")
                    .to_string_lossy()
                    .into_owned()
            })
            .collect()
    }

    fn search_fuzzy(dir: &Path, query: &str) -> Vec<PathBuf> {
        search(dir, query, SearchOptions::default()).expect("search")
    }

    /// [`super::search`] with the default exclusions, so the fixtures below stay
    /// focused on matching instead of repeating the folder list.
    fn search(
        folder: &Path,
        query: &str,
        options: SearchOptions,
    ) -> Result<Vec<PathBuf>, SearchError> {
        super::search(folder, query, options, &SearchExclusions::default())
    }

    #[test]
    fn finds_files_recursively_and_never_folders() {
        let dir = temp_dir("recursive");
        write_file(&dir.join("alpha.txt"), "");
        write_file(&dir.join("alphabet.md"), "");
        write_file(&dir.join("nested").join("gamma.txt"), "");
        std::fs::create_dir_all(dir.join("alpha-dir")).expect("create dir");

        let matches = search_fuzzy(&dir, "alpha");
        let mut found = names(&matches);
        found.sort();
        assert_eq!(found, ["alpha.txt", "alphabet.md"]);

        #[cfg(windows)]
        for path in &matches {
            assert!(!path.to_string_lossy().starts_with(r"\\?\"));
        }
    }

    #[test]
    fn ignores_case_by_default_and_honors_match_case() {
        let dir = temp_dir("case");
        write_file(&dir.join("Alpha.TXT"), "");

        assert_eq!(names(&search_fuzzy(&dir, "alpha")), ["Alpha.TXT"]);

        let options = SearchOptions {
            match_case: true,
            ..SearchOptions::default()
        };
        assert!(search(&dir, "alpha", options).expect("search").is_empty());
        assert_eq!(
            names(&search(&dir, "Alpha", options).expect("search")),
            ["Alpha.TXT"]
        );
    }

    #[test]
    fn whole_word_ignores_fuzzy_subsequences() {
        let dir = temp_dir("whole-word");
        write_file(&dir.join("foo.txt"), "");
        write_file(&dir.join("foobar.txt"), "");
        write_file(&dir.join(".env"), "");

        let options = SearchOptions {
            match_whole_word: true,
            ..SearchOptions::default()
        };
        assert_eq!(
            names(&search(&dir, "foo", options).expect("search")),
            ["foo.txt"]
        );
        assert_eq!(
            names(&search(&dir, ".env", options).expect("search")),
            [".env"]
        );
    }

    #[test]
    fn whole_word_ignores_case_unless_case_is_on() {
        let dir = temp_dir("whole-word-case");
        write_file(&dir.join("README.md"), "");

        let insensitive = SearchOptions {
            match_whole_word: true,
            ..SearchOptions::default()
        };
        assert_eq!(
            names(&search(&dir, "readme", insensitive).expect("search")),
            ["README.md"]
        );

        let sensitive = SearchOptions {
            match_whole_word: true,
            match_case: true,
            ..SearchOptions::default()
        };
        assert!(
            search(&dir, "readme", sensitive)
                .expect("search")
                .is_empty()
        );
        assert_eq!(
            names(&search(&dir, "README", sensitive).expect("search")),
            ["README.md"]
        );
    }

    #[test]
    fn regex_uses_rust_syntax() {
        let dir = temp_dir("regex");
        write_file(&dir.join("report-2024.md"), "");
        write_file(&dir.join("report-2025.md"), "");

        let options = SearchOptions {
            use_regex: true,
            ..SearchOptions::default()
        };
        assert_eq!(
            names(&search(&dir, r"^report-2024\.md$", options).expect("search")),
            ["report-2024.md"]
        );

        assert!(matches!(
            search(&dir, "(", options),
            Err(SearchError::Regex(_))
        ));

        // The other two switches do not shape a pattern: it is matched as
        // written, so `report` still matches the middle of a name and the
        // missing uppercase letter is not forgiven.
        let toggles = SearchOptions {
            use_regex: true,
            match_whole_word: true,
            match_case: false,
        };
        assert_eq!(
            names(&search(&dir, "report", toggles).expect("search")),
            ["report-2024.md", "report-2025.md"]
        );
        assert!(search(&dir, "REPORT", toggles).expect("search").is_empty());
    }

    #[test]
    fn fuzzy_needs_the_characters_in_order() {
        let dir = temp_dir("fuzzy-order");
        write_file(&dir.join("abc.txt"), "");
        write_file(&dir.join("acb.txt"), "");

        assert_eq!(names(&search_fuzzy(&dir, "abc")), ["abc.txt"]);
    }

    #[test]
    fn missing_or_relative_folders_are_rejected() {
        let dir = temp_dir("invalid");

        assert!(matches!(
            search(&dir.join("missing"), "x", SearchOptions::default()),
            Err(SearchError::NotFound(_))
        ));
        assert!(matches!(
            search(Path::new("relative"), "x", SearchOptions::default()),
            Err(SearchError::Invalid(_))
        ));
    }

    #[test]
    fn empty_queries_match_nothing() {
        let dir = temp_dir("empty");
        write_file(&dir.join("a.txt"), "");

        assert!(search_fuzzy(&dir, "   ").is_empty());
    }

    #[test]
    fn stops_at_the_result_cap() {
        let dir = temp_dir("cap");
        for index in 0..(MAX_RESULTS + 8) {
            write_file(&dir.join(format!("file-{index:04}.txt")), "");
        }

        assert_eq!(search_fuzzy(&dir, "file").len(), MAX_RESULTS);
    }

    #[test]
    fn skips_what_the_ignore_file_excludes() {
        let dir = temp_dir("gitignore");
        // `generated` is not on the default exclusion list, so only the ignore
        // file can hide it.
        write_file(&dir.join(".gitignore"), "generated/\n*.log\n");
        write_file(&dir.join("main.rs"), "");
        write_file(&dir.join("debug.log"), "");
        write_file(&dir.join("generated").join("dep").join("index.js"), "");

        // `.` matches every name, so the result is everything not ignored; the
        // ignored directory is pruned, not walked file by file.
        let options = SearchOptions {
            use_regex: true,
            ..SearchOptions::default()
        };
        let mut found = names(&search(&dir, ".", options).expect("search"));
        found.sort();
        assert_eq!(found, [".gitignore", "main.rs"]);
    }

    #[test]
    fn skips_folders_on_the_exclusion_list() {
        // No ignore file at all: `.git`, `target` and `dist` come from the
        // default exclusion list and are still skipped.
        let dir = temp_dir("exclusions");
        write_file(&dir.join("main.rs"), "");
        write_file(&dir.join(".git").join("HEAD"), "ref: refs/heads/main\n");
        write_file(&dir.join("target").join("debug").join("app.exe"), "");
        write_file(&dir.join("dist").join("index.js"), "");

        let options = SearchOptions {
            use_regex: true,
            ..SearchOptions::default()
        };
        let mut found = names(&search(&dir, ".", options).expect("search"));
        found.sort();
        assert_eq!(found, ["main.rs"]);
    }
}
