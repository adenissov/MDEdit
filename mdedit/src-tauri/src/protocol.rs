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
            let Ok((allowed, doc)) = slot.with(|s| (remote_allowed(app, s), s.id.clone())) else {
                return status(StatusCode::NOT_FOUND);
            };
            if !allowed {
                return status(StatusCode::FORBIDDEN);
            }
            let cached = images::remote_cache().get(&doc, &url);
            if let Some((ct, bytes)) = cached {
                return image(&ct, bytes.to_vec());
            }
            // Fetched without holding the session: other commands of the window go on meanwhile.
            match fetch(&url) {
                Some((ct, bytes)) => {
                    let bytes = Arc::new(bytes);
                    images::remote_cache().put(&doc, &url, ct, bytes.clone());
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
        // A network drive, or a symbolic link or junction on the way to another computer (VA-5).
        Source::Local(p) if images::leaves_this_computer(&p, dir) => Err(StatusCode::FORBIDDEN),
        Source::Local(p) => Ok(p),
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
        let doc = slot.with(|x| x.id.clone()).ok()?;
        let cached = images::remote_cache().get(&doc, s);
        if let Some((_, bytes)) = cached {
            return images::sniff(&bytes).map(|c| (c, bytes, None));
        }
        let (ct, bytes) = fetch(s)?;
        let bytes = Arc::new(bytes);
        images::remote_cache().put(&doc, s, ct, bytes.clone());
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

/// Whether a web image may be fetched from `ip` (whole-codebase review VA-6): never from this
/// computer or the local network — loopback, private (RFC 1918, `fc00::/7`), link-local, shared
/// address space (CGNAT `100.64.0.0/10`), unspecified, multicast and broadcast addresses, also as
/// IPv4 inside IPv6 (mapped, compatible, NAT64, 6to4). A document must not be able to reach a
/// router's or a local service's web page through MDEdit. End-to-end builds (never shipped) allow
/// loopback, where their test server runs.
pub fn blocked_ip(ip: std::net::IpAddr) -> bool {
    use std::net::{IpAddr, Ipv4Addr};
    fn v4(a: Ipv4Addr) -> bool {
        let o = a.octets();
        if cfg!(feature = "e2e") && a.is_loopback() {
            return false;
        }
        a.is_loopback() || a.is_private() || a.is_link_local() || a.is_unspecified() || a.is_broadcast() || a.is_multicast() || o[0] == 0 || o[0] >= 240 || (o[0] == 100 && (o[1] & 0xc0) == 64) || (o[0] == 192 && o[1] == 0 && o[2] == 0)
    }
    match ip {
        IpAddr::V4(a) => v4(a),
        IpAddr::V6(a) => {
            let s = a.segments();
            let embedded = |hi: u16, lo: u16| Ipv4Addr::new((hi >> 8) as u8, hi as u8, (lo >> 8) as u8, lo as u8);
            if let Some(m) = a.to_ipv4_mapped() {
                return v4(m);
            }
            if cfg!(feature = "e2e") && a.is_loopback() {
                return false;
            }
            a.is_loopback()
                || a.is_unspecified()
                || a.is_multicast()
                || (s[0] & 0xfe00) == 0xfc00
                || (s[0] & 0xffc0) == 0xfe80
                || (s[0] & 0xffc0) == 0xfec0
                // IPv4-compatible (`::a.b.c.d`, deprecated): never a real web server.
                || s[..6] == [0; 6]
                // The local-use NAT64 prefix (`64:ff9b:1::/48`, RFC 8215): translated inside a
                // network, so it can reach that network's own addresses (review R2-5).
                || (s[0] == 0x64 && s[1] == 0xff9b && s[2] == 1)
                // NAT64 (`64:ff9b::/96`) and 6to4 (`2002::/16`) carry an IPv4 address.
                || (s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] && v4(embedded(s[6], s[7])))
                || (s[0] == 0x2002 && v4(embedded(s[1], s[2])))
        }
    }
}

/// The host of a URL as an IP address, when it is one (`[::1]` without its brackets).
fn literal_ip(host: &str) -> Option<std::net::IpAddr> {
    host.trim_start_matches('[').trim_end_matches(']').parse().ok()
}

/// The resolver of the fetcher (VA-6): the system's, keeping only addresses `blocked_ip` allows, so
/// a name that resolves to a local address (also only on a second lookup, DNS rebinding) is never
/// connected to. A configured proxy itself may be local.
#[derive(Debug, Default)]
struct PublicOnly(ureq::unversioned::resolver::DefaultResolver);

impl ureq::unversioned::resolver::Resolver for PublicOnly {
    fn resolve(&self, uri: &ureq::http::Uri, config: &ureq::config::Config, timeout: ureq::unversioned::transport::NextTimeout) -> Result<ureq::unversioned::resolver::ResolvedSocketAddrs, ureq::Error> {
        let all = self.0.resolve(uri, config, timeout)?;
        if config.proxy().is_some_and(|p| uri.host().is_some_and(|h| h.eq_ignore_ascii_case(p.host()))) {
            return Ok(all);
        }
        let mut kept = self.0.empty();
        for a in all.iter().filter(|a| !blocked_ip(a.ip())) {
            kept.push(*a);
        }
        if kept.is_empty() { Err(ureq::Error::HostNotFound) } else { Ok(kept) }
    }
}

/// Whether the fetcher may request `url` (VA-6): `http`/`https` with a host that is not a blocked
/// address, and never from `https` down to `http` on a redirect. A name is checked again by the
/// resolver when it is looked up; through a proxy (which looks names up itself) the name is looked
/// up here too.
fn may_fetch(url: &str, from_https: bool, via_proxy: bool) -> bool {
    may_fetch_with(url, from_https, via_proxy, &|host, port| {
        use std::net::ToSocketAddrs;
        (host, port).to_socket_addrs().map(|a| a.map(|a| a.ip()).collect())
    })
}

/// `may_fetch` with the local name lookup `lookup` (tests). Through a proxy, a name that does not
/// resolve here is refused (review R2-5): the proxy would look it up itself, and its answer is never
/// checked.
fn may_fetch_with(url: &str, from_https: bool, via_proxy: bool, lookup: &dyn Fn(&str, u16) -> std::io::Result<Vec<std::net::IpAddr>>) -> bool {
    let Ok(uri) = url.parse::<ureq::http::Uri>() else { return false };
    let scheme = uri.scheme_str().map(str::to_ascii_lowercase);
    let https = match scheme.as_deref() {
        Some("https") => true,
        Some("http") => false,
        _ => return false,
    };
    if from_https && !https {
        return false;
    }
    let Some(host) = uri.host().filter(|h| !h.is_empty()) else { return false };
    if let Some(ip) = literal_ip(host) {
        return !blocked_ip(ip);
    }
    if via_proxy {
        let port = uri.port_u16().unwrap_or(if https { 443 } else { 80 });
        return match lookup(host, port) {
            Ok(addrs) => !addrs.is_empty() && addrs.into_iter().all(|ip| !blocked_ip(ip)),
            Err(_) => false,
        };
    }
    true
}

/// `location` of a redirect, as an absolute URL against `base`.
fn redirect_target(base: &str, location: &str) -> Option<String> {
    let loc = location.trim();
    let lower = loc.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return Some(loc.to_string());
    }
    let uri = base.parse::<ureq::http::Uri>().ok()?;
    let scheme = uri.scheme_str()?;
    if let Some(rest) = loc.strip_prefix("//") {
        return Some(format!("{scheme}://{rest}"));
    }
    let origin = format!("{scheme}://{}", uri.authority()?.as_str());
    if loc.starts_with('/') {
        return Some(format!("{origin}{loc}"));
    }
    let path = uri.path();
    let dir = &path[..path.rfind('/').map_or(0, |i| i + 1)];
    Some(format!("{origin}{}{loc}", if dir.is_empty() { "/" } else { dir }))
}

/// At most this many redirects are followed (§9.2).
const MAX_REDIRECTS: usize = 5;

/// A remote image (§9.2): GET, at most 5 redirects, 10 s in all, 20 MB, a generic user agent; no
/// cookies (ureq keeps none without its `cookies` feature) and no referrer. The body must be an
/// image. Redirects are followed here, each checked like the first request (VA-6): no local or
/// private address, never from `https` to `http`.
fn fetch(url: &str) -> Option<(&'static str, Vec<u8>)> {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    let config = ureq::Agent::config_builder().max_redirects(0).user_agent("MDEdit").build();
    let via_proxy = config.proxy().is_some();
    let agent = ureq::Agent::with_parts(config, ureq::unversioned::transport::DefaultConnector::new(), PublicOnly::default());
    let mut current = url.to_string();
    let mut from_https = false;
    for _ in 0..=MAX_REDIRECTS {
        if !may_fetch(&current, from_https, via_proxy) {
            return None;
        }
        let left = deadline.checked_duration_since(std::time::Instant::now()).filter(|d| !d.is_zero())?;
        let mut response = agent.get(&current).config().timeout_global(Some(left)).build().call().ok()?;
        if response.status().is_redirection() {
            let location = response.headers().get("location")?.to_str().ok()?.to_string();
            from_https = current.to_ascii_lowercase().starts_with("https:");
            current = redirect_target(&current, &location)?;
            continue;
        }
        let bytes = response.body_mut().with_config().limit(images::MAX_REMOTE_BYTES).read_to_vec().ok()?;
        return images::sniff(&bytes).map(|ct| (ct, bytes));
    }
    None
}

/// Workers that answer the protocol's requests (review F12): a document with thousands of images
/// queues them here instead of starting a thread each. Web images have workers of their own
/// (review CF6): a slow fetch (up to 10 s) holds a web worker, never one that serves local files.
const LOCAL_WORKERS: usize = 8;
const REMOTE_WORKERS: usize = 6;

type Job = Box<dyn FnOnce() + Send>;

/// A fixed set of threads taking jobs from one queue.
struct Pool(std::sync::Mutex<std::sync::mpsc::Sender<Job>>);

impl Pool {
    fn new(workers: usize) -> Pool {
        let (tx, rx) = std::sync::mpsc::channel::<Job>();
        let rx = Arc::new(std::sync::Mutex::new(rx));
        for _ in 0..workers {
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
        Pool(std::sync::Mutex::new(tx))
    }

    fn submit(&self, job: Job) {
        if let Ok(tx) = self.0.lock() {
            let _ = tx.send(job);
        }
    }
}

/// Runs `job` on one of the protocol's workers: a web-image worker when `remote`.
pub fn submit(remote: bool, job: impl FnOnce() + Send + 'static) {
    static LOCAL: std::sync::OnceLock<Pool> = std::sync::OnceLock::new();
    static REMOTE: std::sync::OnceLock<Pool> = std::sync::OnceLock::new();
    let pool = if remote { REMOTE.get_or_init(|| Pool::new(REMOTE_WORKERS)) } else { LOCAL.get_or_init(|| Pool::new(LOCAL_WORKERS)) };
    pool.submit(Box::new(job));
}

#[cfg(test)]
mod tests {
    use super::*;

    /// CF6: web-image fetches that hang hold only the web workers; local images are still served.
    #[test]
    fn slow_web_images_do_not_starve_local_ones() {
        let (release, wait) = std::sync::mpsc::channel::<()>();
        let wait = Arc::new(std::sync::Mutex::new(wait));
        for _ in 0..LOCAL_WORKERS + REMOTE_WORKERS {
            let w = wait.clone();
            submit(true, move || {
                let _ = w.lock().map(|r| r.recv_timeout(std::time::Duration::from_secs(20)));
            });
        }
        let (done, served) = std::sync::mpsc::channel();
        submit(false, move || done.send(()).unwrap());
        let ok = served.recv_timeout(std::time::Duration::from_secs(5)).is_ok();
        drop(release);
        assert!(ok, "a local image is served while every web worker waits");
    }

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

    /// VA-6: the fetcher never reaches this computer or the local network, also through IPv4 inside
    /// IPv6, and never follows a redirect from https down to http. (Before, any host was fetched,
    /// also through redirects; the old code had no check at all.)
    #[test]
    fn web_images_never_come_from_local_addresses() {
        use std::net::IpAddr;
        let ip = |s: &str| s.parse::<IpAddr>().unwrap();
        for bad in [
            "127.0.0.1", "127.8.9.10", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "100.127.255.255", "0.0.0.0", "0.1.2.3",
            "255.255.255.255", "224.0.0.1", "192.0.0.8", "240.0.0.1", "::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "fec0::1", "ff02::1", "::ffff:127.0.0.1",
            "::ffff:192.168.0.1", "::ffff:10.1.2.3", "::127.0.0.1", "64:ff9b::a9fe:a9fe", "2002:c0a8:0101::1",
        ] {
            if cfg!(feature = "e2e") && ip(bad).is_loopback() {
                continue;
            }
            assert!(blocked_ip(ip(bad)), "{bad} must be refused");
        }
        for good in ["8.8.8.8", "93.184.216.34", "172.32.0.1", "100.128.0.1", "192.0.2.1", "2606:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:0808:0808::1"] {
            assert!(!blocked_ip(ip(good)), "{good} is a public address");
        }
        // The first request and every redirect target.
        for url in ["http://127.0.0.1/a.png", "http://[::1]/a.png", "http://[::ffff:7f00:1]/a.png", "https://10.0.0.1:8443/a.png", "http://169.254.169.254/latest/meta-data", "http://0x7f.0.0.1/", "ftp://example.com/a.png", "file:///C:/a.png", "http:///a.png"] {
            if cfg!(feature = "e2e") && url.contains("127.0.0.1") {
                continue;
            }
            if url.contains("0x7f") {
                // Not a literal address: the resolver sees what it resolves to (checked there).
                continue;
            }
            assert!(!may_fetch(url, false, false), "{url}");
        }
        assert!(may_fetch("https://example.com/a.png", false, false));
        assert!(may_fetch("http://example.com/a.png", false, false));
        assert!(!may_fetch("http://example.com/a.png", true, false), "https -> http is refused");
        assert!(may_fetch("https://example.com/b.png", true, false));
        // Redirect targets.
        assert_eq!(redirect_target("https://a.example/x/y.png", "/z.png").as_deref(), Some("https://a.example/z.png"));
        assert_eq!(redirect_target("https://a.example/x/y.png", "z.png").as_deref(), Some("https://a.example/x/z.png"));
        assert_eq!(redirect_target("https://a.example/x/y.png", "//b.example/z.png").as_deref(), Some("https://b.example/z.png"));
        assert_eq!(redirect_target("https://a.example:8443/y.png", "http://127.0.0.1/").as_deref(), Some("http://127.0.0.1/"));
        assert!(!may_fetch(&redirect_target("https://a.example/y.png", "http://127.0.0.1/").unwrap(), true, false));
    }

    /// R2-5: through a proxy (which looks names up itself) a name that does not resolve here is
    /// refused, and so is one that resolves to a blocked address; the local-use NAT64 prefix
    /// `64:ff9b:1::/48` is blocked whatever address it carries. The lookup is faked: no network.
    #[test]
    fn behind_a_proxy_only_names_that_resolve_here_to_public_addresses_are_fetched() {
        use std::net::IpAddr;
        let lookup = |host: &str, _port: u16| -> std::io::Result<Vec<IpAddr>> {
            match host {
                "public.example" => Ok(vec!["93.184.216.34".parse().unwrap()]),
                "inside.example" => Ok(vec!["93.184.216.34".parse().unwrap(), "10.0.0.5".parse().unwrap()]),
                "empty.example" => Ok(Vec::new()),
                _ => Err(std::io::Error::new(std::io::ErrorKind::NotFound, "no such host")),
            }
        };
        assert!(may_fetch_with("https://public.example/a.png", false, true, &lookup));
        assert!(!may_fetch_with("https://inside.example/a.png", false, true, &lookup));
        assert!(!may_fetch_with("https://empty.example/a.png", false, true, &lookup));
        assert!(!may_fetch_with("https://unknown.example/a.png", false, true, &lookup), "a failed lookup behind a proxy is refused");
        // Without a proxy the resolver checks what it connects to; the lookup is not asked here.
        assert!(may_fetch_with("https://unknown.example/a.png", false, false, &|_, _| panic!("not asked")));
        for bad in ["64:ff9b:1::808:808", "64:ff9b:1::a00:1", "64:ff9b:1:ffff::1", "64:ff9b:1:0:0:0:0:0"] {
            assert!(blocked_ip(bad.parse().unwrap()), "{bad}");
        }
        assert!(!blocked_ip("64:ff9b::808:808".parse().unwrap()), "the well-known NAT64 prefix with a public address");
        assert!(!blocked_ip("64:ff9b:2::1".parse().unwrap()));
        assert!(!may_fetch_with("http://[64:ff9b:1::808:808]/a.png", false, true, &lookup));
    }

    /// VA-6 end to end, without the network: a server on this computer is never contacted, by name
    /// (`localhost`, through the resolver) or by address, nor through a redirect from a public URL.
    #[cfg(not(feature = "e2e"))]
    #[test]
    fn the_fetcher_does_not_connect_to_this_computer() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        listener.set_nonblocking(true).unwrap();
        let hits = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let (h, stop) = (hits.clone(), std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)));
        let s2 = stop.clone();
        let server = std::thread::spawn(move || {
            while !s2.load(std::sync::atomic::Ordering::SeqCst) {
                if let Ok((mut c, _)) = listener.accept() {
                    h.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    let mut buf = [0u8; 1024];
                    let _ = c.read(&mut buf);
                    let _ = c.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: 8\r\n\r\n\x89PNG\r\n\x1a\n");
                }
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
        });
        for url in [format!("http://127.0.0.1:{port}/a.png"), format!("http://localhost:{port}/a.png"), format!("http://[::ffff:127.0.0.1]:{port}/a.png")] {
            assert!(fetch(&url).is_none(), "{url}");
        }
        stop.store(true, std::sync::atomic::Ordering::SeqCst);
        server.join().unwrap();
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 0, "the local server was contacted");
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
