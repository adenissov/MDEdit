//! Start-up timing for the measurements of NF-1 (review F13): in an `e2e` build with MDEDIT_E2E_TIMING
//! set, each step appends `<ms since process creation> <step> <window>` to that file. Nothing in the
//! shipped executable.

pub fn mark(step: &str, label: &str) {
    #[cfg(all(feature = "e2e", windows))]
    if let Some(file) = std::env::var_os("MDEDIT_E2E_TIMING") {
        use std::io::Write;
        let ms = mdedit_platform::windows::process_uptime_ms();
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(file) {
            let _ = writeln!(f, "{ms:.0} {step} {label}");
        }
    }
    let _ = (step, label);
}
