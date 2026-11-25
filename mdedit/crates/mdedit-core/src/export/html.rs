//! The document as GitHub-structured HTML (ARCHITECTURE §10.1, §10.2; EX-1, EX-2, EX-4).
//!
//! `body` walks a `DocNode` and writes the HTML GitHub writes for it (`github-markdown-css` styles
//! it), with a marker for every fragment only the page can make: a formula (KaTeX), a diagram
//! (Mermaid, light theme) and the colours of a code block (the view's highlighter). The page renders
//! the jobs; `fill` puts its results in. Raw HTML goes through the export sanitizer (`sanitize.rs`,
//! the view's allow-list); image sources go through the caller's rewrite (the image protocol for the
//! print overlay, an embedded or a relative source for an HTML file). Front matter and link
//! definitions are not exported; footnotes are collected at the end, numbered in the order of their
//! first reference, as on GitHub.

use super::details;
use super::sanitize::{self, export_href, Rewrite};
use crate::model::doc::{DocNode, Mark};
use std::collections::HashMap;

/// A fragment the page renders.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum JobKind {
    /// A formula; `display` for a formula block or a `$$…$$` inside a paragraph.
    Math { display: bool },
    /// A Mermaid diagram.
    Diagram,
    /// The colours of a code block in a language (its info string's first word).
    Code { lang: String },
    /// DOCX only: an image Word does not show (SVG, WebP …), drawn as PNG by the page from its
    /// `data:` URL.
    Image,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RenderJob {
    pub id: usize,
    pub kind: JobKind,
    pub src: String,
}

/// The render jobs of one document; equal fragments share one job.
#[derive(Default, Debug)]
pub struct Jobs {
    pub list: Vec<RenderJob>,
    index: HashMap<(JobKind, String), usize>,
}

impl Jobs {
    pub fn add(&mut self, kind: JobKind, src: &str) -> usize {
        let key = (kind.clone(), src.to_string());
        if let Some(id) = self.index.get(&key) {
            return *id;
        }
        let id = self.list.len();
        self.list.push(RenderJob { id, kind, src: src.to_string() });
        self.index.insert(key, id);
        id
    }
}

/// What the body needs from its caller.
pub struct HtmlOptions<'a> {
    /// An image source as written → the `src` to write, or `None` for the placeholder (missing,
    /// refused, or a remote image while remote images are blocked, IMG-6).
    pub image: Rewrite<'a>,
    /// The title line of an alert ("Note", "Warning" …), from the strings file.
    pub alert_title: &'a dyn Fn(&str) -> String,
    /// The hidden heading of the footnotes ("Footnotes").
    pub footnotes_label: String,
    /// Code colours are rendered by the page (not for DOCX).
    pub code_jobs: bool,
}

pub struct Body {
    /// The HTML with a marker (`<!--mdedit-job:N-->`) where each job's result goes.
    pub html: String,
    pub jobs: Jobs,
    pub has_math: bool,
    /// Images that could not be shown (missing, refused or blocked): their sources.
    pub placeholders: Vec<String>,
}

pub fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(c),
        }
    }
    out
}

/// JavaScript's `encodeURIComponent` (the view builds its protocol URLs with it).
pub fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// A top-level key of the front matter (`key: value`, quotes removed), if set.
pub fn front_matter(doc: &DocNode, key: &str) -> Option<String> {
    let fm = doc.content.iter().find(|n| n.ty == "front_matter")?;
    let prefix = format!("{key}:");
    fm.str("src").lines().find_map(|line| {
        let v = line.strip_prefix(&prefix)?.trim();
        let v = v.strip_prefix('"').and_then(|x| x.strip_suffix('"')).or_else(|| v.strip_prefix('\'').and_then(|x| x.strip_suffix('\''))).unwrap_or(v);
        (!v.is_empty()).then(|| v.to_string())
    })
}

/// The document's title (§10.1): front matter `title`, else the first level-1 heading.
pub fn title(doc: &DocNode) -> Option<String> {
    if let Some(t) = front_matter(doc, "title") {
        return Some(t);
    }
    doc.content.iter().find(|n| n.ty == "heading" && n.num("level") == Some(1)).map(plain_text).map(|t| t.trim().to_string()).filter(|t| !t.is_empty())
}

/// The text a reader sees in inline content (heading anchors, alt text, titles).
pub fn plain_text(node: &DocNode) -> String {
    let mut out = String::new();
    fn walk(n: &DocNode, out: &mut String) {
        match n.ty.as_str() {
            "text" => out.push_str(n.txt()),
            "softbreak" | "hard_break" => out.push(' '),
            "image" => out.push_str(n.str("alt")),
            "math_inline" => out.push_str(n.str("tex")),
            _ => n.content.iter().for_each(|c| walk(c, out)),
        }
    }
    walk(node, &mut out);
    out
}

/// GitHub's heading anchor: lower case, punctuation removed, spaces to `-`.
pub fn slug(text: &str) -> String {
    text.trim()
        .to_lowercase()
        .chars()
        .filter_map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { Some(c) } else if c == ' ' { Some('-') } else { None })
        .collect()
}

struct Writer<'a> {
    opts: &'a HtmlOptions<'a>,
    out: String,
    jobs: Jobs,
    has_math: bool,
    placeholders: Vec<String>,
    slugs: HashMap<String, usize>,
    /// Footnote definitions by label, and the labels in order of first reference.
    defs: HashMap<String, &'a DocNode>,
    order: Vec<String>,
    /// References made so far, per label (GitHub numbers repeated references `fnref-x-2` …).
    refs: HashMap<String, usize>,
}

/// The `<!--mdedit-job:N-->` marker.
fn marker(id: usize) -> String {
    format!("<!--mdedit-job:{id}-->")
}

pub fn body<'a>(doc: &'a DocNode, opts: &'a HtmlOptions<'a>) -> Body {
    let mut defs = HashMap::new();
    collect_defs(doc, &mut defs);
    let mut w = Writer { opts, out: String::new(), jobs: Jobs::default(), has_math: false, placeholders: Vec::new(), slugs: HashMap::new(), defs, order: Vec::new(), refs: HashMap::new() };
    w.blocks(&doc.content, false);
    w.footnotes();
    Body { html: w.out, jobs: w.jobs, has_math: w.has_math, placeholders: w.placeholders }
}

fn collect_defs<'a>(n: &'a DocNode, defs: &mut HashMap<String, &'a DocNode>) {
    for c in &n.content {
        if c.ty == "footnote_def" {
            defs.entry(c.str("label").to_lowercase()).or_insert(c);
        }
        if !c.is_text() {
            collect_defs(c, defs);
        }
    }
}

impl<'a> Writer<'a> {
    fn job(&mut self, kind: JobKind, src: &str) {
        if matches!(kind, JobKind::Math { .. }) {
            self.has_math = true;
        }
        let id = self.jobs.add(kind, src);
        self.out.push_str(&marker(id));
    }

    fn blocks(&mut self, blocks: &'a [DocNode], tight: bool) {
        // `<details>` sections across blocks (BUG-008): each HTML block's plan in its container.
        let image = self.opts.image;
        let plans = details::plan(blocks.iter().map(|b| (b.ty == "html_block").then(|| b.str("src"))), |src, from| details::opens_in_sanitized(&sanitize::sanitize_export(&src[from..], image), &details::details_tags(&src[from..])));
        for (b, plan) in blocks.iter().zip(plans) {
            if b.ty == "html_block" && plan != details::Plan::default() {
                self.details_block(b.str("src"), plan);
            } else {
                self.block(b, tight);
            }
        }
    }

    /// An HTML block that closes sections opened before it or opens one closed after it (BUG-008):
    /// each part of it sanitized on its own, with the export's own `</details>` where its tags are.
    fn details_block(&mut self, src: &str, plan: details::Plan) {
        let image = self.opts.image;
        let tags = details::details_tags(src);
        let mut prev = 0;
        for &(start, end) in tags.closes.iter().take(plan.closes) {
            self.out.push_str(&sanitize::sanitize_export(&src[prev..start], image));
            self.out.push_str("</details>\n");
            prev = end;
        }
        // The rest, sanitized as one piece (in its context). For an opening block `plan` checked that it
        // ends with the <details> it opens: the parser's `</details>` is left off.
        let rest = sanitize::sanitize_export(&src[prev..], image);
        let rest = if plan.opens { rest.trim_end().strip_suffix("</details>").unwrap_or(&rest) } else { &rest };
        self.out.push_str(rest);
        self.out.push('\n');
    }

    fn block(&mut self, n: &'a DocNode, tight: bool) {
        match n.ty.as_str() {
            "paragraph" => {
                if n.content.is_empty() {
                    return;
                }
                if tight {
                    self.inlines(&n.content);
                    self.out.push('\n');
                } else {
                    self.out.push_str("<p>");
                    self.inlines(&n.content);
                    self.out.push_str("</p>\n");
                }
            }
            "heading" => {
                let level = n.num("level").unwrap_or(1).clamp(1, 6);
                let base = slug(&plain_text(n));
                let count = self.slugs.entry(base.clone()).or_insert(0);
                let id = if *count == 0 { base.clone() } else { format!("{base}-{count}") };
                *count += 1;
                self.out.push_str(&format!("<h{level} id=\"{}\">", escape(&id)));
                self.inlines(&n.content);
                self.out.push_str(&format!("</h{level}>\n"));
            }
            "blockquote" => {
                self.out.push_str("<blockquote>\n");
                self.blocks(&n.content, false);
                self.out.push_str("</blockquote>\n");
            }
            "alert" => {
                let kind = match n.str("kind") {
                    k @ ("note" | "tip" | "important" | "warning" | "caution") => k,
                    _ => "note",
                };
                self.out.push_str(&format!("<div class=\"markdown-alert markdown-alert-{kind}\">\n<p class=\"markdown-alert-title\">{}</p>\n", escape(&(self.opts.alert_title)(kind))));
                self.blocks(&n.content, false);
                self.out.push_str("</div>\n");
            }
            "bullet_list" | "ordered_list" => {
                let tight = n.attrs.get("tight").and_then(serde_json::Value::as_bool).unwrap_or(true);
                let tasks = n.content.iter().any(|i| i.attrs.get("checked").is_some_and(|c| !c.is_null()));
                let class = if tasks { " class=\"contains-task-list\"" } else { "" };
                if n.ty == "ordered_list" {
                    let start = n.num("start").unwrap_or(1);
                    let start = if start == 1 { String::new() } else { format!(" start=\"{start}\"") };
                    self.out.push_str(&format!("<ol{start}{class}>\n"));
                } else {
                    self.out.push_str(&format!("<ul{class}>\n"));
                }
                for item in &n.content {
                    let checked = item.attrs.get("checked").and_then(serde_json::Value::as_bool);
                    if let Some(c) = checked {
                        self.out.push_str("<li class=\"task-list-item\"><input type=\"checkbox\" class=\"task-list-item-checkbox\" disabled");
                        self.out.push_str(if c { " checked> " } else { "> " });
                    } else {
                        self.out.push_str("<li>");
                    }
                    // A tight item whose content is one paragraph stays on its line (GitHub).
                    if tight {
                        let mut first = true;
                        for c in &item.content {
                            if !first || c.ty != "paragraph" {
                                self.out.push('\n');
                            }
                            first = false;
                            self.block(c, true);
                        }
                        while self.out.ends_with('\n') {
                            self.out.pop();
                        }
                    } else {
                        self.out.push('\n');
                        self.blocks(&item.content, false);
                    }
                    self.out.push_str("</li>\n");
                }
                self.out.push_str(if n.ty == "ordered_list" { "</ol>\n" } else { "</ul>\n" });
            }
            "code_block" => {
                let lang = n.str("info").split_whitespace().next().unwrap_or("").to_string();
                let text = n.text_content();
                if lang.is_empty() {
                    self.out.push_str(&format!("<pre><code>{}</code></pre>\n", escape(&text)));
                } else {
                    let cls: String = lang.to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric() || "-_+#.".contains(*c)).collect();
                    self.out.push_str(&format!("<div class=\"highlight highlight-source-{cls}\"><pre lang=\"{}\"><code>", escape(&lang)));
                    if self.opts.code_jobs && lang != "math" && lang != "mermaid" {
                        self.job(JobKind::Code { lang: lang.to_lowercase() }, &text);
                    } else {
                        self.out.push_str(&escape(&text));
                    }
                    self.out.push_str("</code></pre></div>\n");
                }
            }
            "math_block" => {
                self.out.push_str("<div class=\"math math-display\">");
                self.job(JobKind::Math { display: true }, n.str("tex"));
                self.out.push_str("</div>\n");
            }
            "diagram" => {
                self.out.push_str("<div class=\"mermaid-diagram\">");
                self.job(JobKind::Diagram, n.str("src"));
                self.out.push_str("</div>\n");
            }
            "html_block" => {
                let clean = sanitize::sanitize_export(n.str("src"), self.opts.image);
                self.out.push_str(&clean);
                self.out.push('\n');
            }
            "table" => self.table(n),
            "horizontal_rule" => self.out.push_str("<hr>\n"),
            "raw_block" => self.out.push_str(&format!("<pre class=\"mdedit-raw\"><code>{}</code></pre>\n", escape(n.str("src")))),
            // Not exported (§10.1); footnotes go to the end.
            "front_matter" | "link_defs" | "footnote_def" => {}
            _ => self.blocks(&n.content, false),
        }
    }

    fn table(&mut self, n: &'a DocNode) {
        let aligns: Vec<Option<String>> = n.attrs.get("aligns").and_then(serde_json::Value::as_array).map(|a| a.iter().map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
        self.out.push_str("<table>\n");
        for (r, row) in n.content.iter().enumerate() {
            if r == 0 {
                self.out.push_str("<thead>\n");
            } else if r == 1 {
                self.out.push_str("<tbody>\n");
            }
            self.out.push_str("<tr>\n");
            for (c, cell) in row.content.iter().enumerate() {
                let tag = if cell.ty == "table_header" { "th" } else { "td" };
                let align = aligns.get(c).cloned().flatten().map(|a| format!(" align=\"{a}\"")).unwrap_or_default();
                self.out.push_str(&format!("<{tag}{align}>"));
                self.inlines(&cell.content);
                self.out.push_str(&format!("</{tag}>\n"));
            }
            self.out.push_str("</tr>\n");
            if r == 0 {
                self.out.push_str("</thead>\n");
            }
        }
        if n.content.len() > 1 {
            self.out.push_str("</tbody>\n");
        }
        self.out.push_str("</table>\n");
    }

    fn open_mark(&mut self, m: &Mark) -> String {
        match m.ty.as_str() {
            "link" => {
                let href = m.str("href");
                let mut tag = String::from("<a");
                // Not live when it cannot be (review F1, F8): network locations, other schemes.
                if let Some(h) = export_href(href) {
                    tag.push_str(&format!(" href=\"{}\"", escape(&h)));
                }
                if let Some(t) = m.attrs.get("title").and_then(serde_json::Value::as_str).filter(|t| !t.is_empty()) {
                    tag.push_str(&format!(" title=\"{}\"", escape(t)));
                }
                self.out.push_str(&tag);
                self.out.push('>');
                "</a>".into()
            }
            "html_span" => match sanitize::sanitize_pair(m.str("open"), m.str("tag"), self.opts.image) {
                Some((open, close)) => {
                    self.out.push_str(&open);
                    close
                }
                None => String::new(),
            },
            "underline" => {
                let tag = if m.str("tag") == "u" { "u" } else { "ins" };
                self.out.push_str(&format!("<{tag}>"));
                format!("</{tag}>")
            }
            other => {
                let tag = match other {
                    "sub" => "sub",
                    "sup" => "sup",
                    "strong" => "strong",
                    "em" => "em",
                    "strike" => "del",
                    "code" => "code",
                    _ => return String::new(),
                };
                self.out.push_str(&format!("<{tag}>"));
                format!("</{tag}>")
            }
        }
    }

    fn inlines(&mut self, items: &'a [DocNode]) {
        // Open marks, outermost first, with the tag that closes each.
        let mut open: Vec<(&Mark, String)> = Vec::new();
        for item in items {
            let keep = open.iter().zip(item.marks.iter()).take_while(|((a, _), b)| **a == **b).count();
            while open.len() > keep {
                let (_, close) = open.pop().expect("counted");
                self.out.push_str(&close);
            }
            for m in &item.marks[keep..] {
                let close = self.open_mark(m);
                open.push((m, close));
            }
            self.inline(item);
        }
        while let Some((_, close)) = open.pop() {
            self.out.push_str(&close);
        }
    }

    fn inline(&mut self, n: &'a DocNode) {
        match n.ty.as_str() {
            "text" => self.out.push_str(&escape(n.txt())),
            "softbreak" => self.out.push('\n'),
            "hard_break" => self.out.push_str("<br>\n"),
            "image" => {
                let src = n.str("src");
                match (self.opts.image)(src) {
                    Some(url) => {
                        let mut tag = format!("<img src=\"{}\" alt=\"{}\"", escape(&url), escape(n.str("alt")));
                        if let Some(t) = n.attrs.get("title").and_then(serde_json::Value::as_str).filter(|t| !t.is_empty()) {
                            tag.push_str(&format!(" title=\"{}\"", escape(t)));
                        }
                        if let Some(w) = n.num("width") {
                            tag.push_str(&format!(" width=\"{w}\""));
                        }
                        tag.push('>');
                        self.out.push_str(&tag);
                    }
                    None => {
                        self.placeholders.push(src.to_string());
                        let alt = n.str("alt");
                        self.out.push_str(&format!("<span class=\"mdedit-image-placeholder\" role=\"img\" aria-label=\"{}\">{}</span>", escape(alt), escape(if alt.is_empty() { "image" } else { alt })));
                    }
                }
            }
            "math_inline" => {
                let display = n.flag("display");
                self.out.push_str(if display { "<span class=\"math math-display\">" } else { "<span class=\"math math-inline\">" });
                self.job(JobKind::Math { display }, n.str("tex"));
                self.out.push_str("</span>");
            }
            "footnote_ref" => {
                let label = n.str("label").to_string();
                let key = label.to_lowercase();
                if !self.defs.contains_key(&key) {
                    self.out.push_str(&escape(&format!("[^{label}]")));
                    return;
                }
                if !self.order.contains(&key) {
                    self.order.push(key.clone());
                }
                let number = self.order.iter().position(|k| *k == key).expect("pushed") + 1;
                let count = self.refs.entry(key.clone()).or_insert(0);
                *count += 1;
                let id = if *count == 1 { format!("fnref-{}", slug(&key)) } else { format!("fnref-{}-{count}", slug(&key)) };
                self.out.push_str(&format!("<sup><a href=\"#fn-{}\" id=\"{id}\" data-footnote-ref>{number}</a></sup>", slug(&key)));
            }
            "html_inline" => {
                let clean = sanitize::sanitize_export(n.str("src"), self.opts.image);
                self.out.push_str(&clean);
            }
            _ => self.inlines(&n.content),
        }
    }

    /// The footnotes, in the order of their first reference (GitHub's section).
    fn footnotes(&mut self) {
        if self.order.is_empty() {
            return;
        }
        self.out.push_str(&format!("<section data-footnotes class=\"footnotes\"><h2 id=\"footnote-label\" class=\"sr-only\">{}</h2>\n<ol>\n", escape(&self.opts.footnotes_label)));
        let mut i = 0;
        // A footnote's text may reference footnotes not yet listed; they are appended as they come.
        while i < self.order.len() {
            let key = self.order[i].clone();
            let def = self.defs[&key];
            let id = slug(&key);
            self.out.push_str(&format!("<li id=\"fn-{id}\">\n"));
            let start = self.out.len();
            self.blocks(&def.content, false);
            let back = format!(" <a href=\"#fnref-{id}\" class=\"data-footnote-backref\" aria-label=\"Back to reference {}\">\u{21a9}</a>", i + 1);
            // The back link goes at the end of the last paragraph.
            if self.out[start..].trim_end().ends_with("</p>") {
                let end = self.out.trim_end().len() - 4;
                self.out.insert_str(end, &back);
            } else {
                self.out.push_str(&back);
            }
            self.out.push_str("</li>\n");
            i += 1;
        }
        self.out.push_str("</ol>\n</section>\n");
    }
}

/// The body with the page's results in place of the markers. A job without a result, or whose
/// result is not inert (`sanitize::inert_fragment`), shows its source.
pub fn fill(body: &Body, results: &HashMap<usize, String>) -> String {
    let mut out = String::with_capacity(body.html.len() * 2);
    let mut rest = body.html.as_str();
    while let Some(k) = rest.find("<!--mdedit-job:") {
        out.push_str(&rest[..k]);
        let after = &rest[k + 15..];
        let Some(end) = after.find("-->") else {
            out.push_str(&rest[k..]);
            rest = "";
            break;
        };
        let id: usize = after[..end].parse().unwrap_or(usize::MAX);
        rest = &after[end + 3..];
        let Some(job) = body.jobs.list.get(id) else { continue };
        match results.get(&id).filter(|r| sanitize::inert_fragment(r)) {
            Some(r) => out.push_str(r),
            None => match job.kind {
                JobKind::Code { .. } => out.push_str(&escape(&job.src)),
                JobKind::Math { display } => out.push_str(&format!("<code class=\"mdedit-source\">{}</code>", escape(&if display { format!("$${}$$", job.src) } else { format!("${}$", job.src) }))),
                JobKind::Diagram => out.push_str(&format!("<pre class=\"mdedit-source\"><code>{}</code></pre>", escape(&job.src))),
                JobKind::Image => {}
            },
        }
    }
    out.push_str(rest);
    out
}

/// A complete HTML file (EX-1): one style element, the body in `<article class="markdown-body">`,
/// no scripts.
/// `lang`: the front matter's `lang`, if any (no language is claimed otherwise; review F13).
pub fn document(title: &str, lang: Option<&str>, css: &str, body: &str) -> String {
    let lang: String = lang.map(|l| l.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect()).filter(|l: &String| !l.is_empty()).map(|l| format!(" lang=\"{l}\"")).unwrap_or_default();
    format!(
        "<!doctype html>\n<html{lang}>\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<meta name=\"generator\" content=\"MDEdit\">\n<title>{}</title>\n<style>\n{}\n</style>\n</head>\n<body>\n<article class=\"markdown-body\">\n{}</article>\n</body>\n</html>\n",
        escape(title),
        css,
        body
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn parse(md: &str) -> DocNode {
        let mut doc = crate::parse::parse_generation(0, Arc::from(md)).doc;
        doc.strip_sids();
        doc
    }

    fn opts(image: Rewrite) -> HtmlOptions {
        HtmlOptions { image, alert_title: &|k: &str| format!("T-{k}"), footnotes_label: "Footnotes".into(), code_jobs: true }
    }

    fn keep(src: &str) -> Option<String> {
        Some(format!("img/{src}"))
    }

    #[test]
    fn details_sections_as_github() {
        // BUG-008: the example; the content is inside the <details>, the paragraph after it is not.
        let doc = parse("Intro.\n\n<details>\n<summary>Why this</summary>\n\n- A list item with *emphasis*.\n\nA paragraph of two\nlines.\n</details>\n\nAfter the section.\n");
        let o = opts(&keep);
        let h = body(&doc, &o).html;
        let open = h.find("<details>").expect("details");
        let close = h.find("</details>").expect("close");
        assert_eq!(h.matches("</details>").count(), 1, "{h}");
        let inside = &h[open..close];
        assert!(inside.contains("<summary>Why this</summary>") && inside.contains("<em>emphasis</em>") && inside.contains("A paragraph of two"), "{h}");
        assert!(h[close..].contains("After the section.") && h[..open].contains("Intro."), "{h}");
        // Nested, two in a row, `open`; the handlers stay dead.
        let doc = parse("<details open ontoggle=\"alert(1)\">\n<summary onclick=\"alert(2)\">A</summary>\n\nOne.\n\n<details>\n<summary>B</summary>\n\nTwo.\n\n</details>\n\n</details>\n<details>\n<summary>C</summary>\n\nThree.\n\n</details>\n\n<details>\n<summary>D</summary>\n\nFour.\n\n</details>\n\nEnd.\n");
        let h = body(&doc, &o).html;
        assert!(!h.contains("ontoggle") && !h.contains("onclick") && !h.contains("alert"), "{h}");
        assert!(h.starts_with("<details open=\"\">"), "{h}");
        assert_eq!(h.matches("<details").count(), 4, "{h}");
        assert_eq!(h.matches("</details>").count(), 4, "{h}");
        // B closes before A, and A before C opens.
        let c = h.find("<summary>C</summary>").unwrap();
        let two = h.find("Two.").unwrap();
        assert_eq!(h[two..c].matches("</details>").count(), 2, "{h}");
        assert!(h.find("End.").unwrap() > h.rfind("</details>").unwrap(), "{h}");
        // A pair, then a stray close: written as before (nothing).
        let doc = parse("<details>\n<summary>S</summary>\n\nBody.\n\n</details>\n\nStray:\n\n</details>\n");
        let h = body(&doc, &o).html;
        assert_eq!(h.matches("</details>").count(), 1, "{h}");
        assert!(h.find("Stray:").unwrap() > h.find("</details>").unwrap(), "{h}");
        // Never closed: as before, the summary alone, the body after it.
        let doc = parse("<details>\n<summary>Never closed</summary>\n\nBody.\n");
        let h = body(&doc, &o).html;
        assert!(h.find("</details>").unwrap() < h.find("Body.").unwrap(), "{h}");
    }

    /// Review of M15, S2: a block whose sanitized HTML has no such <details> with its summary opens no
    /// section, so nothing is folded that cannot be opened; a pair inside a table cell stays there.
    /// Re-review, L-b: nor does one whose <details> is inside another <details>.
    #[test]
    fn details_only_when_the_sanitized_block_has_it() {
        let o = opts(&keep);
        for opener in [
            "<div>Looks normal<svg><details></svg></div>",
            "<div>Looks normal<math><details></math></div>",
            "<div>Looks normal<template><details></template></div>",
            "<div>Looks normal<select><details></select></div>",
            "<div><!x <details> ></div>",
            "<?x <details> ?>",
            "<a title=\"x\"y=\"<details>\">t</a>",
            "<p>x</p><![CDATA[<details>]]>",
            "<details>\n<p>no summary</p>",
            "<details><summary>A</summary><table><tr><td></details><details><summary>B</summary>",
            "<table><details><summary>F</summary>",
        ] {
            let h = body(&parse(&format!("{opener}\n\nBody.\n\n</details>\n\nAfter.\n")), &o).html;
            let body_at = h.find("Body.").expect("body");
            let opened = h[..body_at].matches("<details").count();
            let closed = h[..body_at].matches("</details>").count();
            assert_eq!(opened, closed, "{opener}: Body. is inside a <details>:\n{h}");
        }
        let h = body(&parse("<table><tr><td><details><summary>S</summary>x</details></td></tr></table>\n"), &o).html;
        let td = h.find("<td>").expect("td");
        let det = h.find("<details>").expect("details");
        let td_end = h.find("</td>").expect("td end");
        assert!(td < det && det < td_end, "{h}");
    }

    /// Third review of M15: a close tag the scanner refuses but the HTML parser reads (`</details a"b>`)
    /// must not make the export leave off the wrong `</details>`: the block's last `</details>` has to
    /// close the `<details>` it leaves open. Then, as in the view, it opens no section.
    #[test]
    fn details_only_when_its_own_close_is_last() {
        let o = opts(&keep);
        for second in ["y", "<summary>T</summary>y"] {
            let md = format!("<details><summary>S</summary>x</details a\"b><details>{second}</details>\n\nHidden body\n\n</details>\n");
            let h = body(&parse(&md), &o).html;
            let at = h.find("Hidden body").expect("body");
            assert_eq!(h[..at].matches("<details").count(), h[..at].matches("</details>").count(), "{second}: Hidden body is inside a <details>:\n{h}");
        }
    }

    #[test]
    fn structure_as_github() {
        let doc = parse("---\ntitle: \"My doc\"\n---\n# One\n\nSome **bold** and *it* with `code`, ~~gone~~ <ins>u</ins> H<sub>2</sub>O x<sup>2</sup>.\n\n- a\n- [x] b\n\n3. three\n4. four\n\n> [!WARNING]\n> careful\n\n| a | b |\n|:-:|--:|\n| 1 | 2 |\n\n---\n\n[l](https://x.example \"t\") [bad](javascript:alert(1))\n\n![alt](a.png)\n\n[ref]: https://r.example\n");
        let o = opts(&keep);
        let b = body(&doc, &o);
        let h = &b.html;
        assert_eq!(title(&doc).as_deref(), Some("My doc"));
        for want in [
            "<h1 id=\"one\">One</h1>",
            "<strong>bold</strong>",
            "<em>it</em>",
            "<code>code</code>",
            "<del>gone</del>",
            "<ins>u</ins>",
            "<sub>2</sub>",
            "<sup>2</sup>",
            "<ol start=\"3\">",
            "<ul class=\"contains-task-list\">",
            "<li class=\"task-list-item\"><input type=\"checkbox\" class=\"task-list-item-checkbox\" disabled checked> b</li>",
            "<div class=\"markdown-alert markdown-alert-warning\">",
            "<p class=\"markdown-alert-title\">T-warning</p>",
            "<th align=\"center\">a</th>",
            "<td align=\"right\">2</td>",
            "<hr>",
            "<a href=\"https://x.example\" title=\"t\">l</a>",
            "<a>bad</a>",
            "<img src=\"img/a.png\" alt=\"alt\">",
        ] {
            assert!(h.contains(want), "{want} missing in\n{h}");
        }
        assert!(!h.contains("title: "), "front matter is not exported");
        assert!(!h.contains("r.example"), "link definitions are not exported");
    }

    #[test]
    fn jobs_and_fill() {
        let doc = parse("Inline $x^2$ and again $x^2$.\n\n$$\nE=mc^2\n$$\n\n```mermaid\nflowchart TD\n  A-->B\n```\n\n```rust\nfn main() {}\n```\n");
        let o = opts(&keep);
        let b = body(&doc, &o);
        assert!(b.has_math);
        let kinds: Vec<&JobKind> = b.jobs.list.iter().map(|j| &j.kind).collect();
        assert_eq!(kinds, vec![&JobKind::Math { display: false }, &JobKind::Math { display: true }, &JobKind::Diagram, &JobKind::Code { lang: "rust".into() }]);
        let mut results = HashMap::new();
        results.insert(0, "<span class=\"katex\">x</span>".to_string());
        results.insert(2, "<svg onload=\"x()\"></svg>".to_string());
        let out = fill(&b, &results);
        assert_eq!(out.matches("<span class=\"katex\">x</span>").count(), 2, "{out}");
        assert!(out.contains("<code class=\"mdedit-source\">$$E=mc^2$$</code>"), "no result: the source");
        assert!(!out.contains("onload"), "a result that is not inert is not used");
        assert!(out.contains("flowchart TD"));
        assert!(out.contains("fn main() {}"));
        assert!(!out.contains("mdedit-job"));
    }

    #[test]
    fn footnotes_in_reference_order() {
        let doc = parse("A[^b] B[^a] again[^b] none[^zz].\n\n[^a]: First def.\n[^b]: Second def.\n[^c]: Unused.\n");
        let o = opts(&keep);
        let h = body(&doc, &o).html;
        assert!(h.contains("<sup><a href=\"#fn-b\" id=\"fnref-b\" data-footnote-ref>1</a></sup>"), "{h}");
        assert!(h.contains("<sup><a href=\"#fn-a\" id=\"fnref-a\" data-footnote-ref>2</a></sup>"));
        assert!(h.contains("id=\"fnref-b-2\""));
        assert!(h.contains("[^zz]"));
        let b = h.find("<li id=\"fn-b\">").unwrap();
        let a = h.find("<li id=\"fn-a\">").unwrap();
        assert!(b < a);
        assert!(!h.contains("Unused"));
        assert!(h.contains("Second def. <a href=\"#fnref-b\" class=\"data-footnote-backref\""), "{h}");
    }

    #[test]
    fn html_is_sanitized_and_images_rewritten() {
        let doc = parse("<div onclick=\"x()\"><img src=\"p.png\" onerror=\"y()\"><script>alert(1)</script></div>\n\nText <kbd>K</kbd> <span style=\"color:red\">s</span>.\n");
        let o = opts(&keep);
        let h = body(&doc, &o).html;
        assert!(!h.contains("onclick") && !h.contains("onerror") && !h.contains("script") && !h.contains("style="), "{h}");
        assert!(h.contains("<img src=\"img/p.png\">"), "{h}");
        assert!(h.contains("<kbd>K</kbd>"));
        assert!(h.contains("<span>s</span>"));
    }

    #[test]
    fn placeholders_for_images_that_cannot_be_shown() {
        let doc = parse("![a cat](https://x.example/c.png) ![](gone.png)\n");
        let none = |_: &str| -> Option<String> { None };
        let o = opts(&none);
        let b = body(&doc, &o);
        assert_eq!(b.placeholders, vec!["https://x.example/c.png".to_string(), "gone.png".to_string()]);
        assert!(b.html.contains("aria-label=\"a cat\">a cat</span>"));
        assert!(!b.html.contains("x.example"));
    }

    #[test]
    fn heading_anchors_are_unique() {
        let doc = parse("# Hello, World!\n\n## Hello, World!\n");
        let o = opts(&keep);
        let h = body(&doc, &o).html;
        assert!(h.contains("<h1 id=\"hello-world\">") && h.contains("<h2 id=\"hello-world-1\">"), "{h}");
    }

    #[test]
    fn uri_component() {
        assert_eq!(encode_uri_component("images/a b.png"), "images%2Fa%20b.png");
        assert_eq!(encode_uri_component("ü(1)!"), "%C3%BC(1)!");
    }
}
