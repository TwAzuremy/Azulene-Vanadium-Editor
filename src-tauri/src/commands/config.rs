use tauri::State;

use crate::config::{AppConfig, ConfigState};
use crate::error::AppError;

#[tauri::command]
#[specta::specta]
pub fn get_config(state: State<'_, ConfigState>) -> Result<AppConfig, AppError> {
    Ok(state.0.lock().unwrap().clone())
}