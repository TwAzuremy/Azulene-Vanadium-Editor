#[derive(Debug, thiserror::Error, serde::Serialize, specta::Type)]
#[serde(tag = "kind", content = "message")]
pub enum AppError {
    #[error("not found: {0}")]
    NotFound(String),
    #[error("validation failed: {0}")]
    Validation(String),
    #[error("internal: {0}")]
    Internal(String),
    #[error("forbidden: {0}")]
    Forbidden(String),
    #[error("io: {0}")]
    Io(String),
    #[error("parse: {0}")]
    Parse(String),
}

#[derive(Debug)]
pub enum FsError {
    // Invalid path (absolute path / traversal / prefix mismatch)
    Forbidden(String),
    // Neither the user directory nor the resource directory exists
    NotFound(String),
    // Found it but failed to read (permissions, etc.)
    Io(String, std::io::Error),
    // JSON parsing failed
    Parse(String, String)
}

impl From<FsError> for AppError {
    fn from(e: FsError) -> Self {
        match e {
            FsError::Forbidden(p) => AppError::Forbidden(p),
            FsError::NotFound(p)  => AppError::NotFound(p),
            FsError::Io(p, err)   => AppError::Io(format!("{p}: {err}")),
            FsError::Parse(p, e)  => AppError::Parse(format!("{p}: {e}")),
        }
    }
}