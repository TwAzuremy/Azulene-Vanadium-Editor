use std::sync::Mutex;
use tauri::{Manager, Wry};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind};
use tauri_specta::Builder;

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
mod commands;
mod config;
mod error;
mod utils;

pub fn make_builder() -> Builder<Wry> {
    let builder = Builder::<Wry>::new();
    let builder = commands::register_all(builder);

    builder
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = make_builder();

    #[cfg(debug_assertions)]
    builder
        .export(
            specta_typescript::Typescript::default(),
            "../src/bindings.ts",
        )
        .expect("Failed to export typescript bindings");

    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir {
                        file_name: Some("app".into())
                    }),
                    // Forward to webview console
                    Target::new(TargetKind::Webview)
                ])
                .level(tauri_plugin_log::log::LevelFilter::Info)
                // 50 KB
                .max_file_size(50_000)
                .rotation_strategy(RotationStrategy::KeepAll)
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(builder.invoke_handler())
        .setup(move |app| {
            let cfg = config::load(app.handle());
            app.manage(config::ConfigState(Mutex::new(cfg)));

            let fs = utils::layered_fs::LayeredFs::new(app.handle().clone());
            app.manage(commands::lang::FsState(fs));

            builder.mount_events(app);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
