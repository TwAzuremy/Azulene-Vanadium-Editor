use std::collections::HashMap;
use crate::utils::layered_fs::LayeredFs;
use crate::error::AppError;
use tauri::State;

pub type LangPack = HashMap<String, String>;

pub struct FsState(pub LayeredFs);

fn rel(code: &str) -> String { format!("lang/{code}.json") }

#[tauri::command]
#[specta::specta]
pub fn read_lang(fs: State<'_, FsState>, code: String) -> Result<LangPack, AppError> {
    fs.0.read_json(&rel(&code)).map_err(Into::into)
}