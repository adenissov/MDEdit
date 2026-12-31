//! HTML of documents in exports (ARCHITECTURE §9.3; MD-4, NF-3): `ammonia` with the allow-list the
//! view's DOMPurify uses (`ui/src/render/sanitize.json`, embedded here), so the view and every export
//! keep and drop the same things. The shared attack vectors (`ui/src/render/sanitize-vectors.json`)
//! are run over both sanitizers in the tests.
//!
//! The rules beyond the two lists are DOMPurify's, as the view configures it:
//! - `href`: only http, https, mailto, `#` and relative targets;
//! - `src` and `srcset` of `img` and `source` go through the caller's rewrite (the image protocol for
//!   print, a `data:` URL or a relative path for an HTML file); a source the rewrite refuses is
//!   removed;
//! - the content of `script`, `style`, `svg`, `math`, `template`, media and frames is removed with
//!   them (DOMPurify's `FORBID_CONTENTS`); other elements that are not allowed keep their content;
//! - comments are removed; no `rel` is added to links.

use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

#[derive(serde::Deserialize)]
struct AllowList {
    tags: Vec<String>,
    attributes: Vec<String>,
}

fn allow_list() -> &'static AllowList {
    static LIST: OnceLock<AllowList> = OnceLock::new();
    LIST.get_or_init(|| serde_json::from_str(include_str!("../../../../ui/src/render/sanitize.json")).expect("ui/src/render/sanitize.json is valid"))
}

/// Elements removed with their content (DOMPurify's default `FORBID_CONTENTS` that are not allowed).
const DROP_WITH_CONTENT: [&str; 23] = [
    "script", "style", "svg", "math", "template", "iframe", "noembed", "noframes", "noscript", "plaintext", "title", "xmp", "video", "audio", "head", "annotation-xml", "desc", "foreignobject",
    "mi", "mn", "mo", "ms", "mtext",
];

/// The drive letters: `ammonia` takes `C:/a.png` for a URL of the scheme `c` and would remove an image
/// source with it (BUG-020). Past its check, the filter below decides: `href_allowed` refuses every
/// such link, and the rewrite takes only a drive path.
const DRIVE_LETTERS: [&str; 26] = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p", "q", "r", "s", "t", "u", "v", "w", "x", "y", "z"];

/// Rewrites an image source as written in the document; `None` removes it.
pub type Rewrite<'a> = &'a (dyn Fn(&str) -> Option<String> + Send + Sync);

/// Whether a link target is one the view keeps (`^(https?:|mailto:|#|[^:]*$)`, case-insensitive).
pub fn href_allowed(href: &str) -> bool {
    let h = href.trim();
    let lower = h.to_ascii_lowercase();
    lower.starts_with("http:") || lower.starts_with("https:") || lower.starts_with("mailto:") || h.starts_with('#') || !h.contains(':')
}

/// A link target as an export writes it (milestone 8 review F1, F8), or `None` when the link must not
/// be live there.
/// - Only what the view keeps (`href_allowed`): http, https, mailto, `#` and relative targets.
/// - Network locations (`\\host\share`, `//host/x`) are not links in an export: opened from a file,
///   a click would make Windows contact that host.
/// - The result is a valid URI reference, as GitHub writes it: `\` becomes `/`; spaces, non-ASCII
///   and other characters a URI cannot hold are percent-encoded, as is a `%` not followed by two hex
///   digits and every `#` after the first. Word refuses a whole DOCX whose link target is not one.
pub fn export_href(href: &str) -> Option<String> {
    let h = href.trim();
    if h.is_empty() || !href_allowed(h) {
        return None;
    }
    let b = h.as_bytes();
    let mut out = String::with_capacity(h.len() + 8);
    let mut hash = false;
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        match c {
            b'\\' => out.push('/'),
            b'%' if i + 2 < b.len() && b[i + 1].is_ascii_hexdigit() && b[i + 2].is_ascii_hexdigit() => out.push('%'),
            b'#' if !hash => {
                hash = true;
                out.push('#');
            }
            c if c.is_ascii_alphanumeric() || b"-._~:/?@!$&'()*+,;=".contains(&c) => out.push(c as char),
            c => out.push_str(&format!("%{c:02X}")),
        }
        i += 1;
    }
    if out.starts_with("//") {
        return None;
    }
    Some(out)
}

/// Whether `s` is a URI reference (RFC 3986): only URI characters and `%HH`, at most one `#`, and a
/// well-formed scheme if it has one. What Word and other strict readers accept as a link target.
pub fn is_uri_reference(s: &str) -> bool {
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if c == b'%' {
            if i + 2 >= b.len() || !b[i + 1].is_ascii_hexdigit() || !b[i + 2].is_ascii_hexdigit() {
                return false;
            }
            i += 3;
            continue;
        }
        if !(c.is_ascii_alphanumeric() || b"-._~:/?#[]@!$&'()*+,;=".contains(&c)) {
            return false;
        }
        i += 1;
    }
    if s.matches('#').count() > 1 {
        return false;
    }
    match s.find(':') {
        Some(k) if !s[..k].contains(['/', '?', '#']) => {
            let scheme = &s[..k];
            !scheme.is_empty() && scheme.as_bytes()[0].is_ascii_alphabetic() && scheme.bytes().all(|c| c.is_ascii_alphanumeric() || b"+-.".contains(&c))
        }
        _ => true,
    }
}

fn rewrite_srcset(value: &str, rewrite: Rewrite) -> Option<String> {
    let mut parts = Vec::new();
    for p in value.split(',') {
        let mut words = p.split_whitespace();
        let url = words.next()?;
        let mut out = vec![rewrite(url)?];
        out.extend(words.map(String::from));
        parts.push(out.join(" "));
    }
    Some(parts.join(", "))
}

/// Sanitized HTML of a document's HTML block or inline tag, as the view shows it.
pub fn sanitize(html: &str, rewrite: Rewrite) -> String {
    sanitize_with(html, rewrite, false)
}

/// The same for an export: links as `export_href` writes them (review F1, F8).
pub fn sanitize_export(html: &str, rewrite: Rewrite) -> String {
    sanitize_with(html, rewrite, true)
}

fn sanitize_with(html: &str, rewrite: Rewrite, export: bool) -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Arc, Mutex};
    static CALLS: AtomicU64 = AtomicU64::new(1);
    let list = allow_list();
    let tags: HashSet<&str> = list.tags.iter().map(String::as_str).collect();
    let attributes: HashSet<&str> = list.attributes.iter().map(String::as_str).collect();
    let drop: HashSet<&str> = DROP_WITH_CONTENT.iter().copied().filter(|t| !tags.contains(t)).collect();
    // Every scheme an attribute may hold before the filter decides (`file:` images are local files).
    let schemes: HashSet<&str> = ["http", "https", "mailto", "file"].into_iter().chain(DRIVE_LETTERS).collect();
    // Image sources are rewritten after cleaning (ammonia's filter must be `'static`): the filter
    // leaves a placeholder that names the source it saw.
    let nonce = format!("mdeditsrc{:x}{:x}n", CALLS.fetch_add(1, Ordering::Relaxed), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0));
    let seen: Arc<Mutex<Vec<(bool, String)>>> = Arc::new(Mutex::new(Vec::new()));
    let (seen_f, nonce_f) = (seen.clone(), nonce.clone());
    let mut b = ammonia::Builder::empty();
    b.tags(tags)
        .generic_attributes(attributes)
        .tag_attributes(HashMap::new())
        .clean_content_tags(drop)
        .url_schemes(schemes)
        .url_relative(ammonia::UrlRelative::PassThrough)
        .link_rel(None)
        .strip_comments(true)
        .attribute_filter(move |element, attribute, value| match (element, attribute) {
            ("img" | "source", "src" | "srcset") => {
                let mut seen = seen_f.lock().expect("not poisoned");
                seen.push((attribute == "srcset", value.to_string()));
                Some(format!("{nonce_f}{}z", seen.len() - 1).into())
            }
            (_, "href") if export => export_href(value).map(Into::into),
            (_, "href") => href_allowed(value).then(|| value.into()),
            // `src` anywhere else (none is allowed by the list today) never reaches a file.
            (_, "src" | "srcset") => None,
            _ => Some(value.into()),
        });
    let mut out = b.clean(html).to_string();
    let seen = seen.lock().expect("not poisoned").clone();
    for (i, (srcset, value)) in seen.iter().enumerate() {
        let ph = format!("{nonce}{i}z");
        let name = if *srcset { "srcset" } else { "src" };
        let new = if *srcset { rewrite_srcset(value, rewrite) } else { rewrite(value) };
        out = match new {
            Some(v) => out.replace(&format!("{name}=\"{ph}\""), &format!("{name}=\"{}\"", v.replace('&', "&amp;").replace('"', "&quot;"))),
            None => out.replace(&format!(" {name}=\"{ph}\""), ""),
        };
    }
    out
}

/// An opening tag of an inline HTML pair (`<kbd>`, `<span title="x">`), sanitized: the tag and the
/// tag that closes it, or `None` when the tag is not allowed (its content stays, as in the view).
pub fn sanitize_pair(open: &str, tag: &str, rewrite: Rewrite) -> Option<(String, String)> {
    const MARK: &str = "\u{E000}";
    let tag = tag.to_ascii_lowercase();
    let clean = sanitize_export(&format!("{open}{MARK}</{tag}>"), rewrite);
    let (before, after) = clean.split_once(MARK)?;
    (!before.is_empty() && after == format!("</{tag}>")).then(|| (before.to_string(), after.to_string()))
}

pub use super::inert::inert_fragment;

#[cfg(test)]
mod tests {
    use super::*;

    /// The view's image rewrite (`ui/src/app/images.ts` `imageUrl`).
    pub fn protocol(src: &str) -> Option<String> {
        let s = src.trim();
        if s.is_empty() {
            return None;
        }
        let lower = s.to_ascii_lowercase();
        if lower.starts_with("http://") || lower.starts_with("https://") {
            return Some(format!("http://mdimg.localhost/remote?u={}", crate::export::html::encode_uri_component(s)));
        }
        let scheme = s.find(':').map(|i| &s[..i]).filter(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c)) && p.chars().next().is_some_and(|c| c.is_ascii_alphabetic()));
        let drive = s.len() > 2 && s.as_bytes()[0].is_ascii_alphabetic() && s.as_bytes()[1] == b':' && (s.as_bytes()[2] == b'\\' || s.as_bytes()[2] == b'/');
        if scheme.is_some() && !lower.starts_with("file:") && !drive {
            return None;
        }
        Some(format!("http://mdimg.localhost/local?src={}", crate::export::html::encode_uri_component(s)))
    }

    #[test]
    fn export_links_are_uri_references_and_network_locations_are_not_links() {
        for (href, want) in [
            ("my notes.md", Some("my%20notes.md")),
            ("https://example.com/100%", Some("https://example.com/100%25")),
            ("https://example.com/a b", Some("https://example.com/a%20b")),
            ("https://example.com/%C3%BC", Some("https://example.com/%C3%BC")),
            ("docs\\spec.md", Some("docs/spec.md")),
            ("caf\u{e9}.md#Section Two", Some("caf%C3%A9.md#Section%20Two")),
            ("a|b.md#x#y", Some("a%7Cb.md#x%23y")),
            ("mailto:a@b.c", Some("mailto:a@b.c")),
            ("#top", Some("#top")),
            ("\\\\server\\share\\x.md", None),
            ("//host/x", None),
            ("\\/host/x", None),
            ("javascript:alert(1)", None),
            ("file:///C:/x.md", None),
            ("", None),
        ] {
            let got = export_href(href);
            assert_eq!(got.as_deref(), want, "{href}");
            if let Some(g) = got {
                assert!(is_uri_reference(&g), "{g}");
            }
        }
        assert!(!is_uri_reference("a b") && !is_uri_reference("100%") && !is_uri_reference("\\\\s\\x") && !is_uri_reference("a#b#c") && is_uri_reference("https://x/a?b=c#d"));
        // In an HTML block of an export, too.
        let out = sanitize_export(r#"<a href="my notes.md">n</a><a href="//host/x">h</a>"#, &|s: &str| Some(s.to_string()));
        assert!(out.contains(r#"href="my%20notes.md""#) && out.contains("<a>h</a>"), "{out}");
    }

    #[derive(serde::Deserialize)]
    struct Vector {
        name: String,
        html: String,
        absent: Vec<String>,
        present: Vec<String>,
    }

    #[test]
    fn the_shared_vectors_pass() {
        #[derive(serde::Deserialize)]
        struct File {
            vectors: Vec<Vector>,
        }
        let file: File = serde_json::from_str(include_str!("../../../../ui/src/render/sanitize-vectors.json")).unwrap();
        assert!(file.vectors.len() >= 21);
        let mut failures = Vec::new();
        // P12 evidence (milestone 10): `MDEDIT_P12_OUT=<file>` writes every output as JSON.
        if let Ok(path) = std::env::var("MDEDIT_P12_OUT") {
            let all: serde_json::Map<String, serde_json::Value> = file.vectors.iter().map(|v| (v.name.clone(), sanitize(&v.html, &protocol).into())).collect();
            std::fs::write(path, serde_json::to_string_pretty(&all).unwrap() + "\n").unwrap();
        }
        for v in &file.vectors {
            let out = sanitize(&v.html, &protocol).to_lowercase();
            for a in &v.absent {
                if out.contains(&a.to_lowercase()) {
                    failures.push(format!("{}: {a:?} is present in {out}", v.name));
                }
            }
            for p in &v.present {
                if !out.contains(&p.to_lowercase()) {
                    failures.push(format!("{}: {p:?} is missing from {out}", v.name));
                }
            }
        }
        assert!(failures.is_empty(), "{}", failures.join("\n"));
    }

    /// `sanitize` and `sanitize_export` of the same HTML, checked to be the same.
    fn both(html: &str) -> String {
        let (view, export) = (sanitize(html, &protocol), sanitize_export(html, &protocol));
        assert_eq!(view, export, "{html}");
        view
    }

    #[test]
    fn a_drive_path_is_a_local_image_not_a_scheme() {
        // BUG-020: ammonia takes the drive letter for a URL scheme (its `src`; from 4.2.6 `srcset` too).
        const L: &str = "http://mdimg.localhost/local?src=";
        for (html, want) in [
            (r#"<img src="C:/p/a.png">"#, format!(r#"<img src="{L}C%3A%2Fp%2Fa.png">"#)),
            (r#"<img src="C:\p\a.png">"#, format!(r#"<img src="{L}C%3A%5Cp%5Ca.png">"#)),
            (r#"<img src="z:/p/a.png">"#, format!(r#"<img src="{L}z%3A%2Fp%2Fa.png">"#)),
            (r#"<img srcset="C:/p/a.png">"#, format!(r#"<img srcset="{L}C%3A%2Fp%2Fa.png">"#)),
            (r#"<img srcset="d:\p\a.png 2x">"#, format!(r#"<img srcset="{L}d%3A%5Cp%5Ca.png 2x">"#)),
            (r#"<img srcset="a.png 1x, C:/p/b.png 2x">"#, format!(r#"<img srcset="{L}a.png 1x, {L}C%3A%2Fp%2Fb.png 2x">"#)),
            (r#"<img srcset="C:\p\a.png 100w, img/b.png 200w">"#, format!(r#"<img srcset="{L}C%3A%5Cp%5Ca.png 100w, {L}img%2Fb.png 200w">"#)),
            (r#"<picture><source src="c:/p/a.png"></picture>"#, format!(r#"<picture><source src="{L}c%3A%2Fp%2Fa.png"></picture>"#)),
            (r#"<picture><source srcset="C:/p/a.png 1x, https://x.example/b.png 2x"></picture>"#, format!(r#"<picture><source srcset="{L}C%3A%2Fp%2Fa.png 1x, http://mdimg.localhost/remote?u=https%3A%2F%2Fx.example%2Fb.png 2x"></picture>"#)),
        ] {
            assert_eq!(both(html), want, "{html}");
        }
        // Every letter, in both cases; the rewrite sees the source as written.
        for c in ('a'..='z').chain('A'..='Z') {
            for a in ["src", "srcset"] {
                assert_eq!(sanitize(&format!(r#"<img {a}="{c}:/p.png">"#), &|s: &str| Some(format!("[{s}]"))), format!(r#"<img {a}="[{c}:/p.png]">"#));
            }
        }
    }

    #[test]
    fn srcset_sources_come_out_as_with_ammonia_4_2_5() {
        // BUG-019: ammonia 4.2.6 checks and rewrites `srcset` itself; these came out the same before.
        const L: &str = "http://mdimg.localhost/local?src=";
        const R: &str = "http://mdimg.localhost/remote?u=";
        for (srcset, want) in [
            ("a.png", Some(format!("{L}a.png"))),
            ("../i/a%20b.png 1.50x", Some(format!("{L}..%2Fi%2Fa%2520b.png 1.50x"))),
            ("a.png 1x,b.png 2x", Some(format!("{L}a.png 1x, {L}b.png 2x"))),
            ("a.png 100w, b.png 200w 100h", Some(format!("{L}a.png 100w, {L}b.png 200w 100h"))),
            ("file:///C:/p/a.png 2x", Some(format!("{L}file%3A%2F%2F%2FC%3A%2Fp%2Fa.png 2x"))),
            ("https://x.example/a.png 1x, HTTP://x.example/b.png 2x", Some(format!("{R}https%3A%2F%2Fx.example%2Fa.png 1x, {R}HTTP%3A%2F%2Fx.example%2Fb.png 2x"))),
            ("javascript:alert(1)", None),
            ("a.png 1x, javascript:alert(1) 2x", None),
            ("javascript:alert(1) junk, b.png", None),
            ("data:image/png;base64,AAAA 2x", None),
            ("blob:x", None),
            ("ftp://x.example/a.png", None),
            ("x:alert(1)", None),
            ("C:a.png", None),
            ("", None),
        ] {
            let want = want.map_or(String::new(), |w| format!(r#" srcset="{w}""#));
            assert_eq!(both(&format!(r#"<img srcset="{srcset}" alt="s">"#)), format!(r#"<img{want} alt="s">"#), "{srcset}");
            assert_eq!(both(&format!(r#"<picture><source srcset="{srcset}" media="print"></picture>"#)), format!(r#"<picture><source{want} media="print"></picture>"#), "{srcset}");
        }
    }

    #[test]
    fn a_one_letter_scheme_opens_nothing_but_an_image() {
        // BUG-020: letting drive letters through ammonia's check must leave links refused. Every line
        // here gives the same with ammonia 4.2.5 and no letters.
        for href in [
            "x:alert(1)", "X:alert(1)", "x://host/a", "&#120;:alert(1)", "x&colon;alert(1)", " x:a", "x:&#9;a", "&#10;x:a", "C:/p/a.md", "C:\\p\\a.md", "c:a.md", "c&Tab;:/p/a.md",
            "javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "jav&#x09;ascript:alert(1)", "java&#10;script:alert(1)", "&#106;avascript:alert(1)", "&#x6A;&#x61;vascript&colon;alert(1)",
            "j:avascript:alert(1)", "&#1;javascript:alert(1)", "data:text/html,x", "DATA:text/html,x", "vbscript:msgbox(1)", "VbScript:msgbox(1)", "file:///C:/p/a.md",
        ] {
            assert_eq!(both(&format!(r#"<a href="{href}">x</a>"#)), "<a>x</a>", "{href}");
        }
        for c in 'a'..='z' {
            assert_eq!(both(&format!(r#"<a href="{c}:x">x</a><a href="{c}:/x">x</a><a href="{c}://x/">x</a>"#)), "<a>x</a><a>x</a><a>x</a>");
        }
        // An image source with a letter that is not a drive path is refused by the rewrite.
        for src in ["x:alert(1)", "x:a.png", "C:a.png", "x:"] {
            assert_eq!(both(&format!(r#"<img src="{src}" alt="s">"#)), r#"<img alt="s">"#, "{src}");
        }
        // `src` and `srcset` stay removed elsewhere.
        assert_eq!(both(r#"<p src="x:/a" srcset="x:/a">x</p>"#), "<p>x</p>");
        // Attributes no browser follows on these elements keep such a value, as before (the view drops
        // it: `sanitize.test.ts`). None of the elements that would follow one is allowed (`form`, `base`).
        for html in [
            r#"<blockquote cite="x:a">x</blockquote>"#, r#"<q cite="C:/p/a.md">x</q>"#, r#"<ins cite="x:a">x</ins>"#, r#"<del cite="x:a">x</del>"#, r#"<p cite="x:a">x</p>"#,
            r#"<img longdesc="x:a">"#, r#"<p action="x:a">x</p>"#, r##"<img usemap="x:a">"##, r#"<p itemscope="" itemtype="x:a">x</p>"#,
        ] {
            assert_eq!(both(html), html);
        }
        assert_eq!(both(r#"<form action="x:a"><button formaction="x:a">b</button></form><base href="x:/">"#), "b");
    }

    #[test]
    fn cite_keeps_only_the_schemes_ammonia_checks() {
        // From ammonia 4.2.6 (BUG-019); before, every value stayed.
        for t in ["blockquote", "q", "ins", "del"] {
            for cite in ["https://x.example/", "http://x.example/", "mailto:a@b.c", "notes.md", "#top"] {
                let html = format!(r#"<{t} cite="{cite}">x</{t}>"#);
                assert_eq!(both(&html), html);
            }
            for cite in ["javascript:alert(1)", "java&#10;script:alert(1)", "data:text/html,x", "vbscript:x", "ftp://x.example/", "urn:isbn:0"] {
                assert_eq!(both(&format!(r#"<{t} cite="{cite}">x</{t}>"#)), format!("<{t}>x</{t}>"), "{cite}");
            }
        }
    }

    #[test]
    fn inline_pairs() {
        assert_eq!(sanitize_pair("<kbd>", "kbd", &protocol), Some(("<kbd>".into(), "</kbd>".into())));
        assert_eq!(sanitize_pair("<span title=\"t\" onclick=\"x()\">", "span", &protocol), Some(("<span title=\"t\">".into(), "</span>".into())));
        assert_eq!(sanitize_pair("<font color=red>", "font", &protocol), None);
        assert_eq!(sanitize_pair("<a href=\"javascript:x\">", "a", &protocol), Some(("<a>".into(), "</a>".into())));
    }
}
