//! # Application error types
//!
//! This module defines two error enums used across the app:
//!
//! - [`AppError`] — the **public** error surface. It is `Serialize` +
//!   `specta::Type`, so it can be returned from Tauri commands directly and
//!   have its shape mirrored to the TypeScript frontend.
//! - [`FsError`] — an **internal** error type used by the layered filesystem
//!   ([`crate::fs::LayeredFs`]). It preserves structured context (path +
//!   underlying error) that would be lossy in `AppError`, and converts into
//!   `AppError` at the boundary via [`From`].
//!
//! Keeping the two separate means the filesystem layer can evolve without
//! changing the wire format the frontend depends on.
//!
//! ## Wire format
//!
//! [`AppError`] is serialized with an *internally tagged* representation:
//!
//! ```json
//! { "kind": "notFound",    "message": "config.json" }
//! { "kind": "validation",  "message": "name must not be empty" }
//! { "kind": "io",          "message": "/path: permission denied" }
//! ```
//!
//! The tag field is `kind` and the payload field is `message`, matching the
//! `#[serde(tag = "kind", content = "message")]` attribute below.

/// Public error returned from Tauri commands.
///
/// Each variant carries a human-readable string. The `kind` tag lets the
/// frontend switch on the category without string-matching the message, while
/// `message` is meant for display/logging.
///
/// # Variants
/// - [`AppError::NotFound`] — a requested entity does not exist.
/// - [`AppError::Validation`] — user-supplied input failed validation.
/// - [`AppError::Internal`] — unexpected internal failure.
/// - [`AppError::Forbidden`] — the operation or path is not permitted.
/// - [`AppError::Io`] — a filesystem / OS operation failed.
/// - [`AppError::Parse`] — text could not be parsed (e.g. malformed JSON).
///
/// # Derives
/// - `Debug` — for `dbg!` / logging.
/// - `thiserror::Error` — provides `Display` via the `#[error(...)]` attrs.
/// - `serde::Serialize` — lets it cross the Tauri IPC boundary.
/// - `specta::Type` — exports the shape to TypeScript.
#[derive(Debug, thiserror::Error, serde::Serialize, specta::Type)]
// Internally tagged enum: `{ "kind": <variant>, "message": <payload> }`.
// This is the most ergonomic shape for a discriminated union in TS.
#[serde(tag = "kind", content = "message")]
pub enum AppError {
    /// The requested item (file, record, …) was not found.
    #[error("not found: {0}")]
    NotFound(String),

    /// Input failed validation. Prefer specific, actionable messages here —
    /// they are shown to the user.
    #[error("validation failed: {0}")]
    Validation(String),

    /// An unexpected internal failure. Avoid leaking secrets in the message;
    /// log the details and return something terse to the frontend.
    #[error("internal: {0}")]
    Internal(String),

    /// The caller is not allowed to perform the operation (e.g. unsafe path).
    #[error("forbidden: {0}")]
    Forbidden(String),

    /// An I/O operation failed. Usually wraps an [`std::io::Error`], but the
    /// underlying type is flattened to a `String` so the enum stays `Clone`-
    /// friendly and serializable.
    #[error("io: {0}")]
    Io(String),

    /// Parsing failed (JSON, config file, …). The underlying error is
    /// flattened to a `String` for the same reason as [`AppError::Io`].
    #[error("parse: {0}")]
    Parse(String),
}

/// Internal filesystem error carrying structured context.
///
/// Unlike [`AppError`], this keeps the underlying [`std::io::Error`] and the
/// offending path separate, so intermediate layers can inspect or log them
/// precisely. It is not `Serialize` — convert to [`AppError`] at the IPC
/// boundary using [`From`].
///
/// # Variants
/// - [`FsError::Forbidden`] — the relative path failed safety checks
///   (absolute path, `..` traversal, drive letter, NUL byte, …).
/// - [`FsError::NotFound`] — neither the user layer nor the bundled resource
///   layer contained the file.
/// - [`FsError::Io`] — the file was located but an I/O operation failed
///   (permissions, disk error, invalid UTF-8, …).
/// - [`FsError::Parse`] — the file was read but its contents could not be
///   parsed as the requested format.
#[derive(Debug)]
pub enum FsError {
    /// Invalid path: absolute path, traversal (`..`), forbidden prefix, NUL
    /// byte, drive letter, or otherwise unsafe relative path.
    ///
    /// Payload is the offending path as provided by the caller.
    Forbidden(String),

    /// The file exists in neither the user layer nor the resource layer.
    ///
    /// Payload is the relative path that was looked up.
    NotFound(String),

    /// The file was found but could not be read/written
    /// (permissions, hardware error, invalid UTF-8, …).
    ///
    /// Payload is `(path, source error)` so callers can inspect the
    /// underlying [`std::io::Error`].
    Io(String, std::io::Error),

    /// The file was read but its contents are not valid for the expected
    /// format (e.g. malformed JSON).
    ///
    /// Payload is `(path, parser message)`; the raw parser error is
    /// stringified because `serde_json::Error` is not `Clone` and not part
    /// of the public contract.
    Parse(String, String),
}

/// Converts an internal [`FsError`] into the public [`AppError`].
///
/// This is the **only** place where `FsError` variants map onto `AppError`
/// variants, which keeps the wire format stable even if `FsError` grows new
/// variants later.
///
/// For [`FsError::Io`] and [`FsError::Parse`], the path and the underlying
/// error are joined as `"{path}: {err}"` so both pieces of context survive
/// the lossy conversion.
impl From<FsError> for AppError {
    fn from(e: FsError) -> Self {
        match e {
            // Safety violations map 1:1 to the public `Forbidden`.
            FsError::Forbidden(p) => AppError::Forbidden(p),
            // Missing-file semantics map 1:1 to the public `NotFound`.
            FsError::NotFound(p) => AppError::NotFound(p),
            // `std::io::Error` is not serializable, so stringify it and prefix
            // with the path for a useful message.
            FsError::Io(p, err) => AppError::Io(format!("{p}: {err}")),
            // Same rationale as `Io`: flatten to a single message.
            FsError::Parse(p, e) => AppError::Parse(format!("{p}: {e}")),
        }
    }
}