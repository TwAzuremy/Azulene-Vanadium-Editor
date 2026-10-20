use tauri::{AppHandle, State};

use crate::config::{AppConfig, ConfigPatch, ConfigState};
use crate::error::AppError;

#[tauri::command]
#[specta::specta]
pub fn get_config(state: State<'_, ConfigState>) -> Result<AppConfig, AppError> {
    Ok(state.0.lock().unwrap().clone())
}

#[tauri::command]
#[specta::specta]
pub fn set_config(
    app: AppHandle,
    state: State<'_, ConfigState>,
    config: AppConfig,
) -> Result<(), AppError> {
    crate::config::save(&app, &config)?;
    *state.0.lock().unwrap() = config;

    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn update_config(
    app: AppHandle,
    state: State<'_, ConfigState>,
    patch: ConfigPatch,
) -> Result<AppConfig, AppError> {
    let mut guard = state.0.lock().unwrap();
    let mut next = guard.clone();
    next.apply(patch);

    crate::config::save(&app, &next)?;
    *guard = next.clone();

    Ok(next)
}