//! WebView2 spikes for P4: ContextMenuRequested with a deferral and custom items,
//! AcceleratorKeyPressed for Alt / F10, real OS input (SendInput) into our own window,
//! and the drive-type check used by the image gate (P5).

use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{
    take_pwstr, AcceleratorKeyPressedEventHandler, ContextMenuRequestedEventHandler, CustomItemSelectedEventHandler,
};
use windows::core::{Interface, HSTRING, PWSTR};

use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

use crate::{log_native, now_epoch_ms, Proto};

/// Accelerator handling mode: 0 = log only, 1 = mark Alt/F10 handled and forward to the page.
pub static ACCEL_FORWARD: AtomicBool = AtomicBool::new(false);
static MENU_SEQ: AtomicU32 = AtomicU32::new(0);
/// true when another key went down while Alt was held (then Alt-up is a combination, not "Alt alone")
static ALT_COMBO: AtomicBool = AtomicBool::new(false);

struct Pending {
    args: ICoreWebView2ContextMenuRequestedEventArgs,
    deferral: ICoreWebView2Deferral,
    entered: Instant,
    seq: u32,
}

thread_local! {
    static PENDING: RefCell<Option<Pending>> = const { RefCell::new(None) };
    static ENV9: RefCell<Option<ICoreWebView2Environment9>> = const { RefCell::new(None) };
}

fn pw(f: impl FnOnce(*mut PWSTR) -> windows::core::Result<()>) -> String {
    let mut p = PWSTR::null();
    match f(&mut p) {
        Ok(()) => take_pwstr(p),
        Err(_) => String::new(),
    }
}

unsafe fn describe_items(items: &ICoreWebView2ContextMenuItemCollection) -> Vec<Value> {
    let mut out = Vec::new();
    let mut n = 0u32;
    let _ = items.Count(&mut n);
    for i in 0..n {
        if let Ok(it) = items.GetValueAtIndex(i) {
            let name = pw(|p| it.Name(p));
            let label = pw(|p| it.Label(p));
            let mut kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND::default();
            let _ = it.Kind(&mut kind);
            let mut id = 0i32;
            let _ = it.CommandId(&mut id);
            let mut enabled = windows::core::BOOL::default();
            let _ = it.IsEnabled(&mut enabled);
            out.push(json!({ "name": name, "label": label, "kind": kind.0, "commandId": id, "enabled": enabled.as_bool() }));
        }
    }
    out
}

/// Called inside `with_webview` on the main thread.
pub fn install(app: AppHandle, wv: tauri::webview::PlatformWebview) {
    unsafe {
        let controller = wv.controller();
        let core = controller.CoreWebView2().expect("core");
        if let Ok(env9) = wv.environment().cast::<ICoreWebView2Environment9>() {
            ENV9.with(|e| *e.borrow_mut() = Some(env9));
        } else {
            log_native(&app, json!({ "ev": "env9-missing" }));
        }

        // --- AcceleratorKeyPressed ---------------------------------------------------------
        let app_a = app.clone();
        let mut tok = 0i64;
        let r = controller.add_AcceleratorKeyPressed(
            &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
                    let _ = args.KeyEventKind(&mut kind);
                    let mut vk = 0u32;
                    let _ = args.VirtualKey(&mut vk);
                    let down = kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN || kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN;
                    let up = kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_UP || kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_UP;
                    if down && vk == 0x12 { ALT_COMBO.store(false, Ordering::SeqCst); }
                    if down && vk != 0x12 { ALT_COMBO.store(true, Ordering::SeqCst); }
                    let interesting = vk == 0x12 || vk == 0x79 || vk == 0x46 || vk == 0x1b;
                    if interesting {
                        let forward = ACCEL_FORWARD.load(Ordering::SeqCst) && (vk == 0x12 || vk == 0x79);
                        log_native(
                            &app_a,
                            json!({ "ev": "accel", "kind": kind.0, "vk": vk, "forwarded": forward, "t": now_epoch_ms() }),
                        );
                        if forward {
                            let _ = args.SetHandled(true);
                            // key up of Alt / F10 toggles the HTML menu bar in the page
                            // Alt alone (no other key while held) or F10 toggles the HTML menu bar in the page
                            if up && (vk == 0x79 || !ALT_COMBO.load(Ordering::SeqCst)) {
                                let _ = app_a.emit("menu-key", json!({ "vk": vk }));
                            }
                        }
                    }
                }
                Ok(())
            })),
            &mut tok,
        );
        log_native(&app, json!({ "ev": "accel-installed", "ok": r.is_ok() }));

        // --- ContextMenuRequested with deferral ------------------------------------------
        let core11: ICoreWebView2_11 = match core.cast() {
            Ok(c) => c,
            Err(e) => {
                log_native(&app, json!({ "ev": "core11-missing", "err": e.to_string() }));
                return;
            }
        };
        let app_c = app.clone();
        let mut tok2 = 0i64;
        let r = core11.add_ContextMenuRequested(
            &ContextMenuRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let entered = Instant::now();
                let seq = MENU_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
                let items = args.MenuItems()?;
                let before = describe_items(&items);
                let target = args.ContextMenuTarget()?;
                let mut editable = windows::core::BOOL::default();
                let _ = target.IsEditable(&mut editable);
                let mut has_sel = windows::core::BOOL::default();
                let _ = target.HasSelection(&mut has_sel);
                let sel = pw(|p| target.SelectionText(p));
                log_native(
                    &app_c,
                    json!({ "ev": "ctx-requested", "seq": seq, "t": now_epoch_ms(), "editable": editable.as_bool(),
                            "hasSelection": has_sel.as_bool(), "selection": sel, "items": before }),
                );
                if std::env::var("PROTO_CTX_PASSTHROUGH").is_ok() {
                    return Ok(()); // leave the default menu untouched (to see what WebView2 offers by itself)
                }
                let deferral = args.GetDeferral()?;
                PENDING.with(|p| *p.borrow_mut() = Some(Pending { args: args.clone(), deferral, entered, seq }));
                // If the page's spec already arrived (contextmenu DOM event fires first), apply now.
                let st = app_c.state::<Proto>();
                let fresh = st.ctx_spec.lock().unwrap().as_ref().map(|(_, t, _)| t.elapsed() < Duration::from_millis(400));
                if fresh == Some(true) {
                    apply_pending(&app_c, "spec-before-event");
                } else {
                    // time-out: show the menu without custom items after 150 ms
                    let app_t = app_c.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(150));
                        let app_m = app_t.clone();
                        let _ = app_t.run_on_main_thread(move || apply_pending(&app_m, "timeout"));
                    });
                }
                Ok(())
            })),
            &mut tok2,
        );
        log_native(&app, json!({ "ev": "ctx-installed", "ok": r.is_ok() }));
    }
}

/// Main thread. Edits the pending menu: keep spelling items and cut/copy/paste, drop the rest,
/// append the page's items, complete the deferral.
pub fn apply_pending(app: &AppHandle, why: &str) {
    let Some(p) = PENDING.with(|p| p.borrow_mut().take()) else { return };
    let st = app.state::<Proto>();
    let spec = if why == "timeout" { None } else { st.ctx_spec.lock().unwrap().take() };
    unsafe {
        let r: windows::core::Result<Vec<Value>> = (|| {
            let items = p.args.MenuItems()?;
            let mut n = 0u32;
            items.Count(&mut n)?;
            let mut i = n;
            while i > 0 {
                i -= 1;
                let it = items.GetValueAtIndex(i)?;
                let name = pw(|q| it.Name(q)).to_ascii_lowercase();
                let mut kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND::default();
                it.Kind(&mut kind)?;
                let keep = name.contains("spellcheck")
                    || name == "cut"
                    || name == "copy"
                    || name == "paste"
                    || kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR;
                if !keep {
                    items.RemoveValueAtIndex(i)?;
                }
            }
            // drop leading, trailing and doubled separators left by the removal
            let mut prev_sep = true;
            let mut i = 0u32;
            items.Count(&mut n)?;
            while i < n {
                let it = items.GetValueAtIndex(i)?;
                let mut kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND::default();
                it.Kind(&mut kind)?;
                let sep = kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR;
                if sep && prev_sep { items.RemoveValueAtIndex(i)?; n -= 1; continue; }
                prev_sep = sep;
                i += 1;
            }
            if prev_sep && n > 0 { items.RemoveValueAtIndex(n - 1)?; }
            if let Some((_seq, _, spec_items)) = &spec {
                ENV9.with(|e| -> windows::core::Result<()> {
                    let env = e.borrow();
                    let Some(env) = env.as_ref() else { return Ok(()) };
                    let mut count = 0u32;
                    items.Count(&mut count)?;
                    let sep = env.CreateContextMenuItem(&HSTRING::from(""), None::<&windows::Win32::System::Com::IStream>, COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR)?;
                    items.InsertValueAtIndex(count, &sep)?;
                    for (k, (id, label)) in spec_items.iter().enumerate() {
                        let item =
                            env.CreateContextMenuItem(&HSTRING::from(label.as_str()), None::<&windows::Win32::System::Com::IStream>, COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_COMMAND)?;
                        let app_s = app.clone();
                        let id_s = id.clone();
                        let mut tok = 0i64;
                        item.add_CustomItemSelected(
                            &CustomItemSelectedEventHandler::create(Box::new(move |_, _| {
                                log_native(&app_s, json!({ "ev": "ctx-custom-selected", "id": id_s, "t": now_epoch_ms() }));
                                let _ = app_s.emit("command", json!({ "id": id_s }));
                                Ok(())
                            })),
                            &mut tok,
                        )?;
                        items.InsertValueAtIndex(count + 1 + k as u32, &item)?;
                    }
                    Ok(())
                })?;
            }
            Ok(describe_items(&items))
        })();
        let elapsed = p.entered.elapsed().as_secs_f64() * 1000.0;
        let _ = p.deferral.Complete();
        log_native(
            app,
            json!({ "ev": "ctx-completed", "seq": p.seq, "why": why, "deferral_ms": elapsed, "t": now_epoch_ms(),
                    "items": r.as_ref().ok(), "err": r.as_ref().err().map(|e| e.to_string()) }),
        );
    }
}

pub fn is_foreground(hwnd: isize) -> bool {
    unsafe { GetForegroundWindow().0 as isize == hwnd }
}

/// The foreground window is ours or belongs to a child process of ours (e.g. the WebView2 browser
/// process that draws the native context menu).
pub fn foreground_is_ours(hwnd: isize) -> bool {
    use windows::Win32::System::Diagnostics::ToolHelp::*;
    use windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;
    if is_foreground(hwnd) {
        return true;
    }
    unsafe {
        let fg = GetForegroundWindow();
        let mut pid = 0u32;
        GetWindowThreadProcessId(fg, Some(&mut pid));
        let me = std::process::id();
        if pid == me {
            return true;
        }
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return false };
        let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut ok = Process32FirstW(snap, &mut e).is_ok();
        while ok {
            if e.th32ProcessID == pid {
                let _ = windows::Win32::Foundation::CloseHandle(snap);
                return e.th32ParentProcessID == me;
            }
            ok = Process32NextW(snap, &mut e).is_ok();
        }
        let _ = windows::Win32::Foundation::CloseHandle(snap);
        false
    }
}

/// Real OS keyboard input; only sent while our window is the foreground window.
pub fn send_keys(hwnd: isize, keys: &[(u16, bool)]) -> Result<(), String> {
    if !foreground_is_ours(hwnd) {
        return Err("not-foreground".into());
    }
    let inputs: Vec<INPUT> = keys
        .iter()
        .map(|&(vk, up)| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(vk),
                    wScan: 0,
                    dwFlags: if up { KEYEVENTF_KEYUP } else { KEYBD_EVENT_FLAGS(0) },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        })
        .collect();
    let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
    if sent as usize != inputs.len() {
        return Err(format!("SendInput sent {sent} of {}", inputs.len()));
    }
    Ok(())
}

/// Real OS right-click at a screen point of our own window (for the native menu test).
pub fn send_right_click(hwnd: isize, x: i32, y: i32) -> Result<(), String> {
    if !is_foreground(hwnd) {
        return Err("not-foreground".into());
    }
    unsafe {
        let _ = windows::Win32::UI::WindowsAndMessaging::SetCursorPos(x, y);
        let mk = |flags| INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: 0, dy: 0, mouseData: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
        };
        let inputs = [mk(MOUSEEVENTF_RIGHTDOWN), mk(MOUSEEVENTF_RIGHTUP)];
        SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
    }
    Ok(())
}

pub fn hwnd_of(w: &tauri::WebviewWindow) -> isize {
    w.hwnd().map(|h| h.0 as isize).unwrap_or(0)
}

/// DRIVE_REMOTE check for a drive-letter path (no network access for a local drive letter).
pub fn is_remote_drive(path: &str) -> bool {
    use windows::Win32::Storage::FileSystem::GetDriveTypeW;
    let b = path.as_bytes();
    if b.len() >= 2 && b[1] == b':' {
        let root = format!("{}:\\", &path[..1]);
        let t = unsafe { GetDriveTypeW(&HSTRING::from(root)) };
        return t == 4; // DRIVE_REMOTE
    }
    false
}

pub fn process_creation_epoch_ms() -> f64 {
    use windows::Win32::Foundation::FILETIME;
    use windows::Win32::System::Threading::{GetCurrentProcess, GetProcessTimes};
    let (mut c, mut e, mut k, mut u) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    unsafe {
        let _ = GetProcessTimes(GetCurrentProcess(), &mut c, &mut e, &mut k, &mut u);
    }
    let t = ((c.dwHighDateTime as u64) << 32) | c.dwLowDateTime as u64; // 100 ns since 1601
    t as f64 / 10_000.0 - 11_644_473_600_000.0
}
