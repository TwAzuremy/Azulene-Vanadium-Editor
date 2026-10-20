use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Serialize, Deserialize};
use tauri::{AppHandle, Manager};

use crate::error::AppError;

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct AppConfig {
    pub test: String
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct ConfigPatch {
    pub test: Option<String>
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            test: "123".to_string()
        }
    }
}

impl AppConfig {
    pub fn apply(&mut self, patch: ConfigPatch) {
        if let Some(v) = patch.test { self.test = v; }
    }
}

pub struct ConfigState(pub Mutex<AppConfig>);

pub fn config_path(app: &AppHandle) -> Result<PathBuf, AppError> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| AppError::Internal(e.to_string()))?;
    fs::create_dir_all(&dir).map_err(|e| AppError::Internal(e.to_string()))?;

    Ok(dir.join("config.json"))
}

pub fn save(app: &AppHandle, cfg: &AppConfig) -> Result<(), AppError> {
    let path = config_path(app)?;
    let json = serde_json::to_string_pretty(cfg).map_err(|e| AppError::Internal(e.to_string()))?;
    let tmp = path.with_extension("tmp.json");

    fs::write(&tmp, json).map_err(|e| AppError::Internal(e.to_string()))?;
    fs::rename(&tmp, &path).map_err(|e| AppError::Internal(e.to_string()))?;

    Ok(())
}

pub fn load(app: &AppHandle) -> AppConfig {
    let Ok(path) = config_path(app) else {
        return AppConfig::default();
    };

    match fs::read_to_string(&path) {
        Ok(s) => serde_json::from_str(&s).unwrap_or_else(|e| {
            eprintln!("Failed to parse config.json, using default values: {e}");
            AppConfig::default()
        }),
        Err(e) => {
            let cfg = AppConfig::default();
            let _ = save(app, &cfg);

            cfg
        }
    }
}