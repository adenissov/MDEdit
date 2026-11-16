//! The image protocol (ARCHITECTURE §9.1, §9.2; IMG-1, IMG-6, NF-3): `http://mdimg.localhost/…` on
//! Windows. It is request interception inside the webview, not a listening socket; the calling
//! window is known from the request's context, so no token is needed.
//!
//! - `GET /local?src=<the source as written>`: the file the source names, resolved against the
//!   document's folder, served only when its bytes are an image (PNG, JPEG, GIF, WebP, BMP, ICO,
//!   AVIF, SVG); anything else is 403, so the protocol cannot read a file that is not an image.
//!   Network locations (UNC paths, `file://host`, WebDAV forms, mapped network drives) are never
//!   opened unless the document is on that same share or drive: opening them would make Windows
//!   contact the host and send it the user's credentials (NTLM). The web-images permission does not
//!   change that (whole-codebase review SP-2).
//! - `GET /remote?u=<http(s) URL>`: 403 until "Load web images" (this document) or the setting
//!   "Always load web images"; then fetched here (GET only, at most 5 redirects, 10 s, 20 MB, no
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
            let Ok(dir) = slot.with(|s| s.path.as_ref().and_then(|p| p.parent()).map(Path::to_path_buf)) else {
                return status(StatusCode::NOT_FOUND);
            };
            match local_path(&src, dir.as_deref()) {
                Ok(path) => serve_file(&path),
                Err(code) => status(code),
            }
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

/// The file a local image source names, by the rules of `/local`: 403 for refused sources and for
/// network locations other than the document's own share or drive (whatever the web-images
/// permission says, SP-2), 404 for a relative source without a document folder.
pub fn local_path(src: &str, dir: Option<&Path>) -> Result<PathBuf, StatusCode> {
    match images::resolve(src, dir) {
        Source::Local(p) => {
            #[cfg(windows)]
            if mdedit_platform::windows::is_remote_drive(&p) && !images::same_drive(&p, dir) {
                return Err(StatusCode::FORBIDDEN);
            }
            Ok(p)
        }
        Source::Network(p) if images::same_share(&p, dir) => Ok(p),
        Source::Network(_) | Source::Refused => Err(StatusCode::FORBIDDEN),
        Source::NoBase => Err(StatusCode::NOT_FOUND),
    }
}

/// An image of the document for an export (§10): local files by the protocol's rules, web images
/// only when allowed (IMG-6), from the session's cache or fetched (and kept). `None` when the image
/// cannot be shown, exactly where the view shows its placeholder.
pub fn load_image(slot: &crate::session::Slot, src: &str, dir: Option<&Path>, allowed: bool) -> Option<(&'static str, Arc<Vec<u8>>, Option<PathBuf>)> {
    let s = src.trim();
    let lower = s.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        if !allowed || s.chars().any(char::is_control) {
            return None;
        }
        if let Ok(Some((ct, bytes))) = slot.with(|x| x.images.remote.get(s).cloned()) {
            let _ = ct;
            return images::sniff(&bytes).map(|c| (c, bytes, None));
        }
        let (ct, bytes) = fetch(s)?;
        let bytes = Arc::new(bytes);
        let _ = slot.with(|x| x.images.remote.insert(s.to_string(), (ct.to_string(), bytes.clone())));
        return Some((ct, bytes, None));
    }
    // Other schemes (and `data:`) are not shown by the view either.
    let scheme = s.find(':').map(|i| &s[..i]).filter(|p| p.len() > 1 && p.chars().all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c)));
    if scheme.is_some() && !lower.starts_with("file:") {
        return None;
    }
    let path = local_path(s, dir).ok()?;
    let file = std::fs::File::open(&path).ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.len() > images::MAX_LOCAL_BYTES {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(images::MAX_LOCAL_BYTES).read_to_end(&mut bytes).ok()?;
    images::sniff(&bytes).map(|ct| (ct, Arc::new(bytes), Some(path)))
}

/// "Load remote images" for this document, or the setting "Always load remote images" (IMG-6).
pub fn remote_allowed(app: &AppHandle, s: &crate::session::DocSession) -> bool {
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

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str, bytes: &[u8]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mdedit-p12-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        std::fs::write(&path, bytes).unwrap();
        path
    }

    /// P12 (milestone 10): the protocol serves bytes that are an image, whatever the file is called.
    #[test]
    fn only_image_bytes_are_served_whatever_the_name() {
        let html = scratch("evil.png", b"<html><script>alert(1)</script></html>");
        assert_eq!(serve_file(&html).status(), StatusCode::FORBIDDEN);
        let svg_html = scratch("page.svg", b"<!doctype html><html><body><svg onload=alert(1)></svg></body></html>");
        assert_eq!(serve_file(&svg_html).status(), StatusCode::FORBIDDEN);
        let exe = scratch("tool.gif", b"MZ\x90\0\x03\0\0\0");
        assert_eq!(serve_file(&exe).status(), StatusCode::FORBIDDEN);
        let empty = scratch("empty.jpg", b"");
        assert_eq!(serve_file(&empty).status(), StatusCode::FORBIDDEN);
        let png = scratch("really-a-png.txt", b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR");
        let r = serve_file(&png);
        assert_eq!(r.status(), StatusCode::OK);
        assert_eq!(r.headers()["Content-Type"], "image/png");
        assert_eq!(r.headers()["X-Content-Type-Options"], "nosniff");
        let svg = scratch("d.svg", b"<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>");
        let r = serve_file(&svg);
        assert_eq!(r.status(), StatusCode::OK);
        // an SVG is served sandboxed: its scripts never run, even when opened on its own
        assert!(r.headers()["Content-Security-Policy"].to_str().unwrap().contains("sandbox"));
        // a folder named like an image, and a file that is not there
        let folder = html.parent().unwrap().join("folder.png");
        std::fs::create_dir_all(&folder).unwrap();
        // (Windows cannot open a folder as a file: 404; elsewhere the is_file check gives 403)
        assert!(matches!(serve_file(&folder).status(), StatusCode::FORBIDDEN | StatusCode::NOT_FOUND));
        assert_eq!(serve_file(&html.parent().unwrap().join("missing.png")).status(), StatusCode::NOT_FOUND);
        let _ = std::fs::remove_dir_all(html.parent().unwrap());
    }

    /// P12 and SP-2: network locations other than the document's own share are never opened, whatever
    /// the web-images permission says (before, "Load remote images" opened `\\host\share` images on
    /// any host, and Windows sent the user's NTLM credentials there; the old test asserted that);
    /// refused sources are 403 and never reach the file system.
    #[test]
    fn network_paths_of_other_hosts_are_never_served() {
        let doc = Path::new("C:\\docs\\notes");
        for src in [
            "\\\\server\\share\\a.png",
            "//server/share/a.png",
            "file://server/share/a.png",
            "%5C%5Cserver%5Cshare%5Ca.png",
            "//x.example/a.png",
            "\\/server/share/a.png",
            "\\\\server@SSL\\DavWWWRoot\\a.png",
            "\\\\server@8080\\share\\a.png",
            "file://server@SSL/DavWWWRoot/a.png",
        ] {
            assert_eq!(local_path(src, Some(doc)), Err(StatusCode::FORBIDDEN), "{src}");
        }
        let share = Path::new("\\\\server\\share\\docs");
        assert!(local_path("a.png", Some(share)).is_ok());
        assert!(local_path("\\\\server\\share\\img\\a.png", Some(share)).is_ok());
        assert!(local_path("../img/a.png", Some(share)).is_ok());
        assert_eq!(local_path("\\\\other\\share\\a.png", Some(share)), Err(StatusCode::FORBIDDEN));
        assert_eq!(local_path("\\\\server\\other\\a.png", Some(share)), Err(StatusCode::FORBIDDEN));
        for src in ["\\\\?\\C:\\a.png", "\\\\.\\pipe\\x", "a.png:evil", "NUL", "data:image/png;base64,AAAA", "javascript:alert(1)"] {
            assert_eq!(local_path(src, Some(doc)), Err(StatusCode::FORBIDDEN), "{src}");
        }
        assert_eq!(local_path("a.png", None), Err(StatusCode::NOT_FOUND));
    }
}
