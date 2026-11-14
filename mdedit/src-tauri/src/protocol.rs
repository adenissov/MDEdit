//! The image protocol (ARCHITECTURE §9.1, §9.2; IMG-1, IMG-6, NF-3): `http://mdimg.localhost/…` on
//! Windows. It is request interception inside the webview, not a listening socket; the calling
//! window is known from the request's context, so no token is needed.
//!
//! - `GET /local?src=<the source as written>`: the file the source names, resolved against the
//!   document's folder, served only when its bytes are an image (PNG, JPEG, GIF, WebP, BMP, ICO,
//!   AVIF, SVG); anything else is 403, so the protocol cannot read a file that is not an image.
//!   Network locations (UNC paths, mapped network drives) count as remote unless the document is
//!   on that share or drive: opening them would make Windows contact the host.
//! - `GET /remote?u=<http(s) URL>`: 403 until "Load remote images" (this document) or the setting
//!   "Always load remote images"; then fetched here (GET only, at most 5 redirects, 10 s, 20 MB, no
//!   cookies or referrer), checked to be an image, and kept for the session.
//!
//! The page's CSP allows images from this origin only (`img-src 'self' http://mdimg.localhost data:
//! blob:`); `connect-src` does not name it, so scripts cannot fetch through it.

use crate::images::{self, Source};
use crate::session::Sessions;
use crate::state::AppState;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::http::{Request, Response, StatusCode};
use tauri::{AppHandle, Manager};

fn status(code: StatusCode) -> Response<Vec<u8>> {
    Response::builder().status(code).header("Cache-Control", "no-store").body(Vec::new()).expect("a valid response")
}

fn image(content_type: &str, bytes: Vec<u8>) -> Response<Vec<u8>> {
    let mut r = Response::builder()
        .status(StatusCode::OK)
        .header("Content-Type", content_type)
        .header("X-Content-Type-Options", "nosniff")
        // An image changed on disk shows its new version the next time it is drawn.
        .header("Cache-Control", "no-cache");
    if content_type == "image/svg+xml" {
        r = r.header("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:");
    }
    r.body(bytes).expect("a valid response")
}

/// The value of `key` in the request's query, decoded.
fn query(request: &Request<Vec<u8>>, key: &str) -> Option<String> {
    let q = request.uri().query()?;
    q.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        (k == key).then(|| images::percent_decode(&v.replace('+', " ")))
    })
}

/// Answers one request of window `label`.
pub fn handle(app: &AppHandle, label: &str, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    if request.method() != tauri::http::Method::GET {
        return status(StatusCode::METHOD_NOT_ALLOWED);
    }
    let Some(slot) = app.state::<Sessions>().find(label) else { return status(StatusCode::NOT_FOUND) };
    match request.uri().path() {
        "/local" => {
            let Some(src) = query(request, "src") else { return status(StatusCode::BAD_REQUEST) };
            let Ok((dir, allowed)) = slot.with(|s| (s.path.as_ref().and_then(|p| p.parent()).map(Path::to_path_buf), remote_allowed(app, s))) else {
                return status(StatusCode::NOT_FOUND);
            };
            let path = match images::resolve(&src, dir.as_deref()) {
                Source::Local(p) => {
                    #[cfg(windows)]
                    if mdedit_platform::windows::is_remote_drive(&p) && !images::same_drive(&p, dir.as_deref()) && !allowed {
                        return status(StatusCode::FORBIDDEN);
                    }
                    p
                }
                Source::Network(p) if images::same_share(&p, dir.as_deref()) || allowed => p,
                Source::Network(_) | Source::Refused => return status(StatusCode::FORBIDDEN),
                Source::NoBase => return status(StatusCode::NOT_FOUND),
            };
            serve_file(&path)
        }
        "/remote" => {
            let Some(url) = query(request, "u") else { return status(StatusCode::BAD_REQUEST) };
            let lower = url.to_ascii_lowercase();
            if !(lower.starts_with("http://") || lower.starts_with("https://")) || url.chars().any(char::is_control) {
                return status(StatusCode::FORBIDDEN);
            }
            let Ok((allowed, cached)) = slot.with(|s| (remote_allowed(app, s), s.images.remote.get(&url).cloned())) else {
                return status(StatusCode::NOT_FOUND);
            };
            if !allowed {
                return status(StatusCode::FORBIDDEN);
            }
            if let Some((ct, bytes)) = cached {
                return image(&ct, bytes.to_vec());
            }
            // Fetched without holding the session: other commands of the window go on meanwhile.
            match fetch(&url) {
                Some((ct, bytes)) => {
                    let bytes = Arc::new(bytes);
                    let _ = slot.with(|s| s.images.remote.insert(url.clone(), (ct.to_string(), bytes.clone())));
                    image(ct, bytes.to_vec())
                }
                None => status(StatusCode::NOT_FOUND),
            }
        }
        _ => status(StatusCode::NOT_FOUND),
    }
}

/// "Load remote images" for this document, or the setting "Always load remote images" (IMG-6).
fn remote_allowed(app: &AppHandle, s: &crate::session::DocSession) -> bool {
    s.images.allow_remote || app.state::<AppState>().settings.lock().ok().and_then(|st| st.get("alwaysLoadRemote").and_then(serde_json::Value::as_bool)).unwrap_or(false)
}

/// Reads a local image: read-only, at most 64 MB, and only when the bytes are an image.
pub fn serve_file(path: &PathBuf) -> Response<Vec<u8>> {
    let Ok(file) = std::fs::File::open(path) else { return status(StatusCode::NOT_FOUND) };
    match file.metadata() {
        Ok(m) if m.is_file() && m.len() <= images::MAX_LOCAL_BYTES => {}
        Ok(_) => return status(StatusCode::FORBIDDEN),
        Err(_) => return status(StatusCode::NOT_FOUND),
    }
    let mut bytes = Vec::new();
    if file.take(images::MAX_LOCAL_BYTES).read_to_end(&mut bytes).is_err() {
        return status(StatusCode::NOT_FOUND);
    }
    match images::sniff(&bytes) {
        Some(ct) => image(ct, bytes),
        None => status(StatusCode::FORBIDDEN),
    }
}

/// A remote image (§9.2): GET, at most 5 redirects, 10 s, 20 MB, a generic user agent; no cookies
/// (ureq keeps none without its `cookies` feature) and no referrer. The body must be an image.
fn fetch(url: &str) -> Option<(&'static str, Vec<u8>)> {
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(std::time::Duration::from_secs(10))).max_redirects(5).user_agent("MDEdit").build().into();
    let mut response = agent.get(url).call().ok()?;
    let bytes = response.body_mut().with_config().limit(images::MAX_REMOTE_BYTES).read_to_vec().ok()?;
    images::sniff(&bytes).map(|ct| (ct, bytes))
}

/// Workers that answer the protocol's requests (review F12): a document with thousands of images
/// queues them here instead of starting a thread each; a slow remote image holds one worker.
const WORKERS: usize = 8;

type Job = Box<dyn FnOnce() + Send>;

/// Runs `job` on one of the protocol's workers.
pub fn submit(job: impl FnOnce() + Send + 'static) {
    static POOL: std::sync::OnceLock<std::sync::Mutex<std::sync::mpsc::Sender<Job>>> = std::sync::OnceLock::new();
    let pool = POOL.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::channel::<Job>();
        let rx = Arc::new(std::sync::Mutex::new(rx));
        for _ in 0..WORKERS {
            let rx = rx.clone();
            std::thread::spawn(move || {
                loop {
                    let next = rx.lock().map(|r| r.recv());
                    match next {
                        Ok(Ok(job)) => job(),
                        _ => break,
                    }
                }
            });
        }
        std::sync::Mutex::new(tx)
    });
    if let Ok(tx) = pool.lock() {
        let _ = tx.send(Box::new(job));
    }
}
