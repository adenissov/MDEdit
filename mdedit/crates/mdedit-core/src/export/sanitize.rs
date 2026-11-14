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

/// Rewrites an image source as written in the document; `None` removes it.
pub type Rewrite<'a> = &'a (dyn Fn(&str) -> Option<String> + Send + Sync);

/// Whether a link target is one the view keeps (`^(https?:|mailto:|#|[^:]*$)`, case-insensitive).
pub fn href_allowed(href: &str) -> bool {
    let h = href.trim();
    let lower = h.to_ascii_lowercase();
    lower.starts_with("http:") || lower.starts_with("https:") || lower.starts_with("mailto:") || h.starts_with('#') || !h.contains(':')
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

/// Sanitized HTML of a document's HTML block or inline tag.
pub fn sanitize(html: &str, rewrite: Rewrite) -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Arc, Mutex};
    static CALLS: AtomicU64 = AtomicU64::new(1);
    let list = allow_list();
    let tags: HashSet<&str> = list.tags.iter().map(String::as_str).collect();
    let attributes: HashSet<&str> = list.attributes.iter().map(String::as_str).collect();
    let drop: HashSet<&str> = DROP_WITH_CONTENT.iter().copied().filter(|t| !tags.contains(t)).collect();
    // Every scheme an attribute may hold before the filter decides (`file:` images are local files).
    let schemes: HashSet<&str> = ["http", "https", "mailto", "file"].into_iter().collect();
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
    let clean = sanitize(&format!("{open}{MARK}</{tag}>"), rewrite);
    let (before, after) = clean.split_once(MARK)?;
    (!before.is_empty() && after == format!("</{tag}>")).then(|| (before.to_string(), after.to_string()))
}

/// Whether HTML that the page rendered (a formula, a diagram, code colours) is free of anything that
/// could run or load: no script, frame, object, form or foreign object, no event handler, no
/// external link or `url()`. A fragment that fails is not used (defence in depth: KaTeX runs with
/// `trust: false`, Mermaid in strict mode, and the page cleans its SVG).
pub fn inert_fragment(html: &str) -> bool {
    let lower = html.to_ascii_lowercase();
    for bad in ["<script", "<iframe", "<object", "<embed", "<foreignobject", "<form", "<base", "<meta", "<link", "<img", "<image", "javascript:", "@import", "<animate", "<set"] {
        if lower.contains(bad) {
            return false;
        }
    }
    // Attributes: no `on…=`, every `href` points inside the fragment.
    let b = lower.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'<' {
            // Inside a tag: scan attribute names.
            let mut j = i + 1;
            let mut quote: Option<u8> = None;
            while j < b.len() {
                let c = b[j];
                match quote {
                    Some(q) => {
                        if c == q {
                            quote = None;
                        }
                    }
                    None if c == b'"' || c == b'\'' => quote = Some(c),
                    None if c == b'>' => break,
                    None if c == b'=' => {
                        // The attribute's name: the word before the `=`.
                        let mut e = j;
                        while e > i + 1 && b[e - 1].is_ascii_whitespace() {
                            e -= 1;
                        }
                        let mut s = e;
                        while s > i + 1 && (b[s - 1].is_ascii_alphanumeric() || b"-_:.".contains(&b[s - 1])) {
                            s -= 1;
                        }
                        let name = &lower[s..e];
                        if name.starts_with("on") {
                            return false;
                        }
                        if name == "href" || name.ends_with(":href") || name == "src" {
                            let value = lower[j + 1..].trim_start().trim_start_matches(['"', '\'']);
                            if !value.starts_with('#') {
                                return false;
                            }
                        }
                    }
                    None => {}
                }
                j += 1;
            }
            i = j;
        }
        i += 1;
    }
    // `url(…)` only to fragments or embedded fonts (KaTeX's style sheet is not part of a fragment).
    let mut rest = lower.as_str();
    while let Some(k) = rest.find("url(") {
        let after = rest[k + 4..].trim_start().trim_start_matches(['"', '\'', ' ']);
        if !after.starts_with('#') {
            return false;
        }
        rest = &rest[k + 4..];
    }
    true
}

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

    #[test]
    fn inline_pairs() {
        assert_eq!(sanitize_pair("<kbd>", "kbd", &protocol), Some(("<kbd>".into(), "</kbd>".into())));
        assert_eq!(sanitize_pair("<span title=\"t\" onclick=\"x()\">", "span", &protocol), Some(("<span title=\"t\">".into(), "</span>".into())));
        assert_eq!(sanitize_pair("<font color=red>", "font", &protocol), None);
        assert_eq!(sanitize_pair("<a href=\"javascript:x\">", "a", &protocol), Some(("<a>".into(), "</a>".into())));
    }

    #[test]
    fn rendered_fragments_are_checked() {
        assert!(inert_fragment(r##"<span class="katex"><span style="height:1em">x</span></span>"##));
        assert!(inert_fragment(r##"<svg id="m"><style>#m .a{fill:red}</style><path marker-end="url(#arrow)" d="M0 0"/><a xlink:href="#x">t</a></svg>"##));
        for bad in [r#"<svg onload="x()">"#, r#"<span><img src=x></span>"#, r#"<a href="https://x">"#, r#"<svg><foreignObject>"#, r#"<p style="background:url(https://x/t.png)">"#, r#"<script>x</script>"#, r#"<div ONCLICK = 'x'>"#] {
            assert!(!inert_fragment(bad), "{bad}");
        }
    }
}
