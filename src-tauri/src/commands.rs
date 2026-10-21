use tauri::Wry;
use tauri_specta::{Builder, collect_commands};

mod user;
mod config;
pub(crate) mod lang;

pub fn register_all(builder: Builder<Wry>) -> Builder<Wry> {
    builder.commands(collect_commands![
        user::greet,
        config::get_config,
        config::set_config,
        config::update_config,
        lang::read_lang,
    ])
}
