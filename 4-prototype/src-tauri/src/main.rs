#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! MDEdit measurement prototype (throwaway). See 4-prototype/README.md.

mod md;
#[cfg(windows)]
mod win;

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::Mutex;
use std::time::Instant;

use serde_json::{json, Value};
use tauri::http::{Request, Response as HttpResponse};
use tauri::ipc::Response;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub struct Proto {
    pub doc_dir: Mutex<Option<PathBuf>>,
    pub remote_allowed: AtomicBool,
    pub ctx_spec: Mutex<Option<(u32, Instant, Vec<(String, String)>)>>,
    pub native_log: Mutex<Vec<Value>>,
    pub hwnd: AtomicIsize,
    pub process_start_ms: f64,
}

pub fn now_epoch_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs_f64() * 1000.0
}

pub fn log_native(app: &AppHandle, v: Value) {
    if std::env::var("PROTO_VERBOSE").is_ok() {
        eprintln!("{v}");
    }
    app.state::<Proto>().native_log.lock().unwrap().push(v);
}

// ---------------------------------------------------------------------------------------
// commands

#[tauri::command]
fn open_doc(path: String, state: tauri::State<Proto>) -> Result<Response, String> {
    let t0 = Instant::now();
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&bytes).into_owned();
    let t1 = Instant::now();
    let conv = md::to_pm_json(&text);
    let t2 = Instant::now();
    let doc = serde_json::to_string(&conv.doc).map_err(|e| e.to_string())?;
    let t3 = Instant::now();
    *state.doc_dir.lock().unwrap() = Path::new(&path).parent().map(|p| p.to_path_buf());
    let ms = |a: Instant, b: Instant| (b - a).as_secs_f64() * 1000.0;
    let head = json!({ "read_ms": ms(t0, t1), "parse_ms": ms(t1, t2), "json_ms": ms(t2, t3), "blocks": conv.blocks });
    let out = format!("{{\"t\":{head},\"bytes\":{},\"doc\":{doc}}}", bytes.len());
    Ok(Response::new(out.into_bytes()))
}

#[tauri::command]
fn read_text(path: String, state: tauri::State<Proto>) -> Result<Response, String> {
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    *state.doc_dir.lock().unwrap() = Path::new(&path).parent().map(|p| p.to_path_buf());
    Ok(Response::new(bytes))
}

#[tauri::command]
fn proto_info(state: tauri::State<Proto>) -> Value {
    json!({
        "processStartEpochMs": state.process_start_ms,
        "webview2": tauri::webview_version().ok(),
        "exe": std::env::current_exe().ok(),
        "remoteAllowed": state.remote_allowed.load(Ordering::SeqCst),
    })
}

#[tauri::command]
fn report_startup(app: AppHandle, data: Value, state: tauri::State<Proto>) {
    let line = json!({ "processStartEpochMs": state.process_start_ms, "reportEpochMs": now_epoch_ms(), "page": data });
    log_native(&app, json!({ "ev": "startup", "data": line.clone() }));
    if let Ok(f) = std::env::var("PROTO_STARTUP_FILE") {
        if let Ok(mut fh) = std::fs::OpenOptions::new().create(true).append(true).open(f) {
            let _ = writeln!(fh, "{line}");
        }
    }
    if std::env::var("PROTO_EXIT_AFTER_STARTUP").is_ok() {
        app.exit(0);
    }
}

#[tauri::command]
fn allow_remote(allowed: bool, state: tauri::State<Proto>) {
    state.remote_allowed.store(allowed, Ordering::SeqCst);
}

#[tauri::command]
async fn context_menu_spec(app: AppHandle, seq: u32, items: Vec<(String, String)>) {
    let st = app.state::<Proto>();
    *st.ctx_spec.lock().unwrap() = Some((seq, Instant::now(), items));
    log_native(&app, json!({ "ev": "ctx-spec-received", "seq": seq, "t": now_epoch_ms() }));
    #[cfg(windows)]
    {
        let a = app.clone();
        let _ = app.run_on_main_thread(move || win::apply_pending(&a, "spec"));
    }
}

#[tauri::command]
fn native_log(clear: bool, state: tauri::State<Proto>) -> Vec<Value> {
    let mut l = state.native_log.lock().unwrap();
    let v = l.clone();
    if clear {
        l.clear();
    }
    v
}

#[tauri::command]
fn set_accel_forward(on: bool) {
    #[cfg(windows)]
    win::ACCEL_FORWARD.store(on, Ordering::SeqCst);
}

/// Real OS key input, sent only when our window is the foreground window.
#[tauri::command]
fn os_keys(keys: Vec<(u16, bool)>, state: tauri::State<Proto>) -> Result<(), String> {
    #[cfg(windows)]
    return win::send_keys(state.hwnd.load(Ordering::SeqCst), &keys);
    #[allow(unreachable_code)]
    Err("unsupported".into())
}

/// Real right click at a point given in CSS pixels of the page.
#[tauri::command]
fn os_right_click(app: AppHandle, x: f64, y: f64, state: tauri::State<Proto>) -> Result<(), String> {
    let w = app.get_webview_window("main").ok_or("no window")?;
    let pos = w.inner_position().map_err(|e| e.to_string())?;
    let sf = w.scale_factor().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    return win::send_right_click(state.hwnd.load(Ordering::SeqCst), pos.x + (x * sf) as i32, pos.y + (y * sf) as i32);
    #[allow(unreachable_code)]
    Err("unsupported".into())
}

#[tauri::command]
fn window_ctl(app: AppHandle, focus: bool, on_top: bool, state: tauri::State<Proto>) -> Value {
    let w = app.get_webview_window("main").unwrap();
    let _ = w.set_always_on_top(on_top);
    if focus {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
    #[cfg(windows)]
    let fg = win::is_foreground(state.hwnd.load(Ordering::SeqCst));
    #[cfg(not(windows))]
    let fg = false;
    json!({ "foreground": fg })
}

#[tauri::command]
fn set_zoom(app: AppHandle, factor: f64) -> Result<(), String> {
    app.get_webview_window("main").ok_or("no window")?.set_zoom(factor).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------------------
// image protocol  http://mdimg.localhost/local?src=…  and  /remote?u=…

#[derive(Debug)]
enum Class {
    Remote(String),
    Network(String),
    Local(PathBuf),
    Refused(&'static str),
}

fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or("zz"), 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn query_param(q: &str, key: &str) -> Option<String> {
    q.split('&').find_map(|kv| kv.strip_prefix(&format!("{key}=")).map(pct_decode))
}

/// Classifies an image source *without touching the file system* for anything that may be remote.
fn classify(src: &str, doc_dir: Option<&Path>) -> Class {
    let lower = src.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return Class::Remote(src.to_string());
    }
    let is_sep = |c: u8| c == b'\\' || c == b'/';
    let b = src.as_bytes();
    // \\?\UNC\host\share , \\.\device , \\?\C:\…
    if lower.starts_with(r"\\?\unc\") || lower.starts_with("//?/unc/") {
        return Class::Network(src.to_string());
    }
    if lower.starts_with(r"\\.\") || lower.starts_with(r"\\?\") || lower.starts_with("//./") || lower.starts_with("//?/") {
        return Class::Refused("device-path");
    }
    if b.len() >= 2 && is_sep(b[0]) && is_sep(b[1]) {
        return Class::Network(src.to_string());
    }
    if lower.starts_with("file:") {
        let rest = &src[5..];
        let rb = rest.as_bytes();
        if rb.len() >= 2 && is_sep(rb[0]) && is_sep(rb[1]) {
            let after = &rest[2..];
            if after.starts_with('/') || after.starts_with('\\') {
                return local(&pct_decode(after.trim_start_matches(['/', '\\'])), doc_dir);
            }
            let host_end = after.find(['/', '\\']).unwrap_or(after.len());
            let host = &after[..host_end];
            if host.eq_ignore_ascii_case("localhost") {
                return local(&pct_decode(after[host_end..].trim_start_matches(['/', '\\'])), doc_dir);
            }
            return Class::Network(src.to_string());
        }
        return local(&pct_decode(rest.trim_start_matches(['/', '\\'])), doc_dir);
    }
    if lower.contains(':') && !(b.len() >= 2 && b[1] == b':') {
        return Class::Refused("unknown-scheme");
    }
    local(src, doc_dir)
}

fn local(p: &str, doc_dir: Option<&Path>) -> Class {
    let pb = b_path(p);
    let full = if pb.is_absolute() {
        pb
    } else {
        match doc_dir {
            Some(d) => d.join(pb),
            None => return Class::Refused("untitled"),
        }
    };
    let s = full.to_string_lossy().to_string();
    let sb = s.as_bytes();
    if sb.len() >= 2 && (sb[0] == b'\\' || sb[0] == b'/') && (sb[1] == b'\\' || sb[1] == b'/') {
        return Class::Network(s); // a relative path below a UNC document folder (same-share rule not modelled here)
    }
    #[cfg(windows)]
    if win::is_remote_drive(&s) {
        return Class::Network(s);
    }
    Class::Local(full)
}
fn b_path(p: &str) -> PathBuf {
    PathBuf::from(p)
}

fn sniff(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(b"\x89PNG") {
        Some("image/png")
    } else if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if b.starts_with(b"GIF8") {
        Some("image/gif")
    } else if b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("image/webp")
    } else if b.starts_with(b"BM") {
        Some("image/bmp")
    } else {
        let head = String::from_utf8_lossy(&b[..b.len().min(256)]).to_ascii_lowercase();
        if head.contains("<svg") {
            Some("image/svg+xml")
        } else {
            None
        }
    }
}

fn respond(status: u16, ctype: &str, body: Vec<u8>, note: &str) -> HttpResponse<Vec<u8>> {
    let mut r = HttpResponse::builder()
        .status(status)
        .header("Content-Type", ctype)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        .header("X-Proto-Decision", note);
    if ctype == "image/svg+xml" {
        r = r.header("Content-Security-Policy", "sandbox");
    }
    r.body(body).unwrap()
}

fn handle_img(app: &AppHandle, req: &Request<Vec<u8>>) -> HttpResponse<Vec<u8>> {
    let st = app.state::<Proto>();
    let uri = req.uri();
    let q = uri.query().unwrap_or("");
    let allowed = st.remote_allowed.load(Ordering::SeqCst);
    let doc_dir = st.doc_dir.lock().unwrap().clone();
    let t = now_epoch_ms();
    if req.method() != "GET" {
        return respond(405, "text/plain", vec![], "method");
    }
    let (class, raw) = match uri.path() {
        "/local" => {
            let src = query_param(q, "src").unwrap_or_default();
            (classify(&src, doc_dir.as_deref()), src)
        }
        "/remote" => {
            let u = query_param(q, "u").unwrap_or_default();
            (classify(&u, None), u)
        }
        _ => (Class::Refused("path"), String::new()),
    };
    let decision;
    let resp = match &class {
        Class::Refused(why) => {
            decision = format!("refused:{why}");
            respond(403, "text/plain", vec![], &decision)
        }
        Class::Network(_) | Class::Remote(_) if !allowed => {
            decision = "blocked-until-allowed".into();
            respond(403, "text/plain", vec![], &decision)
        }
        Class::Network(p) => match std::fs::read(p) {
            Ok(b) => match sniff(&b) {
                Some(ct) => {
                    decision = "served-network".into();
                    respond(200, ct, b, &decision)
                }
                None => {
                    decision = "not-image".into();
                    respond(403, "text/plain", vec![], &decision)
                }
            },
            Err(e) => {
                decision = format!("network-error:{e}");
                respond(404, "text/plain", vec![], "network-error")
            }
        },
        Class::Local(p) => match std::fs::read(p) {
            Ok(b) => match sniff(&b) {
                Some(ct) => {
                    decision = "served-local".into();
                    respond(200, ct, b, &decision)
                }
                None => {
                    decision = "not-image".into();
                    respond(403, "text/plain", vec![], &decision)
                }
            },
            Err(_) => {
                decision = "missing".into();
                respond(404, "text/plain", vec![], &decision)
            }
        },
        Class::Remote(u) => {
            let agent: ureq::Agent = ureq::Agent::config_builder()
                .timeout_global(Some(std::time::Duration::from_secs(10)))
                .max_redirects(5)
                .user_agent("MDEdit-prototype")
                .build()
                .into();
            match agent.get(u).call() {
                Ok(mut r) => match r.body_mut().with_config().limit(20 * 1024 * 1024).read_to_vec() {
                    Ok(b) => match sniff(&b) {
                        Some(ct) => {
                            decision = "served-remote".into();
                            respond(200, ct, b, &decision)
                        }
                        None => {
                            decision = "not-image".into();
                            respond(403, "text/plain", vec![], &decision)
                        }
                    },
                    Err(e) => {
                        decision = format!("remote-error:{e}");
                        respond(502, "text/plain", vec![], "remote-error")
                    }
                },
                Err(e) => {
                    decision = format!("remote-error:{e}");
                    respond(502, "text/plain", vec![], "remote-error")
                }
            }
        }
    };
    log_native(
        app,
        json!({ "ev": "mdimg", "t": t, "path": uri.path(), "src": raw, "class": format!("{class:?}"), "allowed": allowed,
                "decision": decision, "status": resp.status().as_u16(), "webview": "main" }),
    );
    resp
}

// ---------------------------------------------------------------------------------------

fn main() {
    #[cfg(windows)]
    let process_start_ms = win::process_creation_epoch_ms();
    #[cfg(not(windows))]
    let process_start_ms = now_epoch_ms();

    tauri::Builder::default()
        .manage(Proto {
            doc_dir: Mutex::new(None),
            remote_allowed: AtomicBool::new(false),
            ctx_spec: Mutex::new(None),
            native_log: Mutex::new(Vec::new()),
            hwnd: AtomicIsize::new(0),
            process_start_ms,
        })
        .register_asynchronous_uri_scheme_protocol("mdimg", |ctx, req, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(handle_img(&app, &req)));
        })
        .invoke_handler(tauri::generate_handler![
            open_doc,
            read_text,
            proto_info,
            report_startup,
            allow_remote,
            context_menu_spec,
            native_log,
            set_accel_forward,
            os_keys,
            os_right_click,
            window_ctl,
            set_zoom
        ])
        .setup(|app| {
            let mut features = "msWebOOUI,msPdfOOUI,msSmartScreenProtection".to_string();
            let mut extra = String::new();
            if std::env::var("PROTO_NO_THROTTLE").is_ok() {
                features.push_str(",CalculateNativeWinOcclusion");
                extra.push_str(" --disable-backgrounding-occluded-windows --disable-renderer-backgrounding");
            }
            if let Ok(port) = std::env::var("PROTO_CDP_PORT") {
                extra.push_str(&format!(" --remote-debugging-port={port}"));
            }
            let args = format!("--disable-features={features}{extra}");
            let data_dir = std::env::var("PROTO_DATA_DIR").map(PathBuf::from).unwrap_or_else(|_| {
                std::env::current_exe().unwrap().parent().unwrap().join("proto-webview2-data")
            });
            if std::env::var("PROTO_ACCEL_FORWARD").is_ok() {
                #[cfg(windows)]
                win::ACCEL_FORWARD.store(true, Ordering::SeqCst);
            }
            let w = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("MDEdit prototype")
                .inner_size(1100.0, 760.0)
                .data_directory(data_dir)
                .additional_browser_args(&args)
                .on_navigation(|url| url.host_str() == Some("tauri.localhost") || url.scheme() == "tauri")
                .build()?;
            #[cfg(windows)]
            {
                app.state::<Proto>().hwnd.store(win::hwnd_of(&w), Ordering::SeqCst);
                let handle = app.handle().clone();
                w.with_webview(move |wv| win::install(handle, wv))?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
