//! The emission walk (§4.4 step 2 and 2b).
//!
//! A block is *home* when it has an entry in the base generation, sits under its original parent
//! (which is home too), is the first use of its sid, and is not escalated. Home blocks reuse their
//! bytes: untouched ones verbatim, changed ones through Tier A. Everything else is written by
//! Tier R (pristine leaves under new prefixes) or Tier B. Leads between two blocks that were
//! neighbours in the source are verbatim; other separators are canonical.

use crate::arena::{Frame, Generation, SliceArena, SliceEntry, StyleProfile};
use crate::emit::escape::{self, settle, settle_or_defend, Check};
use crate::emit::regen_block::{self, LeafStyle};
use crate::emit::sep::{canonical_gap, has_blank_line, restore_line_endings};
use crate::emit::splice::{self, OutLine};
use crate::emit::table::{self, TableStyle};
use crate::emit::{frame, reprefix, ChainEl, Ctx, EmitOut, Out};
use crate::guard::escalate::Plan;
use crate::guard::normalize::{effective_tight, Current};
use crate::model::doc::{is_block_container, is_list, is_source_block, DocNode};
use crate::parse::tree::PBlock;
use crate::parse::{self, frontmatter};
use crate::text::eol::{eol_len_at, line_start};
use crate::{Delta, DeltaNode, EmitOptions, FidelityWarning, Sid};
use serde_json::Value;
use std::collections::HashSet;
use std::sync::Arc;

pub fn emit(arena: &SliceArena, delta: &Delta, expected: &DocNode, cur: &Current, opts: &EmitOptions, plan: &Plan) -> EmitOut {
    let root = match delta {
        Delta::Keep { sid } => match arena.entry(*sid) {
            Some((g, _)) => return EmitOut { text: g.text.to_string(), warnings: Vec::new() },
            None => return EmitOut { text: String::new(), warnings: Vec::new() },
        },
        Delta::Node(n) => n,
    };
    let base = root.sid().and_then(|s| arena.get(s.generation()).cloned());
    let profile = base.as_ref().map(|g| g.style.clone()).unwrap_or_default();
    let out = base.as_ref().map_or_else(Out::default, |g| Out::over(&g.text));
    let mut w = Walker { arena, base: base.clone(), expected, cur, plan, profile, out, warnings: Vec::new(), claimed: HashSet::new(), lists: Vec::new(), next_list: None, pristine_item: false };
    let ctx = Ctx::default();
    // The document's leading blank lines stay when its first block is still the first.
    if let (Some(g), Some(first)) = (&base, root.content.iter().find(|k| !w.is_blank(k))) {
        if let Some(e) = w.home_entry(first, Some(0), ctx.level).map(|i| &g.entries[i]).filter(|e| e.is_first) {
            w.out.verbatim(&g.text[e.lead()]);
        }
    }
    let last = w.children(Some(0), false, &root.content, &ctx, &mut Vec::new());
    w.tail(last.as_ref(), opts);
    let mut text = restore_line_endings(&w.out, base.as_ref().map_or("", |g| &g.text), opts.dominant);
    // B2/B14 repair: a thematic break must not become the start of front matter.
    let has_front_matter = expected.content.first().is_some_and(|n| n.ty == "front_matter");
    if !has_front_matter && text.starts_with("---") && frontmatter::detect(&text).is_some() {
        text.replace_range(0..3, if w.profile.rule == "***" { "___" } else { "***" });
    }
    EmitOut { text, warnings: w.warnings }
}

struct Walker<'a> {
    arena: &'a SliceArena,
    /// The generation the document's root belongs to: only its blocks can be home.
    base: Option<Arc<Generation>>,
    expected: &'a DocNode,
    cur: &'a Current,
    plan: &'a Plan,
    profile: StyleProfile,
    out: Out,
    warnings: Vec<FidelityWarning>,
    /// Sids already used by a home block (§3.4: a sid is a hint; only its first use is in place).
    claimed: HashSet<Sid>,
    lists: Vec<ListCtx>,
    /// (ordered, marker) of the list that follows the block being written, when it is in place.
    next_list: Option<(bool, char)>,
    /// The list item being written is pristine (a `$keep`), though not in place.
    pristine_item: bool,
}

/// The list whose items are being written.
struct ListCtx {
    ordered: bool,
    /// Bullet character or number delimiter for new items.
    marker: char,
    /// Spaces between a new item's marker and its content.
    spaces: usize,
    /// A home list whose markers are switched to keep it apart from the list before it (B11).
    switch: Option<char>,
    /// Number of the item written last.
    last: Option<u64>,
    start: u64,
    all_ones: bool,
    tight: bool,
    /// The sid of the list node (a list split by an edit keeps its sid in both parts).
    sid: Option<Sid>,
}

/// What the next sibling needs to know about the block written before it.
#[derive(Default)]
struct Prev {
    /// Entry index when the block is home.
    entry: Option<usize>,
    /// The block has the kind it had in the source.
    kind_kept: bool,
    /// A list: (ordered, marker character as written).
    list: Option<(bool, char)>,
    /// The block ends in a fenced block that was never closed: the closing line to write before
    /// anything follows it (B2).
    open_fence: Option<String>,
}

fn checked_of(attrs: &crate::Attrs) -> Option<bool> {
    attrs.get("checked").and_then(Value::as_bool)
}

impl<'a> Walker<'a> {
    fn sid_of(kid: &Delta) -> Option<Sid> {
        match kid {
            Delta::Keep { sid } => Some(*sid),
            Delta::Node(n) => n.sid(),
        }
    }

    /// An empty paragraph is not written (§6.2).
    fn is_blank(&self, kid: &Delta) -> bool {
        match kid {
            Delta::Node(n) => {
                let blank = |c: &Delta| matches!(c, Delta::Node(c) if c.ty == "softbreak" || c.ty == "hard_break" || (c.ty == "text" && c.marks.iter().all(|m| m.ty != "code") && c.text.as_deref().unwrap_or("").trim_matches([' ', '\t']).is_empty()));
                n.ty == "paragraph" && n.content.iter().all(blank)
            }
            Delta::Keep { sid } => self.arena.entry(*sid).is_some_and(|(g, e)| e.body.is_empty() && g.node(e).is_empty_paragraph()),
        }
    }

    /// Entry index of `kid` when it is home under `parent` (an entry index of the base generation).
    fn home_entry(&self, kid: &Delta, parent: Option<usize>, level: u8) -> Option<usize> {
        let (g, sid) = (self.base.as_ref()?, Self::sid_of(kid)?);
        let home = level == 0 && sid.generation() == g.id && !self.claimed.contains(&sid) && parent.is_some();
        let e = g.entries.get(sid.index()).filter(|e| home && e.parent == parent)?;
        // A changed block is home only while it is the kind of container it was.
        let same = match kid {
            Delta::Keep { .. } => true,
            Delta::Node(n) => n.ty == e.ty || !(is_block_container(&n.ty) || is_list(&n.ty) || n.ty == "table" || n.ty == "table_row"),
        };
        same.then_some(sid.index())
    }

    /// A kept block as a node whose block children are kept in turn.
    fn expand(&self, sid: Sid) -> Option<DeltaNode> {
        let (g, e) = self.arena.entry(sid)?;
        let node = g.node(e);
        let content = node.content.iter().map(|c| match c.sid() {
            Some(sid) => Delta::Keep { sid },
            None => Delta::from_doc(c),
        });
        Some(DeltaNode { ty: node.ty.clone(), attrs: node.attrs.clone(), marks: Vec::new(), text: None, content: content.collect() })
    }

    fn expected_at(&self, path: &[usize]) -> &'a DocNode {
        self.expected.at(path).expect("the delta and the expected tree have the same shape")
    }

    /// Writes sibling blocks with their separators. Returns what is known about the last one written.
    fn children(&mut self, parent: Option<usize>, tight: bool, kids: &[Delta], ctx: &Ctx, path: &mut Vec<usize>) -> Option<Prev> {
        let g = self.base.clone();
        let mut prev: Option<Prev> = None;
        for (i, kid) in kids.iter().enumerate() {
            if self.is_blank(kid) {
                continue;
            }
            path.push(i);
            let level = self.plan.level(path).max(ctx.level);
            let kid_ctx = Ctx { level, ..ctx.clone() };
            let home = self.home_entry(kid, parent, level);
            // A block without bytes of its own (the empty paragraph of an empty document) has no lead to reuse.
            let entry: Option<&SliceEntry> = home.and_then(|h| g.as_ref().map(|g| &g.entries[h])).filter(|e| !e.body.is_empty());
            if let Some(p) = &prev {
                // B2: a block written after an unclosed fence closes it first.
                if let Some(fence) = &p.open_fence {
                    self.out.generated(&format!("\n{fence}"));
                }
                let kind_kept = match kid {
                    Delta::Keep { .. } => true,
                    Delta::Node(n) => entry.is_some_and(|e| e.ty == n.ty),
                };
                let text = g.as_ref().map_or("", |g| &g.text);
                match entry {
                    // Neighbours in the source: the lead between them is verbatim, when it is safe.
                    Some(e) if p.open_fence.is_none() && e.prev.is_some() && e.prev == p.entry && (has_blank_line(&text[e.gap.clone()]) || (p.kind_kept && kind_kept)) => {
                        self.out.verbatim(&text[e.lead()]);
                    }
                    // In place but with another neighbour: only the blank-line part is rewritten.
                    Some(e) if !e.is_first => {
                        self.out.generated(&canonical_gap(ctx, tight));
                        self.out.verbatim(&text[e.line_prefix.clone()]);
                    }
                    _ => self.out.generated(&format!("{}{}", canonical_gap(ctx, tight), ctx.prefix)),
                }
            }
            let before = prev.take().unwrap_or_default();
            self.next_list = kids[i + 1..].iter().find(|k| !self.is_blank(k)).and_then(|next| {
                let e = &g.as_ref()?.entries[self.home_entry(next, parent, level)?];
                self.list_marker(g.as_ref()?, e)
            });
            prev = Some(self.block(kid, home, &kid_ctx, path, &before));
            path.pop();
        }
        prev
    }

    /// Writes one block (its first-line prefix is already written).
    fn block(&mut self, kid: &Delta, home: Option<usize>, ctx: &Ctx, path: &mut Vec<usize>, before: &Prev) -> Prev {
        // Escalated: written from the expected tree alone, nothing reused.
        if ctx.level >= 1 {
            let mut node = self.expected_at(path).clone();
            node.strip_sids();
            let Delta::Node(fresh) = Delta::from_doc(&node) else { unreachable!() };
            return self.node(&fresh, None, ctx, path, before);
        }
        // A node in place that equals its parsed node is written as a `$keep` of it would be: the
        // webview sends whole nodes for generations it has forgotten (review DC3), and a block that
        // the parser read differently on its own (a footnote definition's continuation line that
        // looks like another definition, part-1 report §6 "F-1") must not be rewritten.
        let kept = match kid {
            Delta::Node(n) => n.sid().filter(|_| home.is_some_and(|h| self.base.as_ref().is_some_and(|g| g.node(&g.entries[h]) == self.expected_at(path)))),
            Delta::Keep { sid } => Some(*sid),
        };
        match (kid, kept) {
            (Delta::Node(n), None) => self.node(n, home, ctx, path, before),
            (Delta::Keep { .. }, None) => unreachable!("a keep has its sid"),
            (_, Some(sid)) => {
                let sid = &sid;
                let Some((g, e)) = self.arena.entry(*sid).map(|(g, e)| (g.clone(), e.clone())) else { return Prev::default() };
                let node = g.node(&e);
                // B2: an indented code block that comes to stand after a list would become list content.
                let neighbours = home.is_some() && e.prev.is_some() && e.prev == before.entry;
                let after_list = before.list.is_some() && !neighbours;
                let indented = node.ty == "code_block" && node.str("fence") == "indented";
                let merges = is_list(&node.ty) && before.list.is_some() && before.list == self.list_marker(&g, &e);
                let mut switching = false;
                if let (Some(lc), "list_item", Some(_)) = (self.lists.last_mut(), node.ty.as_str(), home) {
                    lc.last = frame::item_number(&g.text, &e.frame).or(lc.last);
                    switching = lc.switch.is_some();
                }
                match home {
                    // Untouched and in place: its bytes (B1, B2), unless a neighbour repair applies.
                    Some(h) if !(indented && after_list) && !merges && !switching => {
                        self.claimed.insert(*sid);
                        self.out.verbatim(&g.text[e.body.clone()]);
                        Prev { entry: Some(h), kind_kept: true, list: self.list_marker(&g, &e), open_fence: self.open_fence(&g, &e, ctx) }
                    }
                    // Tier R: a pristine leaf under new prefixes.
                    None if matches!(node.ty.as_str(), "paragraph" | "heading" | "table") && !self.lone_image(node) => {
                        self.out.generated(&reprefix::reprefix(&g.text[e.body.clone()], ctx));
                        Prev::default()
                    }
                    _ => match self.expand(*sid) {
                        Some(n) => {
                            self.pristine_item = node.ty == "list_item";
                            self.node(&n, home, ctx, path, before)
                        }
                        None => Prev::default(),
                    },
                }
            }
        }
    }

    fn lone_image(&self, node: &DocNode) -> bool {
        matches!(&node.content[..], [n] if n.ty == "image" && n.str("form") == "html")
    }

    /// (ordered, marker character) of a list entry.
    fn list_marker(&self, g: &Generation, e: &SliceEntry) -> Option<(bool, char)> {
        let first = &g.entries[*e.children.first().filter(|_| is_list(&e.ty))?];
        Some((e.ty == "ordered_list", frame::item_marker_char(&g.text, &first.frame)?))
    }

    /// The closing line an unclosed fenced block needs before another block can follow it in the
    /// same container (the end of a container closes its fences by itself).
    fn open_fence(&self, g: &Generation, e: &SliceEntry, ctx: &Ctx) -> Option<String> {
        let Frame::Fence { open, close: None, indent } = &e.frame else { return None };
        let src = &g.text[open.clone()];
        let ch = src.chars().next()?;
        let fence: String = src.chars().take_while(|c| *c == ch).collect();
        Some(format!("{}{}{}", ctx.prefix, " ".repeat(*indent), fence))
    }

    /// Writes a block from its node. `home`: its entry when it is in place.
    fn node(&mut self, n: &DeltaNode, home: Option<usize>, ctx: &Ctx, path: &mut Vec<usize>, before: &Prev) -> Prev {
        if let (Some(h), Some(sid)) = (home, n.sid()) {
            let _ = h;
            self.claimed.insert(sid);
        }
        let g = self.base.clone();
        let entry: Option<SliceEntry> = home.and_then(|h| g.as_ref().map(|g| g.entries[h].clone()));
        let kind_kept = entry.as_ref().is_some_and(|e| e.ty == n.ty);
        let mut prev = Prev { entry: home, kind_kept, ..Default::default() };
        let ty = n.ty.as_str();
        if is_list(ty) {
            prev.list = Some(self.list(n, entry.as_ref().filter(|_| kind_kept), ctx, path, before));
        } else if is_block_container(ty) {
            self.container(n, entry.as_ref().filter(|_| kind_kept), ctx, path);
        } else if ty == "table" {
            self.table(n, entry.as_ref().filter(|_| kind_kept), ctx, path);
        } else {
            let after_list = before.list.is_some();
            let spliced = match (&g, &entry) {
                (Some(g), Some(e)) if kind_kept && is_source_block(ty) => self.splice_source(g, e, ctx, path, after_list, &mut prev.open_fence),
                (Some(g), Some(e)) if kind_kept && ty != "table_row" => self.splice_text(g, e, path),
                _ => false,
            };
            if !spliced {
                let node = self.expected_at(path).clone();
                self.leaf(&node, ctx, path, after_list);
            }
        }
        prev
    }

    // ---- containers ----------------------------------------------------

    /// A quote, alert, footnote definition or list item: its opening, then its children.
    fn container(&mut self, n: &DeltaNode, home: Option<&SliceEntry>, ctx: &Ctx, path: &mut Vec<usize>) {
        let g = self.base.clone();
        let home_index = home.and_then(|_| n.sid()).map(|s| s.index());
        // The lead of the original first child holds the container's marker.
        let opening = home.and_then(|e| e.children.first()).and_then(|c| g.as_ref().map(|g| (g.clone(), g.entries[*c].lead())));
        let (inner, tight) = match n.ty.as_str() {
            "list_item" => {
                let checked = checked_of(&n.attrs);
                // B3: an untouched item of a list that an edit split in two keeps its number.
                let pristine = std::mem::take(&mut self.pristine_item);
                let own_number = n.sid().filter(|_| pristine && home.is_none()).and_then(|sid| {
                    let (g, e) = self.arena.entry(sid)?;
                    let list_sid = self.lists.last()?.sid?;
                    (e.parent.map(|p| g.sid(p)) == Some(list_sid)).then(|| frame::item_number(&g.text, &e.frame)).flatten()
                });
                // Escalated (levels 1-3): the item is written from the expected tree, but an item that
                // was in this list keeps its number (B3; milestone 7 review F10). The first item shows
                // the list's start, which is the one number that carries meaning.
                let first = self.lists.last().is_none_or(|lc| lc.last.is_none());
                let own_number = own_number.or_else(|| {
                    if ctx.level == 0 || home.is_some() || first {
                        return None;
                    }
                    let sid = self.expected_at(path).sid()?;
                    let list_sid = self.expected_at(&path[..path.len() - 1]).sid()?;
                    let (g, e) = self.arena.entry(sid)?;
                    (e.parent.map(|p| g.sid(p)) == Some(list_sid)).then(|| frame::item_number(&g.text, &e.frame)).flatten()
                });
                let lc = self.lists.last_mut().expect("a list item is written inside its list");
                let tight = lc.tight;
                match (home, &opening) {
                    (Some(e), Some((g, lead))) => {
                        let Frame::ListItem { own_width, .. } = &e.frame else { unreachable!("list items have a list item frame") };
                        lc.last = frame::item_number(&g.text, &e.frame).or(lc.last);
                        let text = frame::patch_item(&g.text, lead.clone(), &e.frame, checked, lc.switch);
                        self.out.verbatim(&text);
                        (ctx.child(ChainEl::Item(*own_width)), tight)
                    }
                    _ => {
                        // A new item is numbered from the item before it (B10); untouched items keep theirs (B3).
                        let number = match (own_number, lc.last) {
                            (Some(own), _) => own,
                            (None, Some(last)) if lc.all_ones => last,
                            (None, Some(last)) => last + 1,
                            (None, None) => lc.start,
                        };
                        lc.last = Some(number);
                        let marker = if lc.ordered { format!("{number}{}", lc.marker) } else { lc.marker.to_string() };
                        let marker = format!("{marker}{}", " ".repeat(lc.spaces.max(1)));
                        let task = checked.map_or("", |c| if c { "[x] " } else { "[ ] " });
                        self.out.generated(&format!("{marker}{task}"));
                        (ctx.child(ChainEl::Item(marker.len())), tight)
                    }
                }
            }
            "footnote_def" => {
                match &opening {
                    Some((g, lead)) => self.out.verbatim(&g.text[lead.clone()]),
                    None => self.out.generated(&format!("[^{}]: ", n.attrs.get("label").and_then(Value::as_str).unwrap_or("1"))),
                }
                (ctx.child(ChainEl::Footnote), false)
            }
            _ => {
                let kind = n.attrs.get("kind").and_then(Value::as_str).unwrap_or("note");
                match (home, &opening) {
                    (Some(e), Some((g, lead))) if n.ty == "alert" => self.out.verbatim(&frame::patch_alert(&g.text, lead.clone(), &e.frame, kind)),
                    (Some(_), Some((g, lead))) => self.out.verbatim(&g.text[lead.clone()]),
                    _ if n.ty == "alert" => self.out.generated(&format!("> [!{}]\n{}> ", kind.to_ascii_uppercase(), ctx.prefix)),
                    _ => self.out.generated("> "),
                }
                (ctx.child(ChainEl::Quote), false)
            }
        };
        let inner = Ctx { tight, ..inner };
        self.children(home_index, tight, &n.content, &inner, path);
    }

    /// A list: decides the marker of its new items, then writes the items. Returns (ordered, marker).
    fn list(&mut self, n: &DeltaNode, home: Option<&SliceEntry>, ctx: &Ctx, path: &mut Vec<usize>, before: &Prev) -> (bool, char) {
        let g = self.base.clone();
        let ordered = n.ty == "ordered_list";
        let tight = effective_tight(self.expected_at(path));
        let hint = n.attrs.get(if ordered { "delim" } else { "marker" }).and_then(Value::as_str).and_then(|s| s.chars().next());
        let mut lc = ListCtx {
            ordered,
            marker: hint.unwrap_or(if ordered { self.profile.ordered_delim } else { self.profile.bullet }),
            spaces: if ordered { 1 } else { self.profile.marker_width.saturating_sub(1).max(1) },
            switch: None,
            last: None,
            start: n.attrs.get("start").and_then(Value::as_u64).unwrap_or(1),
            all_ones: self.profile.all_ones,
            tight,
            sid: n.sid(),
        };
        if let (Some(e), Some(g)) = (home, &g) {
            // New items take the shape of their siblings (B10): marker, spacing and numbering.
            let items: Vec<&SliceEntry> = e.children.iter().map(|c| &g.entries[*c]).collect();
            if let Some(Frame::ListItem { marker, content_offset, .. }) = items.first().map(|i| &i.frame) {
                lc.marker = g.text[marker.clone()].chars().next_back().unwrap_or(lc.marker);
                lc.spaces = content_offset.saturating_sub(marker.len()).max(1);
            }
            let numbers: Vec<Option<u64>> = items.iter().map(|i| frame::item_number(&g.text, &i.frame)).collect();
            if ordered && numbers.len() >= 2 {
                lc.all_ones = numbers.iter().all(|x| *x == numbers[0]);
            }
            self.out.verbatim(&g.text[items.first().map_or(e.body.start..e.body.start, |i| i.lead())]);
        }
        // B11: two lists of the same type directly after one another are kept apart by the marker.
        // A new list avoids the marker of the list after it too, so that list keeps its bytes.
        let taken = |m: char| before.list == Some((ordered, m)) || (home.is_none() && self.next_list == Some((ordered, m)));
        if taken(lc.marker) {
            let others: &[char] = if ordered { &['.', ')'] } else { &['-', '*', '+'] };
            lc.marker = others.iter().copied().find(|m| !taken(*m)).unwrap_or(frame::alternate_marker(lc.marker));
            lc.switch = home.map(|_| lc.marker);
        }
        let marker = lc.marker;
        self.lists.push(lc);
        let home_index = home.and_then(|_| n.sid()).map(|s| s.index());
        self.children(home_index, tight, &n.content, ctx, path);
        self.lists.pop();
        (ordered, marker)
    }

    // ---- tables --------------------------------------------------------

    fn table(&mut self, n: &DeltaNode, home: Option<&SliceEntry>, ctx: &Ctx, path: &mut Vec<usize>) {
        let g = self.base.clone();
        let expected = self.expected_at(path).clone();
        let aligns = table::aligns_of(&expected);
        let defensive = ctx.level >= 3;
        let cells = |w: &Self, row: &DocNode| -> Vec<String> { row.content.iter().map(|c| table::cell_text(c, &w.profile, w.cur, defensive)).collect() };
        // The style of the table this node came from, also when it is no longer in place.
        // Escalated to level 1 or 2, the table is written from the expected tree in its own style
        // (milestone 7 review F10); level 3, the last resort, writes the default style.
        let source = n.sid().or_else(|| expected.sid()).and_then(|s| self.arena.entry(s)).filter(|(_, e)| e.ty == "table" && ctx.level < 3);
        let style = source.map_or_else(TableStyle::default, |(_, e)| TableStyle::of(&e.frame));
        let in_place = home.zip(g.as_ref()).filter(|(e, g)| {
            let old = g.node(e);
            let header_home = n.content.first().and_then(Self::sid_of).map(|s| s.index()) == e.children.first().copied();
            header_home && old.content.first().map(|r| r.content.len()) == expected.content.first().map(|r| r.content.len())
        });
        // A changed alignment rewrites the delimiter row only, when the row can be patched.
        let delimiter_patch = in_place.and_then(|(e, g)| {
            let Frame::Table { delim_row, .. } = &e.frame else { return None };
            (table::aligns_of(g.node(e)) != aligns).then(|| table::patch_delimiter(&g.text[delim_row.clone()], &aligns))
        });
        let in_place = in_place.filter(|_| !matches!(delimiter_patch, Some(None)));
        let delimiter_patch = delimiter_patch.flatten();
        let Some((e, g)) = in_place else {
            // A changed delimiter row, a new or moved table: the table is written in its style.
            let rows: Vec<Vec<String>> = expected.content.iter().map(|r| cells(self, r)).collect();
            let lines = table::table_lines(&rows, &aligns, &style);
            self.out.generated(&lines.join(&format!("\n{}", ctx.prefix)));
            return;
        };
        let Frame::Table { delim_row, .. } = &e.frame else { unreachable!("tables have a table frame") };
        let delimiter_prefix = &g.text[line_start(&g.text, delim_row.start).max(e.body.start)..delim_row.start];
        let delimiter = &g.text[delim_row.clone()];
        let table_index = n.sid().map(|s| s.index());
        let widths = style.aligned.then(|| style.col_widths.clone());
        let mut prev: Option<Option<usize>> = None;
        for (i, kid) in n.content.iter().enumerate() {
            path.push(i);
            let row = self.home_entry(kid, table_index, ctx.level);
            let row_entry = row.map(|r| &g.entries[r]);
            match (prev, row_entry) {
                (None, Some(r)) => self.out.verbatim(&g.text[r.lead()]),
                (None, None) => {}
                // Rows that were neighbours: the lead is verbatim (after the header it holds the delimiter row).
                (Some(p), Some(r)) if p.is_some() && r.prev == p && !(i == 1 && delimiter_patch.is_some()) => self.out.verbatim(&g.text[r.lead()]),
                (Some(_), _) => {
                    if i == 1 {
                        self.out.generated("\n");
                        self.out.verbatim(delimiter_prefix);
                        match &delimiter_patch {
                            Some(patched) => self.out.generated(patched),
                            None => self.out.verbatim(delimiter),
                        }
                    }
                    self.out.generated("\n");
                    match row_entry {
                        Some(r) => self.out.verbatim(&g.text[r.line_prefix.clone()]),
                        None => self.out.generated(&ctx.prefix),
                    }
                }
            }
            match (kid, row_entry) {
                (Delta::Keep { sid }, Some(r)) => {
                    self.claimed.insert(*sid);
                    self.out.verbatim(&g.text[r.body.clone()]);
                }
                (Delta::Node(node), Some(r)) => {
                    self.claimed.extend(node.sid());
                    if !self.splice_row(g, r, path) {
                        let line = table::row_line(&cells(self, &expected.content[i]), &style, &aligns, widths.as_deref());
                        self.out.generated(&line);
                    }
                }
                _ => {
                    let line = table::row_line(&cells(self, &expected.content[i]), &style, &aligns, widths.as_deref());
                    self.out.generated(&line);
                }
            }
            prev = Some(row);
            path.pop();
        }
        if n.content.len() == 1 {
            self.out.generated("\n");
            self.out.verbatim(delimiter_prefix);
            match &delimiter_patch {
                Some(patched) => self.out.generated(patched),
                None => self.out.verbatim(delimiter),
            }
        }
    }

    // ---- leaves --------------------------------------------------------

    /// The top-level block around `e`, parsed on its own with inline maps: (region start, blocks).
    fn reparse_top(&self, g: &Generation, e: &SliceEntry) -> Option<(usize, Vec<PBlock>)> {
        let top = &g.entries[e.top];
        let region = &g.text[top.body.clone()];
        let converted = parse::convert(&format!("{region}{}", self.cur.appendix), false, true);
        (converted.blocks.first()?.body == (0..region.len())).then_some((top.body.start, converted.blocks))
    }

    fn located<'b>(blocks: &'b [PBlock], e: &SliceEntry, start: usize) -> Option<&'b PBlock> {
        let mut b = blocks.first()?;
        for i in &e.node[1..] {
            b = b.children.get(*i)?;
        }
        (b.body == (e.body.start - start..e.body.end - start) && b.node.ty == e.ty).then_some(b)
    }

    /// Tier A for a paragraph or heading in place. False when the change is not plain.
    fn splice_text(&mut self, g: &Arc<Generation>, e: &SliceEntry, path: &[usize]) -> bool {
        let expected = self.expected_at(path);
        let old = g.node(e);
        let same_frame = ["level", "style", "closing"].iter().all(|k| old.attrs.get(*k) == expected.attrs.get(*k));
        if !same_frame || self.lone_image(old) {
            return false;
        }
        let done = (|| {
            let (start, blocks) = self.reparse_top(g, e)?;
            let block = Self::located(&blocks, e, start)?;
            let hunks = splice::inline_hunks(block.map.as_ref()?, &expected.content, self.cur)?;
            if hunks.is_empty() {
                return Some(g.text[e.body.clone()].to_string());
            }
            let top = g.entries[e.top].body.clone();
            let region = &g.text[top.clone()];
            let pieces = splice::apply_hunks(region, e.body.start - start..e.body.end - start, &hunks, false);
            let rel: Vec<usize> = std::iter::once(0).chain(e.node[1..].iter().copied()).collect();
            let check = Check { before: &g.text[top.start..e.body.start], after: &g.text[e.body.end..top.end], path: &rel, cell: false };
            settle(&pieces, expected, &check, self.cur)
        })();
        match done {
            Some(text) => {
                self.out.verbatim(&text);
                true
            }
            None => false,
        }
    }

    /// Tier A for a table row in place: every cell is spliced on its own.
    fn splice_row(&mut self, g: &Arc<Generation>, e: &SliceEntry, path: &[usize]) -> bool {
        let expected = self.expected_at(path);
        let done = (|| {
            let (start, blocks) = self.reparse_top(g, e)?;
            let row = Self::located(&blocks, e, start)?;
            let whole = matches!(e.frame, Frame::TableRow { source_cells } if source_cells == expected.content.len());
            if !whole || row.cells.len() != expected.content.len() {
                return None;
            }
            let mut hunks = Vec::new();
            for ((_, map), cell) in row.cells.iter().zip(&expected.content) {
                hunks.extend(splice::inline_hunks(map.as_ref()?, &cell.content, self.cur)?);
            }
            let top = g.entries[e.top].body.clone();
            let pieces = splice::apply_hunks(&g.text[top.clone()], e.body.start - start..e.body.end - start, &hunks, true);
            let rel: Vec<usize> = std::iter::once(0).chain(e.node[1..].iter().copied()).collect();
            let check = Check { before: &g.text[top.start..e.body.start], after: &g.text[e.body.end..top.end], path: &rel, cell: false };
            settle(&pieces, expected, &check, self.cur)
        })();
        match done {
            Some(text) => {
                self.out.verbatim(&text);
                true
            }
            None => false,
        }
    }

    /// Line-wise Tier A for a source block in place (§4.5, B18). False when the block must be regenerated.
    fn splice_source(&mut self, g: &Arc<Generation>, e: &SliceEntry, ctx: &Ctx, path: &[usize], after_list: bool, open_fence: &mut Option<String>) -> bool {
        let (old, new) = (g.node(e), self.expected_at(path).clone());
        let indented = old.ty == "code_block" && old.str("fence") == "indented";
        if old.ty == "horizontal_rule" || old.str("form") != new.str("form") || (indented && (after_list || !new.str("info").is_empty())) {
            return false;
        }
        let body = &g.text[e.body.clone()];
        let (old_src, new_src) = (old.source(), new.source());
        let Some(map) = splice::source_lines(body, &e.ty, &e.frame, &old_src) else { return false };
        // Fence lines: rewritten only for a changed info string or a fence that must grow (B18).
        let mut open_line = None;
        let mut close_line = None;
        let mut fallback = format!("{}{}", ctx.prefix, if indented { "    " } else { "" });
        if let Frame::Fence { open, close, indent } = &e.frame {
            fallback = format!("{}{}", ctx.prefix, " ".repeat(*indent));
            let src = &g.text[open.clone()];
            let ch = src.chars().next().unwrap_or('`');
            let len = src.chars().take_while(|c| *c == ch).count();
            if ch != '$' {
                let fence = regen_block::fence_for(&new_src, Some(ch), Some(len), "", &self.profile);
                let info_changed = old.str("info") != new.str("info");
                if info_changed || fence.len() > len {
                    open_line = Some(format!("{fence}{}", if info_changed { new.str("info") } else { &src[len..] }));
                }
                if fence.len() > len {
                    let close_prefix = close.as_ref().map_or(fallback.clone(), |c| g.text[line_start(&g.text, c.start).max(e.body.start)..c.start].to_string());
                    close_line = Some(format!("{close_prefix}{fence}"));
                }
            }
            if close.is_none() && close_line.is_none() {
                *open_fence = self.open_fence(g, e, ctx);
            }
        }
        let mut lines: Vec<OutLine> = Vec::new();
        lines.extend((0..map.content.start).map(|i| match (&open_line, i) {
            (Some(l), 0) => OutLine::New(l.clone()),
            _ => OutLine::Kept(i),
        }));
        lines.extend(splice::splice_lines(body, &map, &old_src, &new_src, &fallback));
        let closed = map.content.end < map.lines.len();
        lines.extend((map.content.end..map.lines.len()).map(|i| match &close_line {
            Some(l) => OutLine::New(l.clone()),
            None => OutLine::Kept(i),
        }));
        if let (false, Some(l)) = (closed, &close_line) {
            lines.push(OutLine::New(l.clone()));
        }
        // Assemble: kept lines keep their bytes and endings; everything else is generated.
        let mut out = self.out.sibling();
        let mut last: Option<usize> = None;
        for (k, line) in lines.iter().enumerate() {
            if k > 0 {
                match last.map(|i| &map.lines[i]).filter(|l| l.eol.is_some() && l.next() <= body.len()) {
                    Some(l) => out.verbatim(&body[l.end..l.next()]),
                    None => out.generated("\n"),
                }
            }
            match line {
                OutLine::Kept(i) => {
                    out.verbatim(&body[map.lines[*i].start..map.lines[*i].end]);
                    last = Some(*i);
                }
                OutLine::New(text) => {
                    out.generated(text);
                    last = None;
                }
            }
        }
        // B18: does the block still hold its content?
        let top = g.entries[e.top].body.clone();
        let rel: Vec<usize> = std::iter::once(0).chain(e.node[1..].iter().copied()).collect();
        let check = Check { before: &g.text[top.start..e.body.start], after: &g.text[e.body.end..top.end], path: &rel, cell: false };
        // A fence that was never closed runs to the end of the document: nothing can follow it, so
        // it is not checked in a context (a fence-like line in the new content has closed it above).
        let stays_open = matches!(e.frame, Frame::Fence { close: None, .. }) && close_line.is_none();
        let holds = match new.ty.as_str() {
            "front_matter" => frontmatter::detect(&format!("{}\n", out.s)).is_some_and(|f| f.end == out.s.len() && f.src == new_src),
            _ => stays_open || escape::reads_back(&out.s, &new, &check, self.cur),
        };
        // A fence can hold any content: such a block is regenerated. The others are written as
        // they stand, with a warning (B18).
        let fenced = matches!(e.frame, Frame::Fence { ref open, .. } if !g.text[open.clone()].starts_with('$'));
        if !holds && (indented || fenced) {
            return false;
        }
        if !holds {
            self.warn(path, format!("the content does not fit in this {}", new.ty.replace('_', " ")));
        }
        self.out.append(out);
        true
    }

    fn warn(&mut self, path: &[usize], reason: String) {
        self.warnings.push(FidelityWarning { block_path: path.to_vec(), reason });
    }

    /// Tier B for a leaf block.
    fn leaf(&mut self, node: &DocNode, ctx: &Ctx, path: &[usize], after_list: bool) {
        let cur = self.cur;
        let profile = self.profile.clone();
        let st = LeafStyle { profile: &profile, cur, ctx };
        let (open, test_path) = ctx.test_context();
        let check = Check { before: &open, after: "", path: &test_path, cell: false };
        if node.ty == "table_row" {
            // A row outside a table cannot be written; its table regenerates it.
            return;
        }
        if !is_source_block(&node.ty) && node.ty != "horizontal_rule" {
            let mut warning = None;
            let pieces = regen_block::textblock(node, &st, &mut warning);
            let text = settle_or_defend(&pieces, node, &check, cur, ctx.level >= 3);
            self.out.generated(&text);
            if let Some(reason) = warning {
                self.warn(path, reason);
            }
            return;
        }
        let first_in_item = matches!(ctx.chain.last(), Some(ChainEl::Item(_))) && path.last() == Some(&0);
        let mut text = regen_block::source_block(node, &st, !after_list && !first_in_item);
        // Directly after a bullet, `---` or `***` would turn the whole line into the rule (`- ---`).
        if node.ty == "horizontal_rule" && first_in_item && self.lists.last().is_some_and(|l| text.starts_with(l.marker)) {
            text = "___".to_string();
        }
        // B18: content the block cannot hold is written as it stands, with a warning.
        let checked = matches!(node.ty.as_str(), "html_block" | "front_matter" | "code_block") || (node.ty == "math_block" && node.str("form") != "fence");
        let holds = |text: &str| match node.ty.as_str() {
            "front_matter" => frontmatter::detect(&format!("{text}\n")).is_some_and(|f| f.end == text.len() && f.src == node.str("src")),
            _ => escape::reads_back(text, node, &check, cur),
        };
        if checked && !holds(&text) {
            if node.ty == "code_block" {
                text = regen_block::source_block(node, &st, false);
            } else {
                self.warn(path, format!("the content does not fit in this {}", node.ty.replace('_', " ")));
            }
        }
        self.out.generated(&text);
    }

    // ---- the end of the document ----------------------------------------

    /// The tail rule (§4.4, B7, B8).
    fn tail(&mut self, last: Option<&Prev>, opts: &EmitOptions) {
        let Some(g) = self.base.clone() else { return };
        let tail = &g.text[g.tail.clone()];
        let written = last.is_some();
        // A new document ends with one line ending.
        if opts.new_document && g.text.is_empty() {
            if written {
                self.out.generated("\n");
            }
            return;
        }
        let in_place = last.and_then(|p| p.entry).is_some_and(|i| g.entries[i].is_last && g.entries[i].parent == Some(0));
        let first_eol = eol_len_at(tail, 0);
        if in_place || !written || first_eol == 0 {
            // An existing file without a final line ending stays without one.
            self.out.verbatim(tail);
        } else {
            // The last line is a new one: its ending is generated; trailing blank lines survive.
            self.out.generated("\n");
            self.out.verbatim(&tail[first_eol..]);
        }
    }
}
