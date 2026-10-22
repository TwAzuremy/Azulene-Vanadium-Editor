//! # `bindings.ts` export binary
//!
//! A standalone binary that (re)generates the TypeScript bindings for every
//! IPC command registered through [`azulene_vanadium_lib::make_builder`].
//!
//! ## Why a separate binary?
//!
//! The main app already exports bindings in debug builds (see `lib.rs`), but
//! that export only happens when `run()` is executed — i.e. when the whole
//! Tauri runtime boots, a webview is created, and the dev server is involved.
//! That is far too heavy a dependency for the two situations where a fresh
//! `bindings.ts` is actually needed:
//!
//! - **CI / pre-commit checks** — verify the checked-in `bindings.ts` matches
//!   the current Rust signatures without building or running the GUI.
//! - **Backend-only iteration** — regenerate types after changing a command
//!   signature without spinning up the full app.
//!
//! This binary depends only on the library's [`make_builder`] and the
//! `specta-typescript` exporter, so `cargo run --bin export` (or whatever
//! this target is named in `Cargo.toml`) is fast and side-effect-free apart
//! from the one file it writes.
//!
//! ## Contract
//!
//! The output path is **fixed** to `../src/bindings.ts` relative to the crate
//! manifest, matching what `lib.rs` writes in debug builds. Both entry points
//! must agree on this path; if one is changed, change the other.
//!
//! [`make_builder`]: azulene_vanadium_lib::make_builder

use std::path::PathBuf;

/// Regenerates `../src/bindings.ts` from the current command list.
///
/// Resolves the output path relative to `CARGO_MANIFEST_DIR` rather than the
/// process working directory, so the binary can be invoked from anywhere
/// (IDE run configs, CI scripts, `cargo run` from the workspace root, …)
/// and still write to the same location.
///
/// Uses the **exact same** [`make_builder`] the application uses, which is
/// what guarantees the generated bindings describe precisely the commands the
/// app registers at runtime — no more, no less.
///
/// # Panics
/// - If the bindings cannot be exported (e.g. the target directory is
///   missing or not writable). The panic message is `"Failed to export
///   typescript bindings"`; a generated bindings file must never be silently
///   stale, so failing loudly is the intended behavior.
///
/// A successful run prints `bindings.ts updated` to stdout as a
/// human-visible confirmation, and exits `0`.
///
/// [`make_builder`]: azulene_vanadium_lib::make_builder
fn main() {
    // Anchor the output path to the crate manifest, not the CWD, so the
    // binary behaves identically no matter where it is launched from.
    let out = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../src/bindings.ts");

    // Reuse the app's builder so the exported command list cannot drift from
    // the runtime command list.
    azulene_vanadium_lib::make_builder()
        .export(specta_typescript::Typescript::default(), out)
        // Stale bindings cause type errors (or worse, silent `any`s) in the
        // frontend; panic rather than exit with a warning that CI may ignore.
        .expect("Failed to export typescript bindings");

    println!("bindings.ts updated");
}