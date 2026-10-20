use tauri::Wry;
use tauri_specta::{Builder, collect_commands};

pub mod user;
pub mod config;

pub fn register_all(builder: Builder<Wry>) -> Builder<Wry> {
    builder.commands(collect_commands![
        user::greet,
        config::get_config,
        config::set_config,
        config::update_config,
    ])
}
