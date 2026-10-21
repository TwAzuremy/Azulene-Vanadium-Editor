use chrono::Local;
use std::sync::Mutex;
use tauri::{Manager, Wry};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind, log};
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

fn log_level() -> log::LevelFilter {
    // Allow environment variables to be overridden for easy temporary checks online
    if let Ok(v) = std::env::var("APP_LOG_LEVEL") {
        if let Ok(l) = v.parse::<log::LevelFilter>() {
            return l;
        }
    }
    // Compile-time check: use Debug for dev, Info for release
    if cfg!(debug_assertions) {
        log::LevelFilter::Debug
    } else {
        log::LevelFilter::Info
    }
}

fn short_target(target: &str) -> &str {
    if target.starts_with("webview::") { "webview" } else { target }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = make_builder();
    let timestamp = Local::now().format("%Y-%m-%d_%H-%M-%S");
    let level = log_level();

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
                        file_name: Some(format!("{timestamp}")),
                    }),
                    // Forward to webview console
                    Target::new(TargetKind::Webview),
                ])
                .format(|out, message, record| {
                    out.finish(format_args!(
                        "[{}][{}][{}][{}] {}",
                        Local::now().format("%Y-%m-%d"),
                        Local::now().format("%H:%M:%S"),
                        short_target(record.target()),
                        record.level(),
                        message
                    ))
                })
                .level(level)
                .level_for("tauri::ipc", log::LevelFilter::Info)
                // 50 KB
                .max_file_size(50_000)
                .rotation_strategy(RotationStrategy::KeepAll)
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(builder.invoke_handler())
        .setup(move |app| {
            log::info!("App starting!");
            log::info!(
                "version = {}, os = {}",
                env!("CARGO_PKG_VERSION"),
                std::env::consts::OS
            );

            let cfg = config::load(app.handle());
            app.manage(config::ConfigState(Mutex::new(cfg)));

            let fs = utils::layered_fs::LayeredFs::new(app.handle().clone());
            app.manage(commands::lang::FsState(fs));

            builder.mount_events(app);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|_app_handle, event| match event {
            tauri::RunEvent::Exit => {
                log::info!("App exited! Thank you.");
                log::logger().flush();
            }

            _ => {}
        });
}
