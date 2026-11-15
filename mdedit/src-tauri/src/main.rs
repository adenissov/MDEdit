// MDEdit application entry point (ARCHITECTURE §7.1, §7.6): one window per document, a single
// instance, Windows integration (§12).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app;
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
    app::run();
}
