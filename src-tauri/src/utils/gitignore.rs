//! `.gitignore` support shared by the file search backends.
//!
//! A workspace's `.gitignore` says which files its author does not consider
//! source, so the search should not return them: generated trees (`node_modules`,
//! `target`, `dist`) would otherwise bury the code being looked for. The same
//! filter applies to the Everything backend, which has no notion of ignore rules,
//! and to the native walk.
//!
//! Only the root's `.gitignore` is read. That is the file a workspace ships, and
//! honouring nested ones would make the Everything backend open every ancestor
//! directory of every path just to classify one result.
//!
//! The rules follow git's semantics for everything a search needs: comments and
//! blank lines, `!` negation, a leading `/` anchoring the pattern to the root, a
//! trailing `/` restricting it to directories, `*`, `?` and `[...]` that never
//! cross a `/`, the three `**` forms, escaped characters, and last-match-wins.
//! A directory that is ignored hides its whole subtree, which is what turns a
//! single `node_modules/` line into the expected behaviour.
//!
//! Folders on the user's [`SearchExclusions`] list (see
//! [`crate::search_exclusions`]) are excluded before the rules are consulted:
//! they are skipped even when the workspace ships no `.gitignore` at all, and no
//! rule can bring them back.

use std::path::{Path, PathBuf};

use regex::Regex;
use tauri_plugin_log::log;

use crate::search_exclusions::SearchExclusions;
use crate::utils::search::strip_verbatim_prefix;

/// The ignore rules of one folder, read from its `.gitignore`.
pub struct GitIgnore {
    /// Folder the patterns are relative to.
    root: PathBuf,
    /// Rules in file order; later rules override earlier ones.
    rules: Vec<Rule>,
    /// Folders the user never wants searched, whatever the rules say.
    excluded: SearchExclusions,
}

/// One line of a `.gitignore`.
struct Rule {
    /// Matches a root-relative path written with `/` separators.
    pattern: Regex,
    /// A `!` rule re-includes what an earlier rule excluded.
    negated: bool,
    /// A trailing `/` makes the rule apply to directories only.
    directory_only: bool,
}

impl GitIgnore {
    /// Reads `<root>/.gitignore`, or returns a rule set that ignores nothing.
    ///
    /// The file is optional: a folder without one has no rules of its own, and
    /// only `excluded`, the user's list, is still applied. An unreadable file is
    /// reported and treated the same way, and a malformed pattern skips only its
    /// own line, because a search must not fail over a broken ignore file.
    pub fn load(root: &Path, excluded: &SearchExclusions) -> Self {
        let file = root.join(".gitignore");

        match std::fs::read(&file) {
            // `read` keeps a UTF-8 byte order mark; git strips it, and so do we.
            Ok(bytes) => {
                let text = String::from_utf8_lossy(&bytes);
                let ignore = Self::parse(
                    root,
                    text.strip_prefix('\u{feff}').unwrap_or(&text),
                    excluded,
                );
                log::debug!(
                    "loaded {} ignore rule(s) from {}",
                    ignore.rules.len(),
                    file.display()
                );
                ignore
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                log::debug!("no .gitignore in {}", root.display());
                Self::empty(root, excluded)
            }
            Err(error) => {
                log::warn!("cannot read {}: {error}", file.display());
                Self::empty(root, excluded)
            }
        }
    }

    /// A rule set without rules of its own.
    fn empty(root: &Path, excluded: &SearchExclusions) -> Self {
        Self {
            root: root.to_path_buf(),
            rules: Vec::new(),
            excluded: excluded.clone(),
        }
    }

    /// Parses `.gitignore` text as if the file lived in `root`.
    fn parse(root: &Path, text: &str, excluded: &SearchExclusions) -> Self {
        let mut rules = Vec::new();

        for (index, line) in text.lines().enumerate() {
            match Rule::parse(line) {
                Ok(Some(rule)) => rules.push(rule),
                Ok(None) => {}
                Err(error) => log::warn!(
                    "skipping {}:{}: {error}",
                    root.join(".gitignore").display(),
                    index + 1
                ),
            }
        }

        Self {
            root: root.to_path_buf(),
            rules,
            excluded: excluded.clone(),
        }
    }

    /// Whether `path`, a directory when `is_dir` is set, is ignored.
    ///
    /// Paths outside the root are never ignored: the rules describe that folder
    /// only.
    pub fn is_ignored(&self, path: &Path, is_dir: bool) -> bool {
        let Some(relative) = relative_to(&self.root, path) else {
            return false;
        };
        // The root itself is not an entry, and an empty path would match the
        // "any name" form of a rule.
        if relative.as_os_str().is_empty() {
            return false;
        }

        // Folders on the user's exclusion list are never searched, even when
        // the workspace ships no ignore file, and no rule can bring them back.
        let components: Vec<_> = relative.components().collect();
        if self.excluded.is_excluded(&components, is_dir) {
            return true;
        }

        if self.rules.is_empty() {
            return false;
        }

        // Ancestors are checked first: git cannot re-include a file whose parent
        // directory is excluded, and this is what lets one rule hide a subtree.
        let mut prefix = PathBuf::new();
        for component in &components[..components.len() - 1] {
            prefix.push(component.as_os_str());
            if self.verdict(&prefix, true) == Some(true) {
                return true;
            }
        }

        self.verdict(&relative, is_dir) == Some(true)
    }

    /// The last rule matching `relative`, if any: `Some(true)` means ignored and
    /// `Some(false)` means re-included.
    fn verdict(&self, relative: &Path, is_dir: bool) -> Option<bool> {
        let path = slash_path(relative);

        self.rules
            .iter()
            .filter(|rule| is_dir || !rule.directory_only)
            .filter(|rule| rule.pattern.is_match(&path))
            .map(|rule| !rule.negated)
            .next_back()
    }
}

impl Rule {
    /// Parses one line, or returns `None` when the line carries no rule.
    fn parse(line: &str) -> Result<Option<Self>, String> {
        // Trailing spaces are ignored unless escaped, so they are removed before
        // anything else looks at the line.
        let line = trim_trailing_spaces(line);

        // Comments and blank lines carry no rule. `\#` is a literal `#`, which is
        // why the check looks at the raw first character.
        if line.is_empty() || line.starts_with('#') {
            return Ok(None);
        }

        let (negated, line) = match line.strip_prefix('!') {
            Some(rest) => (true, rest),
            None => (false, line),
        };
        let (directory_only, line) = match line.strip_suffix('/') {
            Some(rest) => (true, rest),
            None => (false, line),
        };

        // A leading slash anchors the pattern to the root, and so does any other
        // slash: a pattern with a separator is always relative to the ignore
        // file's folder, never to "any matching suffix".
        let anchored = line.starts_with('/');
        let glob = line.strip_prefix('/').unwrap_or(line);
        if glob.is_empty() {
            return Ok(None);
        }

        let anchor = if anchored || glob.contains('/') {
            "^"
        } else {
            // No separator: the pattern matches a name at any depth.
            "(?:^|/)"
        };
        let body = glob_to_regex(glob);
        let pattern = Regex::new(&format!("{anchor}{body}$"))
            .map_err(|error| format!("invalid ignore pattern {line:?}: {error}"))?;

        Ok(Some(Self {
            pattern,
            negated,
            directory_only,
        }))
    }
}

/// Removes trailing spaces that are not escaped with a backslash.
///
/// Git strips them so that editors which trim whitespace do not change a rule's
/// meaning; `\ ` keeps one, which is how a name ending in a space is ignored.
fn trim_trailing_spaces(line: &str) -> &str {
    let bytes = line.as_bytes();
    let mut end = bytes.len();

    while end > 0 && bytes[end - 1] == b' ' {
        // An odd number of backslashes makes the space part of the pattern.
        let mut backslashes = 0;
        let mut index = end - 1;
        while index > 0 && bytes[index - 1] == b'\\' {
            backslashes += 1;
            index -= 1;
        }
        if backslashes % 2 == 1 {
            break;
        }
        end -= 1;
    }

    &line[..end]
}

/// Translates one gitignore glob into the body of a regular expression.
///
/// The result is unanchored: [`Rule::parse`] adds the start anchor, the end
/// anchor, and, for a pattern without a separator, the "any path component"
/// group.
fn glob_to_regex(glob: &str) -> String {
    let chars: Vec<char> = glob.chars().collect();
    let mut regex = String::with_capacity(glob.len() * 2);
    let mut index = 0;

    while index < chars.len() {
        match chars[index] {
            '\\' => {
                // A backslash escapes the next character. A trailing one has
                // nothing left to escape and stands for itself.
                match chars.get(index + 1) {
                    Some(escaped) => {
                        regex.push_str(&regex::escape(&escaped.to_string()));
                        index += 2;
                    }
                    None => {
                        regex.push_str(&regex::escape("\\"));
                        index += 1;
                    }
                }
            }
            '*' => {
                let start = index;
                while chars.get(index) == Some(&'*') {
                    index += 1;
                }
                let run = index - start;
                let after_separator = start > 0 && chars[start - 1] == '/';
                let before_separator = chars.get(index) == Some(&'/');

                if run >= 2 && before_separator && (start == 0 || after_separator) {
                    // `**/` matches zero or more directories.
                    regex.push_str("(?:.*/)?");
                    index += 1; // the separator belongs to the group
                } else if run >= 2 && after_separator && index == chars.len() {
                    // `dir/**` matches everything inside `dir`.
                    regex.push_str(".*");
                } else {
                    // `*`, and any asterisk run that is not one of the `**`
                    // forms, stays inside a single path component.
                    regex.push_str("[^/]*");
                }
            }
            '?' => {
                regex.push_str("[^/]");
                index += 1;
            }
            '[' => match translate_class(&chars, index) {
                Some((class, next)) => {
                    regex.push_str(&class);
                    index = next;
                }
                // An unterminated class is a literal `[`, as in git.
                None => {
                    regex.push_str(&regex::escape("["));
                    index += 1;
                }
            },
            other => {
                regex.push_str(&regex::escape(&other.to_string()));
                index += 1;
            }
        }
    }

    regex
}

/// Translates the `[...]` class starting at `start`, returning the regex text
/// and the index just past the closing bracket.
///
/// `None` means the class is unterminated.
fn translate_class(chars: &[char], start: usize) -> Option<(String, usize)> {
    let mut index = start + 1;
    let mut class = String::from("[");

    // `!` negates a class; `^` is the regular-expression spelling of the same
    // thing, so both are accepted.
    if let Some(&first) = chars.get(index)
        && matches!(first, '!' | '^')
    {
        class.push('^');
        index += 1;
    }

    // A `]` right after the opening bracket is a literal, not the terminator.
    let mut first = true;
    while index < chars.len() {
        match chars[index] {
            ']' if !first => {
                class.push(']');
                return Some((class, index + 1));
            }
            '\\' => match chars.get(index + 1) {
                Some(escaped) => {
                    class.push_str(&escape_in_class(*escaped));
                    index += 2;
                }
                None => {
                    class.push_str("\\\\");
                    index += 1;
                }
            },
            '[' if chars.get(index + 1) == Some(&':') => {
                // A POSIX class such as `[:alpha:]` means the same thing to the
                // regex engine; copy it whole so its inner `]` does not end the
                // class.
                match posix_class_end(chars, index) {
                    Some(end) => {
                        class.extend(&chars[index..end]);
                        index = end;
                    }
                    None => {
                        class.push_str("\\[");
                        index += 1;
                    }
                }
            }
            other => {
                class.push_str(&escape_in_class(other));
                index += 1;
            }
        }
        first = false;
    }

    None
}

/// The index just past the `:]` that closes a `[:name:]` class starting at
/// `start`, when there is one.
fn posix_class_end(chars: &[char], start: usize) -> Option<usize> {
    let mut index = start + 2;

    while index + 1 < chars.len() {
        if chars[index] == ':' && chars[index + 1] == ']' {
            return Some(index + 2);
        }
        index += 1;
    }

    None
}

/// Escapes one character for use inside a regular-expression class.
///
/// `-` stays untouched so ranges keep working, and `]` is only escaped when it
/// has to be taken literally.
fn escape_in_class(ch: char) -> String {
    match ch {
        '\\' | ']' | '^' => format!("\\{ch}"),
        other => other.to_string(),
    }
}

/// The path of `path` relative to `root`, or `None` when it is not below it.
fn relative_to(root: &Path, path: &Path) -> Option<PathBuf> {
    // `canonicalize` yields a verbatim path on Windows (`\\?\D:\...`), while
    // Everything answers from its own index with the plain spelling. The two
    // name the same folder, so both sides are compared in their plain form;
    // otherwise every result would look like it lies outside the search folder.
    let root = strip_verbatim_prefix(root);
    let path = strip_verbatim_prefix(path);

    if let Ok(relative) = path.strip_prefix(&root) {
        return Some(relative.to_path_buf());
    }

    // The prefix can also differ in casing, because the caller's folder is
    // canonicalized and Everything reports the casing of its index.
    #[cfg(windows)]
    {
        let root_components: Vec<_> = root
            .components()
            .map(|component| component.as_os_str().to_string_lossy().into_owned())
            .collect();
        let path_components: Vec<_> = path
            .components()
            .map(|component| component.as_os_str().to_string_lossy().into_owned())
            .collect();

        if path_components.len() <= root_components.len()
            || !root_components
                .iter()
                .zip(&path_components)
                .all(|(root, path)| root.eq_ignore_ascii_case(path))
        {
            return None;
        }

        let mut relative = PathBuf::new();
        for component in &path_components[root_components.len()..] {
            relative.push(component);
        }
        Some(relative)
    }

    #[cfg(not(windows))]
    {
        None
    }
}

/// `path` written with `/` separators, the form the patterns are compiled for.
#[cfg(windows)]
fn slash_path(path: &Path) -> String {
    // A Windows file name cannot contain `\`, so every one of them separates.
    path.to_string_lossy().replace('\\', "/")
}

/// `path` written with `/` separators, the form the patterns are compiled for.
#[cfg(not(windows))]
fn slash_path(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A root that exists on the host, so joining and stripping behave as they
    /// do in a real search.
    #[cfg(windows)]
    const ROOT: &str = r"C:\workspace";
    #[cfg(not(windows))]
    const ROOT: &str = "/workspace";

    fn rules(text: &str) -> GitIgnore {
        GitIgnore::parse(Path::new(ROOT), text, &SearchExclusions::default())
    }

    /// The root-relative path for a test, spelled with `/` for readability.
    fn entry(relative: &str) -> PathBuf {
        let mut path = PathBuf::from(ROOT);
        for component in relative.split('/') {
            path.push(component);
        }
        path
    }

    fn ignores(text: &str, relative: &str, is_dir: bool) -> bool {
        rules(text).is_ignored(&entry(relative), is_dir)
    }

    /// A fresh folder for a test, removed by the test once it is done.
    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "azulene-vanadium-gitignore-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn a_folder_without_an_ignore_file_has_no_rules() {
        let dir = temp_dir("missing");
        std::fs::write(dir.join("any.txt"), "").expect("write file");

        let ignore = GitIgnore::load(&dir, &SearchExclusions::default());
        assert!(ignore.rules.is_empty());
        assert!(!ignore.is_ignored(&dir.join("any.txt"), false));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_leading_byte_order_mark_is_not_a_pattern() {
        let dir = temp_dir("bom");
        std::fs::write(dir.join(".gitignore"), "\u{feff}*.log\n").expect("write ignore file");

        let ignore = GitIgnore::load(&dir, &SearchExclusions::default());
        assert!(ignore.is_ignored(&dir.join("debug.log"), false));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn names_match_at_any_depth_and_comments_are_skipped() {
        let text = "# generated files\n\n*.log\n";
        assert!(ignores(text, "debug.log", false));
        assert!(ignores(text, "src/nested/debug.log", false));
        assert!(!ignores(text, "debug.log.txt", false));
        // Matching is case-sensitive, as in git.
        assert!(!ignores(text, "DEBUG.LOG", false));
    }

    #[test]
    fn a_trailing_slash_restricts_the_rule_to_directories() {
        let text = "generated/\n";
        assert!(ignores(text, "generated", true));
        assert!(!ignores(text, "generated", false));
        // The ignored directory carries its contents with it.
        assert!(ignores(text, "src/generated/output.js", false));
        assert!(ignores(text, "src/generated/deep/output.js", false));
    }

    #[test]
    fn a_leading_slash_anchors_the_rule_to_the_root() {
        assert!(ignores("/generated\n", "generated/app.js", false));
        assert!(!ignores("/generated\n", "packages/generated/app.js", false));
    }

    #[test]
    fn a_pattern_with_a_separator_is_anchored_too() {
        assert!(ignores("doc/frotz\n", "doc/frotz/readme.md", false));
        assert!(!ignores("doc/frotz\n", "other/doc/frotz/readme.md", false));
    }

    #[test]
    fn negation_re_includes_a_later_pattern() {
        let text = "*.log\n!keep.log\n";
        assert!(ignores(text, "debug.log", false));
        assert!(!ignores(text, "keep.log", false));
        assert!(!ignores(text, "logs/keep.log", false));
    }

    #[test]
    fn an_ignored_directory_cannot_be_re_included_from_inside() {
        // git ignores the file: its parent directory is excluded, and reaching it
        // would mean walking a tree the author asked not to read.
        let text = "generated/\n!generated/keep.txt\n";
        assert!(ignores(text, "generated/keep.txt", false));
        assert!(ignores(text, "generated/keep.txt", true));

        // A negation that excludes the parent first re-includes the file, because
        // the parent itself is no longer ignored.
        let text = "*.log\n!generated/keep.log\n";
        assert!(!ignores(text, "generated/keep.log", false));
        assert!(ignores(text, "generated/other.log", false));
    }

    #[test]
    fn the_double_star_forms_cover_their_positions() {
        assert!(ignores("**/tool\n", "tool", true));
        assert!(ignores("**/tool\n", "a/b/tool", true));
        assert!(!ignores("**/tool\n", "tools", true));

        assert!(ignores("logs/**\n", "logs/a/b.txt", false));
        assert!(!ignores("logs/**\n", "other/logs/a.txt", false));

        assert!(ignores("a/**/b\n", "a/b", false));
        assert!(ignores("a/**/b\n", "a/x/y/b", false));
        assert!(!ignores("a/**/b\n", "a/bc", false));
    }

    #[test]
    fn a_single_star_never_crosses_a_separator() {
        let text = "src/*.rs\n";
        assert!(ignores(text, "src/main.rs", false));
        assert!(!ignores(text, "src/nested/main.rs", false));
        assert!(!ignores(text, "other/src/main.rs", false));
    }

    #[test]
    fn question_marks_and_classes_match_one_component() {
        assert!(ignores("file?.txt\n", "file1.txt", false));
        assert!(!ignores("file?.txt\n", "file12.txt", false));
        // The pattern has to start a path component, not sit inside a name.
        assert!(!ignores("file?.txt\n", "xfile1.txt", false));

        assert!(ignores("file[0-9].txt\n", "file7.txt", false));
        assert!(!ignores("file[0-9].txt\n", "filex.txt", false));
        assert!(ignores("file[!0-9].txt\n", "filex.txt", false));
        assert!(ignores("*.[ch]\n", "main.c", false));
    }

    #[test]
    fn escaped_characters_stand_for_themselves() {
        assert!(ignores(r"\#notes.txt", "#notes.txt", false));
        assert!(!ignores(r"\#notes.txt", "notes.txt", false));
        assert!(ignores(r"\!important.txt", "!important.txt", false));
        assert!(ignores(r"a\*b.txt", "a*b.txt", false));
        // A trailing space is trimmed, so `backup ` and `backup` are the same
        // rule; escaping the space keeps it.
        assert!(ignores("backup \n", "backup", false));
        assert!(ignores("backup\\ \n", "backup ", false));
    }

    #[test]
    fn paths_outside_the_root_are_never_ignored() {
        let ignore = rules("*.log\n");
        assert!(!ignore.is_ignored(Path::new("/elsewhere/debug.log"), false));
        assert!(!ignore.is_ignored(Path::new(ROOT), true));
    }

    #[test]
    fn a_vite_style_ignore_file_behaves_as_expected() {
        // The ignore file a Vite/Tauri workspace ships.
        let text = "\
# Logs
logs
*.log
npm-debug.log*

node_modules
dist
dist-ssr
*.local

# Editor directories and files
.vscode/*
!.vscode/extensions.json
.idea
.DS_Store
*.suo
*.sw?
";
        assert!(ignores(text, "logs", true));
        assert!(ignores(text, "debug.log", false));
        assert!(ignores(text, "npm-debug.log", false));
        // An ignored directory hides its whole subtree.
        assert!(ignores(text, "node_modules/react/index.js", false));
        assert!(ignores(text, "packages/app/dist/assets/app.js", false));
        assert!(ignores(text, ".vscode/settings.json", false));
        // The negation brings back exactly one file of that directory.
        assert!(!ignores(text, ".vscode/extensions.json", false));
        assert!(!ignores(text, "src/main.tsx", false));
        assert!(!ignores(text, "package.json", false));
    }

    #[cfg(windows)]
    #[test]
    fn verbatim_and_plain_spellings_of_a_folder_agree() {
        // `canonicalize` produces the verbatim form and Everything the plain one;
        // both must resolve to the same relative path, or the Everything backend
        // would apply no rule at all.
        let ignore = GitIgnore::parse(
            Path::new(r"\\?\C:\workspace"),
            "*.log\n",
            &SearchExclusions::default(),
        );
        assert!(ignore.is_ignored(Path::new(r"C:\workspace\debug.log"), false));
        assert!(ignore.is_ignored(Path::new(r"\\?\C:\workspace\debug.log"), false));
        // The prefix can differ in casing as well.
        assert!(ignore.is_ignored(Path::new(r"c:\WORKSPACE\debug.log"), false));
        assert!(!ignore.is_ignored(Path::new(r"C:\elsewhere\debug.log"), false));
    }

    #[test]
    fn a_lone_bracket_is_a_literal_character() {
        // An unterminated class stands for itself, and the next line still
        // applies: one odd pattern must not drop the rest of the file.
        let ignore = rules("[\n*.log\n");
        assert!(ignore.is_ignored(&entry("["), false));
        assert!(ignore.is_ignored(&entry("debug.log"), false));
        assert!(!ignore.is_ignored(&entry("plain.txt"), false));
    }

    #[test]
    fn folders_on_the_exclusion_list_are_skipped_without_rules() {
        let ignore = rules("");

        assert!(ignore.is_ignored(&entry(".git"), true));
        assert!(ignore.is_ignored(&entry(".git/config"), false));
        assert!(ignore.is_ignored(&entry("target/debug/app.exe"), false));
        assert!(ignore.is_ignored(&entry("node_modules/react/index.js"), false));
        assert!(ignore.is_ignored(&entry("packages/app/dist/chunk.js"), false));
        // The names are compared without regard to case, the way Windows treats
        // folder names.
        assert!(ignore.is_ignored(&entry(".Git/HEAD"), false));

        assert!(!ignore.is_ignored(&entry("src/main.tsx"), false));
        assert!(!ignore.is_ignored(&entry("gitignore.rs"), false));
    }

    #[test]
    fn a_file_named_like_an_excluded_folder_is_kept() {
        let ignore = rules("");

        // Only directories are skipped, so a file with that name still shows.
        assert!(!ignore.is_ignored(&entry("target"), false));
        assert!(!ignore.is_ignored(&entry("docs/dist"), false));
    }

    #[test]
    fn no_rule_re_includes_an_excluded_folder() {
        // Re-including a file below an excluded directory has never worked in
        // git, and these folders are excluded even more firmly.
        let ignore = rules("!target/\n!target/keep.rs\n");
        assert!(ignore.is_ignored(&entry("target/keep.rs"), false));
    }
}
