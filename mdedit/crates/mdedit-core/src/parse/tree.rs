//! pulldown-cmark events -> block tree (§4.1, §6.3). Extents and entries are added by `extents.rs`.

use crate::arena::maps::{InlineMap, Unit, UnitKind};
use crate::arena::style::StyleStats;
use crate::arena::{Frame, Span};
use crate::guard::normalize::marks_key;
use crate::model::doc::DocNode;
use crate::parse::{html_pair, inline};
use crate::text::eol::{eol_len_at, line_end, line_start};
use pulldown_cmark::{CodeBlockKind, Event, Tag};
use serde_json::Value;

/// A block as converted from the events, before its extents are known.
#[derive(Default)]
pub struct PBlock {
    /// Type, attributes and (for text blocks and code) content; containers get their content from `children`.
    pub node: DocNode,
    /// The parser's range for the block.
    pub range: Span,
    pub children: Vec<PBlock>,
    pub frame: Frame,
    /// Own bytes (§4.2); set by `extents`.
    pub body: Span,
    /// Inline source map of a text block, when requested.
    pub map: Option<InlineMap>,
    /// Table rows: source range and map of each cell.
    pub cells: Vec<(Span, Option<InlineMap>)>,
    pub empty_span: bool,
    /// Lists: an item's content came with an explicit paragraph (the list is loose).
    pub(crate) explicit_paragraph: bool,
    pub(crate) task: Option<(bool, Span)>,
    /// Source range from the first to the last inline event of a text block.
    pub(crate) inline_span: Option<Span>,
}

pub const ALERT_KINDS: [&str; 5] = ["note", "tip", "important", "warning", "caution"];

/// The deepest nesting of container nodes the parser builds (whole-codebase review VA-1): a quote,
/// an alert, a footnote definition, a list and a list item count one each, so a list level counts
/// two. A container that would go deeper is kept as one opaque `raw_block` holding its source, so
/// its bytes are saved unchanged. Every recursive walk of the tree (conversion, extents, guard,
/// emit, export, `Drop`, serde) is then bounded, and the document's JSON stays far under
/// serde_json's 128-level limit on the IPC (two levels a node: 32 containers plus a table,
/// paragraph, text and marks is under 90).
pub const MAX_CONTAINER_DEPTH: usize = 32;

/// Visual column of `pos` on its line (tab stops every 4 columns).
pub fn col(text: &str, pos: usize) -> usize {
    text[line_start(text, pos)..pos].chars().fold(0, |c, ch| if ch == '\t' { c + 4 - c % 4 } else { c + 1 })
}

fn norm_eol(s: &str) -> String {
    s.replace("\r\n", "\n").replace('\r', "\n")
}

pub struct Conv<'a> {
    pub text: &'a str,
    pub events: &'a [(Event<'a>, Span)],
    pub pos: usize,
    pub want_maps: bool,
    pub stats: StyleStats,
    /// Content columns of the open containers (root = 0).
    cols: Vec<usize>,
    /// Container nodes open around the current position (`MAX_CONTAINER_DEPTH`).
    depth: usize,
}

impl<'a> Conv<'a> {
    pub fn new(text: &'a str, events: &'a [(Event<'a>, Span)], want_maps: bool) -> Conv<'a> {
        Conv { text, events, pos: 0, want_maps, stats: StyleStats::default(), cols: vec![0], depth: 0 }
    }

    fn top_level(&self) -> bool {
        self.cols.len() == 1
    }

    /// Converts blocks until the end tag of the enclosing container (or the end of the events).
    pub fn blocks(&mut self) -> Vec<PBlock> {
        let mut out = Vec::new();
        while self.pos < self.events.len() && !matches!(self.events[self.pos].0, Event::End(_)) {
            out.push(self.block());
        }
        out
    }

    fn inline(&mut self, end: usize) -> inline::InlineOut {
        let out = inline::convert(self.text, &self.events[self.pos..end], self.want_maps, &mut self.stats);
        self.pos = end;
        out
    }

    /// A text block made from the inline events up to `end`.
    fn textblock(&mut self, ty: &str, range: Span, end: usize) -> PBlock {
        let out = self.inline(end);
        let node = DocNode::new(ty).with_content(out.nodes);
        PBlock {
            // An empty link or emphasis is visible to the guard as an attribute (§4.7).
            node: if out.empty_span && !ty.starts_with("table") { node.with("empty_span", true) } else { node },
            range,
            map: out.map,
            empty_span: out.empty_span,
            task: out.task,
            inline_span: out.span,
            ..Default::default()
        }
    }

    fn block(&mut self) -> PBlock {
        let (ev, range) = (&self.events[self.pos].0, self.events[self.pos].1.clone());
        let end = inline::matching_end(self.events, self.pos);
        let src = &self.text[range.clone()];
        // A container nested deeper than the limit: its source as one opaque block (VA-1).
        let levels = match ev {
            Event::Start(Tag::BlockQuote(_) | Tag::FootnoteDefinition(_)) => 1,
            Event::Start(Tag::List(_)) => 2,
            _ => 0,
        };
        if levels > 0 && self.depth + levels > MAX_CONTAINER_DEPTH {
            self.pos = end + 1;
            return PBlock { node: DocNode::new("raw_block").with("src", norm_eol(src.trim_end())), range, ..Default::default() };
        }
        match ev {
            Event::Start(Tag::Paragraph) => {
                self.pos += 1;
                let mut b = self.textblock("paragraph", range, end);
                self.pos += 1;
                b.explicit_paragraph = true;
                let is_block_math = matches!(&b.node.content[..], [n] if n.ty == "math_inline" && n.flag("display"));
                if is_block_math {
                    b.node = DocNode::new("math_block").with("tex", b.node.content[0].str("tex").trim_matches('\n')).with("form", "dollars");
                    b.map = None;
                    let open = b.range.start..line_end(self.text, b.range.start);
                    let end = b.range.start + src.trim_end().len();
                    let close = end - self.text[line_start(self.text, end)..end].trim_start_matches([' ', '\t', '>']).len()..end;
                    if close.start > open.end && &self.text[open.clone()] == "$$" && &self.text[close.clone()] == "$$" {
                        b.frame = Frame::Fence { open, close: Some(close), indent: 0 };
                    }
                }
                b
            }
            Event::Start(Tag::Heading { level, .. }) => {
                let level = *level as u64;
                self.pos += 1;
                let mut b = self.textblock("heading", range.clone(), end);
                self.pos += 1;
                let last_line = src.trim_end().rsplit(['\n', '\r']).next().unwrap_or("").trim();
                let setext = !src.trim_start().starts_with('#') && !last_line.is_empty() && last_line.chars().all(|c| c == '=' || c == '-');
                let closing = !setext && last_line.len() > level as usize && last_line.ends_with('#') && {
                    let body = last_line.trim_end_matches('#');
                    body.ends_with([' ', '\t']) && !body.trim_end().ends_with('\\')
                };
                if level <= 2 {
                    self.stats.vote("heading", if setext { "setext" } else { "atx" });
                }
                if !setext {
                    self.stats.vote("closing", if closing { "yes" } else { "no" });
                }
                b.node = b.node.with("level", level).with("style", if setext { "setext" } else { "atx" }).with("closing", closing);
                b
            }
            Event::Start(Tag::BlockQuote(kind)) => {
                let flagged = kind.is_some();
                let gt = range.start + src.find('>').unwrap_or(0);
                let after_gt = gt + 1 + (self.text[gt + 1..].starts_with(' ')) as usize;
                self.pos += 1;
                self.cols.push(col(self.text, after_gt));
                self.depth += 1;
                let mut children = self.blocks();
                self.depth -= 1;
                self.cols.pop();
                self.pos += 1;
                let first_end = line_end(self.text, gt);
                let alert = alert_kind(&self.text[after_gt.min(first_end)..first_end]).filter(|_| flagged && self.top_level());
                let (node, frame) = match alert {
                    Some(kind) => (DocNode::new("alert").with("kind", kind), Frame::Alert { tag: after_gt + 2..first_end - 1 }),
                    None => {
                        if flagged {
                            self.restore_marker(&mut children, gt + 1..first_end);
                        }
                        (DocNode::new("blockquote"), Frame::None)
                    }
                };
                PBlock { node, range: gt..range.end, children, frame, ..Default::default() }
            }
            Event::Start(Tag::List(start)) => {
                let start = *start;
                self.pos += 1;
                let mut items = Vec::new();
                let mut numbers = Vec::new();
                while matches!(self.events[self.pos].0, Event::Start(Tag::Item)) {
                    self.depth += 1;
                    let item = self.item();
                    self.depth -= 1;
                    if let Frame::ListItem { marker, .. } = &item.frame {
                        numbers.push(self.text[marker.clone()].trim_end_matches(['.', ')']).to_string());
                    }
                    items.push(item);
                }
                self.pos += 1;
                let tight = !items.iter().any(|i| i.children.iter().any(|c| c.explicit_paragraph));
                let marker_char = src.trim_start().trim_start_matches(|c: char| c.is_ascii_digit()).chars().next().unwrap_or('-');
                let range = items.first().map_or(range.start, |i| i.range.start)..range.end;
                let node = match start {
                    Some(n) => {
                        self.stats.vote("ordered_delim", marker_char);
                        if numbers.len() >= 2 {
                            let ones = numbers.iter().all(|n| n == &numbers[0]);
                            self.stats.vote("numbering", if ones { "ones" } else { "incrementing" });
                        }
                        DocNode::new("ordered_list").with("start", n).with("tight", tight).with("delim", marker_char.to_string())
                    }
                    None => {
                        if self.top_level() {
                            self.stats.vote("bullet", marker_char);
                        }
                        DocNode::new("bullet_list").with("tight", tight).with("marker", marker_char.to_string())
                    }
                };
                PBlock { node, range, children: items, ..Default::default() }
            }
            Event::Start(Tag::CodeBlock(kind)) => {
                let fenced = match kind {
                    CodeBlockKind::Fenced(info) => Some(info.trim().to_string()),
                    CodeBlockKind::Indented => None,
                };
                let code: String = self.events[self.pos + 1..end].iter().filter_map(|(e, _)| if let Event::Text(t) = e { Some(&**t) } else { None }).collect();
                let code = norm_eol(&code);
                let code = code.strip_suffix('\n').unwrap_or(&code).to_string();
                self.pos = end + 1;
                self.code_block(range, fenced, code)
            }
            Event::Start(Tag::HtmlBlock) => {
                let html: String = self.events[self.pos + 1..end].iter().filter_map(|(e, _)| if let Event::Html(t) | Event::Text(t) = e { Some(&**t) } else { None }).collect();
                let html = norm_eol(&html);
                // The block's own indentation (up to three spaces) is not part of its source.
                let html = html.trim_start_matches(' ').trim_end_matches('\n').to_string();
                self.pos = end + 1;
                let node = match html_pair::lone_img(&html) {
                    Some(img) => DocNode::new("paragraph").with_content(vec![img]),
                    None => DocNode::new("html_block").with("src", html),
                };
                PBlock { node, range, ..Default::default() }
            }
            Event::Rule => {
                self.pos += 1;
                let raw = src.trim().to_string();
                self.stats.vote("rule", &raw);
                PBlock { node: DocNode::new("horizontal_rule").with("raw", raw), range, ..Default::default() }
            }
            Event::Start(Tag::Table(aligns)) => {
                let aligns: Vec<Value> = aligns
                    .iter()
                    .map(|a| match a {
                        pulldown_cmark::Alignment::Left => "left".into(),
                        pulldown_cmark::Alignment::Center => "center".into(),
                        pulldown_cmark::Alignment::Right => "right".into(),
                        pulldown_cmark::Alignment::None => Value::Null,
                    })
                    .collect();
                self.pos += 1;
                let mut rows = Vec::new();
                while matches!(self.events[self.pos].0, Event::Start(Tag::TableHead | Tag::TableRow)) {
                    rows.push(self.table_row());
                }
                self.pos += 1;
                PBlock { node: DocNode::new("table").with("aligns", aligns), range, children: rows, ..Default::default() }
            }
            Event::Start(Tag::FootnoteDefinition(label)) => {
                let label = label.to_string();
                self.pos += 1;
                self.cols.push(self.cols.last().copied().unwrap_or(0) + 4);
                self.depth += 1;
                let children = self.blocks();
                self.depth -= 1;
                self.cols.pop();
                self.pos += 1;
                PBlock { node: DocNode::new("footnote_def").with("label", label), range, children, ..Default::default() }
            }
            _ => {
                // Anything else at block level is kept as opaque source, so no byte can be lost.
                self.pos = if matches!(ev, Event::Start(_)) { end + 1 } else { self.pos + 1 };
                PBlock { node: DocNode::new("raw_block").with("src", norm_eol(src.trim_end())), range, ..Default::default() }
            }
        }
    }

    fn code_block(&mut self, range: Span, fenced: Option<String>, code: String) -> PBlock {
        let src = &self.text[range.clone()];
        let Some(info) = fenced else {
            let node = DocNode::new("code_block").with("info", "").with("fence", "indented").with("fenceLen", Value::Null);
            return PBlock { node: with_code(node, &code), range, ..Default::default() };
        };
        let fence_char = src.chars().next().unwrap_or('`');
        let fence_len = src.chars().take_while(|c| *c == fence_char).count();
        let open = range.start..line_end(self.text, range.start);
        let last = line_start(self.text, range.end.saturating_sub(1).max(range.start))..range.end;
        let last_text = self.text[last.clone()].trim_start_matches([' ', '\t', '>']);
        let closed = last.start > open.start && last_text.len() >= fence_len && last_text.trim_end().chars().all(|c| c == fence_char) && !last_text.is_empty();
        let close = closed.then(|| last.end - last_text.len()..last.end);
        let indent = col(self.text, range.start).saturating_sub(*self.cols.last().unwrap_or(&0));
        let frame = Frame::Fence { open, close, indent };
        let word = info.split_whitespace().next().unwrap_or("");
        let node = match word {
            "math" => DocNode::new("math_block").with("tex", code).with("form", "fence"),
            "mermaid" => DocNode::new("diagram").with("src", code).with("info", info.clone()),
            _ => {
                self.stats.vote("fence_char", fence_char);
                self.stats.vote("fence_len", fence_len);
                let node = DocNode::new("code_block").with("info", info.clone()).with("fence", fence_char.to_string().repeat(3)).with("fenceLen", fence_len);
                with_code(node, &code)
            }
        };
        PBlock { node, range, frame, ..Default::default() }
    }

    fn item(&mut self) -> PBlock {
        let range = self.events[self.pos].1.clone();
        let end = inline::matching_end(self.events, self.pos);
        self.pos += 1;
        // The parser's range may start with the item's indentation; the item starts at its marker.
        let indent = self.text[range.clone()].len() - self.text[range.clone()].trim_start_matches(char::is_whitespace).len();
        let range = range.start + indent..range.end;
        let digits = self.text[range.clone()].bytes().take_while(u8::is_ascii_digit).count();
        let marker = range.start..range.start + digits + 1;
        // Content column of the item: decided after its first child is known.
        let parent_col = *self.cols.last().unwrap_or(&0);
        let marker_col = col(self.text, range.start);
        self.cols.push(marker_col + digits + 2);
        self.depth += 1;
        let mut children: Vec<PBlock> = Vec::new();
        let mut task = None;
        while self.pos < end {
            let block_start = matches!(&self.events[self.pos].0, Event::Start(t) if is_block_tag(t)) || matches!(self.events[self.pos].0, Event::Rule);
            let child = if block_start {
                self.block()
            } else {
                // A tight item: its inline content has no paragraph tag.
                let stop = self.inline_run_end(end);
                let mut p = self.textblock("paragraph", 0..0, stop);
                match p.inline_span.clone() {
                    Some(span) => p.range = span,
                    None => {
                        task = task.or(p.task);
                        continue;
                    }
                }
                p
            };
            if children.is_empty() {
                task = task.or(child.task.clone());
                let content = task.as_ref().map_or(child.range.start, |t| t.1.start);
                let same_line = line_start(self.text, content) == line_start(self.text, range.start);
                // Indented code as first child: the content column is one space after the marker.
                let code_first = child.node.ty == "code_block" && child.node.str("fence") == "indented";
                let content_col = if same_line && !code_first { col(self.text, content) } else { marker_col + digits + 2 };
                *self.cols.last_mut().expect("item column") = content_col;
            }
            children.push(child);
        }
        let content_col = self.cols.pop().unwrap_or(0);
        self.depth -= 1;
        self.pos = end + 1;
        if digits == 0 {
            self.stats.vote("marker_width", content_col - marker_col);
        }
        let own_width = (content_col - marker_col) + marker_col.saturating_sub(parent_col).min(3);
        let checked = task.as_ref().map(|t| Value::from(t.0)).unwrap_or(Value::Null);
        let frame = Frame::ListItem { marker, task: task.map(|t| t.1), own_width, content_offset: content_col - marker_col };
        PBlock { node: DocNode::new("list_item").with("checked", checked), range, children, frame, ..Default::default() }
    }

    /// End of a run of inline events inside a tight list item.
    fn inline_run_end(&self, limit: usize) -> usize {
        let mut k = self.pos;
        while k < limit {
            match &self.events[k].0 {
                Event::Start(t) if is_block_tag(t) => break,
                Event::Rule => break,
                Event::Start(_) => k = inline::matching_end(self.events, k) + 1,
                _ => k += 1,
            }
        }
        k
    }

    fn table_row(&mut self) -> PBlock {
        let range = self.events[self.pos].1.clone();
        let header = matches!(self.events[self.pos].0, Event::Start(Tag::TableHead));
        self.pos += 1;
        let row_end = range.start + self.text[range.clone()].trim_end_matches(['\n', '\r']).len();
        let mut row = PBlock { node: DocNode::new("table_row"), range, ..Default::default() };
        let mut source_cells = 0;
        while matches!(self.events[self.pos].0, Event::Start(Tag::TableCell)) {
            let cell_range = self.events[self.pos].1.clone();
            let end = inline::matching_end(self.events, self.pos);
            self.pos += 1;
            let cell = self.textblock(if header { "table_header" } else { "table_cell" }, cell_range.clone(), end);
            self.pos += 1;
            source_cells += (cell_range.start < row_end) as usize;
            row.empty_span |= cell.empty_span;
            row.node.content.push(cell.node);
            row.cells.push((cell_range, cell.map));
        }
        self.pos += 1;
        row.frame = Frame::TableRow { source_cells };
        if row.empty_span {
            row.node = row.node.with("empty_span", true);
        }
        row
    }

    /// A quote the parser took for an alert but B15 does not (nested, or not exactly a marker line): the
    /// marker line produced no event, so its bytes become literal text at the start of the first paragraph.
    fn restore_marker(&mut self, children: &mut Vec<PBlock>, rest_of_line: Span) {
        let line = &self.text[rest_of_line.clone()];
        let start = rest_of_line.start + (line.len() - line.trim_start().len());
        let marker = start..start + line.trim().len();
        let eol = rest_of_line.end..rest_of_line.end + eol_len_at(self.text, rest_of_line.end);
        let text_node = DocNode::text(&self.text[marker.clone()], vec![]);
        let mut units: Vec<Unit> = Vec::new();
        if self.want_maps {
            let chars = self.text[marker.clone()].char_indices();
            units.extend(chars.map(|(o, c)| Unit { kind: UnitKind::Char(c), marks: 0, src: marker.start + o..marker.start + o + c.len_utf8(), grouped: false }));
        }
        match children.first_mut() {
            Some(p) if p.node.ty == "paragraph" && !eol.is_empty() => {
                p.node.content.splice(0..0, [text_node, DocNode::new("softbreak")]);
                p.range.start = marker.start;
                if let Some(map) = &mut p.map {
                    let plain = map.markset_id(&marks_key(&[]));
                    units.iter_mut().for_each(|u| u.marks = plain);
                    units.push(Unit { kind: UnitKind::Leaf("softbreak".into()), marks: plain, src: eol, grouped: false });
                    map.units.splice(0..0, units);
                }
            }
            _ => {
                let map = self.want_maps.then(|| InlineMap { units, marksets: vec![marks_key(&[])], exact: true });
                let p = PBlock { node: DocNode::new("paragraph").with_content(vec![text_node]), range: marker, map, ..Default::default() };
                children.insert(0, p);
            }
        }
    }
}

fn with_code(node: DocNode, code: &str) -> DocNode {
    if code.is_empty() { node } else { node.with_content(vec![DocNode::text(code, vec![])]) }
}

fn is_block_tag(t: &Tag<'_>) -> bool {
    matches!(
        t,
        Tag::Paragraph | Tag::Heading { .. } | Tag::BlockQuote(_) | Tag::CodeBlock(_) | Tag::HtmlBlock | Tag::List(_) | Tag::Table(_) | Tag::FootnoteDefinition(_)
    )
}

/// B15: exactly `[!TYPE]` for one of the five types, compared without regard to case.
pub fn alert_kind(line: &str) -> Option<&'static str> {
    let inner = line.strip_prefix("[!")?.strip_suffix(']')?;
    ALERT_KINDS.iter().find(|k| k.eq_ignore_ascii_case(inner)).copied()
}
