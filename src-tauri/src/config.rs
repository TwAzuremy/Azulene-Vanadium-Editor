use std::sync::Mutex;

use serde::{Serialize, Deserialize};
use tauri::{AppHandle};

use crate::error::{AppError, FsError};
use crate::utils::layered_fs::LayeredFs;

const CONFIG_REL: &str = "config.json";

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct AppConfig {
    pub test: String
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct ConfigPatch {
    pub test: Option<String>
}

// Default settings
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

pub fn save(app: &AppHandle, cfg: &AppConfig) -> Result<(), AppError> {
    LayeredFs::new(app.clone())
        .write_user_json(CONFIG_REL, cfg)
        .map(|_| ())
        .map_err(|e| AppError::Internal(e.to_string()))
}

pub fn load(app: &AppHandle) -> AppConfig {
    let fs = LayeredFs::new(app.clone());

    match fs.read_json::<AppConfig>(CONFIG_REL) {
        Ok(cfg) => cfg,
        // There’s a file but the content is corrupted:
        // stick with the original behavior—not overwriting user files, revert to default values.
        Err(FsError::Parse(path, e)) => {
            eprintln!("Failed to parse {path}, using default values: {e}");
            AppConfig::default()
        }

        // Other cases:
        // use the default value and overwrite the original configuration file.
        Err(e) => {
            eprintln!("Failed to load config, writing defaults: {e}");
            let cfg = AppConfig::default();
            let _ = save(app, &cfg);

            cfg
        }
    }
}