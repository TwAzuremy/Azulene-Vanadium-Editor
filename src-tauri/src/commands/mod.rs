use tauri::Wry;
use tauri_specta::{Builder, Commands};

pub mod user;

pub fn register_all(builder: Builder<Wry>) -> Builder<Wry> {
    let builder = user::register(builder);

    builder
}
