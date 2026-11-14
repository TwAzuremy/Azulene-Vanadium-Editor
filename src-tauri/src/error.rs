//! Application error types.
//!
//! [`AppError`] is the public surface (`Serialize` + `specta::Type`), returned
//! from commands and mirrored to TypeScript. [`FsError`] is internal to the
//! layered filesystem: it keeps the path and the underlying error separately,
//! and maps to `AppError` at the IPC boundary via [`From`] — so the filesystem
//! layer can evolve without changing the wire format.
//!
//! Wire format, tagged with `kind` and `message`:
//!
//! ```json
//! { "kind": "notFound",    "message": "config.json" }
//! { "kind": "validation",  "message": "name must not be empty" }
//! { "kind": "io",          "message": "/path: permission denied" }
//! ```

/// Public error returned from Tauri commands.
///
/// `kind` lets the frontend switch on the category without string-matching the
/// message, which is for display/logging.
#[derive(Debug, thiserror::Error, serde::Serialize, specta::Type)]
// Tagged enum: `{ "kind": <variant>, "message": <payload> }` — the ergonomic
// shape for a discriminated union in TS.
#[serde(tag = "kind", content = "message")]
pub enum AppError {
    /// The requested item (file, record, …) was not found.
    #[error("not found: {0}")]
    NotFound(String),

    /// Input failed validation. Prefer specific, actionable messages — they are
    /// shown to the user.
    #[error("validation failed: {0}")]
    Validation(String),

    /// A create or rename targeted a name a **file** already owns.
    ///
    /// Separate from [`AppError::AlreadyExistsFolder`] so the frontend can name
    /// the entry that is in the way without parsing the message.
    #[error("already exists as a file: {0}")]
    AlreadyExistsFile(String),

    /// A create or rename targeted a name a **folder** already owns.
    #[error("already exists as a folder: {0}")]
    AlreadyExistsFolder(String),

    /// An unexpected internal failure. Avoid leaking secrets; log the details
    /// and return something terse.
    #[error("internal: {0}")]
    Internal(String),

    /// The caller is not allowed to perform the operation (e.g. unsafe path).
    #[error("forbidden: {0}")]
    Forbidden(String),

    /// An I/O operation failed. The underlying [`std::io::Error`] is flattened
    /// to a `String` so the enum stays serializable.
    #[error("io: {0}")]
    Io(String),

    /// Parsing failed (JSON, config file, …); flattened to a `String` for the
    /// same reason as [`AppError::Io`].
    #[error("parse: {0}")]
    Parse(String),
}

/// Internal filesystem error carrying structured context.
///
/// Keeps the offending path and the underlying error apart so intermediate
/// layers can inspect or log them. Not `Serialize` — convert via [`From`] at the
/// IPC boundary.
#[derive(Debug, thiserror::Error)]
pub enum FsError {
    /// Invalid path: absolute path, traversal (`..`), forbidden prefix, NUL
    /// byte, drive letter, or otherwise unsafe relative path.
    ///
    /// Payload is the offending path as provided by the caller.
    #[error("forbidden path: {0}")]
    Forbidden(String),

    /// Absent from both the user layer and the resource layer.
    ///
    /// Payload is the relative path that was looked up.
    #[error("file not found (user or resource): {0}")]
    NotFound(String),

    /// The file was found but could not be read/written (permissions, hardware
    /// error, invalid UTF-8, …).
    ///
    /// Payload is `(path, source error)`.
    #[error("io error at {0}: {1}")]
    Io(String, std::io::Error),

    /// The file was read but its contents are not valid for the expected
    /// format (e.g. malformed JSON).
    ///
    /// The parser error is stringified because `serde_json::Error` is neither
    /// `Clone` nor part of the public contract.
    #[error("parse error at {0}: {1}")]
    Parse(String, String),
}

/// Converts an internal [`FsError`] into the public [`AppError`].
///
/// The only place where `FsError` variants map onto `AppError` ones, which keeps
/// the wire format stable if `FsError` gains variants later.
///
/// [`FsError::Io`] and [`FsError::Parse`] join path and error as
/// `"{path}: {err}"` so both survive the lossy conversion.
impl From<FsError> for AppError {
    fn from(e: FsError) -> Self {
        match e {
            // Safety violations map 1:1 to the public `Forbidden`.
            FsError::Forbidden(p) => AppError::Forbidden(p),
            // Missing-file semantics map 1:1 to the public `NotFound`.
            FsError::NotFound(p) => AppError::NotFound(p),
            // `std::io::Error` is not serializable; stringify and prefix the
            // path for a useful message.
            FsError::Io(p, err) => AppError::Io(format!("{p}: {err}")),
            // Same rationale as `Io`: flatten to a single message.
            FsError::Parse(p, e) => AppError::Parse(format!("{p}: {e}")),
        }
    }
}
