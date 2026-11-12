//! Application set-up (§7.6).

pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running MDEdit");
}
