//! Events to DocNode (§4.1): pulldown-cmark events become a ProseMirror JSON tree
//! and one slice entry per block (body, lead, source hints).

use super::{frontmatter, inline};
use crate::arena::generation::{Defs, Entry, Generation, Hint, TableStyle, norm_label, sid_of};
use crate::arena::style::Style;
use crate::model::{Mark, Node};
use pulldown_cmark::{Alignment, CodeBlockKind, Event, LinkType, Options, Parser, Tag, TagEnd};
use serde_json::{Map, Value, json};
use std::sync::Arc;

pub fn options() -> Options {
    Options::ENABLE_TABLES | Options::ENABLE_FOOTNOTES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS | Options::ENABLE_MATH
}

/// A block while it is being built.
#[derive(Default)]
struct Pb {
    ty: &'static str,
    attrs: Map<String, Value>,
    raw: (usize, usize),
    start: usize,
    end: usize,
    kids: Vec<Pb>,
    inl: Vec<Node>,
    code: String,
    hint: Hint,
    implicit: bool,
    loose: bool,
}

impl Pb {
    fn new(ty: &'static str, raw: (usize, usize)) -> Pb {
        Pb { ty, raw, start: raw.0, end: raw.1, ..Default::default() }
    }
    fn textblock(&self) -> bool {
        matches!(self.ty, "paragraph" | "heading" | "table_cell")
    }
}

struct ImageCtx {
    node: Node,
    alt: String,
    depth: usize,
    range: (usize, usize),
}

struct Builder<'a> {
    t: &'a str,
    stack: Vec<Pb>,
    marks: Vec<Mark>,
    image: Option<ImageCtx>,
}

/// Parses `text` into generation `id`.
pub fn parse(text: Arc<str>, id: u32) -> Generation {
    let t: &str = &text;
    let fm = frontmatter::front_matter(t);
    let base = fm.map_or(0, |f| f.1);
    let mut b = Builder { t, stack: vec![Pb::new("doc", (0, t.len()))], marks: Vec::new(), image: None };
    if let Some((end, _)) = fm {
        let mut p = Pb::new("front_matter", (0, end));
        let c0 = 3 + if t[3..].starts_with("\r\n") { 2 } else { 1 };
        let inner = &t[c0.min(end)..end];
        let (src, close) = match inner.rfind(['\n', '\r']) {
            Some(i) => (&inner[..i], &inner[i + 1..]),
            None => ("", inner),
        };
        let src = src.strip_suffix('\r').unwrap_or(src);
        p.attrs.insert("src".into(), json!(normalize_eol(src)));
        p.hint.raw = Some(close.to_string());
        b.stack[0].kids.push(p);
    }
    // pulldown-cmark misreads a lone CR around fences; CommonMark treats CR, LF and
    // CRLF alike, so it parses a copy with each lone CR as LF (same byte offsets)
    let lf = lone_cr_as_lf(&t[base..]);
    let parser = Parser::new_ext(&lf, options());
    let mut defs = Defs::new();
    for (label, d) in parser.reference_definitions().iter() {
        defs.insert(norm_label(label), (d.dest.to_string(), d.title.as_deref().unwrap_or("").to_string()));
    }
    for (ev, r) in parser.into_offset_iter() {
        b.event(ev, r.start + base, r.end + base);
    }
    let mut root = b.stack.pop().unwrap();
    root.start = 0;
    alerts(t, &mut root);
    cover(t, &mut root, true);
    let mut entries = Vec::new();
    let doc = to_node(t, root, id, None, None, 0, Vec::new(), true, &mut entries);
    let style = Style::infer(&doc, &entries, t);
    Generation { id, text, doc, entries, defs, style }
}

fn lone_cr_as_lf(s: &str) -> String {
    let mut b = s.as_bytes().to_vec();
    for i in 0..b.len() {
        if b[i] == b'\r' && b.get(i + 1) != Some(&b'\n') {
            b[i] = b'\n';
        }
    }
    String::from_utf8(b).expect("ASCII bytes replaced")
}

pub fn normalize_eol(s: &str) -> String {
    s.replace("\r\n", "\n").replace('\r', "\n")
}

fn line_end(t: &str, from: usize) -> usize {
    t[from..].find(['\n', '\r']).map_or(t.len(), |i| from + i)
}
fn line_start(t: &str, at: usize) -> usize {
    t[..at].rfind(['\n', '\r']).map_or(0, |i| i + 1)
}

/// End of a block's last line: drops trailing line endings and blank lines
/// (lines of only spaces, tabs and `>`).
fn trim_end(t: &str, start: usize, mut e: usize) -> usize {
    loop {
        while e > start && matches!(t.as_bytes()[e - 1], b'\n' | b'\r') {
            e -= 1;
        }
        let ls = line_start(t, e).max(start);
        if ls > start && t[ls..e].bytes().all(|c| matches!(c, b' ' | b'\t' | b'>')) {
            e = ls;
            continue;
        }
        return e;
    }
}

impl Builder<'_> {
    fn top(&mut self) -> &mut Pb {
        self.stack.last_mut().unwrap()
    }

    fn close_implicit(&mut self) {
        if self.top().implicit {
            self.pop();
        }
    }

    fn push(&mut self, p: Pb) {
        self.close_implicit();
        self.stack.push(p);
    }

    fn inline(&mut self, mut n: Node, s: usize, e: usize) {
        if let Some(img) = &mut self.image {
            if let Some(t) = &n.text {
                img.alt.push_str(t);
            }
            return;
        }
        if !n.is_text() && n.marks.is_empty() {
            n.marks = self.marks.clone();
        }
        // one mark per type: nested emphasis of one kind is one mark in the model
        let mut marks = Vec::new();
        for m in std::mem::take(&mut n.marks) {
            inline::add_mark(&mut marks, m);
        }
        n.marks = marks;
        self.span(s, e);
        self.top().inl.push(n);
    }

    /// Inline syntax from s to e: a tight list item's text has no paragraph event,
    /// so the first inline event opens one, and every inline event extends it.
    fn span(&mut self, s: usize, e: usize) {
        if !self.top().textblock() {
            let mut p = Pb::new("paragraph", (s, e));
            p.implicit = true;
            self.stack.push(p);
        }
        let top = self.top();
        top.raw.1 = top.raw.1.max(e);
    }

    fn event(&mut self, ev: Event, s: usize, e: usize) {
        let t = self.t;
        match ev {
            Event::Start(tag) => self.start(tag, s, e),
            Event::End(tag) => self.end(tag, e),
            Event::Text(x) => {
                if matches!(self.top().ty, "code_block") && self.image.is_none() {
                    self.top().code.push_str(&x);
                } else if self.top().ty == "html_block" {
                    // the indentation of an HTML block, already in its lead
                } else {
                    self.inline(Node::text(&x, self.marks.clone()), s, e);
                }
            }
            Event::Code(x) => {
                let ticks = t[s..].bytes().take_while(|&c| c == b'`').count();
                let mut marks = self.marks.clone();
                inline::add_mark(&mut marks, Mark::new("code").with("ticks", ticks));
                self.inline(Node::text(&x, marks), s, e);
            }
            Event::InlineMath(x) | Event::DisplayMath(x) => {
                let display = t[s..].starts_with("$$");
                let code = !display && t[s + 1..].starts_with('`');
                let tex = if code { x.trim_matches('`').to_string() } else { x.to_string() };
                let mut n = Node::new("math_inline").with("tex", normalize_eol(&tex)).with("display", display).with("form", if code { "code" } else { "dollar" });
                n.marks = self.marks.clone();
                self.inline(n, s, e);
            }
            Event::Html(x) => self.top().code.push_str(&x),
            Event::InlineHtml(x) => {
                let mut n = Node::new("html_inline").with("src", x.to_string());
                n.marks = self.marks.clone();
                self.inline(n, s, e);
            }
            Event::FootnoteReference(l) => {
                let mut n = Node::new("footnote_ref").with("label", l.to_string());
                n.marks = self.marks.clone();
                self.inline(n, s, e);
            }
            Event::SoftBreak => self.inline(Node::new("softbreak"), s, e),
            Event::HardBreak => {
                let raw = t[s..e].trim_end_matches(['\n', '\r']);
                let style = if raw.starts_with('\\') { "backslash" } else { "spaces" };
                self.inline(Node::new("hard_break").with("style", style).with("raw", raw), s, e);
            }
            Event::Rule => {
                let mut p = Pb::new("horizontal_rule", (s, e));
                p.end = trim_end(t, s, e);
                p.hint.raw = Some(t[s..p.end].to_string());
                self.push(p);
                self.pop();
            }
            Event::TaskListMarker(checked) => {
                if let Some(item) = self.stack.iter_mut().rev().find(|p| p.ty == "list_item") {
                    item.attrs.insert("checked".into(), json!(checked));
                    item.hint.task = Some((s, e));
                }
            }
        }
    }

    fn start(&mut self, tag: Tag, s: usize, e: usize) {
        let t = self.t;
        if let Some(img) = &mut self.image {
            if matches!(tag, Tag::Image { .. }) {
                img.depth += 1;
            }
            return;
        }
        let mark = |m: Mark, this: &mut Self| {
            this.span(s, s);
            this.marks.push(m)
        };
        match tag {
            Tag::Paragraph => {
                self.close_implicit();
                let n = self.stack.len();
                if self.stack[n - 1].ty == "list_item" && n >= 2 {
                    self.stack[n - 2].loose = true;
                }
                self.stack.push(Pb::new("paragraph", (s, e)));
            }
            Tag::Heading { level, .. } => {
                let mut p = Pb::new("heading", (s, e));
                p.attrs.insert("level".into(), json!(level as usize));
                self.push(p);
            }
            Tag::BlockQuote(_) => self.push(Pb::new("blockquote", (s, e))),
            Tag::CodeBlock(kind) => {
                let mut p = Pb::new("code_block", (s, e));
                let info = match kind {
                    CodeBlockKind::Fenced(i) => {
                        let fs = s + t[s..].bytes().take_while(|&c| c == b' ').count();
                        let c = t.as_bytes()[fs];
                        p.hint.fence = Some(t[fs..].chars().take_while(|&x| x.is_ascii() && x as u8 == c).collect());
                        i.trim().to_string()
                    }
                    CodeBlockKind::Indented => String::new(),
                };
                p.attrs.insert("info".into(), json!(info));
                self.push(p);
            }
            Tag::HtmlBlock => self.push(Pb::new("html_block", (s, e))),
            Tag::List(start) => {
                let mut p = Pb::new(if start.is_some() { "ordered_list" } else { "bullet_list" }, (s, e));
                if let Some(n) = start {
                    p.attrs.insert("start".into(), json!(n));
                }
                self.push(p);
            }
            Tag::Item => {
                // the item's body starts at its marker; indentation before it is lead
                let s = s + t[s..e].bytes().take_while(|&c| c == b' ' || c == b'\t').count();
                let p = Pb::new("list_item", (s, e));
                self.push(p);
            }
            Tag::FootnoteDefinition(l) => {
                let mut p = Pb::new("footnote_def", (s, e));
                p.attrs.insert("label".into(), json!(l.to_string()));
                self.push(p);
            }
            Tag::Table(aligns) => {
                let mut p = Pb::new("table", (s, e));
                let a: Vec<Value> = aligns
                    .iter()
                    .map(|a| match a {
                        Alignment::None => Value::Null,
                        Alignment::Left => json!("left"),
                        Alignment::Center => json!("center"),
                        Alignment::Right => json!("right"),
                    })
                    .collect();
                p.attrs.insert("aligns".into(), Value::Array(a));
                self.push(p);
            }
            Tag::TableHead | Tag::TableRow => self.push(Pb::new("table_row", (s, e))),
            Tag::TableCell => self.push(Pb::new("table_cell", (s, e))),
            Tag::Emphasis => mark(Mark::new("em").with("delim", &t[s..s + 1]), self),
            Tag::Strong => mark(Mark::new("strong").with("delim", &t[s..s + 2]), self),
            Tag::Strikethrough => {
                let n = t[s..].bytes().take_while(|&c| c == b'~').count();
                mark(Mark::new("strike").with("tildes", n), self)
            }
            Tag::Link { link_type, dest_url, title, id } => {
                let (form, href) = match link_type {
                    LinkType::Autolink => ("autolink", dest_url.to_string()),
                    LinkType::Email => ("autolink", format!("mailto:{dest_url}")),
                    LinkType::Reference | LinkType::ReferenceUnknown => ("full", dest_url.to_string()),
                    LinkType::Collapsed | LinkType::CollapsedUnknown => ("collapsed", dest_url.to_string()),
                    LinkType::Shortcut | LinkType::ShortcutUnknown => ("shortcut", dest_url.to_string()),
                    _ => ("inline", dest_url.to_string()),
                };
                let label = if matches!(form, "full" | "collapsed" | "shortcut") { json!(id.to_string()) } else { Value::Null };
                let title = if title.is_empty() { Value::Null } else { json!(title.to_string()) };
                mark(Mark::new("link").with("href", href).with("title", title).with("form", form).with("label", label), self)
            }
            Tag::Image { link_type, dest_url, title, id } => {
                let reference = matches!(link_type, LinkType::Reference | LinkType::Collapsed | LinkType::Shortcut);
                let node = Node::new("image")
                    .with("src", dest_url.to_string())
                    .with("title", if title.is_empty() { Value::Null } else { json!(title.to_string()) })
                    .with("width", Value::Null)
                    .with("form", if reference { "ref" } else { "md" })
                    .with("label", if reference { json!(id.to_string()) } else { Value::Null });
                self.image = Some(ImageCtx { node, alt: String::new(), depth: 0, range: (s, e) });
            }
            _ => {}
        }
    }

    fn end(&mut self, tag: TagEnd, e: usize) {
        if let Some(img) = &mut self.image {
            if matches!(tag, TagEnd::Image) {
                if img.depth == 0 {
                    let ImageCtx { mut node, alt, range, .. } = self.image.take().unwrap();
                    node.attrs.insert("alt".into(), json!(alt));
                    node.marks = self.marks.clone();
                    self.inline(node, range.0, range.1);
                } else {
                    img.depth -= 1;
                }
            }
            return;
        }
        match tag {
            TagEnd::Emphasis | TagEnd::Strong | TagEnd::Strikethrough | TagEnd::Link => {
                self.span(e, e);
                self.marks.pop();
            }
            TagEnd::Image | TagEnd::Superscript | TagEnd::Subscript | TagEnd::MetadataBlock(_) => {}
            TagEnd::Item => {
                self.close_implicit();
                self.pop();
            }
            _ => self.pop(),
        }
    }

    /// Finishes the block on top of the stack and attaches it to its parent.
    fn pop(&mut self) {
        let t = self.t;
        let mut p = self.stack.pop().unwrap();
        let (s, e) = p.raw;
        match p.ty {
            "paragraph" | "heading" | "table_cell" => {
                p.inl = inline::finish(std::mem::take(&mut p.inl));
                p.end = if p.ty == "table_cell" { e } else { trim_end(t, s, e) };
                if p.ty == "heading" {
                    heading_hints(t, &mut p);
                }
                if p.ty == "paragraph" {
                    lone_math(t, &mut p);
                }
            }
            "table_row" => p.end = trim_end(t, s, e),
            "code_block" => code_hints(t, &mut p),
            "html_block" => {
                p.end = trim_end(t, s, e);
                let src = normalize_eol(p.code.trim_end_matches(['\n', '\r']));
                if inline::is_plain_img(&src) {
                    p.ty = "paragraph";
                    p.inl = vec![inline::image_from_tag(&src).unwrap()];
                } else {
                    p.attrs.insert("src".into(), json!(src));
                }
            }
            _ => {}
        }
        self.top().kids.push(p);
    }
}

fn heading_hints(t: &str, p: &mut Pb) {
    let first = &t[p.start..line_end(t, p.start)];
    if first.trim_start().starts_with('#') {
        let body = first.trim_end().trim_start().trim_start_matches('#');
        let run = body.len() - body.trim_end_matches('#').len();
        let before = body[..body.len() - run].chars().next_back();
        if run > 0 && (before.is_none_or(|c| c == ' ' || c == '\t')) && !body.trim().is_empty() {
            p.hint.closing = Some("#".repeat(run));
        }
    } else {
        let ls = line_start(t, p.end);
        p.hint.underline = Some(t[ls..p.end].trim_start_matches(['>', ' ', '\t']).to_string());
    }
}

/// A paragraph holding only `$$…$$` is a math block (§6.3).
fn lone_math(t: &str, p: &mut Pb) {
    if p.inl.len() == 1 && p.inl[0].ty == "math_inline" && p.inl[0].bool_attr("display") == Some(true) && p.inl[0].marks.is_empty() {
        let tex = p.inl[0].str_attr("tex");
        let tex = tex.strip_prefix('\n').unwrap_or(tex);
        let tex = tex.strip_suffix('\n').unwrap_or(tex).to_string();
        p.ty = "math_block";
        p.inl.clear();
        p.attrs.insert("tex".into(), json!(tex));
        p.attrs.insert("form".into(), json!("dollars"));
        let body = &t[p.start..p.end];
        if body.starts_with("$$\n") || body.starts_with("$$\r") {
            p.hint.open_line = Some("$$".into());
            p.hint.close_line = Some("$$".into());
        }
    }
}

fn code_hints(t: &str, p: &mut Pb) {
    let (s, e) = p.raw;
    let mut code = p.code.clone();
    if code.ends_with('\n') {
        code.pop();
        if code.ends_with('\r') {
            code.pop();
        }
    }
    let code = normalize_eol(&code);
    match p.hint.fence.clone() {
        Some(fence) => {
            let mut end = e;
            if t[..end].ends_with('\n') {
                end -= 1;
            }
            if t[..end].ends_with('\r') {
                end -= 1;
            }
            p.end = end.max(s);
            p.hint.open_line = Some(t[s..line_end(t, s)].to_string());
            let ls = line_start(t, p.end);
            let last = t[ls..p.end].trim_start_matches(['>', ' ', '\t']);
            let ch = fence.as_bytes()[0];
            let run = last.bytes().take_while(|&c| c == ch).count();
            if ls > s && run >= fence.len() && last[run..].trim().is_empty() {
                p.hint.close_line = Some(last.to_string());
            }
        }
        None => {
            // the range starts after the indentation: the body includes it
            let ls = line_start(t, s);
            let mut st = s;
            let mut cols = 0;
            while st > ls && cols < 4 && matches!(t.as_bytes()[st - 1], b' ' | b'\t') {
                cols += if t.as_bytes()[st - 1] == b'\t' { 4 } else { 1 };
                st -= 1;
            }
            p.start = st;
            p.end = trim_end(t, s, e);
        }
    }
    let info = p.attrs.get("info").and_then(Value::as_str).unwrap_or("").to_string();
    let lang = info.split_whitespace().next().unwrap_or("").to_string();
    if p.hint.fence.is_some() && lang == "math" {
        p.ty = "math_block";
        p.attrs.insert("tex".into(), json!(code));
        p.attrs.insert("form".into(), json!("fence"));
    } else if p.hint.fence.is_some() && lang == "mermaid" {
        p.ty = "diagram";
        p.attrs.insert("src".into(), json!(code));
    } else {
        p.inl = if code.is_empty() { vec![] } else { vec![Node::text(&code, vec![])] };
    }
}

/// B15: a top-level quote whose first line is exactly `[!TYPE]` is an alert.
fn alerts(t: &str, root: &mut Pb) {
    for q in root.kids.iter_mut().filter(|k| k.ty == "blockquote") {
        let line = &t[q.raw.0..line_end(t, q.raw.0)];
        let rest = line.trim_start().strip_prefix('>').unwrap_or("");
        let rest = rest.strip_prefix(' ').unwrap_or(rest);
        let kind = ["note", "tip", "important", "warning", "caution"]
            .into_iter()
            .find(|k| rest.len() == k.len() + 3 && rest.starts_with("[!") && rest.ends_with(']') && rest[2..rest.len() - 1].eq_ignore_ascii_case(k));
        let Some(kind) = kind else { continue };
        let tag_start = q.raw.0 + line.len() - rest.len();
        q.ty = "alert";
        q.attrs.insert("kind".into(), json!(kind));
        q.hint.alert_tag = Some((tag_start, tag_start + rest.len()));
        // drop the marker line from the first paragraph
        if let Some(p) = q.kids.first_mut().filter(|p| p.ty == "paragraph") {
            match p.inl.iter().position(|n| n.ty == "softbreak") {
                Some(i) => {
                    p.inl.drain(..=i);
                    let next = line_end(t, p.start);
                    let next = next + if t[next..].starts_with("\r\n") { 2 } else { 1 };
                    let mut st = next;
                    let b = t.as_bytes();
                    while st < p.end && matches!(b[st], b' ' | b'\t') {
                        st += 1;
                    }
                    if st < p.end && b[st] == b'>' {
                        st += 1;
                        if st < p.end && b[st] == b' ' {
                            st += 1;
                        }
                    }
                    p.start = st;
                    p.raw.0 = st;
                }
                None => {
                    q.kids.remove(0);
                }
            }
        }
        if q.kids.is_empty() {
            let at = tag_start + rest.len();
            q.kids.push(Pb::new("paragraph", (at, at)));
        }
    }
}

/// Container extents and coverage (§4.2): bytes between blocks that are not
/// trivia are link reference definitions and become `link_defs` blocks; empty
/// containers get an empty paragraph; a container's body ends with its last child.
fn cover(t: &str, p: &mut Pb, root: bool) {
    for k in &mut p.kids {
        if matches!(k.ty, "blockquote" | "alert" | "list_item" | "footnote_def" | "bullet_list" | "ordered_list") {
            cover(t, k, false);
        } else if k.ty == "table" {
            // the body ends with the last row, or with the delimiter row of a header-only table
            k.end = trim_end(t, k.start, k.raw.1).max(k.kids.last().map_or(k.end, |r| r.end));
        }
    }
    // gaps between children, before the first (root only) and after the last
    let mut out: Vec<Pb> = Vec::new();
    let mut prev_end = if root { 0 } else { usize::MAX };
    let kids = std::mem::take(&mut p.kids);
    for k in kids {
        if prev_end != usize::MAX
            && let Some(d) = defs_in(t, prev_end, k.start)
        {
            out.push(d);
        }
        prev_end = k.end;
        out.push(k);
    }
    let raw_end = if root { t.len() } else { p.raw.1 };
    // an empty quote or item may still hold definitions after its marker
    let marker = match p.ty {
        "blockquote" => 1,
        "list_item" => marker_at(t, p.start).1,
        _ => 0,
    };
    let from = if out.is_empty() { p.start + marker } else { prev_end };
    if from != usize::MAX && from <= raw_end && (root || !out.is_empty() || marker > 0)
        && let Some(d) = defs_in(t, from, raw_end)
    {
        // definitions after a container's last block belong to it only when their
        // lines carry its prefix; otherwise they follow it, in its parent
        let prefixed = |l: &str| match p.ty {
            "blockquote" | "alert" => l.trim_start().starts_with('>'),
            "list_item" | "footnote_def" => l.starts_with([' ', '\t']),
            _ => false,
        };
        let first = &t[line_start(t, d.start)..d.start];
        if root || out.is_empty() || (prefixed(first) && t[d.start..d.end].lines().skip(1).all(|l| l.trim().is_empty() || prefixed(l))) {
            out.push(d);
        }
    }
    p.kids = out;
    if p.kids.is_empty() {
        let at = if root { 0 } else { trim_end(t, p.start, p.raw.1) };
        p.kids.push(Pb::new("paragraph", (at, at)));
    }
    p.end = p.kids.last().unwrap().end;
    if p.ty == "bullet_list" || p.ty == "ordered_list" {
        p.start = p.kids[0].start;
    }
}

fn defs_in(t: &str, a: usize, b: usize) -> Option<Pb> {
    if a >= b {
        return None;
    }
    let gap = &t[a..b];
    let first = gap.find(|c: char| !c.is_whitespace() && c != '>')?;
    let s = a + first;
    let e = trim_end(t, s, b);
    let mut d = Pb::new("link_defs", (s, e));
    d.attrs.insert("src".into(), json!(normalize_eol(&t[s..e])));
    Some(d)
}

/// Converts a built block into a node, recording its entry.
#[allow(clippy::too_many_arguments)]
fn to_node(t: &str, mut p: Pb, gen_id: u32, parent: Option<usize>, prev: Option<usize>, lead_start: usize, path: Vec<usize>, first: bool, entries: &mut Vec<Entry>) -> Node {
    let idx = entries.len();
    match p.ty {
        "list_item" => item_hints(t, &mut p),
        "bullet_list" | "ordered_list" => {
            p.attrs.insert("tight".into(), json!(!p.loose));
            let nums: Vec<String> = p.kids.iter().map(|k| marker_at(t, k.start).0).collect();
            p.hint.ones = nums.len() > 1 && nums.iter().all(|n| n == &nums[0]);
        }
        "table" => p.hint.table = Some(table_style(t, &p)),
        "table_row" => {
            // the content of each cell written in the source (B4: a cell edit changes only it)
            let (s, e) = (p.start, p.end);
            p.hint.cells = p.kids.iter().filter(|c| c.raw.0 >= s && c.raw.1 <= e).map(|c| trimmed(t, c.raw)).collect();
        }
        _ => {}
    }
    entries.push(Entry { kind: p.ty.to_string(), parent, prev, lead_start, start: p.start, end: p.end, first, path: path.clone(), hint: std::mem::take(&mut p.hint) });
    let mut n = Node { ty: p.ty.to_string(), attrs: std::mem::take(&mut p.attrs), ..Default::default() };
    n.attrs.insert("sid".into(), json!(sid_of(gen_id, idx)));
    if p.ty == "table_row" {
        n.content = p.kids.into_iter().map(|c| Node { ty: "table_cell".into(), content: c.inl, ..Default::default() }).collect();
        return n;
    }
    if p.textblock() || p.ty == "code_block" {
        n.content = std::mem::take(&mut p.inl);
        return n;
    }
    let mut prev_idx = None;
    let mut lead = p.start;
    let count = p.kids.len();
    for (i, k) in p.kids.into_iter().enumerate() {
        let mut kp = path.clone();
        kp.push(i);
        let end = k.end;
        let child_idx = entries.len();
        let c = to_node(t, k, gen_id, Some(idx), prev_idx, lead, kp, i == 0, entries);
        n.content.push(c);
        prev_idx = Some(child_idx);
        lead = end;
    }
    let _ = count;
    if p.ty == "table" {
        // rows are padded to the column count
        let cols = n.attrs.get("aligns").and_then(Value::as_array).map_or(0, |a| a.len());
        for row in &mut n.content {
            row.content.truncate(cols);
            while row.content.len() < cols {
                row.content.push(Node::new("table_cell"));
            }
        }
    }
    n
}

/// The marker at a list item's start and its byte length.
pub fn marker_at(t: &str, at: usize) -> (String, usize) {
    let s = &t[at..];
    let digits = s.bytes().take_while(u8::is_ascii_digit).count();
    let n = if digits > 0 && matches!(s.as_bytes().get(digits), Some(b'.' | b')')) { digits + 1 } else { 1.min(s.len()) };
    (s[..n].to_string(), n)
}

fn col_of(t: &str, at: usize) -> usize {
    let ls = line_start(t, at);
    t[ls..at].chars().fold(0, |c, ch| if ch == '\t' { c + 4 - c % 4 } else { c + 1 })
}

fn item_hints(t: &str, p: &mut Pb) {
    let (marker, len) = marker_at(t, p.start);
    debug_assert!(!marker.starts_with(' '));
    let after = p.start + len;
    let le = line_end(t, after);
    let c0 = col_of(t, after);
    let ws_end = after + t[after..le].bytes().take_while(|&c| c == b' ' || c == b'\t').count();
    let ws = col_of(t, ws_end) - c0;
    p.hint.content_col = if ws_end == le || ws > 4 { len + 1 } else { len + ws };
    p.hint.marker = Some(marker);
}

fn trimmed(t: &str, (a, b): (usize, usize)) -> (usize, usize) {
    let s = &t[a..b];
    let lead = s.len() - s.trim_start().len();
    (a + lead, (a + lead).max(b - (s.len() - s.trim_end().len())))
}

fn table_style(t: &str, p: &Pb) -> TableStyle {
    let head_end = p.kids.first().map_or(p.start, |r| r.end);
    let head = &t[line_start(t, p.start)..head_end];
    let delim_start = head_end + if t[head_end..].starts_with("\r\n") { 2 } else { 1 };
    let line = t.get(delim_start..line_end(t, delim_start.min(t.len()))).unwrap_or("");
    let delim = line.trim_start_matches(['>', ' ', '\t']);
    let delim_at = delim_start + line.len() - delim.len();
    let mut delim_cells = Vec::new();
    let mut seg = 0;
    for (i, ch) in delim.char_indices().chain([(delim.len(), '|')]) {
        if ch == '|' {
            if !delim[seg..i].trim().is_empty() {
                delim_cells.push(trimmed(t, (delim_at + seg, delim_at + i)));
            }
            seg = i + 1;
        }
    }
    let inner = head.trim_start_matches(['>', ' ', '\t']);
    let pipes = inner.starts_with('|');
    let padded = if pipes { inner[1..].starts_with(' ') } else { inner.contains(" |") };
    // the width of a column: its widest cell content
    let mut widths: Vec<usize> = Vec::new();
    for row in &p.kids {
        for (i, c) in row.kids.iter().enumerate() {
            let w = unicode_width::UnicodeWidthStr::width(t[c.raw.0..c.raw.1.max(c.raw.0)].trim());
            if widths.len() <= i {
                widths.push(0);
            }
            widths[i] = widths[i].max(w);
        }
    }
    let pipe_cols = |line: &str| line.char_indices().filter(|(_, c)| *c == '|').map(|(i, _)| line[..i].chars().count()).collect::<Vec<_>>();
    let rows: Vec<&str> = p.kids.iter().map(|r| t[line_start(t, r.start)..r.end].trim_start_matches(['>', ' ', '\t'])).collect();
    let first = pipe_cols(delim);
    let aligned = rows.len() > 1 && rows.iter().all(|r| pipe_cols(r) == first);
    // in an aligned table with outer pipes a column is as wide as the space between its pipes
    let mut widths = widths;
    if aligned && pipes && first.len() == widths.len() + 1 {
        widths = first.windows(2).map(|w| (w[1] - w[0] - 1).saturating_sub(if padded { 2 } else { 0 })).collect();
    }
    TableStyle { pipes, padded, aligned, widths, delim_row: delim.to_string(), delim_at, delim_cells }
}
