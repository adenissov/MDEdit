// MDEdit application entry point (ARCHITECTURE §7.1, §7.6). Skeleton only (milestone 0):
// one empty window that loads the Svelte shell.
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
