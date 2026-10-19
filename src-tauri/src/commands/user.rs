use tauri::{Wry};
use crate::error::AppError;
use tauri_specta::{Builder, collect_commands};

#[tauri::command]
#[specta::specta]
pub fn greet(name: String) -> Result<String, AppError> {
    if name.trim().is_empty() {
        return Err(AppError::NotFound("Name cannot be empty".to_string()));
    }

    Ok(format!("Hello, {name}! You've been greeted from Rust!"))
}

pub fn register(builder: Builder<Wry>) -> Builder<Wry> {
    builder.commands(collect_commands![greet])
}
