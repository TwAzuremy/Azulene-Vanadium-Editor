use chrono::Local;
use std::sync::Mutex;
use tauri::{Manager, Wry};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind, log};
use tauri_specta::Builder;

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
mod commands;
mod config;
mod error;
mod search_exclusions;
mod utils;
use crate::utils::{everything, layered_fs};
pub use error::{AppError, FsError};

/// Creates the `tauri-specta` builder and registers all IPC commands on it.
///
/// Shared with the `bindings.ts` export binary so the exported command list and
/// the runtime one cannot drift; see [`commands::register_all`].
pub fn make_builder() -> Builder<Wry> {
    commands::register_all(Builder::<Wry>::new())
}

/// Resolves the active log level.
///
/// `APP_LOG_LEVEL` wins when set and parseable as a [`log::LevelFilter`], so
/// verbosity can be raised for a single run without a rebuild; an invalid value
/// is silently ignored. Otherwise `Debug` in debug builds, `Info` in release —
/// `cfg!` rather than `#[cfg]` so both branches stay type-checked.
fn log_level() -> log::LevelFilter {
    if let Ok(v) = std::env::var("APP_LOG_LEVEL") {
        if let Ok(l) = v.parse::<log::LevelFilter>() {
            return l;
        }
    }
    if cfg!(debug_assertions) {
        log::LevelFilter::Debug
    } else {
        log::LevelFilter::Info
    }
}

/// Collapses verbose module paths in log output.
///
/// The numerous `webview::*` targets map to plain `webview`, keeping the
/// `[target]` column readable; other targets pass through unchanged.
fn short_target(target: &str) -> &str {
    if target.starts_with("webview::") {
        "webview"
    } else {
        target
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = make_builder();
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
                    // A fixed name ("latest") means the truncate-on-start sweep
                    // in `setup` always finds exactly one current log file.
                    Target::new(TargetKind::LogDir {
                        file_name: Some("latest".to_string()),
                    }),
                    // Forward to the webview console so frontend devtools show
                    // the same lines as the terminal.
                    Target::new(TargetKind::Webview),
                ])
                // `Local::now()` is cheap next to the I/O around it; kept inline
                // for clarity.
                .format(|out, message, record| {
                    let now = Local::now();

                    out.finish(format_args!(
                        "[{}][{}][{}][{}] {}",
                        now.format("%Y-%m-%d"),
                        now.format("%H:%M:%S"),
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
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(builder.invoke_handler())
        .setup(move |app| {
            // `tauri_plugin_log` opens its file target in append mode with no
            // truncate-on-start option, so clear the previous run's files here,
            // before the plugin writes its first line. Errors are ignored on
            // purpose: log housekeeping must never prevent the app from starting.
            if let Ok(dir) = app.path().app_log_dir() {
                if let Ok(entries) = std::fs::read_dir(&dir) {
                    for entry in entries.flatten() {
                        let name = entry.file_name();
                        let name = name.to_string_lossy();

                        // Covers "latest.log" and rotated siblings such as
                        // "latest.1.log", so the whole previous run is cleared.
                        if name.starts_with("latest") {
                            // `truncate(true)` empties the file so the plugin's
                            // appends start at offset 0; `write(true)` is
                            // required for truncation to be permitted.
                            let _ = std::fs::OpenOptions::new()
                                .write(true)
                                .truncate(true)
                                .open(entry.path());
                        }
                    }
                }
            }

            log::info!("App starting!");
            log::info!(
                "version = {}, os = {}",
                env!("CARGO_PKG_VERSION"),
                std::env::consts::OS
            );

            // One shared `LayeredFs` per process: build it once up front so both
            // `config::load` and the managed `FsState` get the same instance — startup
            // must not construct a second one just to seed defaults.
            let fs = layered_fs::LayeredFs::new(app.handle().clone());

            // `config::load` never fails; it falls back to defaults and writes those
            // back through the `fs` it was given, so no extra `LayeredFs` is needed.
            let cfg = config::load(&fs);

            // Seeds `search-exclusions.json` beside `config.json` so the folder
            // list can be edited right away; every search re-reads the file, so a
            // later edit applies without a restart.
            let _ = search_exclusions::SearchExclusions::load(&fs);

            if let Some(window) = app.get_webview_window("main") {
                if cfg.is_maximized {
                    let _ = window.maximize();
                }

                let _ = window.show();
            }

            app.manage(config::ConfigState(Mutex::new(cfg)));
            app.manage(layered_fs::FsState(fs));
            // Resolves (but does not load) the Everything SDK here, so a search
            // after startup does not need to resolve paths on the hot path.
            app.manage(everything::EverythingState::new(app.handle()));

            builder.mount_events(app);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|_app_handle, event| match event {
            tauri::RunEvent::Exit => {
                log::info!("App exited! Thank you.");

                // The file target buffers writes and the process is about to
                // terminate; without this the last lines may be lost.
                log::logger().flush();
            }

            _ => {}
        });
}
