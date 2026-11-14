//! The context menu (§11.3, UI-4, SP-2): WebView2's own menu, edited in `ContextMenuRequested`.
//!
//! Spelling suggestions exist only in the menu WebView2 draws (a host-drawn menu gets them without
//! their text), so the native menu stays and is edited: the spelling items and Cut / Copy / Paste are
//! kept, everything else WebView2 puts there (Undo / Redo, which act on the page behind the editors'
//! backs, Select All, Back, Reload, Save as, Print, Inspect, emoji, writing direction …) is removed,
//! and the page's own items are appended. The page sends its items from its `contextmenu` listener;
//! the native event takes a deferral and waits up to 150 ms for them (prototype P4: they arrive
//! within 10 ms, before or after the event). A chosen item is reported to the host, which hands it to
//! the page as a command.
//!
//! Everything here runs on the window's UI thread; the state is per window, keyed by the host's name
//! for it (the window label).

use crate::menu::{MenuItemSpec, MenuKind};
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2ContextMenuItem, ICoreWebView2ContextMenuItemCollection, ICoreWebView2ContextMenuRequestedEventArgs, ICoreWebView2Controller, ICoreWebView2Deferral,
    ICoreWebView2Environment, ICoreWebView2Environment9, ICoreWebView2_11, COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND, COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_CHECK_BOX,
    COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_COMMAND, COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_RADIO, COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR,
    COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SUBMENU,
};
use webview2_com::{take_pwstr, ContextMenuRequestedEventHandler, CustomItemSelectedEventHandler};
use windows_core::{Interface, HSTRING, PWSTR};

/// How long the menu waits for the page's items before it opens without them.
pub const WAIT: Duration = Duration::from_millis(150);
/// Items sent longer ago than this belong to an earlier right-click.
const FRESH: Duration = Duration::from_millis(400);

/// What the host provides.
pub struct MenuHooks {
    /// Runs `f` on this window's UI thread after `delay` (the time-out).
    pub schedule: Arc<dyn Fn(Duration, Box<dyn FnOnce() + Send>) + Send + Sync>,
    /// A custom item was chosen (on the UI thread): its id.
    pub selected: Arc<dyn Fn(String) + Send + Sync>,
}

struct Pending {
    args: ICoreWebView2ContextMenuRequestedEventArgs,
    deferral: ICoreWebView2Deferral,
    seq: u64,
}

struct Window {
    env: ICoreWebView2Environment9,
    hooks: Arc<MenuHooks>,
    pending: Option<Pending>,
    spec: Option<(Instant, Vec<MenuItemSpec>)>,
    seq: u64,
    /// The last menu as shown: `name|label|kind|enabled`, for the end-to-end tests.
    last: Vec<String>,
}

thread_local! {
    static WINDOWS: RefCell<HashMap<String, Window>> = RefCell::new(HashMap::new());
}

fn text(f: impl FnOnce(*mut PWSTR) -> windows_core::Result<()>) -> String {
    let mut p = PWSTR::null();
    match f(&mut p) {
        Ok(()) => take_pwstr(p),
        Err(_) => String::new(),
    }
}

unsafe fn kind_of(item: &ICoreWebView2ContextMenuItem) -> COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND {
    let mut kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND::default();
    let _ = unsafe { item.Kind(&mut kind) };
    kind
}

/// WebView2's own items that stay: the spelling suggestions (name `spellCheck…`) and Cut / Copy /
/// Paste, which raise the page's clipboard events, so the editors handle them.
pub fn keeps(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name.contains("spellcheck") || name == "cut" || name == "copy" || name == "paste"
}

/// Installs the handler on window `key`'s webview.
pub fn install(key: &str, controller: &ICoreWebView2Controller, env: &ICoreWebView2Environment, hooks: MenuHooks) -> Result<(), String> {
    unsafe {
        let env: ICoreWebView2Environment9 = env.cast().map_err(|e| e.to_string())?;
        let core: ICoreWebView2_11 = controller.CoreWebView2().and_then(|c| c.cast()).map_err(|e| e.to_string())?;
        WINDOWS.with(|w| {
            w.borrow_mut().insert(key.to_string(), Window { env, hooks: Arc::new(hooks), pending: None, spec: None, seq: 0, last: Vec::new() });
        });
        let k = key.to_string();
        let handler = ContextMenuRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            requested(&k, args);
            Ok(())
        }));
        let mut token = 0i64;
        core.add_ContextMenuRequested(&handler, &mut token).map_err(|e| e.to_string())
    }
}

/// The window is gone.
pub fn forget(key: &str) {
    WINDOWS.with(|w| w.borrow_mut().remove(key));
}

fn requested(key: &str, args: ICoreWebView2ContextMenuRequestedEventArgs) {
    // A menu still waiting (it cannot be, but never leave a deferral open) opens as it is.
    finish(key, None);
    let Ok(deferral) = (unsafe { args.GetDeferral() }) else { return };
    let (seq, fresh, hooks) = match WINDOWS.with(|w| {
        let mut w = w.borrow_mut();
        let win = w.get_mut(key)?;
        win.seq += 1;
        let fresh = win.spec.as_ref().is_some_and(|(at, _)| at.elapsed() < FRESH);
        win.pending = Some(Pending { args, deferral, seq: win.seq });
        Some((win.seq, fresh, win.hooks.clone()))
    }) {
        Some(x) => x,
        None => return,
    };
    if fresh {
        finish(key, Some(seq));
    } else {
        let k = key.to_string();
        (hooks.schedule)(WAIT, Box::new(move || finish(&k, Some(seq))));
    }
}

/// The page's items for the next (or the waiting) menu of window `key`.
pub fn offer(key: &str, items: Vec<MenuItemSpec>) {
    let waiting = WINDOWS.with(|w| {
        let mut w = w.borrow_mut();
        let Some(win) = w.get_mut(key) else { return None };
        win.spec = Some((Instant::now(), items));
        win.pending.as_ref().map(|p| p.seq)
    });
    if let Some(seq) = waiting {
        finish(key, Some(seq));
    }
}

/// The last menu shown in window `key` (end-to-end tests).
pub fn last(key: &str) -> Vec<String> {
    WINDOWS.with(|w| w.borrow().get(key).map(|win| win.last.clone()).unwrap_or_default())
}

/// Edits and opens the waiting menu (`seq`: only that one; `None`: any).
fn finish(key: &str, seq: Option<u64>) {
    let taken = WINDOWS.with(|w| {
        let mut w = w.borrow_mut();
        let win = w.get_mut(key)?;
        if seq.is_some_and(|s| win.pending.as_ref().map(|p| p.seq) != Some(s)) {
            return None;
        }
        let pending = win.pending.take()?;
        let spec = win.spec.take().filter(|(at, _)| at.elapsed() < FRESH).map(|(_, items)| items);
        Some((pending, spec, win.env.clone(), win.hooks.clone()))
    });
    let Some((pending, spec, env, hooks)) = taken else { return };
    let shown = unsafe { edit(&pending.args, spec.as_deref().unwrap_or(&[]), &env, &hooks) };
    let shown = match shown {
        Ok(s) => s,
        Err(e) => vec![format!("error|{e}||")],
    };
    if shown.is_empty() {
        // Nothing to offer here (the menu bar, the status bar): no menu at all.
        let _ = unsafe { pending.args.SetHandled(true) };
    }
    let _ = unsafe { pending.deferral.Complete() };
    WINDOWS.with(|w| {
        if let Some(win) = w.borrow_mut().get_mut(key) {
            win.last = shown;
        }
    });
}

unsafe fn edit(args: &ICoreWebView2ContextMenuRequestedEventArgs, spec: &[MenuItemSpec], env: &ICoreWebView2Environment9, hooks: &Arc<MenuHooks>) -> windows_core::Result<Vec<String>> {
    unsafe {
        let items = args.MenuItems()?;
        let mut n = 0u32;
        items.Count(&mut n)?;
        for i in (0..n).rev() {
            let it = items.GetValueAtIndex(i)?;
            let keep = keeps(&text(|p| it.Name(p))) || kind_of(&it) == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR;
            if !keep {
                items.RemoveValueAtIndex(i)?;
            }
        }
        collapse_separators(&items)?;
        items.Count(&mut n)?;
        let mut at = n;
        let visible = spec.iter().any(|s| s.kind != MenuKind::Separator);
        if visible && n > 0 {
            items.InsertValueAtIndex(at, &env.CreateContextMenuItem(&HSTRING::new(), None, COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR)?)?;
            at += 1;
        }
        if visible {
            add(&items, at, spec, env, hooks)?;
            collapse_separators(&items)?;
        }
        describe(&items)
    }
}

unsafe fn add(items: &ICoreWebView2ContextMenuItemCollection, mut at: u32, spec: &[MenuItemSpec], env: &ICoreWebView2Environment9, hooks: &Arc<MenuHooks>) -> windows_core::Result<()> {
    unsafe {
        for s in spec {
            let kind = match s.kind {
                MenuKind::Command => COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_COMMAND,
                MenuKind::Check => COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_CHECK_BOX,
                MenuKind::Radio => COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_RADIO,
                MenuKind::Separator => COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR,
                MenuKind::Submenu => COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SUBMENU,
            };
            let item = env.CreateContextMenuItem(&HSTRING::from(s.label.as_str()), None, kind)?;
            if s.kind != MenuKind::Separator {
                item.SetIsEnabled(s.enabled)?;
            }
            if matches!(s.kind, MenuKind::Check | MenuKind::Radio) {
                item.SetIsChecked(s.checked)?;
            }
            if s.kind == MenuKind::Submenu {
                add(&item.Children()?, 0, &s.children, env, hooks)?;
            } else if s.kind != MenuKind::Separator {
                let (id, hooks) = (s.id.clone(), hooks.clone());
                let mut token = 0i64;
                item.add_CustomItemSelected(
                    &CustomItemSelectedEventHandler::create(Box::new(move |_, _| {
                        (hooks.selected)(id.clone());
                        Ok(())
                    })),
                    &mut token,
                )?;
            }
            items.InsertValueAtIndex(at, &item)?;
            at += 1;
        }
        Ok(())
    }
}

/// No separator at the start, at the end, or next to another one.
unsafe fn collapse_separators(items: &ICoreWebView2ContextMenuItemCollection) -> windows_core::Result<()> {
    unsafe {
        let mut n = 0u32;
        items.Count(&mut n)?;
        let mut prev_sep = true;
        let mut i = 0u32;
        while i < n {
            let sep = kind_of(&items.GetValueAtIndex(i)?) == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR;
            if sep && prev_sep {
                items.RemoveValueAtIndex(i)?;
                n -= 1;
                continue;
            }
            prev_sep = sep;
            i += 1;
        }
        if prev_sep && n > 0 {
            items.RemoveValueAtIndex(n - 1)?;
        }
        Ok(())
    }
}

unsafe fn describe(items: &ICoreWebView2ContextMenuItemCollection) -> windows_core::Result<Vec<String>> {
    unsafe {
        let mut out = Vec::new();
        let mut n = 0u32;
        items.Count(&mut n)?;
        for i in 0..n {
            let it = items.GetValueAtIndex(i)?;
            let kind = match kind_of(&it) {
                COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR => "separator",
                COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SUBMENU => "submenu",
                COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_CHECK_BOX => "check",
                COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_RADIO => "radio",
                _ => "command",
            };
            let mut enabled = windows_core::BOOL::default();
            let _ = it.IsEnabled(&mut enabled);
            let mut line = format!("{}|{}|{}|{}", text(|p| it.Name(p)), text(|p| it.Label(p)), kind, enabled.as_bool());
            if kind == "submenu" {
                let children = describe(&it.Children()?)?;
                line.push_str(&format!("|[{}]", children.join(";")));
            }
            out.push(line);
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn keeps_spelling_and_clipboard_items_only() {
        for name in ["spellCheck", "SPELLCHECK_SUGGESTION", "cut", "Copy", "paste"] {
            assert!(super::keeps(name), "{name}");
        }
        for name in ["undo", "redo", "selectAll", "pasteAndMatchStyle", "back", "reload", "saveAs", "print", "inspectElement", "emoji", "writingDirection", "other"] {
            assert!(!super::keeps(name), "{name}");
        }
    }
}
