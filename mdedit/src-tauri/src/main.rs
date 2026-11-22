// MDEdit application entry point (ARCHITECTURE §7.1, §7.6): one window per document, a single
// instance, Windows integration (§12).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app;
// The build script uses its functions; the app has their result in `env!("MDEDIT_COMMIT")`.
#[allow(dead_code)]
mod buildid;
mod commands;
mod docwin;
mod error;
mod files;
mod images;
mod placement;
mod protocol;
mod recent;
mod session;
mod settings;
mod shellint;
mod state;
mod strings;
mod timing;

fn main() {
    // First of all: DLLs by name from System32 only, never from the executable's folder (VA-2).
    #[cfg(windows)]
    mdedit_platform::windows::dll::harden();
    app::run();
}
