// MDEdit application entry point (ARCHITECTURE §7.1, §7.6): one document window with the formatted
// and the raw view (milestone 4).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app;
mod commands;
mod files;
mod protocol;
mod recent;
mod session;
mod settings;
mod strings;

fn main() {
    app::run();
}
