use crate::error::AppError;

#[tauri::command]
#[specta::specta]
pub fn greet(name: String) -> Result<String, AppError> {
    if name.trim().is_empty() {
        return Err(AppError::NotFound("Name cannot be empty".to_string()));
    }

    Ok(format!("Hello, {name}! You've been greeted from Rust!"))
}
