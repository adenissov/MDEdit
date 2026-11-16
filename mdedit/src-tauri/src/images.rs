//! Images on disk (ARCHITECTURE §9.1, §9.2; IMG-1 … IMG-6): how an image source of the document is
//! resolved to a file, which bytes count as an image, the paths MDEdit writes for chosen, dropped and
//! pasted images, and the per-document state behind them.
//!
//! The page never names a file (milestone 5 review F5): a file the user chose or dropped is held
//! here under a token, and the page receives the source text to write into the document. The only
//! paths that reach Rust from the page are image sources of the document itself, and they are served
//! only when the bytes are an image (§9.1).

use std::collections::HashMap;
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::Arc;

/// Larger files are not served as images.
pub const MAX_LOCAL_BYTES: u64 = 64 * 1024 * 1024;
/// Remote images are fetched up to this size (§9.2).
pub const MAX_REMOTE_BYTES: u64 = 20 * 1024 * 1024;

#[derive(Default)]
pub struct SessionImages {
    /// Files the user chose (Insert Image) or dropped, by token.
    pub files: HashMap<String, PathBuf>,
    next: u64,
    /// "Load remote images" was chosen for this document (IMG-6); until the window closes.
    pub allow_remote: bool,
}

/// Web images fetched so far, for all windows (review CF9): at most `limit` bytes in all (64 MB in
/// the app); the least recently used go first. Keyed by the document's session id and the URL, so
/// a window never gets an image another window was allowed to load.
pub struct RemoteCache {
    entries: HashMap<(String, String), (String, Arc<Vec<u8>>, u64)>,
    bytes: usize,
    clock: u64,
    limit: usize,
}

/// The web-image cache's limit.
pub const REMOTE_CACHE_BYTES: usize = 64 * 1024 * 1024;

impl RemoteCache {
    pub fn new(limit: usize) -> RemoteCache {
        RemoteCache { entries: HashMap::new(), bytes: 0, clock: 0, limit }
    }

    /// The cached image (content type, bytes); it becomes the most recently used.
    pub fn get(&mut self, doc: &str, url: &str) -> Option<(String, Arc<Vec<u8>>)> {
        self.clock += 1;
        let e = self.entries.get_mut(&(doc.to_string(), url.to_string()))?;
        e.2 = self.clock;
        Some((e.0.clone(), e.1.clone()))
    }

    /// Keeps an image, dropping the least recently used ones beyond the limit.
    pub fn put(&mut self, doc: &str, url: &str, ct: &str, bytes: Arc<Vec<u8>>) {
        if bytes.len() > self.limit {
            return;
        }
        self.clock += 1;
        self.bytes += bytes.len();
        if let Some(old) = self.entries.insert((doc.to_string(), url.to_string()), (ct.to_string(), bytes, self.clock)) {
            self.bytes -= old.1.len();
        }
        while self.bytes > self.limit {
            let Some(key) = self.entries.iter().min_by_key(|(_, e)| e.2).map(|(k, _)| k.clone()) else { break };
            if let Some(e) = self.entries.remove(&key) {
                self.bytes -= e.1.len();
            }
        }
    }

    /// A window closed: its images go.
    pub fn forget(&mut self, doc: &str) {
        let gone: Vec<_> = self.entries.keys().filter(|k| k.0 == doc).cloned().collect();
        for k in gone {
            if let Some(e) = self.entries.remove(&k) {
                self.bytes -= e.1.len();
            }
        }
    }

    #[cfg(test)]
    pub fn bytes(&self) -> usize {
        self.bytes
    }
}

/// The process's web-image cache.
pub fn remote_cache() -> std::sync::MutexGuard<'static, RemoteCache> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<RemoteCache>> = std::sync::OnceLock::new();
    CACHE.get_or_init(|| std::sync::Mutex::new(RemoteCache::new(REMOTE_CACHE_BYTES))).lock().unwrap_or_else(|p| p.into_inner())
}

impl SessionImages {
    /// Holds `path` and names it by a new token.
    pub fn hold(&mut self, path: PathBuf) -> String {
        self.next += 1;
        let token = format!("img-{}", self.next);
        self.files.insert(token.clone(), path);
        token
    }
}

/// What an image source names.
#[derive(Debug, PartialEq, Eq)]
pub enum Source {
    /// A file on this computer.
    Local(PathBuf),
    /// A network location (UNC path, `file://host/…`): treated like a remote image (§9.1).
    Network(PathBuf),
    /// Relative, but the document has no folder yet (untitled).
    NoBase,
    /// Not something MDEdit serves (device paths, other schemes, drive-relative paths).
    Refused,
}

/// `%XX` sequences decoded (invalid ones kept), as UTF-8.
pub fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = |c: u8| (c as char).to_digit(16);
            if let (Some(h), Some(l)) = (b.get(i + 1).and_then(|&c| hex(c)), b.get(i + 2).and_then(|&c| hex(c))) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `.` and `..` removed without asking the file system.
fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                // Never above the root.
                if !matches!(out.components().next_back(), Some(Component::RootDir | Component::Prefix(_)) | None) {
                    out.pop();
                }
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn is_unc(path: &Path) -> bool {
    matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::UNC(..) | Prefix::VerbatimUNC(..)))
}

/// The share a UNC path is on (`\\host\share`), lower case.
fn share_of(path: &Path) -> Option<String> {
    match path.components().next() {
        Some(Component::Prefix(p)) => match p.kind() {
            Prefix::UNC(h, s) | Prefix::VerbatimUNC(h, s) => Some(format!("{}\\{}", h.to_string_lossy(), s.to_string_lossy()).to_lowercase()),
            _ => None,
        },
        _ => None,
    }
}

/// The drive letter of a rooted drive path (`C:\…`, also `\\?\C:\…`), upper case.
fn drive_of(path: &Path) -> Option<char> {
    let mut c = path.components();
    match (c.next(), c.next()) {
        (Some(Component::Prefix(p)), Some(Component::RootDir)) => match p.kind() {
            Prefix::Disk(d) | Prefix::VerbatimDisk(d) if d.is_ascii_alphabetic() => Some((d as char).to_ascii_uppercase()),
            _ => None,
        },
        _ => None,
    }
}

/// Resolves an image source as written in the document (IMG-1): relative to the document's folder,
/// an absolute path, or a `file:` URL. A query or fragment (`img.png?raw=true`) is not part of the
/// file name. Nothing is opened here.
pub fn resolve(src: &str, doc_dir: Option<&Path>) -> Source {
    let src = src.trim();
    if src.is_empty() || src.contains('\0') {
        return Source::Refused;
    }
    // Device and verbatim paths (`\\?\`, `\\.\`), also percent-encoded, before `?` is read as a query.
    let device = |t: &str| {
        let t = t.replace('/', "\\");
        t.starts_with("\\\\?") || t.starts_with("\\\\.\\") || t.starts_with("\\??\\")
    };
    if device(src) || device(&percent_decode(src)) {
        return Source::Refused;
    }
    let lower = src.to_ascii_lowercase();
    let (text, from_url) = if let Some(rest) = lower.strip_prefix("file:").map(|_| &src[5..]) {
        let rest = rest.split(['?', '#']).next().unwrap_or("");
        let rest = percent_decode(rest);
        // file:///C:/x, file:/C:/x, file://localhost/C:/x, file://host/share/x
        let path = if let Some(r) = rest.strip_prefix("//") {
            let (host, tail) = r.split_once('/').unwrap_or((r, ""));
            if host.is_empty() || host.eq_ignore_ascii_case("localhost") {
                tail.to_string()
            } else {
                return Source::Network(PathBuf::from(format!("\\\\{host}\\{}", tail.replace('/', "\\"))));
            }
        } else {
            rest.trim_start_matches('/').to_string()
        };
        (path, true)
    } else {
        (percent_decode(src.split(['?', '#']).next().unwrap_or("")), false)
    };
    let t = text.replace('/', "\\");
    if t.starts_with("\\\\?\\") || t.starts_with("\\\\.\\") || t.starts_with("\\??\\") {
        return Source::Refused;
    }
    // A `:` after the drive (`a.png:evil`, `a b.png::$DATA`) names an NTFS alternate data stream (or
    // a scheme, refused anyway), and a reserved name (`NUL`, `COM1`, `con.png`) a device: never an
    // image file (milestone 10, P12).
    let after_drive = if t.as_bytes().get(1) == Some(&b':') { &t[2..] } else { &t[..] };
    if after_drive.contains(':') {
        return Source::Refused;
    }
    if t.split('\\').any(is_device_name) {
        return Source::Refused;
    }
    if t.starts_with("\\\\") {
        return Source::Network(normalize(Path::new(&t)));
    }
    let b = t.as_bytes();
    let drive = b.len() >= 2 && b[1] == b':' && b[0].is_ascii_alphabetic();
    if drive {
        // `C:x` is relative to that drive's current folder: never what a document means.
        if b.len() == 2 || b[2] != b'\\' {
            return Source::Refused;
        }
        return Source::Local(normalize(Path::new(&t)));
    }
    if from_url {
        return Source::Refused;
    }
    // Another scheme (`http:` comes through /remote, `data:` and the rest are not served).
    if let Some(colon) = t.find(':') {
        let scheme = &t[..colon];
        if !scheme.is_empty() && scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c)) {
            return Source::Refused;
        }
    }
    let Some(dir) = doc_dir else { return Source::NoBase };
    let joined = if let Some(rest) = t.strip_prefix('\\') {
        // `/img.png`: from the root of the document's drive or share, as a browser reads it from a file page.
        let mut root = PathBuf::new();
        for c in dir.components() {
            root.push(c.as_os_str());
            if matches!(c, Component::RootDir) {
                break;
            }
        }
        root.join(rest)
    } else {
        dir.join(&t)
    };
    let path = normalize(&joined);
    // The form decides (review R2-1, an allowlist): a share, a rooted drive path, or refused (a
    // document folder of another form: a device or volume path, `\\?\unc\…` in lower case …).
    if is_unc(&path) {
        Source::Network(path)
    } else if drive_of(&path).is_some() {
        Source::Local(path)
    } else {
        Source::Refused
    }
}

/// Whether a path component is a reserved DOS device name (`CON`, `nul.png`, `COM1`, `CONIN$`):
/// Windows opens the device, whatever the folder and the extension.
fn is_device_name(component: &str) -> bool {
    let stem = component.split('.').next().unwrap_or("").trim_end_matches([' ']).to_ascii_uppercase();
    match stem.as_str() {
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$" | "CLOCK$" => true,
        s => {
            let last = s.chars().last().unwrap_or(' ');
            (s.starts_with("COM") || s.starts_with("LPT")) && s.chars().count() == 4 && (last.is_ascii_digit() || "¹²³".contains(last))
        }
    }
}

/// Whether a network image is on the share the document itself is on (then it counts as local, §9.1).
pub fn same_share(path: &Path, doc_dir: Option<&Path>) -> bool {
    match (share_of(path), doc_dir.and_then(share_of)) {
        (Some(a), Some(b)) => a == b,
        _ => false,
    }
}

/// Whether a local path is on the same drive as the document (a mapped network drive the document
/// is on counts as local).
pub fn same_drive(path: &Path, doc_dir: Option<&Path>) -> bool {
    matches!((drive_of(path), doc_dir.and_then(drive_of)), (Some(a), Some(b)) if a == b)
}

/// Whether opening the local-looking `path` would contact another computer (whole-codebase review
/// VA-5): `network` says where a path really leads (a network drive, or a symbolic link or junction
/// on the way to a UNC path; `mdedit_platform::windows::links::network_target`, which never touches
/// the network). Allowed when the document itself leads to that same share or drive.
pub fn reaches_other_computer(path: &Path, doc_dir: Option<&Path>, network: &dyn Fn(&Path) -> Option<PathBuf>) -> bool {
    let Some(target) = network(path) else { return false };
    let doc = doc_dir.and_then(|d| if is_unc(d) { Some(d.to_path_buf()) } else { network(d) });
    !doc.is_some_and(|d| same_share(&target, Some(&d)) || same_drive(&target, Some(&d)))
}

/// `reaches_other_computer` on the real file system (Windows); elsewhere nothing is a link to a share.
pub fn leaves_this_computer(path: &Path, doc_dir: Option<&Path>) -> bool {
    #[cfg(windows)]
    return reaches_other_computer(path, doc_dir, &mdedit_platform::windows::links::network_target);
    #[cfg(not(windows))]
    {
        let _ = (path, doc_dir);
        false
    }
}

/// Whether `path` is a file inside the user's temporary folder (where Word puts the pictures it
/// pastes). Both are resolved on disk, so `..` and links cannot point elsewhere.
pub fn in_temp_folder(path: &Path) -> bool {
    let (Ok(file), Ok(temp)) = (std::fs::canonicalize(path), std::fs::canonicalize(std::env::temp_dir())) else { return false };
    let lower = |p: &Path| p.to_string_lossy().to_lowercase();
    let (f, t) = (lower(&file), lower(&temp));
    f.len() > t.len() && f.starts_with(&t) && matches!(f.as_bytes()[t.len()], b'\\' | b'/')
}

/// The image type of these bytes (their first bytes, not the file name), or `None`.
pub fn sniff(bytes: &[u8]) -> Option<&'static str> {
    let starts = |p: &[u8]| bytes.starts_with(p);
    if starts(b"\x89PNG\r\n\x1a\n") {
        return Some("image/png");
    }
    if starts(b"\xff\xd8\xff") {
        return Some("image/jpeg");
    }
    if starts(b"GIF87a") || starts(b"GIF89a") {
        return Some("image/gif");
    }
    if bytes.len() >= 12 && starts(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if starts(b"BM") && bytes.len() >= 26 {
        return Some("image/bmp");
    }
    if starts(b"\0\0\x01\0") && bytes.len() >= 22 {
        return Some("image/x-icon");
    }
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" && matches!(&bytes[8..12], b"avif" | b"avis") {
        return Some("image/avif");
    }
    // SVG: markup that starts with `<` (after a BOM and white space) and has an `<svg` element early on.
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]).to_ascii_lowercase();
    let t = head.trim_start_matches('\u{feff}').trim_start();
    if t.starts_with('<') && t.contains("<svg") && !t.contains("<html") {
        return Some("image/svg+xml");
    }
    None
}

/// The file extension for a sniffed type.
pub fn extension(content_type: &str) -> &'static str {
    match content_type {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/bmp" => "bmp",
        "image/x-icon" => "ico",
        "image/avif" => "avif",
        "image/svg+xml" => "svg",
        _ => "bin",
    }
}

/// Image files by name (a dropped file is offered as an image by its extension, then checked by its
/// bytes when it is linked or copied).
pub fn has_image_extension(path: &Path) -> bool {
    path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).is_some_and(|e| matches!(e.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "ico" | "avif" | "svg"))
}

/// Characters written as `%XX` in a source MDEdit writes: they would end the destination, start a
/// title or query, or be read as an escape. Other characters, also non-ASCII ones, stay as they are
/// (GitHub reads them).
fn encode_src_part(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if c.is_control() || " %()<>[]#?\"'\\^`{}|".contains(c) {
            let mut buf = [0u8; 4];
            for b in c.encode_utf8(&mut buf).bytes() {
                out.push_str(&format!("%{b:02X}"));
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// The source MDEdit writes for an image file (IMG-2, IMG-4): a relative path with `/` from the
/// document's folder when both are on the same drive or share, else a `file:///` URL.
pub fn src_for(file: &Path, doc_dir: Option<&Path>) -> String {
    let file = normalize(file);
    if let Some(dir) = doc_dir.map(normalize) {
        let a: Vec<Component> = dir.components().collect();
        let b: Vec<Component> = file.components().collect();
        let eq = |x: &Component, y: &Component| x.as_os_str().to_string_lossy().to_lowercase() == y.as_os_str().to_string_lossy().to_lowercase();
        if !a.is_empty() && !b.is_empty() && eq(&a[0], &b[0]) {
            let common = a.iter().zip(&b).take_while(|(x, y)| eq(x, y)).count();
            let mut parts: Vec<String> = std::iter::repeat_n("..".to_string(), a.len() - common).collect();
            parts.extend(b[common..].iter().map(|c| encode_src_part(&c.as_os_str().to_string_lossy())));
            return parts.join("/");
        }
    }
    let s = file.to_string_lossy().replace('\\', "/");
    if let Some(unc) = s.strip_prefix("//") {
        return format!("file://{}", unc.split('/').map(encode_src_part).collect::<Vec<_>>().join("/"));
    }
    format!("file:///{}", s.split('/').map(|p| if p.ends_with(':') { p.to_string() } else { encode_src_part(p) }).collect::<Vec<_>>().join("/"))
}

/// Checks the images folder of the settings: a relative folder inside the document's folder, with
/// `/` between its parts (default `images`).
pub fn valid_images_folder(s: &str) -> Option<String> {
    let s = s.trim().replace('\\', "/");
    let s = s.trim_matches('/');
    if s.is_empty() || s.len() > 120 {
        return None;
    }
    let bad = |p: &str| p.is_empty() || p == "." || p == ".." || p.ends_with('.') || p.ends_with(' ') || p.chars().any(|c| c.is_control() || "<>:\"|?*".contains(c));
    if s.split('/').any(bad) {
        return None;
    }
    Some(s.to_string())
}

/// A free file name in `dir`: `stem.ext`, else `stem-1.ext`, `stem-2.ext` …; an existing file with the
/// same bytes is used again (copying the same image twice makes one file).
pub fn free_name(dir: &Path, stem: &str, ext: &str, bytes: Option<&[u8]>) -> PathBuf {
    for n in 0..10_000 {
        let name = if n == 0 { format!("{stem}.{ext}") } else { format!("{stem}-{n}.{ext}") };
        let p = dir.join(name);
        match std::fs::read(&p) {
            Ok(existing) if bytes.is_some_and(|b| b == existing.as_slice()) => return p,
            Ok(_) => continue,
            Err(_) if !p.exists() => return p,
            Err(_) => continue,
        }
    }
    dir.join(format!("{stem}-{}.{ext}", std::process::id()))
}

/// A DIB from the clipboard (Edit > Paste of a screenshot) as a PNG file (IMG-2): 24- and 32-bit
/// uncompressed or bit-field DIBs, bottom-up or top-down, which is what Windows puts there.
pub fn png_from_dib(dib: &[u8]) -> Option<Vec<u8>> {
    let u32_at = |i: usize| dib.get(i..i + 4).map(|b| u32::from_le_bytes(b.try_into().unwrap()));
    let header = u32_at(0)? as usize;
    let width = u32_at(4)? as i32;
    let height = u32_at(8)? as i32;
    let bits = u16::from_le_bytes(dib.get(14..16)?.try_into().ok()?);
    let compression = u32_at(16)?;
    if width <= 0 || height == 0 || width > 32768 || height.unsigned_abs() > 32768 || !matches!(bits, 24 | 32) || !matches!(compression, 0 | 3) {
        return None;
    }
    let masks = if compression == 3 && header == 40 { 12 } else { 0 };
    let start = header + masks;
    let (w, h) = (width as usize, height.unsigned_abs() as usize);
    let stride = (w * bits as usize / 8).div_ceil(4) * 4;
    let pixels = dib.get(start..start + stride * h)?;
    // A 32-bit DIB whose alpha bytes are all zero has no alpha (most screenshots).
    let alpha = bits == 32 && pixels.chunks(4).any(|p| p.len() == 4 && p[3] != 0);
    let mut rgba = Vec::with_capacity(w * h * 4);
    for row in 0..h {
        let src_row = if height > 0 { h - 1 - row } else { row };
        let line = &pixels[src_row * stride..src_row * stride + stride];
        for x in 0..w {
            let p = &line[x * bits as usize / 8..];
            rgba.extend_from_slice(&[p[2], p[1], p[0], if alpha { p[3] } else { 255 }]);
        }
    }
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, w as u32, h as u32);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let mut writer = enc.write_header().ok()?;
        writer.write_image_data(&rgba).ok()?;
    }
    Some(out)
}

/// Save As to another folder (review CF3): how many of the document's local images showed from
/// `old` (the folder it was in) and no longer resolve to a file from `new`. Nothing is copied.
pub fn left_behind(srcs: &[String], old: &Path, new: &Path) -> usize {
    let shows = |src: &str, dir: &Path| crate::protocol::local_path(src, Some(dir)).is_ok_and(|p| p.is_file());
    srcs.iter().filter(|s| !s.trim().to_ascii_lowercase().starts_with("http")).filter(|s| shows(s, old) && !shows(s, new)).count()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// CF9: the web-image cache keeps at most its limit, dropping the least recently used first, and
    /// forgets a closed window's images.
    #[test]
    fn the_web_image_cache_is_capped() {
        let mut c = RemoteCache::new(100);
        let img = |n: usize| Arc::new(vec![0u8; n]);
        c.put("a", "u1", "image/png", img(40));
        c.put("a", "u2", "image/png", img(40));
        assert!(c.get("a", "u1").is_some(), "u1 is now the most recently used");
        c.put("b", "u3", "image/png", img(40));
        assert_eq!(c.bytes(), 80);
        assert!(c.get("a", "u2").is_none(), "the least recently used went");
        assert!(c.get("a", "u1").is_some() && c.get("b", "u3").is_some());
        assert!(c.get("b", "u1").is_none(), "another window does not see it");
        c.put("a", "u1", "image/png", img(10));
        assert_eq!(c.bytes(), 50, "a new copy replaces the old one");
        c.put("a", "big", "image/png", img(101));
        assert!(c.get("a", "big").is_none() && c.bytes() == 50, "larger than the limit: not kept");
        c.forget("a");
        assert_eq!(c.bytes(), 40);
        assert_eq!(REMOTE_CACHE_BYTES, 64 << 20);
    }

    fn dir() -> PathBuf {
        PathBuf::from("C:\\docs\\notes")
    }


    /// CF3: after Save As to another folder, the local images that showed from the old folder and
    /// do not from the new one are counted; absolute paths and web images are not.
    #[test]
    fn images_left_behind_by_a_move_are_counted() {
        let root = std::env::temp_dir().join(format!("mdedit-cf3-{}", std::process::id()));
        let (old, new) = (root.join("old"), root.join("new"));
        std::fs::create_dir_all(old.join("images")).unwrap();
        std::fs::create_dir_all(new.join("pics")).unwrap();
        std::fs::write(old.join("images").join("a.png"), b"x").unwrap();
        std::fs::write(new.join("pics").join("b.png"), b"x").unwrap();
        let abs = old.join("images").join("a.png").to_string_lossy().to_string();
        let srcs: Vec<String> = ["images/a.png", "pics/b.png", "missing.png", "https://example.com/c.png", &abs].iter().map(|s| s.to_string()).collect();
        assert_eq!(left_behind(&srcs, &old, &new), 1);
        assert_eq!(left_behind(&srcs, &old, &old), 0);
        std::fs::remove_dir_all(&root).unwrap();
    }
    #[test]
    fn sources_resolve_against_the_document() {
        let d = dir();
        let d = Some(d.as_path());
        assert_eq!(resolve("images/a.png", d), Source::Local(PathBuf::from("C:\\docs\\notes\\images\\a.png")));
        assert_eq!(resolve("./images/a%20b.png?raw=true#x", d), Source::Local(PathBuf::from("C:\\docs\\notes\\images\\a b.png")));
        assert_eq!(resolve("../up.png", d), Source::Local(PathBuf::from("C:\\docs\\up.png")));
        assert_eq!(resolve("../../../../x.png", d), Source::Local(PathBuf::from("C:\\x.png")));
        assert_eq!(resolve("/root.png", d), Source::Local(PathBuf::from("C:\\root.png")));
        assert_eq!(resolve("D:\\pics\\b.png", d), Source::Local(PathBuf::from("D:\\pics\\b.png")));
        assert_eq!(resolve("D:/pics/b.png", d), Source::Local(PathBuf::from("D:\\pics\\b.png")));
        assert_eq!(resolve("file:///D:/pics/b%20c.png", d), Source::Local(PathBuf::from("D:\\pics\\b c.png")));
        assert_eq!(resolve("file://localhost/D:/b.png", d), Source::Local(PathBuf::from("D:\\b.png")));
        assert_eq!(resolve("a.png", None), Source::NoBase);
    }

    #[test]
    fn network_and_device_paths_are_not_local() {
        let d = dir();
        let d = Some(d.as_path());
        assert!(matches!(resolve("\\\\server\\share\\a.png", d), Source::Network(_)));
        assert!(matches!(resolve("//server/share/a.png", d), Source::Network(_)));
        assert!(matches!(resolve("file://server/share/a.png", d), Source::Network(_)));
        assert!(matches!(resolve("%5C%5Cserver%5Cshare%5Ca.png", d), Source::Network(_)));
        for bad in ["\\\\?\\C:\\a.png", "\\\\.\\pipe\\x", "//./C:/a.png", "C:a.png", "data:image/png;base64,AAAA", "javascript:x", "http://x/a.png", "ms-settings:", "file:relative.png", ""] {
            assert_eq!(resolve(bad, d), Source::Refused, "{bad}");
        }
        // A relative source in a document on a share stays on that share.
        let unc = PathBuf::from("\\\\server\\share\\docs");
        match resolve("a.png", Some(&unc)) {
            Source::Network(p) => assert!(same_share(&p, Some(&unc))),
            other => panic!("{other:?}"),
        }
        assert!(!same_share(Path::new("\\\\other\\share\\a.png"), Some(&unc)));
    }

    #[test]
    fn only_image_bytes_are_images() {
        assert_eq!(sniff(b"\x89PNG\r\n\x1a\n0000"), Some("image/png"));
        assert_eq!(sniff(b"\xff\xd8\xff\xe0"), Some("image/jpeg"));
        assert_eq!(sniff(b"GIF89a...."), Some("image/gif"));
        assert_eq!(sniff(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        assert_eq!(sniff(b"\xef\xbb\xbf <?xml version=\"1.0\"?>\n<svg xmlns=\"http://www.w3.org/2000/svg\"/>"), Some("image/svg+xml"));
        for not in [&b"MZ\x90\0"[..], b"# Notes\n", b"<html><svg/></html>", b"[core]\nname=x", b"PK\x03\x04", b""] {
            assert_eq!(sniff(not), None);
        }
    }

    #[test]
    fn written_sources_are_relative_where_they_can_be() {
        let d = dir();
        let d = Some(d.as_path());
        assert_eq!(src_for(Path::new("C:\\docs\\notes\\images\\a b(1).png"), d), "images/a%20b%281%29.png");
        assert_eq!(src_for(Path::new("C:\\docs\\pics\\x.png"), d), "../pics/x.png");
        assert_eq!(src_for(Path::new("c:\\DOCS\\Notes\\día.png"), d), "día.png");
        assert_eq!(src_for(Path::new("D:\\pics\\x y.png"), d), "file:///D:/pics/x%20y.png");
        assert_eq!(src_for(Path::new("D:\\pics\\x.png"), None), "file:///D:/pics/x.png");
        // What MDEdit writes resolves back to the file.
        for f in ["C:\\docs\\notes\\images\\a b(1)#.png", "D:\\pics\\x y.png", "C:\\docs\\día [1].png"] {
            assert_eq!(resolve(&src_for(Path::new(f), d), d), Source::Local(PathBuf::from(f)), "{f}");
        }
    }

    #[test]
    fn the_images_folder_stays_inside_the_documents_folder() {
        assert_eq!(valid_images_folder("images").as_deref(), Some("images"));
        assert_eq!(valid_images_folder("assets\\img/").as_deref(), Some("assets/img"));
        for bad in ["", "..", "../x", "a/../b", "C:\\x", "C:", "a:b", "a/./b", "x?", " "] {
            assert_eq!(valid_images_folder(bad), None, "{bad}");
        }
    }

    #[test]
    fn only_files_of_the_temporary_folder_count_as_pasted_files() {
        let dir = std::env::temp_dir().join(format!("mdedit-temp-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("clip_image001.png");
        std::fs::write(&f, b"\x89PNG\r\n\x1a\n").unwrap();
        assert!(in_temp_folder(&f));
        assert!(!in_temp_folder(&dir.join("..").join("..").join("..")));
        assert!(!in_temp_folder(Path::new("C:\\Windows\\win.ini")));
        assert!(!in_temp_folder(&dir.join("missing.png")));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_screenshot_dib_becomes_a_png() {
        // 2×1, 32 bits, bottom-up, alpha all zero: blue then red.
        let mut dib = vec![0u8; 40];
        dib[0..4].copy_from_slice(&40u32.to_le_bytes());
        dib[4..8].copy_from_slice(&2i32.to_le_bytes());
        dib[8..12].copy_from_slice(&1i32.to_le_bytes());
        dib[12..14].copy_from_slice(&1u16.to_le_bytes());
        dib[14..16].copy_from_slice(&32u16.to_le_bytes());
        dib.extend_from_slice(&[255, 0, 0, 0, 0, 0, 255, 0]);
        let png = png_from_dib(&dib).unwrap();
        assert_eq!(sniff(&png), Some("image/png"));
        let decoder = png::Decoder::new(std::io::Cursor::new(png));
        let mut reader = decoder.read_info().unwrap();
        let mut buf = vec![0; reader.output_buffer_size().unwrap()];
        reader.next_frame(&mut buf).unwrap();
        assert_eq!(&buf[..8], &[0, 0, 255, 255, 255, 0, 0, 255]);
    }

    /// P12 (milestone 10): path tricks are refused before any file is opened.
    #[test]
    fn path_tricks_are_refused() {
        let d = dir();
        let d = Some(d.as_path());
        for bad in [
            // NTFS alternate data streams
            "a.png:evil",
            "images/a.png:evil:$DATA",
            "my picture.png::$DATA",
            "C:\\docs\\a.png:hidden",
            "file:///C:/docs/a.png:evil",
            "a.png%3Aevil",
            // reserved device names, with and without an extension, in any folder
            "NUL",
            "con.png",
            "images/COM1.png",
            "lpt9",
            "AUX.svg",
            "CONIN$",
            "nul .png",
            "COM\u{b9}.png",
            "\\\\server\\share\\prn.png",
            // device and verbatim paths, also percent-encoded or with forward slashes
            "\\\\?\\UNC\\server\\share\\a.png",
            "//?/C:/a.png",
            "%5C%5C.%5Cpipe%5Cx",
            "%5C%5C%3F%5CC:%5Ca.png",
            "\\??\\C:\\a.png",
            "file:////./C:/a.png",
        ] {
            assert_eq!(resolve(bad, d), Source::Refused, "{bad}");
        }
        // ordinary names that only look like devices stay files
        for ok in ["console.png", "com10.png", "nullable.png", "images/aux-1.png", "COMA.png"] {
            assert!(matches!(resolve(ok, d), Source::Local(_)), "{ok}");
        }
    }

    /// P12: `..` never leaves the drive or share the path starts on, also percent-encoded.
    #[test]
    fn dot_dot_stays_on_its_root() {
        let d = dir();
        let d = Some(d.as_path());
        assert_eq!(resolve("..%2F..%2F..%2Fx.png", d), Source::Local(PathBuf::from("C:\\x.png")));
        assert_eq!(resolve("..\\..\\..\\..\\Windows\\x.png", d), Source::Local(PathBuf::from("C:\\Windows\\x.png")));
        let unc = PathBuf::from("\\\\server\\share\\docs");
        match resolve("../../../../other/x.png", Some(&unc)) {
            Source::Network(p) => {
                assert_eq!(p, PathBuf::from("\\\\server\\share\\other\\x.png"));
                assert!(same_share(&p, Some(&unc)));
            }
            other => panic!("{other:?}"),
        }
        // a protocol-relative source names a host, not a folder of the document
        assert!(matches!(resolve("//x.example/a.png", d), Source::Network(_)));
    }

    /// VA-5: a local-looking image or link that leads to another computer through a link (or lies on
    /// a network drive) is refused, unless the document leads to that same share or drive.
    #[test]
    fn links_to_other_computers_are_refused() {
        let net = |p: &Path| -> Option<PathBuf> {
            let s = p.to_string_lossy().to_lowercase();
            if let Some(rest) = s.strip_prefix("c:\\docs\\images\\nas") {
                return Some(PathBuf::from(format!("\\\\host\\share{rest}")));
            }
            if let Some(rest) = s.strip_prefix("c:\\linked") {
                return Some(PathBuf::from(format!("\\\\host\\share{rest}")));
            }
            s.starts_with("z:").then(|| p.to_path_buf())
        };
        let doc = Some(Path::new("C:\\docs"));
        assert!(reaches_other_computer(Path::new("C:\\docs\\images\\nas\\a.png"), doc, &net));
        assert!(!reaches_other_computer(Path::new("C:\\docs\\images\\a.png"), doc, &net));
        assert!(reaches_other_computer(Path::new("Z:\\pics\\a.png"), doc, &net), "a network drive");
        assert!(!reaches_other_computer(Path::new("Z:\\pics\\a.png"), Some(Path::new("Z:\\docs")), &net), "the document's own drive");
        // A document in a folder that is itself a link to the share: its images there are its own.
        assert!(!reaches_other_computer(Path::new("C:\\linked\\img\\a.png"), Some(Path::new("C:\\linked\\docs")), &net));
        assert!(!reaches_other_computer(Path::new("C:\\docs\\images\\nas\\a.png"), Some(Path::new("\\\\host\\share\\docs")), &net));
        assert!(reaches_other_computer(Path::new("C:\\docs\\images\\nas\\a.png"), Some(Path::new("\\\\other\\share")), &net));
        assert!(reaches_other_computer(Path::new("C:\\docs\\images\\nas\\a.png"), None, &net));
    }

    /// R2-1: image sources and document folders of every non-local form are refused or count as
    /// another computer, in any letter case; nothing of such a form is looked at.
    #[cfg(windows)]
    #[test]
    fn device_and_verbatim_forms_never_count_as_local() {
        use mdedit_platform::windows::links::{network_target_with, stays_local_with};
        let bs = |s: &str| s.replace('/', "\\");
        // A local `link.png` in C:\docs leads to the form under test.
        let forms = ["//?/unc/192.0.2.1/s/a.png", "//./UNC/192.0.2.1/s/a.png", "//./unc/192.0.2.1/s/a.png", "//?/GLOBALROOT/Device/Mup/192.0.2.1/s/a.png", "/Device/Mup/192.0.2.1/s/a.png", "/??/UNC/192.0.2.1/s/a.png", "/GLOBAL??/UNC/192.0.2.1/s/a.png", "/x/a.png"];
        let doc = PathBuf::from(bs("C:/docs"));
        for f in forms {
            let target = PathBuf::from(bs(f));
            let net = |p: &Path| network_target_with(p, &|q: &Path| {
                assert!(stays_local_with(q, &|_| false), "{} was looked at", q.display());
                q.to_string_lossy().eq_ignore_ascii_case(&bs("C:/docs/link.png")).then(|| target.clone())
            }, &|_| false);
            assert!(reaches_other_computer(&doc.join("link.png"), Some(&doc), &net), "link to {f}");
            assert!(!reaches_other_computer(&doc.join("plain.png"), Some(&doc), &net));
            // The same form written as the source: refused (or a share, never served as local).
            // A source rooted without a drive is read from the root of the document's drive, as a
            // browser reads it from a file page: `C:\Device\…` is a folder on C:.
            match resolve(&bs(f), Some(&doc)) {
                Source::Local(p) => assert!(!f.starts_with("//") && p.starts_with("C:\\"), "source {f}: {}", p.display()),
                _ => {}
            }
            // A document folder of that form: its relative images are not local files.
            let odd_dir = PathBuf::from(bs(f)).parent().unwrap().to_path_buf();
            assert!(!matches!(resolve("a.png", Some(&odd_dir)), Source::Local(_)), "folder {}", odd_dir.display());
        }
        // A verbatim local drive folder still resolves locally; a verbatim drive path is on that drive.
        assert!(matches!(resolve("a.png", Some(Path::new("\\\\?\\C:\\docs"))), Source::Local(_)));
        assert!(same_drive(Path::new("\\\\?\\Z:\\x.png"), Some(Path::new("Z:\\docs"))));
    }
}
