//! Reusable infrastructure shared across commands and state.
//!
//! Submodules live under `utils/` and are exposed from this one stable path
//! (e.g. `crate::utils::layered_fs::LayeredFs`) rather than by concrete file
//! location.

pub mod everything;
pub mod gitignore;
pub mod hidden;
pub mod layered_fs;
pub mod native_search;
pub mod search;
