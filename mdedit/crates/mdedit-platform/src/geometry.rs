//! Window placement (UI-6, ARCHITECTURE §12.3): a stored window rectangle is used again only where
//! it can be seen on the monitors present now; new windows are offset from the last one. Physical
//! pixels throughout (the process is per-monitor DPI aware, so each monitor has its own scale).
//! Platform-neutral and pure: the monitors' work areas are passed in, so tests can describe any
//! arrangement, including one where a monitor has gone.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl Rect {
    pub fn right(&self) -> i32 {
        self.x + self.w
    }
    pub fn bottom(&self) -> i32 {
        self.y + self.h
    }
    fn intersection(&self, o: &Rect) -> Option<Rect> {
        let (x, y) = (self.x.max(o.x), self.y.max(o.y));
        let (r, b) = (self.right().min(o.right()), self.bottom().min(o.bottom()));
        (r > x && b > y).then_some(Rect { x, y, w: r - x, h: b - y })
    }
    fn area(&self) -> i64 {
        self.w as i64 * self.h as i64
    }
}

/// A monitor: its work area (without the taskbar) and its scale factor (1.0 = 96 DPI).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Monitor {
    pub work: Rect,
    pub scale: f64,
}

/// How much of the title bar must lie on a monitor for a stored position to be kept: 120 by 24
/// pixels at 96 DPI, enough to grab it with the mouse.
const GRAB_W: f64 = 120.0;
const GRAB_H: f64 = 24.0;

/// Where a window with the stored outer rectangle `saved` goes on `monitors` (the first is the
/// primary one). A rectangle whose title bar can still be grabbed on some monitor stays where it
/// was, made smaller where it is larger than that monitor's work area; otherwise it is centred on
/// the monitor it overlaps most (the primary one if none), in its size limited to the work area.
/// With nothing stored, `default` (physical size at the primary monitor's scale) is centred on the
/// primary monitor.
pub fn place(saved: Option<Rect>, monitors: &[Monitor], default: (i32, i32)) -> Option<Rect> {
    let primary = monitors.first()?;
    let Some(s) = saved.filter(|s| s.w > 0 && s.h > 0) else {
        return Some(centre(primary.work, default.0, default.1));
    };
    // The monitor with the largest part of the window.
    let best = monitors.iter().filter_map(|m| s.intersection(&m.work).map(|i| (m, i.area()))).max_by_key(|(_, a)| *a).map(|(m, _)| m);
    let m = best.unwrap_or(primary);
    let (w, h) = (s.w.min(m.work.w), s.h.min(m.work.h));
    let title = Rect { x: s.x, y: s.y, w: s.w, h: (GRAB_H * m.scale).round() as i32 };
    let grabbable = monitors.iter().any(|m| {
        title.intersection(&m.work).is_some_and(|i| i.w as f64 >= (GRAB_W * m.scale).min(s.w as f64) && i.h as f64 >= (GRAB_H * m.scale).min(title.h as f64) - 1.0)
    });
    if grabbable && best.is_some() {
        // Smaller where larger than the work area, moved back inside it only as far as that needs.
        let x = if w < s.w { m.work.x } else { s.x };
        let y = if h < s.h { m.work.y } else { s.y };
        return Some(Rect { x, y, w, h });
    }
    Some(centre(m.work, w, h))
}

fn centre(work: Rect, w: i32, h: i32) -> Rect {
    let (w, h) = (w.min(work.w), h.min(work.h));
    Rect { x: work.x + (work.w - w) / 2, y: work.y + (work.h - h) / 2, w, h }
}

/// The place of a new window when others are open (§12.3): `base` moved down and right by `step`
/// while another window's top-left corner is there, back to the work area's top-left corner when
/// it would run out of it.
pub fn cascade(base: Rect, others: &[(i32, i32)], step: i32, work: Rect) -> Rect {
    let mut r = base;
    for _ in 0..32 {
        if !others.iter().any(|(x, y)| (x - r.x).abs() <= step / 4 && (y - r.y).abs() <= step / 4) {
            return r;
        }
        r.x += step;
        r.y += step;
        if r.right() > work.right() || r.bottom() > work.bottom() {
            r.x = work.x;
            r.y = work.y;
        }
    }
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn rect(x: i32, y: i32, w: i32, h: i32) -> Rect {
        Rect { x, y, w, h }
    }
    // A 1920 x 1080 primary monitor at 100 % with a 48-pixel taskbar, and a 2560 x 1440 one at 150 % to its right.
    const PRIMARY: Monitor = Monitor { work: rect(0, 0, 1920, 1032), scale: 1.0 };
    const RIGHT: Monitor = Monitor { work: rect(1920, 0, 2560, 1380), scale: 1.5 };

    #[test]
    fn nothing_stored_centres_the_default_size_on_the_primary_monitor() {
        assert_eq!(place(None, &[PRIMARY, RIGHT], (1000, 700)), Some(rect(460, 166, 1000, 700)));
        assert_eq!(place(None, &[], (1000, 700)), None);
    }

    #[test]
    fn a_visible_window_stays_where_it_was() {
        let s = rect(2100, 200, 1500, 1000);
        assert_eq!(place(Some(s), &[PRIMARY, RIGHT], (1000, 700)), Some(s));
        // Partly off the right edge, but its title bar can be grabbed: kept (Windows allows it).
        let s = rect(1700, 100, 1000, 700);
        assert_eq!(place(Some(s), &[PRIMARY], (1000, 700)), Some(s));
    }

    #[test]
    fn a_window_on_a_monitor_that_has_gone_comes_back_on_the_primary_one() {
        let s = rect(2100, 200, 1500, 1000);
        assert_eq!(place(Some(s), &[PRIMARY], (1000, 700)), Some(rect(210, 16, 1500, 1000)));
        // Larger than any work area now: made to fit.
        let s = rect(2000, 0, 2500, 1380);
        assert_eq!(place(Some(s), &[PRIMARY], (1000, 700)), Some(rect(0, 0, 1920, 1032)));
    }

    #[test]
    fn a_title_bar_above_the_screen_or_off_the_edge_is_moved() {
        // Title bar above the top of the work area: only the body is visible.
        let s = rect(100, -300, 800, 600);
        let p = place(Some(s), &[PRIMARY], (1000, 700)).unwrap();
        assert_eq!((p.w, p.h), (800, 600));
        assert!(p.y >= 0 && p.x >= 0, "{p:?}");
        // Only 40 pixels of the title bar on screen.
        let s = rect(1880, 100, 800, 600);
        let p = place(Some(s), &[PRIMARY], (1000, 700)).unwrap();
        assert_eq!(p, rect(560, 216, 800, 600));
    }

    #[test]
    fn a_window_larger_than_its_monitor_is_shrunk_in_place() {
        let s = rect(10, 10, 1900, 1500);
        assert_eq!(place(Some(s), &[PRIMARY], (1000, 700)), Some(rect(10, 0, 1900, 1032)));
    }

    #[test]
    fn new_windows_cascade_and_wrap() {
        let base = rect(100, 100, 800, 600);
        assert_eq!(cascade(base, &[], 32, PRIMARY.work), base);
        assert_eq!(cascade(base, &[(100, 100)], 32, PRIMARY.work), rect(132, 132, 800, 600));
        assert_eq!(cascade(base, &[(100, 100), (132, 132)], 32, PRIMARY.work), rect(164, 164, 800, 600));
        // Running out of the work area: back to its corner.
        let low = rect(100, 420, 800, 600);
        assert_eq!(cascade(low, &[(100, 420)], 32, PRIMARY.work), rect(0, 0, 800, 600));
    }
}
