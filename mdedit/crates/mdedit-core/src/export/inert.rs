//! Whether HTML that the page rendered for an export (a formula, a diagram, code colours) is free of
//! anything that could run or load (ARCHITECTURE §10.1; milestone 8 review F4).
//!
//! The fragment is read by its structure, not its text: elements and attributes are checked, text is
//! not (a code block about `url(` or a diagram label saying `javascript:` is harmless). Refused:
//! - the elements of `DENY` (they run, load, submit, or animate other attributes);
//! - event handlers;
//! - `href` / `xlink:href` that do not point inside the fragment (`#…`), and every other URL
//!   attribute;
//! - `<style>` and `style=` that could load something (`inert_css`), and character data.
//!
//! A fragment that fails is not used: Rust writes its source instead. This is defence in depth:
//! KaTeX runs with `trust: false`, Mermaid in strict mode, and the page cleans the diagram's SVG.

/// Elements a rendered fragment may not hold.
const DENY: [&str; 22] = [
    "script", "iframe", "frame", "frameset", "object", "embed", "applet", "foreignobject", "form", "base", "meta", "link", "img", "image", "feimage", "audio", "video", "source", "animate",
    "animatemotion", "animatetransform", "set",
];

/// Attributes whose value is a URL that would be loaded or followed.
const URL_ATTRS: [&str; 11] = ["src", "srcset", "action", "formaction", "data", "poster", "background", "lowsrc", "dynsrc", "ping", "codebase"];

/// Character references decoded (numeric ones, and the named ones that matter for URLs), so that
/// `&#106;avascript:` is seen as what it is.
pub fn decode_entities(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    let mut rest = v;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        let after = &rest[i + 1..];
        let decoded = after.find(';').filter(|e| *e <= 10).and_then(|e| {
            let name = &after[..e];
            let c = if let Some(hex) = name.strip_prefix("#x").or_else(|| name.strip_prefix("#X")) {
                u32::from_str_radix(hex, 16).ok().and_then(char::from_u32)
            } else if let Some(dec) = name.strip_prefix('#') {
                dec.parse::<u32>().ok().and_then(char::from_u32)
            } else {
                match name.to_ascii_lowercase().as_str() {
                    "amp" => Some('&'),
                    "quot" => Some('"'),
                    "apos" => Some('\''),
                    "lt" => Some('<'),
                    "gt" => Some('>'),
                    "colon" => Some(':'),
                    "tab" => Some('\t'),
                    "newline" => Some('\n'),
                    "lpar" => Some('('),
                    "rpar" => Some(')'),
                    "bsol" => Some('\\'),
                    _ => None,
                }
            };
            c.map(|c| (c, e))
        });
        match decoded {
            Some((c, e)) => {
                out.push(c);
                rest = &after[e + 1..];
            }
            None => {
                out.push('&');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// CSS that loads nothing: no escapes (they could spell `url`), no `url()` except to a fragment
/// (`url(#marker)`), no `image-set()`, `@import`, `expression()` or bindings; comments removed first
/// (they could split a keyword).
pub fn inert_css(css: &str) -> bool {
    if css.contains('\\') {
        return false;
    }
    let mut lower = css.to_ascii_lowercase();
    while let Some(i) = lower.find("/*") {
        let end = lower[i + 2..].find("*/").map_or(lower.len(), |e| i + 2 + e + 2);
        lower.replace_range(i..end, "");
    }
    let squeezed: String = lower.chars().filter(|c| !c.is_whitespace()).collect();
    for bad in ["@import", "image-set(", "expression(", "-moz-binding", "behavior:"] {
        if squeezed.contains(bad) {
            return false;
        }
    }
    let mut rest = squeezed.as_str();
    while let Some(k) = rest.find("url(") {
        let after = rest[k + 4..].trim_start_matches(['"', '\'']);
        if !after.starts_with('#') {
            return false;
        }
        rest = &rest[k + 4..];
    }
    true
}

pub fn inert_fragment(html: &str) -> bool {
    let b = html.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'<' {
            i += 1;
            continue;
        }
        let rest = &html[i..];
        if rest.starts_with("<!--") {
            i += rest.find("-->").map_or(rest.len(), |e| e + 3);
            continue;
        }
        if rest.starts_with("<![CDATA[") {
            return false;
        }
        if rest.starts_with("<!") || rest.starts_with("<?") {
            i += rest.find('>').map_or(rest.len(), |e| e + 1);
            continue;
        }
        let closing = rest.starts_with("</");
        let mut j = i + if closing { 2 } else { 1 };
        let name_start = j;
        while j < b.len() && !b[j].is_ascii_whitespace() && b[j] != b'>' && b[j] != b'/' {
            j += 1;
        }
        let name = html[name_start..j].to_ascii_lowercase();
        if name.is_empty() || !name.as_bytes()[0].is_ascii_alphabetic() {
            // A `<` in text.
            i += 1;
            continue;
        }
        if !closing && DENY.contains(&name.as_str()) {
            return false;
        }
        let mut self_closing = false;
        loop {
            while j < b.len() && (b[j].is_ascii_whitespace() || b[j] == b'/') {
                self_closing = b[j] == b'/';
                j += 1;
            }
            if j >= b.len() {
                return false;
            }
            if b[j] == b'>' {
                j += 1;
                break;
            }
            self_closing = false;
            let a = j;
            while j < b.len() && !b[j].is_ascii_whitespace() && b[j] != b'=' && b[j] != b'>' && b[j] != b'/' {
                j += 1;
            }
            let attr = html[a..j].to_ascii_lowercase();
            while j < b.len() && b[j].is_ascii_whitespace() {
                j += 1;
            }
            let mut value = String::new();
            if j < b.len() && b[j] == b'=' {
                j += 1;
                while j < b.len() && b[j].is_ascii_whitespace() {
                    j += 1;
                }
                if j < b.len() && (b[j] == b'"' || b[j] == b'\'') {
                    let q = b[j] as char;
                    let v = j + 1;
                    let end = html[v..].find(q).map_or(b.len(), |e| v + e);
                    value = html[v..end].to_string();
                    j = (end + 1).min(b.len());
                } else {
                    let v = j;
                    while j < b.len() && !b[j].is_ascii_whitespace() && b[j] != b'>' {
                        j += 1;
                    }
                    value = html[v..j].to_string();
                }
            }
            if closing {
                continue;
            }
            let value = decode_entities(&value);
            let compact: String = value.chars().filter(|c| !c.is_whitespace() && !c.is_control()).collect::<String>().to_ascii_lowercase();
            if attr.starts_with("on") || URL_ATTRS.contains(&attr.as_str()) {
                return false;
            }
            let ok = match attr.as_str() {
                "href" | "xlink:href" => compact.starts_with('#'),
                "style" => inert_css(&value),
                _ => !compact.contains("javascript:"),
            };
            if !ok {
                return false;
            }
        }
        // A style element's content is CSS.
        if !closing && !self_closing && name == "style" {
            let end = html[j..].to_ascii_lowercase().find("</style").map_or(html.len(), |e| j + e);
            if !inert_css(&html[j..end]) {
                return false;
            }
            j = end;
        }
        i = j;
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rendered_fragments_are_judged_by_structure_not_text() {
        // Harmless text: code about CSS and links, a diagram label (review F4).
        assert!(inert_fragment(r##"<span class="pl-k">@import</span> <span class="pl-c1">url</span>(<span class="pl-s">"x.css"</span>); a = "javascript:void(0)";"##));
        assert!(inert_fragment(r##"<svg id="d"><g><text>Go to javascript:x or url(https://x)</text></g></svg>"##));
        assert!(inert_fragment("a &lt; b &amp;&amp; c > d < e"));
        assert!(inert_fragment(r##"<span class="katex"><span style="height:1em;margin-right:0.05em">x</span></span>"##));
        assert!(inert_fragment(r##"<svg id="m"><style>#m .a{fill:red;font-family:"trebuchet ms",verdana}</style><path marker-end="url(#arrow)" d="M0 0"/><a xlink:href="#x">t</a></svg>"##));
        // What the old text search missed (CSS escapes, image-set), and the rest of the rules.
        for bad in [
            r##"<svg><style>.a{background:\75 rl(https://x/t.png)}</style></svg>"##,
            r##"<svg><style>.a{background-image:image-set("https://x/t.png" 1x)}</style></svg>"##,
            r##"<span style="background:image-set('https://x/a.png' 1x)">x</span>"##,
            r##"<span style="background:u/**/rl(https://x)">x</span>"##,
            r##"<a xlink:href="&#106;avascript:x()">t</a>"##,
            r##"<a href="java&#x09;script:x">u</a>"##,
            r##"<svg><style>@IMPORT "https://x/s.css";</style></svg>"##,
            r##"<svg><feImage href="#x"/></svg>"##,
            r##"<svg><![CDATA[x]]></svg>"##,
            r#"<svg onload="x()">"#,
            r#"<span><img src=x></span>"#,
            r#"<a href="https://x">"#,
            r#"<svg><foreignObject>"#,
            r#"<p style="background:url(https://x/t.png)">"#,
            r#"<script>x</script>"#,
            r#"<div ONCLICK = 'x'>"#,
        ] {
            assert!(!inert_fragment(bad), "{bad}");
        }
    }
}
