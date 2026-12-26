//! File open, save and large-file window commands.
//!
//! The open path is split in two: [`stat_file`] probes a file cheaply (size,
//! encoding, EOL style, longest sampled line) so the frontend can pick a tier
//! before transferring anything, and [`read_file_bytes`] ships the whole file
//! as raw bytes instead of JSON. The save path is session based: [`save_begin`]
//! checks the file has not changed since it was opened, [`save_chunk`] streams
//! raw chunks into a sibling temporary file, [`save_commit`] re-checks and
//! atomically replaces the original, and [`save_abort`] throws the temporary
//! file away.
//!
//! `read_file_bytes` and `save_chunk` do not appear in `collect_commands!`:
//! their `tauri::ipc::Response` / `tauri::ipc::Request` arguments cannot be
//! expressed as specta types. They are registered separately in
//! [`crate::commands::invoke_handler`], which composes the generated handler
//! with a hand-written one.

use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_log::log;

use crate::error::AppError;

/// Bytes read from the head and tail of a file when probing it. Small enough to
/// stay cheap over a network share, large enough to settle encoding and EOL.
const PROBE_BYTES: u64 = 8 * 1024;

/// Largest sparse-index block, in lines. A 200 MiB file with short lines still
/// yields only a few thousand offsets.
const INDEX_BLOCK_LINES: u32 = 1024;

/// Upper bound of a single `line_window` response.
const WINDOW_BYTES: usize = 256 * 1024;

/// How the text is encoded on disk. The frontend decodes with `TextDecoder`,
/// which accepts these labels directly.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Encoding {
    Utf8,
    Utf8Bom,
    Utf16Le,
    Utf16Be,
    Utf32Le,
    Utf32Be,
    Ascii,
    Iso88591,
    Windows1252,
    Gb2312,
    Gbk,
    Big5,
    ShiftJis,
    EucKr,
    Other,
    Unknown,
}

/// The dominant line ending. `Mixed` still loads; the frontend normalizes to
/// LF in the editor and warns before saving.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Eol {
    Lf,
    Crlf,
    Cr,
    Mixed,
}

/// What [`stat_file`] learned without transferring the document.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FileMeta {
    pub path: String,

    /// Size in bytes at the moment of probing.
    #[specta(type = u32)]
    pub size: u64,

    /// Modification time as Unix milliseconds. Windows and most Linux systems
    /// answer with sub-millisecond precision, so the frontend compares with a
    /// small tolerance.
    pub mtime_ms: f64,

    pub is_binary: bool,
    pub encoding: Encoding,
    /// Canonical label of the detected encoding, including encodings outside
    /// the selectable list (`Other`). Used to display and re-encode such files.
    pub encoding_label: String,
    pub eol: Eol,
    pub has_bom: bool,

    /// Longest line in the sampled head/tail, in bytes. Only an estimate: the
    /// frontend recomputes the exact value after decoding.
    #[specta(type = u32)]
    pub max_line_len: u64,

    /// Known only for UTF-8 files that were fully indexed (large files). The
    /// A/B/C path leaves this `null` and measures after decoding.
    pub line_count_hint: Option<u32>,
}

/// Conflicting-or-not snapshot of one file, used for change detection.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FileStat {
    #[specta(type = u32)]
    pub size: u64,
    pub mtime_ms: f64,
    pub exists: bool,
}

/// Options of a save, all taken from the document's open-time metadata.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SaveOptions {
    pub encoding: Encoding,
    pub eol: Eol,
    pub bom: bool,

    /// Disk size the writer based its content on, **not** the size of the text
    /// about to be written. Used for the `save_begin` conflict check.
    #[specta(type = u32)]
    pub expected_size: u64,

    pub expected_mtime_ms: f64,

    /// Skip the conflict checks and replace whatever is on disk.
    pub force: bool,
}

/// An open write session: where the bytes go until commit.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SaveSession {
    pub session_id: String,
    pub tmp_path: String,
}

/// Result of [`save_begin`]: either a session to write into, or the conflict
/// that stopped it. A conflict is not an error — the frontend asks the user.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SaveBeginResult {
    Ready { session: SaveSession },
    Conflict { base: FileStat, disk: FileStat },
}

/// Result of [`save_commit`].
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SaveCommitResult {
    Committed { saved: FileStat },
    Conflict { base: FileStat, disk: FileStat },
}

/// Progress of one [`save_chunk`] call.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SaveChunkResult {
    /// Bytes accepted so far for this session; the next chunk must start here.
    #[specta(type = u32)]
    pub written: u64,
}

/// A window of whole lines from a large file.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LineWindow {
    pub lines: Vec<String>,
    pub first_line: u32,
    pub at_eof: bool,
    /// Total lines in the file, known once the sparse index exists.
    pub total_lines: u32,
    /// `true` when the window was cut at [`WINDOW_BYTES`]; the tail of the last
    /// line is missing and `lines` ends one line early.
    pub truncated: bool,
}

/// One in-flight save. Guarded by [`IoState::sessions`].
struct SaveSessionState {
    path: PathBuf,
    tmp: PathBuf,
    file: Option<File>,
    written: u64,
    force: bool,
    base: FileStat,
}

/// Byte offsets of every [`INDEX_BLOCK_LINES`]-th line of a large file.
struct SparseIndex {
    /// `offsets[i]` is the byte offset of line `i * INDEX_BLOCK_LINES`.
    offsets: Vec<u64>,
    /// Number of lines discovered while building the index.
    lines: u32,
}

#[derive(Default, Clone)]
pub struct IoState {
    sessions: Arc<Mutex<HashMap<String, SaveSessionState>>>,
    indexes: Arc<Mutex<HashMap<PathBuf, Arc<SparseIndex>>>>,
    /// Parent folders of saves that finished recently. The watcher debounces for
    /// 200 ms, so by the time the batch is emitted the session is usually gone;
    /// this window keeps our own writes from being reported as external edits.
    recent_saves: Arc<Mutex<HashMap<PathBuf, Instant>>>,
}

/// How long a finished save keeps suppressing watcher events for its folder.
const SAVE_ECHO_WINDOW: Duration = Duration::from_secs(2);

impl IoState {
    fn sessions(&self) -> MutexGuard<'_, HashMap<String, SaveSessionState>> {
        self.sessions
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
    }

    /// Records that `path` was just written, so its folder is suppressed.
    fn mark_saved(&self, path: &Path) {
        let mut recent = self
            .recent_saves
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());

        let now = Instant::now();
        recent.retain(|_, saved_at| now.duration_since(*saved_at) <= SAVE_ECHO_WINDOW);

        if let Some(parent) = path.parent() {
            recent.insert(parent.to_path_buf(), now);
        }
    }

    /// Whether every folder in `folders` only changed because of a save we are
    /// running (or just finished running) ourselves.
    ///
    /// The watcher calls this before emitting `fs-changed`: a session writes its
    /// temp file next to the target, so size/mtime notifications arrive during
    /// autosave and must not be reported as external edits. Requiring *every*
    /// folder to be covered keeps a concurrent external change visible.
    pub(crate) fn suppresses(&self, folders: &[String]) -> bool {
        let now = Instant::now();
        let sessions = self.sessions();
        let recent = self
            .recent_saves
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());

        folders.iter().all(|folder| {
            let folder = Path::new(folder);

            let writing = sessions.values().any(|session| {
                session
                    .path
                    .parent()
                    .is_some_and(|parent| same_path(parent, folder))
            });

            let just_saved = recent.iter().any(|(parent, saved_at)| {
                now.duration_since(*saved_at) <= SAVE_ECHO_WINDOW && same_path(parent, folder)
            });

            writing || just_saved
        })
    }
}

/// Case-insensitive path comparison on Windows, byte-exact elsewhere.
fn same_path(left: &Path, right: &Path) -> bool {
    #[cfg(windows)]
    {
        left.to_string_lossy()
            .eq_ignore_ascii_case(&right.to_string_lossy())
    }

    #[cfg(not(windows))]
    {
        left == right
    }
}

/// Resolves and validates the absolute path of an existing file.
fn checked_path(raw: &str) -> Result<PathBuf, AppError> {
    let path = PathBuf::from(raw);

    if !path.is_absolute() {
        return Err(AppError::Validation(format!(
            "expected an absolute path: {raw}"
        )));
    }

    Ok(path)
}

/// Error for a path that must name a readable regular file.
fn io_error(path: &Path, error: std::io::Error) -> AppError {
    if error.kind() == std::io::ErrorKind::NotFound {
        AppError::NotFound(path.display().to_string())
    } else if error.kind() == std::io::ErrorKind::PermissionDenied {
        AppError::Forbidden(path.display().to_string())
    } else {
        AppError::Io(format!("{}: {error}", path.display()))
    }
}

/// Unix milliseconds of `metadata`.
fn mtime_ms(metadata: &std::fs::Metadata) -> f64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as f64)
        .unwrap_or(0.0)
}

/// Reads the head and tail of `file` for probing. The tail is empty when the
/// whole file already fits in the head.
fn probe_bytes(file: &mut File, size: u64) -> std::io::Result<(Vec<u8>, Vec<u8>)> {
    let head_len = size.min(PROBE_BYTES) as usize;
    let mut head = vec![0; head_len];

    file.seek(SeekFrom::Start(0))?;
    file.read_exact(&mut head)?;

    if size <= PROBE_BYTES * 2 {
        return Ok((head, Vec::new()));
    }

    let tail_len = PROBE_BYTES as usize;
    let mut tail = vec![0; tail_len];

    file.seek(SeekFrom::Start(size - PROBE_BYTES))?;
    file.read_exact(&mut tail)?;

    Ok((head, tail))
}

/// Joins the head and tail probes into one EOL sample.
///
/// The slices are not adjacent in the file, so a line ending split by either
/// boundary must not be counted: a trailing `\r` at the end of a truncated head
/// is dropped, and the tail starts on the first complete line it contains.
fn eol_sample(head: &[u8], tail: &[u8], head_complete: bool) -> Vec<u8> {
    let mut sample = head.to_vec();

    if !head_complete {
        if let Some(cut) = sample
            .iter()
            .rposition(|byte| *byte == b'\n' || *byte == b'\r')
        {
            let mut end = cut + 1;

            if sample[cut] == b'\r' && end == sample.len() {
                end = cut;
            }

            sample.truncate(end);
        } else {
            sample.clear();
        }
    }

    if !tail.is_empty() {
        let skip = tail
            .iter()
            .position(|byte| *byte == b'\n' || *byte == b'\r')
            .map_or(tail.len(), |cut| {
                if tail[cut] == b'\r' && tail.get(cut + 1) == Some(&b'\n') {
                    cut + 2
                } else {
                    cut + 1
                }
            });

        sample.extend_from_slice(&tail[skip..]);
    }

    sample
}

/// Whether `bytes` is valid UTF-8, tolerating a multi-byte character cut by the
/// sample boundary.
fn utf8_prefix_is_valid(bytes: &[u8]) -> bool {
    match std::str::from_utf8(bytes) {
        Ok(_) => true,
        Err(error) => error.error_len().is_none(),
    }
}

/// Returns a paired `(encoding, canonical label)` for a detected charset.
fn with_label(encoding: Encoding, label: &str) -> (Encoding, String) {
    (encoding, label.to_string())
}

/// Detects UTF-32 without a BOM from the zero-byte pattern of its code units.
fn detect_utf32(head: &[u8]) -> Option<Encoding> {
    let len = head.len() - head.len() % 4;
    if len < 16 {
        return None;
    }

    let units = len / 4;
    let mut zeros = [0usize; 4];

    for chunk in head[..len].chunks_exact(4) {
        for (index, byte) in chunk.iter().enumerate() {
            if *byte == 0 {
                zeros[index] += 1;
            }
        }
    }

    let mostly_zero = |a: usize, b: usize| zeros[a] * 4 >= units * 3 && zeros[b] * 4 >= units * 3;

    // A run of NUL bytes alone is binary, not text: require a non-zero
    // low/high byte pair as well as the zero pattern.
    if mostly_zero(2, 3) && (zeros[0] < units || zeros[1] < units) {
        Some(Encoding::Utf32Le)
    } else if mostly_zero(0, 1) && (zeros[2] < units || zeros[3] < units) {
        Some(Encoding::Utf32Be)
    } else {
        None
    }
}

/// Guesses the encoding from a BOM, UTF-16/32 byte patterns, valid UTF-8, or
/// statistical detection for legacy single-byte and CJK encodings.
fn detect_encoding(head: &[u8]) -> (Encoding, String) {
    if head.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return with_label(Encoding::Utf8Bom, "UTF-8");
    }

    // UTF-32 BOMs must be checked before UTF-16: the UTF-32 LE BOM starts with
    // the UTF-16 LE BOM.
    if head.starts_with(&[0xFF, 0xFE, 0x00, 0x00]) {
        return with_label(Encoding::Utf32Le, "UTF-32LE");
    }

    if head.starts_with(&[0x00, 0x00, 0xFE, 0xFF]) {
        return with_label(Encoding::Utf32Be, "UTF-32BE");
    }

    if head.starts_with(&[0xFF, 0xFE]) {
        return with_label(Encoding::Utf16Le, "UTF-16LE");
    }

    if head.starts_with(&[0xFE, 0xFF]) {
        return with_label(Encoding::Utf16Be, "UTF-16BE");
    }

    if let Some(encoding) = detect_utf32(head) {
        return match encoding {
            Encoding::Utf32Le => with_label(encoding, "UTF-32LE"),
            _ => with_label(encoding, "UTF-32BE"),
        };
    }

    let sample = &head[..head.len().min(4096)];
    let zeros = sample.iter().filter(|byte| **byte == 0).count();

    // UTF-16 text keeps a NUL in every other byte for most of the ASCII range.
    if !sample.is_empty() && zeros * 5 >= sample.len() {
        let even_zeros = sample.iter().step_by(2).filter(|byte| **byte == 0).count();
        let odd_zeros = sample
            .iter()
            .skip(1)
            .step_by(2)
            .filter(|byte| **byte == 0)
            .count();

        return if odd_zeros > even_zeros {
            with_label(Encoding::Utf16Le, "UTF-16LE")
        } else {
            with_label(Encoding::Utf16Be, "UTF-16BE")
        };
    }

    if utf8_prefix_is_valid(head) {
        return with_label(Encoding::Utf8, "UTF-8");
    }

    let mut detector = chardetng::EncodingDetector::new(chardetng::Iso2022JpDetection::Deny);
    detector.feed(head, true);
    let guessed = detector.guess(None, chardetng::Utf8Detection::Deny);
    let name = guessed.name();
    let encoding = match name {
        "UTF-8" => Encoding::Utf8,
        "UTF-16LE" => Encoding::Utf16Le,
        "UTF-16BE" => Encoding::Utf16Be,
        "GBK" => Encoding::Gbk,
        "Big5" => Encoding::Big5,
        "Shift_JIS" => Encoding::ShiftJis,
        "EUC-KR" => Encoding::EucKr,
        "windows-1252" => Encoding::Windows1252,
        _ => Encoding::Other,
    };

    (encoding, name.to_string())
}

/// Whether the sample looks like binary rather than text. UTF-16/32 are textual
/// by construction and are excluded before this runs.
fn looks_binary(head: &[u8], encoding: Encoding) -> bool {
    if matches!(
        encoding,
        Encoding::Utf16Le | Encoding::Utf16Be | Encoding::Utf32Le | Encoding::Utf32Be
    ) {
        return false;
    }

    if head.contains(&0) {
        return true;
    }

    if head.is_empty() {
        return false;
    }

    let noise = head
        .iter()
        .filter(|byte| {
            let byte = **byte;
            byte < 0x20 && !matches!(byte, b'\t' | b'\n' | b'\r' | 0x0C)
        })
        .count();

    noise * 10 > head.len() * 3
}

fn eol_from_counts(crlf: usize, lf: usize, cr: usize) -> Eol {
    let styles = [crlf > 0, lf > 0, cr > 0]
        .iter()
        .filter(|seen| **seen)
        .count();

    if styles > 1 {
        Eol::Mixed
    } else if crlf > 0 {
        Eol::Crlf
    } else if cr > 0 {
        Eol::Cr
    } else {
        Eol::Lf
    }
}

/// Counts CRLF, bare LF and bare CR in a sample.
fn detect_eol(sample: &[u8]) -> Eol {
    let mut crlf = 0usize;
    let mut lf = 0usize;
    let mut cr = 0usize;
    let mut index = 0;

    while index < sample.len() {
        match sample[index] {
            b'\r' if sample.get(index + 1) == Some(&b'\n') => {
                crlf += 1;
                index += 2;
                continue;
            }
            b'\r' => cr += 1,
            b'\n' => lf += 1,
            _ => {}
        }

        index += 1;
    }

    eol_from_counts(crlf, lf, cr)
}

/// Detects line endings in a UTF-16/UTF-32 head by decoding its code units.
/// The byte-oriented sample above cannot see these terminators: the high zero
/// bytes would look like text and the `\n`/`\r` units are two or four bytes wide.
fn detect_wide_eol(head: &[u8], encoding: Encoding, head_complete: bool) -> Eol {
    let (unit, little) = match encoding {
        Encoding::Utf16Le => (2, true),
        Encoding::Utf16Be => (2, false),
        Encoding::Utf32Le => (4, true),
        Encoding::Utf32Be => (4, false),
        _ => return Eol::Lf,
    };

    let mut start = 0;
    let bom: &[u8] = match (unit, little) {
        (2, true) => &[0xFF, 0xFE],
        (2, false) => &[0xFE, 0xFF],
        (4, true) => &[0xFF, 0xFE, 0x00, 0x00],
        _ => &[0x00, 0x00, 0xFE, 0xFF],
    };
    if head.starts_with(bom) {
        start = unit;
    }

    let mut crlf = 0usize;
    let mut lf = 0usize;
    let mut cr = 0usize;
    let mut pending_cr = false;

    for chunk in head[start..].chunks_exact(unit) {
        let code = match (unit, little) {
            (2, true) => u16::from_le_bytes([chunk[0], chunk[1]]) as u32,
            (2, false) => u16::from_be_bytes([chunk[0], chunk[1]]) as u32,
            (4, true) => u32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]),
            _ => u32::from_be_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]),
        };

        match code {
            0x0A => {
                if pending_cr {
                    crlf += 1;
                    pending_cr = false;
                } else {
                    lf += 1;
                }
            }
            0x0D => {
                if pending_cr {
                    cr += 1;
                }
                pending_cr = true;
            }
            _ => {
                if pending_cr {
                    cr += 1;
                    pending_cr = false;
                }
            }
        }
    }

    // A CR at the cut edge of a truncated head may be completed by an LF the
    // probe never saw; only a complete sample can trust its trailing CR.
    if pending_cr && head_complete {
        cr += 1;
    }

    eol_from_counts(crlf, lf, cr)
}

/// Longest line in the sampled bytes, in bytes.
fn sample_max_line_len(sample: &[u8]) -> u64 {
    let mut longest = 0usize;
    let mut current = 0usize;

    for byte in sample {
        if *byte == b'\n' || *byte == b'\r' {
            longest = longest.max(current);
            current = 0;
        } else {
            current += 1;
        }
    }

    longest.max(current) as u64
}

/// Maps a file's metadata onto the wire-friendly [`FileStat`]. A missing file is
/// a valid "stamp", not an error: conflicts need to describe it.
fn stat_of(path: &Path) -> Result<FileStat, AppError> {
    match std::fs::metadata(path) {
        Ok(metadata) => Ok(FileStat {
            size: metadata.len(),
            mtime_ms: mtime_ms(&metadata),
            exists: true,
        }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(FileStat {
            size: 0,
            mtime_ms: 0.0,
            exists: false,
        }),
        Err(error) => Err(io_error(path, error)),
    }
}

/// Whether two stats describe the same on-disk version.
fn same_version(left: FileStat, right: FileStat) -> bool {
    if left.exists != right.exists {
        return false;
    }

    if !left.exists {
        return true;
    }

    left.size == right.size && (left.mtime_ms - right.mtime_ms).abs() <= 1.0
}

/// The blocking half of [`stat_file`], unit-testable without Tauri.
fn probe_file(path: &Path) -> Result<FileMeta, AppError> {
    if !path.is_absolute() {
        return Err(AppError::Validation(format!(
            "expected an absolute path: {}",
            path.display()
        )));
    }

    let mut file = File::open(path).map_err(|error| io_error(path, error))?;
    let metadata = file.metadata().map_err(|error| io_error(path, error))?;

    if metadata.is_dir() {
        return Err(AppError::Validation(format!(
            "not a file: {}",
            path.display()
        )));
    }

    let size = metadata.len();
    let (head, tail) = probe_bytes(&mut file, size).map_err(|error| io_error(path, error))?;

    let (encoding, encoding_label) = detect_encoding(&head);
    let is_binary = looks_binary(&head, encoding);
    let has_bom = matches!(
        encoding,
        Encoding::Utf8Bom
            | Encoding::Utf16Le
            | Encoding::Utf16Be
            | Encoding::Utf32Le
            | Encoding::Utf32Be
    );

    // UTF-16/32 line lengths are in code units, and splitting the raw bytes on
    // `\n` would mistake the high NUL byte for text. Leave the estimate at 0;
    // the frontend measures the decoded string. Line endings are still read
    // from the decoded code units so the original EOL is preserved.
    let (eol, max_line_len) = if matches!(
        encoding,
        Encoding::Utf16Le | Encoding::Utf16Be | Encoding::Utf32Le | Encoding::Utf32Be
    ) {
        (detect_wide_eol(&head, encoding, size <= PROBE_BYTES), 0)
    } else {
        let sample = eol_sample(&head, &tail, size <= PROBE_BYTES);
        (detect_eol(&sample), sample_max_line_len(&sample))
    };

    Ok(FileMeta {
        path: path.display().to_string(),
        size,
        mtime_ms: mtime_ms(&metadata),
        is_binary,
        encoding,
        encoding_label,
        eol,
        has_bom,
        max_line_len,
        line_count_hint: None,
    })
}

/// Reads the whole file as raw bytes.
///
/// `take(size).read_to_end` rather than `read_exact`: the file may shrink
/// between `metadata` and the read, and a short read of the current content is
/// preferable to failing the open. The frontend compares the byte length with
/// its stat and re-probes once when they differ.
fn read_all(path: &Path) -> Result<Vec<u8>, AppError> {
    let file = File::open(path).map_err(|error| io_error(path, error))?;
    let size = file
        .metadata()
        .map_err(|error| io_error(path, error))?
        .len();

    let mut bytes = Vec::with_capacity(size.min(64 * 1024 * 1024) as usize);
    file.take(size)
        .read_to_end(&mut bytes)
        .map_err(|error| io_error(path, error))?;

    Ok(bytes)
}

/// Probes a file without transferring it.
#[tauri::command]
#[specta::specta]
pub async fn stat_file(path: String) -> Result<FileMeta, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = checked_path(&path)?;
        probe_file(&path)
    })
    .await
    .map_err(|error| AppError::Internal(format!("stat task failed: {error}")))?
}

/// Transfers a file as raw bytes.
///
/// Registration: composed handler in [`crate::commands::invoke_handler`], not
/// `collect_commands!` — the return type is not a specta type.
#[tauri::command]
pub async fn read_file_bytes(path: String) -> Result<tauri::ipc::Response, AppError> {
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let path = checked_path(&path)?;
        read_all(&path)
    })
    .await
    .map_err(|error| AppError::Internal(format!("read task failed: {error}")))??;

    Ok(tauri::ipc::Response::new(bytes))
}

/// Encodes one UTF-8 chunk into a legacy encoding for saving.
///
/// The body is the raw UTF-8 text (already with the target EOL applied); the
/// `x-encoding` header carries an `encoding_rs` label. This is invoked only for
/// encodings the renderer cannot encode itself.
///
/// Registration: composed handler in [`crate::commands::invoke_handler`], not
/// `collect_commands!` — the body/response are raw, not specta types.
#[tauri::command]
pub fn encode_chunk(request: Request<'_>) -> Result<tauri::ipc::Response, AppError> {
    let label = header(&request, "x-encoding")?.to_owned();

    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::Validation(
            "encode_chunk expects a raw UTF-8 body".into(),
        ));
    };

    let text = std::str::from_utf8(bytes)
        .map_err(|_| AppError::Validation("encode_chunk body must be UTF-8".into()))?;

    let encoding = encoding_rs::Encoding::for_label(label.as_bytes())
        .ok_or_else(|| AppError::Validation(format!("unknown encoding: {label}")))?;
    let (encoded, _, _) = encoding.encode(text);

    Ok(tauri::ipc::Response::new(encoded.into_owned()))
}

/// Starts a save and opens the temporary file.
///
/// A mismatch between `options.expected_*` and the current stat returns
/// [`SaveBeginResult::Conflict`] without creating a temporary file, so a stale
/// base never overwrites external changes by accident.
#[tauri::command]
#[specta::specta]
pub async fn save_begin(
    path: String,
    options: SaveOptions,
    state: State<'_, IoState>,
) -> Result<SaveBeginResult, AppError> {
    let sessions = state.sessions.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let target = checked_path(&path)?;
        let base = stat_of(&target)?;

        // The frontend encodes chunks itself; these fields document the intended
        // on-disk form and are logged so a mismatch is diagnosable.
        log::debug!(
            "io: save_begin {} ({:?}, {:?}, bom={})",
            target.display(),
            options.encoding,
            options.eol,
            options.bom
        );

        if !options.force && !same_version(base, options.expected_stat()) {
            return Ok(SaveBeginResult::Conflict {
                base: options.expected_stat(),
                disk: base,
            });
        }

        let parent = target.parent().ok_or_else(|| {
            AppError::Validation(format!("no parent directory: {}", target.display()))
        })?;

        if !parent.is_dir() {
            return Err(AppError::NotFound(parent.display().to_string()));
        }

        let session_id = next_session_id();
        let tmp = parent.join(format!(".azulene-tmp-{session_id}"));
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
            .map_err(|error| io_error(&tmp, error))?;

        let session = SaveSession {
            session_id: session_id.clone(),
            tmp_path: tmp.display().to_string(),
        };

        sessions
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
            .insert(
                session_id,
                SaveSessionState {
                    path: target,
                    tmp,
                    file: Some(file),
                    written: 0,
                    force: options.force,
                    base,
                },
            );

        Ok(SaveBeginResult::Ready { session })
    })
    .await
    .map_err(|error| AppError::Internal(format!("save_begin task failed: {error}")))?
}

impl SaveOptions {
    /// The base the caller based its content on.
    fn expected_stat(&self) -> FileStat {
        FileStat {
            size: self.expected_size,
            mtime_ms: self.expected_mtime_ms,
            exists: true,
        }
    }
}

/// Session ids only need to be unique within a process lifetime; the timestamp
/// keeps them distinct after a crash and the counter within one millisecond.
fn next_session_id() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);

    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);

    format!("{millis:x}-{:x}", NEXT.fetch_add(1, Ordering::Relaxed))
}

/// Appends one raw chunk to an open save session.
///
/// Metadata travels in headers because the body is already the bytes:
/// `x-save-id` names the session and `x-offset` is the encoded byte offset the
/// chunk starts at. The offset must equal the number of bytes written so far,
/// otherwise the temporary file would be silently corrupt.
///
/// Registration: composed handler, not `collect_commands!`.
#[tauri::command]
pub fn save_chunk(
    request: Request<'_>,
    state: State<'_, IoState>,
) -> Result<SaveChunkResult, AppError> {
    let session_id = header(&request, "x-save-id")?.to_owned();
    let offset: u64 = header(&request, "x-offset")?
        .parse()
        .map_err(|_| AppError::Validation("x-offset must be a byte count".into()))?;

    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::Validation(
            "save_chunk expects a raw byte body".into(),
        ));
    };

    let mut sessions = state.sessions();

    let session = sessions
        .get_mut(&session_id)
        .ok_or_else(|| AppError::Validation(format!("unknown save session: {session_id}")))?;

    if offset != session.written {
        return Err(AppError::Validation(format!(
            "chunk offset {offset} does not follow {written} written bytes",
            written = session.written
        )));
    }

    let file = session.file.as_mut().ok_or_else(|| {
        AppError::Internal(format!("save session already committed: {session_id}"))
    })?;

    file.write_all(bytes)
        .map_err(|error| io_error(&session.tmp, error))?;

    session.written += bytes.len() as u64;

    Ok(SaveChunkResult {
        written: session.written,
    })
}

/// Reads one header as UTF-8, naming the header in the error.
fn header<'a>(request: &'a Request<'_>, name: &str) -> Result<&'a str, AppError> {
    request
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| AppError::Validation(format!("missing or invalid header: {name}")))
}

/// Flushes, re-checks the base and atomically replaces the target.
///
/// A conflict here keeps the last line of defence: another process may have
/// written the file while our chunks were being streamed. The temporary file is
/// removed either way — the caller re-sends the snapshot if it chooses to
/// overwrite — so a conflict never leaks `.azulene-tmp-*` files.
#[tauri::command]
#[specta::specta]
pub async fn save_commit(
    session_id: String,
    state: State<'_, IoState>,
) -> Result<SaveCommitResult, AppError> {
    let state = state.inner().clone();

    tauri::async_runtime::spawn_blocking(move || commit_save(&state, &session_id))
        .await
        .map_err(|error| AppError::Internal(format!("save_commit task failed: {error}")))?
}

/// Blocking half of [`save_commit`].
fn commit_save(state: &IoState, session_id: &str) -> Result<SaveCommitResult, AppError> {
    let mut session = state
        .sessions
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .remove(session_id)
        .ok_or_else(|| AppError::Validation(format!("unknown save session: {session_id}")))?;

    let tmp = session.tmp.clone();
    let target = session.path.clone();

    // Close before renaming: Windows refuses to replace a file with an open
    // handle to it in some sharing modes, and the synced bytes are what commit
    // promises.
    if let Some(mut file) = session.file.take() {
        file.flush()
            .and_then(|()| file.sync_all())
            .map_err(|error| io_error(&tmp, error))?;
    }

    let disk = stat_of(&target)?;

    if !session.force && !same_version(session.base, disk) {
        let _ = std::fs::remove_file(&tmp);

        return Ok(SaveCommitResult::Conflict {
            base: session.base,
            disk,
        });
    }

    if let Err(error) = replace_file(&tmp, &target) {
        let _ = std::fs::remove_file(&tmp);
        return Err(io_error(&target, error));
    }

    let saved = stat_of(&target)?;
    state.mark_saved(&target);

    log::debug!(
        "io: committed save of {} ({} bytes)",
        target.display(),
        saved.size
    );

    Ok(SaveCommitResult::Committed { saved })
}

/// Discards the temporary file of a save session.
///
/// Called on conflicts, cancellations and failed chunk streams. A session that
/// is already gone is not an error: abort is idempotent.
#[tauri::command]
#[specta::specta]
pub async fn save_abort(session_id: String, state: State<'_, IoState>) -> Result<(), AppError> {
    let sessions = state.sessions.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let session = sessions
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
            .remove(&session_id);

        if let Some(session) = session {
            drop(session.file);

            match std::fs::remove_file(&session.tmp) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => {
                    log::warn!(
                        "io: failed to remove save temporary file {}: {error}",
                        session.tmp.display()
                    );
                }
            }
        }

        Ok(())
    })
    .await
    .map_err(|error| AppError::Internal(format!("save_abort task failed: {error}")))?
}

/// Replaces `target` with `tmp` in one step where the platform allows it.
///
/// Windows uses `MoveFileExW` with `MOVEFILE_REPLACE_EXISTING`, the same
/// primitive Explorer uses; if that fails (an antivirus or an open handle), the
/// fallback copies the bytes into the existing file and removes the temporary
/// one. That fallback is not atomic, which is why it is the fallback.
fn replace_file(tmp: &Path, target: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        if windows_move(tmp, target).is_ok() {
            return Ok(());
        }

        copy_over(tmp, target)?;
        std::fs::remove_file(tmp)?;
        return Ok(());
    }

    #[cfg(not(windows))]
    {
        std::fs::rename(tmp, target)
    }
}

/// `MoveFileExW` wrapper; see [`replace_file`].
#[cfg(windows)]
fn windows_move(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;

    const MOVEFILE_REPLACE_EXISTING: u32 = 0x1;
    const MOVEFILE_WRITE_THROUGH: u32 = 0x8;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
    }

    let from: Vec<u16> = from.as_os_str().encode_wide().chain(Some(0)).collect();
    let to: Vec<u16> = to.as_os_str().encode_wide().chain(Some(0)).collect();

    let moved = unsafe {
        MoveFileExW(
            from.as_ptr(),
            to.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };

    if moved == 0 {
        return Err(std::io::Error::last_os_error());
    }

    Ok(())
}

/// Truncates `target` and copies `tmp` into it, byte for byte.
fn copy_over(tmp: &Path, target: &Path) -> std::io::Result<()> {
    let mut source = File::open(tmp)?;
    let mut destination = OpenOptions::new()
        .write(true)
        .truncate(true)
        .create(true)
        .open(target)?;

    std::io::copy(&mut source, &mut destination)?;
    destination.sync_all()
}

/// Returns a window of whole lines from a large file.
///
/// The first call builds a sparse index (every [`INDEX_BLOCK_LINES`] lines);
/// later calls seek straight into the block that contains `first_line`. The
/// window is capped at [`WINDOW_BYTES`] and cut at a UTF-8 boundary so the
/// frontend can decode a partial response without replacement characters.
#[tauri::command]
#[specta::specta]
pub async fn line_window(
    path: String,
    first_line: u32,
    count: u32,
    state: State<'_, IoState>,
) -> Result<LineWindow, AppError> {
    let indexes = state.indexes.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let path = checked_path(&path)?;
        window_of(&path, &indexes, first_line, count)
    })
    .await
    .map_err(|error| AppError::Internal(format!("line_window task failed: {error}")))?
}

/// Blocking half of [`line_window`].
fn window_of(
    path: &Path,
    indexes: &Mutex<HashMap<PathBuf, Arc<SparseIndex>>>,
    first_line: u32,
    count: u32,
) -> Result<LineWindow, AppError> {
    let index = {
        let mut guard = indexes.lock().unwrap_or_else(|poison| poison.into_inner());

        match guard.get(path) {
            Some(index) => index.clone(),
            None => {
                let index = Arc::new(build_index(path)?);
                guard.insert(path.to_path_buf(), index.clone());
                index
            }
        }
    };

    if index.lines == 0 || first_line >= index.lines {
        return Ok(LineWindow {
            lines: Vec::new(),
            first_line,
            at_eof: true,
            total_lines: 0,
            truncated: false,
        });
    }

    // Line numbers are 0-based: `offsets[i]` starts line `i * 1024`.
    let block = (first_line / INDEX_BLOCK_LINES) as usize;
    let block_line = block as u32 * INDEX_BLOCK_LINES;
    let start = index.offsets[block];

    let mut file = File::open(path).map_err(|error| io_error(path, error))?;
    file.seek(SeekFrom::Start(start))
        .map_err(|error| io_error(path, error))?;

    let mut bytes = Vec::with_capacity(WINDOW_BYTES);
    file.take(WINDOW_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| io_error(path, error))?;

    let eof = bytes.len() <= WINDOW_BYTES;
    if !eof {
        bytes.truncate(WINDOW_BYTES);
    }

    // A multi-byte character may straddle the cut; step back to its start.
    while !eof && !bytes.is_empty() && std::str::from_utf8(&bytes).is_err() {
        bytes.pop();
    }

    let text = String::from_utf8_lossy(&bytes).into_owned();
    let mut lines: Vec<String> = text.split_inclusive('\n').map(str::to_owned).collect();

    // Drop the final element when it is a partial line: the window stopped
    // before its newline and the caller can fetch it with the next window.
    let mut truncated = false;
    if !eof && !text.ends_with('\n') && !lines.is_empty() {
        lines.pop();
        truncated = true;
    }

    let skip = first_line.saturating_sub(block_line) as usize;
    let mut lines: Vec<String> = lines.into_iter().skip(skip).take(count as usize).collect();

    // Trim the terminator so each entry is exactly one line; the viewer adds
    // its own separators when copying.
    for line in &mut lines {
        if line.ends_with('\n') {
            line.pop();
            if line.ends_with('\r') {
                line.pop();
            }
        }
    }

    let at_eof = eof && first_line + lines.len() as u32 >= index.lines;

    Ok(LineWindow {
        lines,
        first_line,
        at_eof,
        total_lines: index.lines,
        truncated,
    })
}

/// Scans the file once and records every 1024th line's byte offset.
fn build_index(path: &Path) -> Result<SparseIndex, AppError> {
    let mut file = File::open(path).map_err(|error| io_error(path, error))?;
    let mut buffer = vec![0u8; 1024 * 1024];
    let mut offsets = vec![0u64];
    let mut position = 0u64;
    let mut line = 0u32;
    let mut last_was_newline = false;

    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| io_error(path, error))?;

        if read == 0 {
            break;
        }

        for byte in &buffer[..read] {
            if *byte == b'\n' {
                line += 1;

                if line % INDEX_BLOCK_LINES == 0 {
                    offsets.push(position + 1);
                }

                last_was_newline = true;
            } else {
                last_was_newline = false;
            }

            position += 1;
        }
    }

    // The trailing newline terminates the last line instead of opening an empty
    // one, matching how editors count lines.
    let lines = if position == 0 {
        0
    } else if last_was_newline {
        line
    } else {
        line + 1
    };

    Ok(SparseIndex { offsets, lines })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("azulene-io-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn detects_bom_and_utf16_encodings() {
        assert_eq!(detect_encoding(b"\xEF\xBB\xBFhello").0, Encoding::Utf8Bom);
        assert_eq!(detect_encoding(b"\xFF\xFEh\0i\0").0, Encoding::Utf16Le);
        assert_eq!(detect_encoding(b"\xFE\xFF\0h\0i").0, Encoding::Utf16Be);
        assert_eq!(detect_encoding(b"plain text").0, Encoding::Utf8);
        assert_eq!(detect_encoding(&[0xff, 0xfe, 0x00]).0, Encoding::Utf16Le);
        assert_eq!(detect_encoding(b"\xFF\xFE\0\0h\0\0\0").0, Encoding::Utf32Le);
        assert_eq!(detect_encoding(b"\0\0\xFE\xFF\0\0\0h").0, Encoding::Utf32Be);
    }

    #[test]
    fn detects_legacy_encodings_and_other() {
        // "中文" in GBK.
        let gbk = [0xD6, 0xD0, 0xCE, 0xC4];
        assert_eq!(detect_encoding(&gbk).0, Encoding::Gbk);

        // A Windows-1251 Russian word (not valid UTF-8).
        let cp1251 = [0xCF, 0xF0, 0xE8, 0xE2, 0xE5, 0xF2];
        assert_eq!(detect_encoding(&cp1251).0, Encoding::Other);
        assert_eq!(detect_encoding(&cp1251).1, "windows-1251");
    }

    #[test]
    fn detects_mixed_line_endings() {
        assert_eq!(detect_eol(b"a\r\nb\r\n"), Eol::Crlf);
        assert_eq!(detect_eol(b"a\nb\n"), Eol::Lf);
        assert_eq!(detect_eol(b"a\rb\r"), Eol::Cr);
        assert_eq!(detect_eol(b"a\r\nb\n"), Eol::Mixed);
        assert_eq!(detect_eol(b"a\rb\n"), Eol::Mixed);
    }

    #[test]
    fn ignores_a_line_ending_split_by_the_probe() {
        // A truncated head ending in `\r` must not count as a bare CR: the `\n`
        // that completes it sits past the probe boundary.
        let sample = eol_sample(b"a\r\nb\r", b"", false);
        assert_eq!(detect_eol(&sample), Eol::Crlf);

        // A tail starting with the second half of a CRLF must not count as LF.
        let sample = eol_sample(b"a\r\n", b"\nb\r\n", false);
        assert_eq!(detect_eol(&sample), Eol::Crlf);

        // The final byte of a complete sample is a real CR.
        assert_eq!(detect_eol(&eol_sample(b"a\r", b"", true)), Eol::Cr);
    }

    #[test]
    fn ignores_a_wide_line_ending_split_by_the_probe() {
        // UTF-16 LE "a\r\nb\r": the trailing CR is cut from its LF past the
        // probe boundary, so it must not count as a bare CR.
        let head = b"a\0\r\0\n\0b\0\r\0";
        assert_eq!(detect_wide_eol(head, Encoding::Utf16Le, false), Eol::Crlf);
        assert_eq!(detect_wide_eol(head, Encoding::Utf16Le, true), Eol::Mixed);
    }

    #[test]
    fn samples_the_longest_line() {
        assert_eq!(sample_max_line_len(b"ab\ncdefg\nhi"), 5);
        assert_eq!(sample_max_line_len(b""), 0);
    }

    #[test]
    fn save_round_trip_replaces_the_file() {
        let dir = temp_dir("round-trip");
        let target = dir.join("note.txt");
        std::fs::write(&target, b"old").unwrap();

        let base = stat_of(&target).unwrap();
        let session_id = "test-session".to_string();
        let tmp = dir.join(format!(".azulene-tmp-{session_id}"));
        let mut file = File::create(&tmp).unwrap();
        file.write_all(b"new content").unwrap();

        let sessions = Mutex::new(HashMap::from([(
            session_id.clone(),
            SaveSessionState {
                path: target.clone(),
                tmp,
                file: Some(file),
                written: 12,
                force: false,
                base,
            },
        )]));

        let state = IoState {
            sessions: Arc::new(sessions),
            ..IoState::default()
        };

        match commit_save(&state, &session_id).unwrap() {
            SaveCommitResult::Committed { .. } => {}
            other => panic!("expected a commit, got {other:?}"),
        }

        assert_eq!(std::fs::read_to_string(&target).unwrap(), "new content");
    }

    #[test]
    fn commit_reports_an_external_change() {
        let dir = temp_dir("conflict");
        let target = dir.join("note.txt");
        std::fs::write(&target, b"base").unwrap();

        let base = stat_of(&target).unwrap();
        let session_id = "conflict-session".to_string();
        let tmp = dir.join(format!(".azulene-tmp-{session_id}"));
        let file = File::create(&tmp).unwrap();

        let sessions = Mutex::new(HashMap::from([(
            session_id.clone(),
            SaveSessionState {
                path: target.clone(),
                tmp: tmp.clone(),
                file: Some(file),
                written: 0,
                force: false,
                base,
            },
        )]));

        let state = IoState {
            sessions: Arc::new(sessions),
            ..IoState::default()
        };

        // Someone else writes after the base was captured.
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(&target, b"external").unwrap();

        match commit_save(&state, &session_id).unwrap() {
            SaveCommitResult::Conflict { .. } => {}
            other => panic!("expected a conflict, got {other:?}"),
        }

        assert!(!tmp.exists(), "the temporary file is cleaned up");
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "external");
    }

    #[test]
    fn line_window_reads_whole_lines() {
        let dir = temp_dir("window");
        let target = dir.join("big.txt");
        let mut text = String::new();
        for index in 0..3000 {
            text.push_str(&format!("line {index}\n"));
        }
        std::fs::write(&target, text).unwrap();

        let indexes = Mutex::new(HashMap::new());
        let window = window_of(&target, &indexes, 1023, 4).unwrap();

        assert_eq!(window.lines[0], "line 1023");
        assert_eq!(window.lines[3], "line 1026");
        assert!(!window.at_eof);

        let end = window_of(&target, &indexes, 2998, 10).unwrap();
        assert_eq!(end.lines.len(), 2);
        assert!(end.at_eof);
    }
}
