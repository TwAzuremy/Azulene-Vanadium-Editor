//! # Utilities
//!
//! This module is the entry point for the crate's reusable helper modules —
//! pieces of infrastructure that are shared across commands, services, and
//! state but are not tied to any single feature domain.
//!
//! Each tool lives in its own submodule under `utils/` and is re-exported
//! here so the rest of the crate can import it from a single, stable path
//! (e.g. `crate::utils::layered_fs::LayeredFs`) rather than reaching into
//! concrete file locations.

pub mod layered_fs;
