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

/// Creates the `tauri-specta` builder and registers all IPC commands on it.
///
/// Kept separate from [`run`] so that **bindings generation** (which runs in
/// debug builds via [`Builder::export`]) and **runtime registration** (via
/// [`Builder::invoke_handler`]) are guaranteed to use the exact same command
/// list. If a command is added to [`commands::register_all`], both the
/// exported TypeScript and the running app pick it up automatically.
///
/// See [`commands::register_all`] for the list itself.
pub fn make_builder() -> Builder<Wry> {
    let builder = Builder::<Wry>::new();
    let builder = commands::register_all(builder);

    builder
}

/// Resolves the active log level for the app.
///
/// Precedence:
/// 1. `APP_LOG_LEVEL` environment variable, if set and parseable as a
///    [`log::LevelFilter`] (`error`, `warn`, `info`, `debug`, `trace`, `off`).
///    This allows raising or lowering verbosity for a single run without a
///    rebuild — useful for temporary diagnostics on a user's machine.
/// 2. `Debug` in debug builds, `Info` in release builds. The `cfg!` form is
///    used (rather than `#[cfg]` blocks) so both branches stay type-checked
///    in every build.
///
/// An invalid `APP_LOG_LEVEL` value is silently ignored and falls through to
/// the compile-time default — logging must never prevent the app from
/// starting.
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

/// Collapses verbose module paths in log output.
///
/// `webview::*` targets are emitted by the Tauri webview internals and are
/// numerous; mapping them all to `webview` keeps the `[target]` column
/// readable. Every other target is returned unchanged (zero-cost: the same
/// `&str` is passed through).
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
                    // One file per launch, named by startup timestamp, so
                    // successive runs never overwrite each other's logs.
                    Target::new(TargetKind::LogDir {
                        file_name: Some(format!("{timestamp}")),
                    }),
                    // Forward to webview console so frontend devtools show
                    // the same lines as the terminal.
                    Target::new(TargetKind::Webview),
                ])
                // Custom format: date, time, short target, level, message.
                // Both `Local::now()` calls are cheap relative to I/O; kept
                // inline for clarity over micro-optimization.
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
            if let Some(window) = app.get_webview_window("main") {
                if cfg.is_maximized {
                    // If the configuration requires maximizing the window on startup, call maximize()
                    let _ = window.maximize();
                }

                let _ = window.show();
            }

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
