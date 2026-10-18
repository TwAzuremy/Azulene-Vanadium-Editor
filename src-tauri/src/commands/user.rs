use crate::error::AppError;
use tauri_specta::{Commands, collect_commands};

#[tauri::command]
#[specta::specta]
pub fn greet(name: String) -> Result<String, AppError> {
    // format!("Hello, {name}! You've been greeted from Rust!")

    if name.trim().is_empty() {
        return Err(AppError::NotFound("Name cannot be empty".to_string()));
    }

    Ok(format!("Hello, {name}! You've been greeted from Rust!"))
}

pub fn commands() -> Commands<tauri::Wry> {
    collect_commands![greet]
}
