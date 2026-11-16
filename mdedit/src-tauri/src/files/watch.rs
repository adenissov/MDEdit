//! External change detection (§8.4, F-8). `notify` watches the file's parent folder (not
//! recursively); `notify-debouncer-full` groups events for 300 ms and pairs renames. On an event that
//! names the document, and whenever the window gains focus (network drives report unreliably), the
//! file is compared with the session's stamp, and a change is told to the window once:
//! `file-changed {kind: "modified" | "deleted" | "renamed" | "unchanged", newPath?}`. MDEdit's own
//! saves leave the stamp equal, so they are never reported.

use crate::files::save::{compare, OnDisk};
use crate::session::{DocSession, Sessions};
use notify_debouncer_full::notify::event::{ModifyKind, RenameMode};
use notify_debouncer_full::notify::{EventKind, RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::{new_debouncer, DebounceEventResult, Debouncer, RecommendedCache};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter, EventTarget, Manager};

pub struct FileWatcher {
    _debouncer: Debouncer<RecommendedWatcher, RecommendedCache>,
}

/// What the window was last told about the file.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum Reported {
    /// The file is as MDEdit knows it.
    #[default]
    Same,
    /// Changed to the bytes with this hash.
    Changed(u64),
    /// Deleted, or renamed to this path (the only path "Follow the new name" may bind to; review F5).
    Gone(Option<PathBuf>),
}

/// Paths compared as Windows does: without case, `/` and `\` alike.
pub fn same_path(a: &Path, b: &Path) -> bool {
    let n = |p: &Path| std::path::absolute(p).unwrap_or_else(|_| p.to_path_buf()).to_string_lossy().replace('/', "\\").to_lowercase();
    n(a) == n(b)
}

/// Watches `path` for the window `label`; `None` when the folder cannot be watched (the focus check
/// still runs).
pub fn start(app: &AppHandle, label: &str, path: &Path) -> Option<FileWatcher> {
    let dir = path.parent().filter(|d| !d.as_os_str().is_empty())?.to_path_buf();
    let (app, label, target) = (app.clone(), label.to_string(), path.to_path_buf());
    let mut debouncer = new_debouncer(Duration::from_millis(300), None, move |res: DebounceEventResult| {
        let Ok(events) = res else { return };
        let mut hit = false;
        let mut renamed_to = None;
        for e in &events {
            if matches!(e.kind, EventKind::Modify(ModifyKind::Name(RenameMode::Both))) && e.paths.len() == 2 && same_path(&e.paths[0], &target) {
                renamed_to = Some(e.paths[1].clone());
                hit = true;
            } else if e.paths.iter().any(|p| same_path(p, &target)) {
                hit = true;
            }
        }
        if hit {
            check(&app, &label, renamed_to, true);
        }
    })
    .ok()?;
    debouncer.watch(&dir, RecursiveMode::NonRecursive).ok()?;
    Some(FileWatcher { _debouncer: debouncer })
}

/// Compares the session's file with its stamp and tells the window about a change it has not been
/// told yet (§8.4).
pub fn check(app: &AppHandle, label: &str, renamed_to: Option<PathBuf>, thorough: bool) {
    let Some(slot) = app.state::<Sessions>().find(label) else { return };
    let news = slot.with(|s| news(s, renamed_to, thorough)).ok().flatten();
    if let Some(payload) = news {
        let _ = app.emit_to(EventTarget::webview_window(label), "file-changed", payload);
    }
}

fn news(s: &mut DocSession, renamed_to: Option<PathBuf>, thorough: bool) -> Option<Value> {
    let path = s.path.clone()?;
    let found = match s.stamp.as_mut() {
        Some(stamp) => compare(&path, stamp, thorough),
        // No file was there when the document was bound to the name: a file there now is
        // another program's (review F12); still none is as expected.
        None => match crate::files::save::DiskStamp::read(&path) {
            Ok((_, now)) => OnDisk::Changed(now.hash),
            Err(_) => OnDisk::Same,
        },
    };
    let (now, payload) = match found {
        OnDisk::Same => (Reported::Same, json!({"kind": "unchanged"})),
        OnDisk::Changed(h) => (Reported::Changed(h), json!({"kind": "modified"})),
        OnDisk::Missing => match renamed_to.filter(|p| p.exists()) {
            Some(to) => (Reported::Gone(Some(to.clone())), gone_json(Some(&to))),
            None => (Reported::Gone(None), gone_json(None)),
        },
    };
    if now == s.reported {
        return None;
    }
    s.reported = now;
    Some(payload)
}
/// `file-changed` for a file that was deleted (`to`: none) or renamed to `to`.
fn gone_json(to: Option<&Path>) -> Value {
    match to {
        Some(to) => json!({"kind": "renamed", "newPath": to.to_string_lossy(), "newName": to.file_name().map(|n| n.to_string_lossy().to_string())}),
        None => json!({"kind": "deleted"}),
    }
}

impl Reported {
    /// What a page that starts again (a reload, a renderer crash) is told about its file: it was
    /// deleted or renamed outside, so the document stays unsaved (review DI-5). The state lives here,
    /// not only in the page.
    pub fn gone_payload(&self) -> Option<Value> {
        match self {
            Reported::Gone(to) => Some(gone_json(to.as_deref())),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// DI-5: the deleted or renamed state is told again to a page that starts again.
    #[test]
    fn a_gone_file_is_reported_again_to_a_new_page() {
        assert_eq!(Reported::Gone(None).gone_payload(), Some(json!({"kind": "deleted"})));
        let to = PathBuf::from("C:/docs/b.md");
        let renamed = Reported::Gone(Some(to)).gone_payload().unwrap();
        assert_eq!((renamed["kind"].as_str(), renamed["newName"].as_str()), (Some("renamed"), Some("b.md")));
        assert_eq!(Reported::Same.gone_payload(), None);
        assert_eq!(Reported::Changed(1).gone_payload(), None);
    }
}
