//! The user-editable list of folders the file search never descends into.
//!
//! The list lives in [`EXCLUSIONS_REL`], beside `config.json` in the user layer
//! (`$APPDATA`), and is seeded with [`SearchExclusions::default`] the first time
//! it is needed, so the user can add or remove names in any text editor. It is
//! re-read on every search instead of once at startup, so an edit applies to the
//! next search rather than the next launch.
//!
//! The file is a JSON object with one array; both keys and names are optional:
//!
//! ```json
//! { "directories": [".git", "node_modules", "target"] }
//! ```
//!
//! Names are plain directory names, not globs. A folder is skipped when one of
//! its path components matches an entry without regard to case, which keeps
//! Everything's indexed spelling and the native walk in agreement on Windows.
//! A trailing separator is stripped, so `target/` reads as `target`, and an
//! empty array turns the filter off. Only directories are matched, so a file
//! that happens to be called `target` is still a result.

use std::path::Component;

use serde::{Deserialize, Serialize};
use tauri_plugin_log::log;

use crate::error::FsError;
use crate::utils::layered_fs::LayeredFs;

/// Relative path of the exclusions file, beside `config.json`.
pub const EXCLUSIONS_REL: &str = "search-exclusions.json";

/// Folder names excluded from search, loaded from [`EXCLUSIONS_REL`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct SearchExclusions {
    /// Directory names skipped wherever they appear below the searched folder.
    pub directories: Vec<String>,
}

impl Default for SearchExclusions {
    /// What every kind of workspace generates: version control metadata,
    /// dependency trees and their caches, build output, bytecode, and scratch
    /// directories. None of it is a place to read or edit source, and searching
    /// it would bury the files that are.
    ///
    /// The list stays short enough to be scanned: it holds the names that are
    /// almost always generated, not every tool's cache directory. Names that
    /// may also hold hand-written files, such as `bin`, `obj` and `logs`, are
    /// deliberately absent.
    fn default() -> Self {
        Self {
            directories: [
                // Version control metadata.
                ".git",
                ".hg",
                ".svn",
                ".bzr",
                // Dependencies, and the caches of the package managers.
                "node_modules",
                ".pnpm-store",
                ".yarn",
                "vendor",
                // Build output.
                "dist",
                "build",
                "out",
                ".next",
                ".nuxt",
                ".turbo",
                ".cache",
                "coverage",
                ".nyc_output",
                "storybook-static",
                "target",
                // Python bytecode, virtualenvs and test caches.
                "__pycache__",
                ".venv",
                "venv",
                ".tox",
                ".pytest_cache",
                // JVM and IDE metadata.
                ".gradle",
                ".idea",
                // Scratch directories.
                "tmp",
                "temp",
            ]
            .map(str::to_owned)
            .to_vec(),
        }
    }
}

impl SearchExclusions {
    /// Loads the list, seeding or repairing [`EXCLUSIONS_REL`] in the user layer.
    ///
    /// Seeding writes the defaults to the user layer the first time, so the file
    /// exists for the user to edit. A malformed file is backed up to
    /// `search-exclusions.json.bak` and replaced by the defaults, mirroring what
    /// [`crate::config`] does for a corrupt `config.json`: the search keeps
    /// working, and the edited file is not lost.
    ///
    /// # Why this never fails
    /// A search must work even when the file is missing, unreadable or broken,
    /// so every error is logged and answered with the defaults.
    pub fn load(fs: &LayeredFs) -> Self {
        match fs.read_json::<Self>(EXCLUSIONS_REL) {
            Ok(list) => {
                let list = list.normalized();
                log::debug!(
                    "loaded {} search exclusion(s) from {EXCLUSIONS_REL}",
                    list.directories.len()
                );
                list
            }
            Err(FsError::NotFound(_)) => {
                log::debug!("creating {EXCLUSIONS_REL} with the default exclusions");
                Self::default().seed(fs)
            }
            Err(FsError::Parse(path, error)) => {
                log::error!("Failed to parse {path}, using default exclusions: {error}");

                // Keep the broken file for inspection and stop it from shadowing
                // the defaults written below.
                let backup_rel = format!("{EXCLUSIONS_REL}.bak");
                match fs.rename_user_to(EXCLUSIONS_REL, &backup_rel) {
                    Ok(Some(dst)) => {
                        log::warn!("Backed up corrupt exclusions to {}", dst.display());
                    }
                    Ok(None) => {
                        log::warn!("Corrupt exclusions are bundled; shadowing with defaults");
                    }
                    Err(error) => {
                        // Still reseed below: a working default beats looping on
                        // a broken file for every search.
                        log::error!("Failed to back up corrupt exclusions: {error}");
                    }
                }

                Self::default().seed(fs)
            }
            Err(error) => {
                log::error!("Failed to load {EXCLUSIONS_REL}, using defaults: {error}");
                Self::default().seed(fs)
            }
        }
    }

    /// Writes the default list to the user layer, best effort, and returns it.
    ///
    /// A failed write is only logged: the in-memory defaults still filter the
    /// search.
    fn seed(self, fs: &LayeredFs) -> Self {
        match fs.write_user_json(EXCLUSIONS_REL, &self) {
            Ok(path) => log::debug!(
                "seeded {EXCLUSIONS_REL} with {} default exclusion(s) at {}",
                self.directories.len(),
                path.display()
            ),
            Err(error) => log::warn!("Failed to write {EXCLUSIONS_REL}: {error}"),
        }
        self
    }

    /// Trims names and drops the ones that are empty once a trailing separator is
    /// removed, so a hand-edited file may be as sloppy as `" target/ "`.
    fn normalized(mut self) -> Self {
        self.directories = self
            .directories
            .iter()
            .map(|name| name.trim().trim_end_matches(['/', '\\']))
            .filter(|name| !name.is_empty())
            .map(str::to_owned)
            .collect();
        self
    }

    /// Whether the path built from `components` is excluded.
    ///
    /// `is_dir` tells whether the path itself is a directory; the last component
    /// is only matched in that case, so the entry `target` hides `target/` and
    /// everything below it but keeps a file named `target`.
    pub fn is_excluded(&self, components: &[Component<'_>], is_dir: bool) -> bool {
        let limit = if is_dir {
            components.len()
        } else {
            components.len().saturating_sub(1)
        };

        components[..limit].iter().any(|component| {
            let Component::Normal(name) = component else {
                return false;
            };

            name.to_str().is_some_and(|name| {
                self.directories
                    .iter()
                    .any(|entry| entry.eq_ignore_ascii_case(name))
            })
        })
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    /// Parses the file contents a user would write, without touching the layer
    /// filesystem (which needs a Tauri app handle).
    fn configured(text: &str) -> SearchExclusions {
        serde_json::from_str::<SearchExclusions>(text)
            .expect("parse exclusions")
            .normalized()
    }

    fn excluded(text: &str, relative: &str, is_dir: bool) -> bool {
        let components: Vec<_> = Path::new(relative).components().collect();
        configured(text).is_excluded(&components, is_dir)
    }

    #[test]
    fn the_defaults_hold_the_common_generated_folders() {
        // Deliberately no `bin`, `obj` or `logs`: those may hold hand-written
        // files, so hiding them is the user's call.
        let expected = [
            ".git",
            ".hg",
            ".svn",
            ".bzr",
            "node_modules",
            ".pnpm-store",
            ".yarn",
            "vendor",
            "dist",
            "build",
            "out",
            ".next",
            ".nuxt",
            ".turbo",
            ".cache",
            "coverage",
            ".nyc_output",
            "storybook-static",
            "target",
            "__pycache__",
            ".venv",
            "venv",
            ".tox",
            ".pytest_cache",
            ".gradle",
            ".idea",
            "tmp",
            "temp",
        ]
        .map(str::to_owned)
        .to_vec();

        assert_eq!(SearchExclusions::default().directories, expected);
    }

    #[test]
    fn an_empty_array_excludes_nothing() {
        assert!(!excluded(r#"{"directories": []}"#, "target/app.exe", true));
    }

    #[test]
    fn the_seeded_file_reads_back_as_the_defaults() {
        // The file users edit is the pretty-printed form written by `seed`.
        let text =
            serde_json::to_string_pretty(&SearchExclusions::default()).expect("serialize defaults");

        assert_eq!(configured(&text), SearchExclusions::default());
    }

    #[test]
    fn a_missing_field_falls_back_to_the_defaults() {
        assert_eq!(configured("{}"), SearchExclusions::default());
    }

    #[test]
    fn names_are_trimmed_and_a_trailing_separator_is_stripped() {
        let list = configured(r#"{"directories": [" target/ ", "", "  ", "node_modules\\"]}"#);

        assert_eq!(list.directories, vec!["target", "node_modules"]);
    }

    #[test]
    fn an_excluded_folder_hides_its_contents() {
        assert!(excluded(
            r#"{"directories": ["node_modules"]}"#,
            "packages/app/node_modules/react/index.js",
            false
        ));
    }

    #[test]
    fn names_match_without_regard_to_case() {
        assert!(excluded(
            r#"{"directories": ["node_modules"]}"#,
            "Node_Modules/react/index.js",
            false
        ));
    }

    #[test]
    fn a_file_named_like_an_excluded_folder_is_kept() {
        assert!(!excluded(r#"{"directories": ["target"]}"#, "target", false));
        assert!(excluded(r#"{"directories": ["target"]}"#, "target", true));
    }

    #[test]
    fn other_names_are_not_excluded() {
        assert!(!excluded(
            r#"{"directories": ["target"]}"#,
            "src/main.rs",
            false
        ));
    }
}
