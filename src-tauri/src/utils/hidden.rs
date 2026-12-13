//! Whether a file system entry is hidden, in the way the running platform means
//! it.
//!
//! Windows hides an entry through the `FILE_ATTRIBUTE_HIDDEN` file attribute its
//! properties dialog toggles; every other platform follows the dot convention,
//! where a name starting with `.` is hidden. The explorer and the file search
//! read the same rule, so the tree dims exactly the entries a search reports as
//! hidden — the result rows are built from paths rather than from a directory
//! listing, and would otherwise have to guess.

use std::fs::Metadata;
use std::path::Path;

/// `FILE_ATTRIBUTE_HIDDEN` from the Windows file attribute constants.
#[cfg(windows)]
const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;

/// Whether a file name is hidden by the dot convention.
///
/// Only compiled where the convention applies: on Windows a dotfile is an
/// ordinary entry, and the hidden attribute is what the platform's tools hide.
#[cfg(not(windows))]
pub fn is_hidden_name(name: &str) -> bool {
    name.starts_with('.')
}

/// Whether the entry at `path` is hidden, reading its metadata to find out.
///
/// A path that cannot be inspected counts as visible: callers hand over paths
/// they just matched or listed, so a failure here would only hide an entry the
/// walk already proved exists.
pub fn is_hidden(path: &Path) -> bool {
    #[cfg(windows)]
    {
        std::fs::metadata(path).is_ok_and(|metadata| has_hidden_attribute(&metadata))
    }
    #[cfg(not(windows))]
    {
        path.file_name()
            .is_some_and(|name| is_hidden_name(&name.to_string_lossy()))
    }
}

/// Whether an entry whose metadata was already read is hidden.
///
/// The same rule as [`is_hidden`], without a second `metadata` call: a
/// directory listing reads the metadata of every child anyway.
pub fn is_hidden_entry(name: &str, metadata: &Metadata) -> bool {
    #[cfg(windows)]
    {
        let _ = name;
        has_hidden_attribute(metadata)
    }
    #[cfg(not(windows))]
    {
        let _ = metadata;
        is_hidden_name(name)
    }
}

#[cfg(windows)]
fn has_hidden_attribute(metadata: &Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;

    metadata.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[cfg(not(windows))]
    #[test]
    fn the_dot_convention_hides_the_leading_dot_names() {
        assert!(is_hidden_name(".gitignore"));
        assert!(is_hidden_name(".env"));
        assert!(!is_hidden_name("a.gitignore"));
        assert!(!is_hidden_name("notes.txt"));
    }

    #[cfg(windows)]
    #[test]
    fn windows_ignores_the_dot_convention() {
        // Only the attribute hides an entry there, so a leading dot alone must
        // not make the explorer dim a file.
        let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
        let metadata = std::fs::metadata(&manifest).expect("read the manifest metadata");

        assert!(!is_hidden_entry(".gitignore", &metadata));
    }

    #[test]
    fn an_ordinary_path_is_visible() {
        // The manifest ships with every build of this crate and carries neither
        // the hidden attribute nor a leading dot.
        let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
        assert!(!is_hidden(&manifest));
    }

    #[test]
    fn a_missing_path_counts_as_visible() {
        // A safety net, not a way to classify vanished files: the callers only
        // pass paths they just saw in a listing or a search result.
        let missing = if cfg!(windows) {
            PathBuf::from(r"C:\definitely\not\here\missing.txt")
        } else {
            PathBuf::from("/definitely/not/here/missing.txt")
        };
        assert!(!is_hidden(&missing));
    }

    #[test]
    fn a_listing_entry_follows_the_same_rule() {
        let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
        let metadata = std::fs::metadata(&manifest).expect("read the manifest metadata");

        assert_eq!(
            is_hidden_entry("Cargo.toml", &metadata),
            is_hidden(&manifest)
        );
    }
}
