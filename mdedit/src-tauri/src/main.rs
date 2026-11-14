// MDEdit application entry point (ARCHITECTURE §7.1, §7.6): one window per document (milestone 5:
// files, several windows, a single instance).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app;
mod commands;
mod docwin;
mod error;
mod files;
mod images;
mod protocol;
mod recent;
mod session;
mod settings;
mod state;
mod strings;
mod timing;

fn main() {
    app::run();
}
