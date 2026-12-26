//! Custom background image storage.
//!
//! The picture is copied next to `config.json` into the user layer, so it moves
//! with the rest of the settings and survives upgrades. Only the file *name* is
//! persisted ([`crate::config::AppConfig::background_image`]); the frontend asks
//! the asset protocol to paint it.
//!
//! Copying is deliberately done in Rust rather than the frontend: the dialog
//! plugin only returns a path, and the user layer is reachable through
//! [`LayeredFs`] — the frontend has no direct filesystem access.

use tauri::State;
use tauri_plugin_log::log;

use crate::error::AppError;
use crate::utils::layered_fs::{FsState, LayeredFs};

/// File stem of the stored image. The extension is preserved so the asset
/// protocol can infer the MIME type from the path alone.
const BACKGROUND_STEM: &str = "background";

/// Formats the picker accepts, lower-cased.
const ALLOWED_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "webp", "gif", "bmp"];

/// Refuse images above this size: they would be copied on every upload and
/// decoded by the compositor on every start.
const MAX_IMAGE_BYTES: u64 = 32 * 1024 * 1024;

/// Returns the lower-cased extension of `path`, if it has one.
///
/// Splits on the last `.` of the final path segment so a dotted directory
/// (`C:\images.v2\cover`) contributes nothing.
fn extension_of(path: &str) -> Option<String> {
    let name = path.rsplit(['/', '\\']).next().unwrap_or(path);
    let (stem, extension) = name.rsplit_once('.')?;
    if stem.is_empty() || extension.is_empty() {
        return None;
    }
    Some(extension.to_ascii_lowercase())
}

/// Copies the picked picture into the user layer and returns its file name.
///
/// The previous `background.*` file is removed afterwards, so switching from a
/// PNG to a JPEG cannot leave a stale image behind. Returns
/// [`AppError::Validation`] for an unsupported extension, an empty file or one
/// above [`MAX_IMAGE_BYTES`]; filesystem failures surface through
/// [`AppError::from`] on [`FsError`].
#[tauri::command]
#[specta::specta]
pub fn import_background_image(fs: State<'_, FsState>, source: String) -> Result<String, AppError> {
    let extension = extension_of(&source).ok_or_else(|| {
        AppError::Validation(format!("background image has no file extension: {source}"))
    })?;

    if !ALLOWED_EXTENSIONS.contains(&extension.as_str()) {
        return Err(AppError::Validation(format!(
            "unsupported background image format: .{extension}"
        )));
    }

    let metadata = std::fs::metadata(&source).map_err(|error| {
        AppError::Internal(format!(
            "failed to inspect background image {source}: {error}"
        ))
    })?;

    if metadata.len() == 0 {
        return Err(AppError::Validation(String::from(
            "the selected background image is empty",
        )));
    }

    if metadata.len() > MAX_IMAGE_BYTES {
        return Err(AppError::Validation(format!(
            "the selected background image is larger than {} MiB",
            MAX_IMAGE_BYTES / (1024 * 1024)
        )));
    }

    let bytes = std::fs::read(&source).map_err(|error| {
        AppError::Internal(format!("failed to read background image {source}: {error}"))
    })?;

    let file = format!("{BACKGROUND_STEM}.{extension}");
    fs.0.write_user(&file, &bytes)?;

    // Drop the other spellings so the directory holds exactly one background.
    for other in ALLOWED_EXTENSIONS {
        if other == extension {
            continue;
        }
        let _ = fs.0.remove_user(&format!("{BACKGROUND_STEM}.{other}"));
    }

    log::info!(
        "background image imported: file = {file}, bytes = {}",
        bytes.len()
    );
    Ok(file)
}

/// Deletes every stored `background.*` file.
///
/// Removal is deliberately idempotent and independent of `file`: the caller
/// passes the configured name for the log, but the command sweeps all accepted
/// extensions so a config file that lost its extension cannot strand an image.
#[tauri::command]
#[specta::specta]
pub fn remove_background_image(fs: State<'_, FsState>, file: String) -> Result<(), AppError> {
    sweep_stored_images(&fs.0);

    log::info!("background image removed: configured file = {file:?}");
    Ok(())
}

/// Best-effort sweep of the stored background files.
///
/// Shared with the appearance reset: clearing `AppConfig::background_image` would
/// otherwise leave an unreferenced image in the user layer forever. Failures are
/// ignored on purpose — a locked file must not fail the surrounding config write.
pub(crate) fn sweep_stored_images(fs: &LayeredFs) {
    for extension in ALLOWED_EXTENSIONS {
        let _ = fs.remove_user(&format!("{BACKGROUND_STEM}.{extension}"));
    }
}

#[cfg(test)]
mod tests {
    use super::extension_of;

    #[test]
    fn extension_is_lower_cased() {
        assert_eq!(
            extension_of("C:\\pics\\Cover.PNG"),
            Some(String::from("png"))
        );
        assert_eq!(extension_of("/tmp/a.b.jpeg"), Some(String::from("jpeg")));
    }

    #[test]
    fn extension_needs_a_name_and_suffix() {
        assert_eq!(extension_of("C:\\pics.v2\\cover"), None);
        assert_eq!(extension_of("C:\\pics\\cover."), None);
        assert_eq!(extension_of(".hidden"), None);
    }
}
