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
    if let Ok(v) = std::env::var("APP_LOG_LEVEL")
        && let Ok(l) = v.parse::<log::LevelFilter>()
    {
        return l;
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
        .invoke_handler(commands::invoke_handler(builder.invoke_handler()))
        .setup(move |app| {
            let started = std::time::Instant::now();
            let log_dir = app.path().app_log_dir().ok();

            // `tauri_plugin_log` opens its file target in append mode with no
            // truncate-on-start option, so clear the previous run's files here,
            // before the plugin writes its first line. Errors are ignored on
            // purpose: log housekeeping must never prevent the app from starting.
            let mut truncated = 0usize;
            if let Some(dir) = &log_dir
                && let Ok(entries) = std::fs::read_dir(dir)
            {
                    for entry in entries.flatten() {
                        let name = entry.file_name();
                        let name = name.to_string_lossy();

                        // Covers "latest.log" and rotated siblings such as
                        // "latest.1.log", so the whole previous run is cleared.
                        if name.starts_with("latest") {
                            // `truncate(true)` empties the file so the plugin's
                            // appends start at offset 0; `write(true)` is
                            // required for truncation to be permitted.
                            match std::fs::OpenOptions::new()
                                .write(true)
                                .truncate(true)
                                .open(entry.path())
                            {
                                Ok(_) => truncated += 1,
                                Err(error) => log::warn!(
                                    "Failed to truncate the previous log file {}: {error}",
                                    entry.path().display()
                                ),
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
            log::debug!(
                "log level = {level:?}, log directory = {}, truncated {truncated} previous log file(s)",
                log_dir.as_ref().map_or_else(
                    || "<unknown>".to_string(),
                    |dir| dir.display().to_string()
                )
            );
            if let Ok(raw) = std::env::var("APP_LOG_LEVEL") {
                log::debug!("APP_LOG_LEVEL = {raw:?} (resolved {level:?})");
            }

            // One shared `LayeredFs` per process: build it once up front so both
            // `config::load` and the managed `FsState` get the same instance — startup
            // must not construct a second one just to seed defaults.
            let fs = layered_fs::LayeredFs::new(app.handle().clone());

            // `config::load` never fails; it falls back to defaults and writes those
            // back through the `fs` it was given, so no extra `LayeredFs` is needed.
            let cfg = config::load(&fs);
            log::debug!(
                "configuration loaded: is_dark = {}, is_maximized = {}",
                cfg.is_dark,
                cfg.is_maximized
            );

            // Seeds `search-exclusions.json` beside `config.json` so the folder
            // list can be edited right away; every search re-reads the file, so a
            // later edit applies without a restart.
            let exclusions = search_exclusions::SearchExclusions::load(&fs);
            log::debug!(
                "search exclusions loaded: {} name(s)",
                exclusions.directories.len()
            );

            if let Some(window) = app.get_webview_window("main") {
                log::debug!("main window found; showing it");

                if cfg.is_maximized
                    && let Err(error) = window.maximize()
                {
                    log::warn!("Failed to maximize the main window: {error}");
                }

                if let Err(error) = window.show() {
                    log::error!("Failed to show the main window: {error}");
                }
            } else {
                log::warn!("The main window was not found during setup.");
            }

            app.manage(config::ConfigState(Mutex::new(cfg)));
            app.manage(layered_fs::FsState(fs));
            // Open save sessions and the sparse large-file line index, both
            // shared across commands.
            app.manage(commands::io::IoState::default());
            // The most recent recycle-bin deletion per workspace, for Ctrl+Z.
            app.manage(commands::fs::DeleteUndoState::default());
            // One watcher slot per process: opening another workspace replaces
            // the previous watch instead of accumulating handles.
            app.manage(commands::watch::WatcherState::default());
            // Resolves (but does not load) the Everything SDK here, so a search
            // after startup does not need to resolve paths on the hot path.
            app.manage(everything::EverythingState::new(app.handle()));
            // The pick session owns the global mouse hook, so it must be torn
            // down with the application rather than leaked into the exit path.
            app.manage(commands::color_picker::ColorPickerState::default());

            builder.mount_events(app);

            log::debug!("startup finished in {:?}", started.elapsed());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|_app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                log::info!("App exited! Thank you.");

                // The file target buffers writes and the process is about to
                // terminate; without this the last lines may be lost.
                log::logger().flush();
            }
        });
}
