//! Regenerates `bindings.ts` for every IPC command registered through
//! [`azulene_vanadium_lib::make_builder`].
//!
//! A separate binary because the export in `lib.rs` only runs when the full app
//! boots (Tauri runtime, webview, dev server) — far too heavy for CI checks or
//! backend-only iteration. This target needs only the library's builder and the
//! `specta-typescript` exporter.
//!
//! The output path is **fixed** to `../src/bindings.ts` relative to the crate
//! manifest, matching what `lib.rs` writes in debug builds; change both together.

use std::path::PathBuf;

/// Regenerates `../src/bindings.ts` from the current command list.
///
/// The path is resolved against `CARGO_MANIFEST_DIR`, not the process working
/// directory, so the binary writes to the same place from IDE run configs, CI
/// scripts, or `cargo run`. It uses the same [`make_builder`] as the app, which is
/// what keeps the generated bindings describing exactly the runtime commands.
///
/// # Panics
/// If the bindings cannot be exported (e.g. missing or unwritable target
/// directory). Stale bindings must never go unnoticed, so failing loudly is the
/// intended behavior.
///
/// [`make_builder`]: azulene_vanadium_lib::make_builder
fn main() {
    let out = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../src/bindings.ts");

    azulene_vanadium_lib::make_builder()
        .export(specta_typescript::Typescript::default(), out)
        .expect("Failed to export typescript bindings");

    println!("bindings.ts updated");
}