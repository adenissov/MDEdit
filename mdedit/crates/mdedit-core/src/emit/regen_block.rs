//! Tier B: block regeneration (§4.5). A changed, moved or new block is written
//! from the model; style comes from its own source (the entry's hints), else from
//! the document's profile (B10). Inline text is first written without escapes and
//! kept when it reads back as the same content; otherwise it is escaped.

use super::escape::Esc;
use super::regen_inline::{InlCx, inlines};
use super::walker::{Ctx, Em, Ent, Prev, list_char, switch_char};
use crate::guard;
use crate::model::Node;
use unicode_width::UnicodeWidthStr;

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Para,
    Cell,
}

impl<'a> Em<'a> {
    fn node_of(&mut self, n: &'a Node) -> &'a Node {
        self.resolve(n).0
    }

    /// Writes block `n` from the model. `switch`: switch the list marker (B11);
    /// `fence`: write indented code fenced (B2 repair).
    pub fn block(&mut self, n: &'a Node, ctx: &Ctx, switch: bool, fence: bool) {
        let n = self.node_of(n);
        match n.ty.as_str() {
            "paragraph" => {
                let s = self.inline_text(n, Kind::Para, |s| s.to_string());
                self.out.para_lines(&s, &ctx.prefix);
            }
            "heading" => self.heading(n, ctx),
            "code_block" | "math_block" | "diagram" => self.fenced(n, ctx, fence),
            "html_block" | "link_defs" | "raw_block" | "front_matter" => self.source(n, ctx),
            "horizontal_rule" => {
                let raw = self.hint_of(n).and_then(|(g, x)| g.entries[x].hint.raw.clone()).unwrap_or_else(|| self.style.hr.clone());
                self.out.gen_(&raw);
            }
            "blockquote" | "alert" | "footnote_def" => self.container(n, ctx),
            "bullet_list" | "ordered_list" => self.list(n, ctx, switch),
            "table" => self.table(n, ctx),
            _ => {}
        }
    }

    /// Inline content at the lowest escaping level that reads back (§4.5, MD-5).
    fn inline_text(&mut self, n: &Node, kind: Kind, wrap: impl Fn(&str) -> String) -> String {
        let from = if self.force.contains(&self.top) { self.level } else { 0 };
        for level in from..=2 {
            let cx = InlCx { defs: &self.defs, style: &self.style, esc: Esc { level: level.max(1), table: kind == Kind::Cell, ..Default::default() }, raw: level == 0 };
            let s = inlines(&n.content, &cx);
            let md = match kind {
                Kind::Cell => format!("| x |\n| - |\n| {} |", cell_pad(&s)),
                Kind::Para => wrap(&s),
            };
            if level == 2 || guard::reads_back(&md, &self.defs_md, n, kind == Kind::Cell) {
                return s;
            }
        }
        unreachable!()
    }

    fn heading(&mut self, n: &'a Node, ctx: &Ctx) {
        let level = n.int_attr("level").unwrap_or(1).clamp(1, 6) as usize;
        let h = self.hint_of(n).map(|(g, x)| g.entries[x].hint.clone());
        let breaks = n.content.iter().any(|c| c.ty == "softbreak" || c.ty == "hard_break");
        let setext = level <= 2 && (breaks || h.as_ref().map_or(self.style.setext, |h| h.underline.is_some()));
        if setext {
            let s = self.inline_text(n, Kind::Para, |s| format!("{s}\n{}", if level == 1 { "===" } else { "---" }));
            let last = s.rsplit('\n').next().unwrap_or("");
            let width = UnicodeWidthStr::width(last).max(3);
            let ch = if level == 1 { '=' } else { '-' };
            let under = h.and_then(|h| h.underline).filter(|u| u.trim_start().starts_with(ch)).unwrap_or_else(|| ch.to_string().repeat(width));
            self.out.lines(&format!("{s}\n{under}"), &ctx.prefix);
            return;
        }
        let mut node = n.clone();
        if breaks {
            // B6 (a): no ATX heading holds a line break; the closest text is a space
            for c in &mut node.content {
                if c.ty == "softbreak" || c.ty == "hard_break" {
                    *c = Node::text(" ", c.marks.clone());
                }
            }
            node.content = crate::parse::inline::merge(node.content);
            self.warnings.push(format!("a heading of level {level} cannot hold a line break"));
            self.warned.insert(self.top);
        }
        let hashes = "#".repeat(level);
        let closing = match &h {
            Some(h) => h.closing.clone(),
            None => self.style.closing.then(|| hashes.clone()),
        };
        let atx = |s: &str| {
            let mut t = s.to_string();
            // a trailing run of '#' would be read as a closing sequence
            let run = t.len() - t.trim_end_matches('#').len();
            if run > 0 && (run == t.len() || t[..t.len() - run].ends_with([' ', '\t'])) && !t[..t.len() - run].ends_with('\\') {
                t.insert(t.len() - run, '\\');
            }
            let close = closing.as_ref().map(|c| format!(" {c}")).unwrap_or_default();
            if t.is_empty() { format!("{hashes}{close}") } else { format!("{hashes} {t}{close}") }
        };
        let s = self.inline_text(&node, Kind::Para, atx);
        self.out.gen_(&atx(&s));
    }

    fn fenced(&mut self, n: &'a Node, ctx: &Ctx, force_fence: bool) {
        let h = self.hint_of(n).map(|(g, x)| g.entries[x].hint.clone()).unwrap_or_default();
        let src = n.source();
        let lines: Vec<&str> = src.split('\n').collect();
        let info = match n.ty.as_str() {
            "math_block" => "math".to_string(),
            "diagram" => "mermaid".to_string(),
            _ => n.str_attr("info").to_string(),
        };
        let blank = |l: &&str| l.trim().is_empty();
        if n.ty == "code_block" && h.fence.is_none() && self.hint_of(n).is_some() && info.is_empty() && !force_fence && !src.is_empty() && !lines.first().is_some_and(blank) && !lines.last().is_some_and(blank) {
            let body: Vec<String> = lines.iter().map(|l| if l.is_empty() { String::new() } else { format!("    {l}") }).collect();
            self.out.lines(&body.join("\n"), &ctx.prefix);
            return;
        }
        if n.ty == "math_block" && n.str_attr("form") != "fence" {
            if lines.iter().any(|l| l.trim() == "$$") {
                self.warn("a $$ line cannot be held by a $$ math block");
            }
            let open = h.open_line.clone().unwrap_or_else(|| "$$".into());
            let close = h.close_line.clone().unwrap_or_else(|| "$$".into());
            self.out.lines(&format!("{open}\n{src}\n{close}"), &ctx.prefix);
            return;
        }
        let mut fence = h.fence.clone().unwrap_or_else(|| self.style.fence.clone());
        let mut ch = fence.chars().next().unwrap_or('`');
        if ch == '`' && info.contains('`') {
            ch = '~';
            fence = "~~~".into();
        }
        let longest = lines.iter().map(|l| l.trim_start_matches(' ').chars().take_while(|&c| c == ch).count()).max().unwrap_or(0);
        let len = fence.chars().count().max(3).max(longest + 1);
        let grown = len != fence.chars().count();
        let fence: String = std::iter::repeat_n(ch, len).collect();
        let old_info = self.hint_of(n).map(|(g, x)| g.node(x).str_attr("info").to_string());
        let same_info = n.ty != "code_block" || old_info.as_deref() == Some(info.as_str());
        let open = match &h.open_line {
            Some(o) if !grown && same_info && h.fence.is_some() => o.clone(),
            _ => format!("{fence}{info}"),
        };
        let close = match &h.close_line {
            Some(c) if !grown => c.clone(),
            _ => fence.clone(),
        };
        if h.fence.is_some() && h.close_line.is_none() && !grown {
            // a fence left open in the source stays open; a block written after it closes it
            self.out.lines(&format!("{open}\n{src}"), &ctx.prefix);
            self.unclosed = Some(fence);
            return;
        }
        let body = if src.is_empty() && n.ty == "code_block" { format!("{open}\n{close}") } else { format!("{open}\n{src}\n{close}") };
        self.out.lines(&body, &ctx.prefix);
    }

    fn source(&mut self, n: &'a Node, ctx: &Ctx) {
        let src = n.source();
        match n.ty.as_str() {
            "front_matter" => {
                if src.split('\n').any(|l| l == "---" || l == "...") {
                    self.warn("front matter cannot hold a --- or ... line");
                }
                let close = self.hint_of(n).and_then(|(g, x)| g.entries[x].hint.raw.clone()).unwrap_or_else(|| "---".into());
                let body = if src.is_empty() { format!("---\n{close}") } else { format!("---\n{src}\n{close}") };
                self.out.gen_(&body);
            }
            "html_block" => {
                // B18: source that does not read back as one HTML block (a blank line in it,
                // text that is not HTML) is written as it stands, with a warning
                let g = crate::parse::parse(src.clone().into(), 0);
                if !matches!(g.doc.content.as_slice(), [b] if b.ty == "html_block") {
                    self.warn("an HTML block cannot hold this source");
                    self.unclosed = open_fence(&src);
                }
                self.out.lines(&src, &ctx.prefix);
            }
            "link_defs" => {
                let g = crate::parse::parse(src.clone().into(), 0);
                if g.doc.content.iter().any(|k| k.ty != "link_defs") && !src.trim().is_empty() {
                    self.warn("text in a link definition block that is not a definition");
                    self.unclosed = open_fence(&src);
                }
                self.out.lines(&src, &ctx.prefix);
            }
            _ => self.out.lines(&src, &ctx.prefix),
        }
    }

    fn warn(&mut self, w: &str) {
        self.warnings.push(w.to_string());
        self.warned.insert(self.top);
    }

    /// Children of a regenerated container, each by Tier B.
    fn kids(&mut self, kids: &'a [Node], ctx: &Ctx, gap: &dyn Fn(&Node, &Node) -> String) {
        let mut prev: Option<Prev<'a>> = None;
        for (i, k) in kids.iter().enumerate() {
            let k = self.node_of(k);
            if let Some(p) = &prev {
                self.out.gen_(&gap(p.node, k));
                self.out.gen_(&ctx.prefix);
            }
            let switch = prev.as_ref().is_some_and(|p| p.node.ty == k.ty && k.is_list() && p.list_char == Some(list_char(k, self.hint_of(k)).unwrap_or(self.default_list_char(k))));
            let fence = prev.as_ref().is_some_and(|p| self.absorbs_code(p.node));
            self.block(k, ctx, switch, fence);
            let c = list_char(k, self.hint_of(k)).unwrap_or(self.default_list_char(k));
            prev = Some(Prev { node: k, entry: None, list_char: k.is_list().then_some(if switch { switch_char(c) } else { c }), unclosed: None });
            let _ = i;
        }
    }

    fn container(&mut self, n: &'a Node, ctx: &Ctx) {
        let mut c = ctx.clone();
        c.prefix.push_str(if n.ty == "footnote_def" { "    " } else { "> " });
        match n.ty.as_str() {
            "alert" => {
                let kind = n.str_attr("kind");
                let tag = self
                    .hint_of(n)
                    .filter(|(g, x)| g.node(*x).str_attr("kind") == kind)
                    .and_then(|(g, x)| g.entries[x].hint.alert_tag.map(|(a, b)| g.text[a..b].to_string()))
                    .unwrap_or_else(|| format!("[!{}]", kind.to_ascii_uppercase()));
                self.out.gen_(&format!("> {tag}\n{}", c.prefix));
            }
            "footnote_def" => self.out.gen_(&format!("[^{}]: ", n.str_attr("label"))),
            _ => self.out.gen_("> "),
        }
        let blank = c.prefix.trim_end().to_string();
        self.kids(&n.content, &c, &|_, _| format!("\n{blank}\n"));
    }

    pub fn list_cx(&self, n: &Node, switch: bool) -> ListCx {
        let le = self.hint_of(n);
        let ch = list_char(n, le).unwrap_or(self.default_list_char(n));
        ListCx {
            ordered: n.ty == "ordered_list",
            ch: if switch { switch_char(ch) } else { ch },
            ones: le.map_or(self.style.ones, |(g, x)| g.entries[x].hint.ones),
            tight: n.bool_attr("tight").unwrap_or(true),
            start: n.int_attr("start").unwrap_or(1),
            number: None,
            col_prev: None,
        }
    }

    /// The marker of the next item: its own when it is in place (B3: never
    /// renumbered), else numbered from the item before it (B10).
    pub fn marker(&self, home: Option<Ent<'a>>, lc: &mut ListCx) -> (String, usize) {
        let (m, col) = match home.and_then(|(g, x)| g.entries[x].hint.marker.clone().map(|m| (m, g.entries[x].hint.content_col))) {
            Some((m, col)) => {
                if lc.ordered {
                    lc.number = m[..m.len() - 1].parse().ok().or(lc.number);
                }
                (format!("{}{}", &m[..m.len() - 1], lc.ch), col)
            }
            None => {
                let n = match lc.number {
                    None => lc.start,
                    Some(p) if lc.ones => p,
                    Some(p) => p + 1,
                };
                lc.number = Some(n);
                let m = if lc.ordered { format!("{n}{}", lc.ch) } else { lc.ch.to_string() };
                let col = match lc.col_prev {
                    Some((len, col)) if len == m.len() => col,
                    _ => m.len() + self.style.marker_gap,
                };
                (m, col)
            }
        };
        lc.col_prev = Some((m.len(), col));
        (m, col)
    }

    /// One list item: marker, task box and content (the separator is the caller's).
    pub fn item(&mut self, item: &'a Node, home: Option<Ent<'a>>, ctx: &Ctx, lc: &mut ListCx) {
        let item = self.node_of(item);
        let (marker, col) = self.marker(home, lc);
        let mut c = ctx.clone();
        c.prefix.push_str(&" ".repeat(col));
        c.tight = lc.tight;
        let empty = item.content.len() == 1 && item.content[0].ty == "paragraph" && item.content[0].content.is_empty() && item.bool_attr("checked").is_none();
        if empty {
            self.out.gen_(&marker);
            return;
        }
        self.out.gen_(&format!("{marker}{}", " ".repeat(col.saturating_sub(marker.len()).max(1))));
        if let Some(chk) = item.bool_attr("checked") {
            self.out.gen_(if chk { "[x] " } else { "[ ] " });
        }
        let tight = lc.tight;
        let arena = self.arena;
        self.kids(&item.content, &c, &|p, k| if tight && !crate::guard::needs_blank(&p.ty, &k.ty) && !indented_code(arena, k) { "\n".into() } else { format!("\n{}\n", c.prefix.trim_end()) });
    }

    fn list(&mut self, n: &'a Node, ctx: &Ctx, switch: bool) {
        let le = self.hint_of(n);
        let mut lc = self.list_cx(n, switch);
        let blank = ctx.prefix.trim_end().to_string();
        for (i, item) in n.content.iter().enumerate() {
            let (item, _, ie) = self.resolve(item);
            let home: Option<Ent> = ie.filter(|(g, x)| le.is_some_and(|(lg, lx)| lg.id == g.id && g.entries[*x].parent == Some(lx)));
            if i > 0 {
                self.out.gen_(&if lc.tight { "\n".to_string() } else { format!("\n{blank}\n") });
                self.out.gen_(&ctx.prefix);
            }
            self.item(item, home, ctx, &mut lc);
        }
    }

    /// The cell texts of a row written from the model.
    pub fn cells(&mut self, row: &Node, cols: usize) -> Vec<String> {
        row.content.iter().take(cols).map(|c| cell_pad(&self.inline_text(c, Kind::Cell, |s| s.to_string()))).collect()
    }

    /// The style a table's rows are written in (B10: per table; default outer
    /// pipes, one space, aligned). `rows` gives the widths of a new or reshaped table.
    pub fn table_fmt(&self, n: &Node, rows: &[Vec<String>]) -> TableFmt {
        let te = self.hint_of(n);
        let aligns: Vec<String> = n.attrs.get("aligns").and_then(|a| a.as_array()).map(|a| a.iter().map(|v| v.as_str().unwrap_or("").to_string()).collect()).unwrap_or_default();
        let cols = aligns.len().max(1);
        let st = te.and_then(|(g, x)| g.entries[x].hint.table.clone());
        let same_shape = te.is_some_and(|(g, x)| g.node(x).attrs.get("aligns") == n.attrs.get("aligns"));
        let (pipes, padded, aligned) = st.as_ref().map_or((true, true, true), |s| (s.pipes || cols == 1, s.padded, s.aligned));
        let widths = (0..cols)
            .map(|c| match &st {
                Some(s) if s.widths.len() == cols => s.widths[c],
                _ => rows.iter().filter_map(|r| r.get(c)).map(|t| UnicodeWidthStr::width(t.as_str())).max().unwrap_or(0).max(3),
            })
            .collect();
        let delim = st.filter(|_| same_shape).map(|s| s.delim_row);
        TableFmt { cols, aligns, pipes, padded, aligned, widths, delim, same_shape }
    }

    fn table(&mut self, n: &'a Node, ctx: &Ctx) {
        let te = self.hint_of(n);
        let cols = n.attrs.get("aligns").and_then(|a| a.as_array()).map_or(1, |a| a.len().max(1));
        let same_shape = te.is_some_and(|(g, x)| g.node(x).attrs.get("aligns") == n.attrs.get("aligns"));
        // rows kept in place are copied; the others are written from the model
        let mut rows: Vec<Result<Vec<String>, Ent>> = Vec::new();
        for r in &n.content {
            let (row, kept, re) = self.resolve(r);
            match re.filter(|(g, x)| kept && same_shape && te.is_some_and(|(tg, tx)| tg.id == g.id && g.entries[*x].parent == Some(tx))) {
                Some(e) => rows.push(Err(e)),
                None => rows.push(Ok(self.cells(row, cols))),
            }
        }
        let written: Vec<Vec<String>> = rows.iter().filter_map(|r| r.as_ref().ok().cloned()).collect();
        let f = self.table_fmt(n, &written);
        for (i, r) in rows.iter().enumerate() {
            if i > 0 {
                self.out.gen_(&format!("\n{}", ctx.prefix));
            }
            match r {
                Ok(cells) => self.out.gen_(&f.row(cells)),
                Err((g, x)) => {
                    let e = &g.entries[*x];
                    self.out.verb(g, e.start, e.end);
                }
            }
            if i == 0 {
                self.out.gen_(&format!("\n{}{}", ctx.prefix, f.delim_row()));
            }
        }
    }
}

/// Numbering and marker state while the items of one list are written.
pub struct ListCx {
    ordered: bool,
    ch: char,
    ones: bool,
    pub tight: bool,
    start: i64,
    number: Option<i64>,
    col_prev: Option<(usize, usize)>,
}

pub struct TableFmt {
    pub cols: usize,
    aligns: Vec<String>,
    pipes: bool,
    padded: bool,
    aligned: bool,
    widths: Vec<usize>,
    delim: Option<String>,
    pub same_shape: bool,
}

impl TableFmt {
    pub fn row(&self, cells: &[String]) -> String {
        let parts: Vec<String> = (0..self.cols)
            .map(|c| {
                let t = cells.get(c).cloned().unwrap_or_default();
                let t = if self.aligned {
                    let pad = self.widths[c].saturating_sub(UnicodeWidthStr::width(t.as_str()));
                    match self.aligns[c].as_str() {
                        "right" => format!("{}{t}", " ".repeat(pad)),
                        "center" => format!("{}{t}{}", " ".repeat(pad / 2), " ".repeat(pad - pad / 2)),
                        _ => format!("{t}{}", " ".repeat(pad)),
                    }
                } else {
                    t
                };
                if self.padded { format!(" {t} ") } else { t }
            })
            .collect();
        let row = parts.join("|");
        if self.pipes { format!("|{row}|") } else { row.trim().to_string() }
    }

    pub fn delim_row(&self) -> String {
        if let Some(d) = &self.delim {
            return d.clone();
        }
        let cells: Vec<String> = (0..self.cols)
            .map(|c| {
                let w = if self.aligned { self.widths[c] } else { 3 };
                match self.aligns[c].as_str() {
                    "left" => format!(":{}", "-".repeat(w.saturating_sub(1).max(2))),
                    "right" => format!("{}:", "-".repeat(w.saturating_sub(1).max(2))),
                    "center" => format!(":{}:", "-".repeat(w.saturating_sub(2).max(1))),
                    _ => "-".repeat(w),
                }
            })
            .collect();
        fmt_delim(&cells, self.pipes, self.padded)
    }
}

/// A code block written indented (it cannot interrupt a paragraph).
pub fn indented_code(arena: &crate::arena::Arena, n: &Node) -> bool {
    n.ty == "code_block" && n.str_attr("info").is_empty() && n.sid().and_then(|s| arena.entry(s)).is_some_and(|(g, x)| g.entries[x].kind == "code_block" && g.entries[x].hint.fence.is_none())
}

fn fmt_delim(cells: &[String], pipes: bool, padded: bool) -> String {
    let parts: Vec<String> = cells.iter().map(|c| if padded { format!(" {c} ") } else { c.clone() }).collect();
    let row = parts.join("|");
    if pipes { format!("|{row}|") } else { row.trim().to_string() }
}

/// B13: a cell ending in a backslash keeps a space before the next pipe.
fn cell_pad(s: &str) -> String {
    if s.ends_with('\\') { format!("{s} ") } else { s.to_string() }
}

/// The fence a source leaves open at its end, so that the next block can close it
/// (B2: a neighbour keeps its meaning).
fn open_fence(src: &str) -> Option<String> {
    let mut open: Option<(char, usize)> = None;
    for l in src.split('\n') {
        let t = l.trim_start_matches(' ');
        let Some(c) = t.chars().next().filter(|c| matches!(c, '`' | '~')) else { continue };
        if l.len() - t.len() > 3 {
            continue;
        }
        let n = t.chars().take_while(|&x| x == c).count();
        match open {
            None if n >= 3 && !(c == '`' && t[n..].contains('`')) => open = Some((c, n)),
            Some((oc, on)) if oc == c && n >= on && t[n..].trim().is_empty() => open = None,
            _ => {}
        }
    }
    open.map(|(c, n)| std::iter::repeat_n(c, n).collect())
}
