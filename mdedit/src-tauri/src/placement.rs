//! Window size and position (UI-6, §12.3): stored in the settings (`window`: outer rectangle in
//! physical pixels and whether it was maximized) when a window is moved, resized or closed, and
//! given to the next window, checked against the monitors present (`geometry::place`); a window
//! opened while others are open is offset from them (`geometry::cascade`). The settings file is
//! written at most twice a second while a window is dragged, and at once when a window closes.
//!
//! An `e2e` build takes the monitors' work areas from MDEDIT_E2E_MONITORS (`x,y,w,h,scale;…`, the
//! primary one first), so the tests can describe a monitor that has gone without touching the
//! display settings.

use crate::state::AppState;
use mdedit_platform::geometry::{self, Monitor, Rect};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, Window};

/// The stored rectangle (none when it is missing or unusable) and whether the window was maximized.
/// A window maximized before it was ever moved or resized stores only the flag; it opens maximized
/// over the default rectangle (review F6).
pub fn stored(v: Option<&Value>) -> Option<(Option<Rect>, bool)> {
    let v = v.filter(|v| v.is_object())?;
    let n = |k: &str| v.get(k).and_then(Value::as_i64).filter(|x| x.abs() < 1_000_000).map(|x| x as i32);
    let r = (|| Some(Rect { x: n("x")?, y: n("y")?, w: n("width")?, h: n("height")? }))().filter(|r| r.w >= 100 && r.h >= 100);
    let maximized = v.get("maximized").and_then(Value::as_bool).unwrap_or(false);
    (r.is_some() || maximized).then_some((r, maximized))
}

#[cfg(not(feature = "e2e"))]
fn injected_monitors() -> Option<Vec<Monitor>> {
    None
}

#[cfg(feature = "e2e")]
fn injected_monitors() -> Option<Vec<Monitor>> {
    let spec = std::env::var("MDEDIT_E2E_MONITORS").ok()?;
    let list: Vec<Monitor> = spec
        .split(';')
        .filter_map(|m| {
            let p: Vec<f64> = m.split(',').filter_map(|x| x.trim().parse().ok()).collect();
            (p.len() == 5).then(|| Monitor { work: Rect { x: p[0] as i32, y: p[1] as i32, w: p[2] as i32, h: p[3] as i32 }, scale: p[4] })
        })
        .collect();
    (!list.is_empty()).then_some(list)
}

/// The monitors' work areas, the primary monitor first.
pub fn monitors(w: &WebviewWindow) -> Vec<Monitor> {
    if let Some(m) = injected_monitors() {
        return m;
    }
    let to = |m: &tauri::Monitor| {
        let a = m.work_area();
        Monitor { work: Rect { x: a.position.x, y: a.position.y, w: a.size.width as i32, h: a.size.height as i32 }, scale: m.scale_factor() }
    };
    let primary = w.primary_monitor().ok().flatten().map(|m| to(&m));
    let mut all: Vec<Monitor> = w.available_monitors().map(|v| v.iter().map(to).collect()).unwrap_or_default();
    if let Some(p) = primary {
        all.retain(|m| *m != p);
        all.insert(0, p);
    }
    all
}

/// Places a new, still hidden window (§12.3): the stored rectangle where it can be seen, offset from
/// the other open windows; `true` when it should open maximized (applied before it is shown, so it
/// does not flash).
pub fn place_new(app: &AppHandle, window: &WebviewWindow) -> bool {
    let saved = app.state::<AppState>().settings.lock().ok().and_then(|s| stored(s.get("window")));
    let ms = monitors(window);
    let (Ok(outer), Ok(inner)) = (window.outer_size(), window.inner_size()) else { return false };
    let frame = (outer.width as i32 - inner.width as i32, outer.height as i32 - inner.height as i32);
    let Some(mut r) = geometry::place(saved.and_then(|s| s.0), &ms, (outer.width as i32, outer.height as i32)) else { return false };
    let others: Vec<(i32, i32)> = app
        .webview_windows()
        .iter()
        .filter(|(l, w)| l.starts_with("doc-") && *l != window.label() && w.is_visible().unwrap_or(false))
        .filter_map(|(_, w)| w.outer_position().ok().map(|p| (p.x, p.y)))
        .collect();
    if !others.is_empty() {
        let m = ms.iter().find(|m| r.x >= m.work.x && r.x < m.work.right() && r.y >= m.work.y && r.y < m.work.bottom()).or(ms.first());
        if let Some(m) = m {
            r = geometry::cascade(r, &others, (32.0 * m.scale).round() as i32, m.work);
        }
    }
    // Position, size, and the position again: a move onto a monitor of another scale makes Windows
    // resize the window for that scale first.
    let _ = window.set_position(PhysicalPosition::new(r.x, r.y));
    let _ = window.set_size(PhysicalSize::new((r.w - frame.0).max(100) as u32, (r.h - frame.1).max(100) as u32));
    let _ = window.set_position(PhysicalPosition::new(r.x, r.y));
    let maximized = saved.is_some_and(|s| s.1);
    if maximized {
        let _ = window.maximize();
    }
    maximized
}


/// A window was moved or resized, or is closing (UI-6): its rectangle goes into the settings, unless
/// it is minimized; while maximized only that flag changes (the rectangle stays the one it returns
/// to). Written at once when `now`, else after half a second without further changes.
pub fn record(window: &Window, now: bool) {
    if !window.label().starts_with("doc-") || !window.is_visible().unwrap_or(false) || window.is_minimized().unwrap_or(false) {
        return;
    }
    let app = window.app_handle().clone();
    let maximized = window.is_maximized().unwrap_or(false);
    let rect = if maximized { None } else { window.outer_position().ok().zip(window.outer_size().ok()) };
    let state = app.state::<AppState>();
    let Ok(mut s) = state.settings.lock() else { return };
    let mut v = s.get("window").cloned().filter(Value::is_object).unwrap_or_else(|| json!({}));
    if let Some((p, z)) = rect {
        v["x"] = json!(p.x);
        v["y"] = json!(p.y);
        v["width"] = json!(z.width);
        v["height"] = json!(z.height);
    }
    v["maximized"] = json!(maximized);
    if s.get("window") == Some(&v) && !now {
        return;
    }
    if now {
        s.set("window", v);
        return;
    }
    s.set_unsaved("window", v);
    drop(s);
    static WRITER: std::sync::OnceLock<Debouncer> = std::sync::OnceLock::new();
    WRITER
        .get_or_init(|| {
            Debouncer::new(std::time::Duration::from_millis(500), move || {
                if let Ok(mut s) = app.state::<AppState>().settings.lock() {
                    s.flush();
                }
            })
        })
        .poke();
}

/// Runs `action` once after `quiet` without further pokes, on one long-lived thread (review F7: a
/// drag pokes hundreds of times; no thread per event).
pub struct Debouncer {
    tx: std::sync::Mutex<std::sync::mpsc::Sender<()>>,
}

impl Debouncer {
    pub fn new(quiet: std::time::Duration, action: impl Fn() + Send + 'static) -> Debouncer {
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        std::thread::Builder::new()
            .name("mdedit-debounce".into())
            .spawn(move || {
                while rx.recv().is_ok() {
                    loop {
                        match rx.recv_timeout(quiet) {
                            Ok(()) => continue,
                            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => break,
                            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return,
                        }
                    }
                    action();
                }
            })
            .expect("a thread");
        Debouncer { tx: std::sync::Mutex::new(tx) }
    }

    pub fn poke(&self) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_stored_rectangle_is_checked() {
        assert_eq!(stored(Some(&json!({"x": -8, "y": 10, "width": 900, "height": 600, "maximized": true}))), Some((Some(Rect { x: -8, y: 10, w: 900, h: 600 }), true)));
        assert_eq!(stored(Some(&json!({"x": 0, "y": 0, "width": 900}))), None);
        assert_eq!(stored(Some(&json!({"x": 0, "y": 0, "width": 50, "height": 600}))), None);
        assert_eq!(stored(Some(&json!({"x": "a", "y": 0, "width": 900, "height": 600}))), None);
        assert_eq!(stored(Some(&json!({"x": 5_000_000, "y": 0, "width": 900, "height": 600}))), None);
        assert_eq!(stored(None), None);
        // Maximized before the window was ever moved: the flag alone is kept (review F6).
        assert_eq!(stored(Some(&json!({"maximized": true}))), Some((None, true)));
        assert_eq!(stored(Some(&json!({"maximized": false}))), None);
    }

    #[test]
    fn a_drag_writes_once_after_it_ends() {
        // Review F7: many pokes, one action, on one thread.
        let count = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let c = count.clone();
        let d = Debouncer::new(std::time::Duration::from_millis(100), move || {
            c.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        });
        for _ in 0..200 {
            d.poke();
            std::thread::sleep(std::time::Duration::from_millis(1));
        }
        std::thread::sleep(std::time::Duration::from_millis(400));
        assert_eq!(count.load(std::sync::atomic::Ordering::SeqCst), 1);
        d.poke();
        std::thread::sleep(std::time::Duration::from_millis(400));
        assert_eq!(count.load(std::sync::atomic::Ordering::SeqCst), 2);
    }
}
