//! Inline events -> inline nodes, plus (on request) the inline source map with its self-check (§4.1).

use crate::arena::maps::{InlineMap, Unit, UnitKind};
use crate::arena::style::StyleStats;
use crate::arena::Span;
use crate::guard::normalize::{leaf_key, marks_key};
use crate::model::doc::{DocNode, Mark};
use crate::parse::{autolink, html_pair};
use pulldown_cmark::{Event, LinkType, Tag};
use serde_json::Value;

/// One inline leaf or one text event, with the bytes that produce it.
struct Atom {
    node: DocNode,
    src: Span,
    /// The source slice equals the text (no entity, nothing stripped).
    verbatim: bool,
}

#[derive(Default)]
pub struct InlineOut {
    pub nodes: Vec<DocNode>,
    pub map: Option<InlineMap>,
    /// An empty link or emphasis (`[](url)`): always a guard mismatch (§4.7).
    pub empty_span: bool,
    /// Task marker of a list item (`[ ]`, `[x]`) found in front of the content.
    pub task: Option<(bool, Span)>,
    /// Source range from the first to the last inline event.
    pub span: Option<Span>,
}

/// Converts the inline events of one text block. `events` are the events between the block's start
/// and end tags.
pub fn convert(text: &str, events: &[(Event<'_>, Span)], want_map: bool, stats: &mut StyleStats) -> InlineOut {
    let mut out = InlineOut::default();
    let mut atoms: Vec<Atom> = Vec::new();
    let mut marks: Vec<Mark> = Vec::new();
    let mut open: Vec<(usize, usize)> = Vec::new(); // (mark index, atoms.len() at start) per open tag
    let pairs = html_pair::pair_tags(events);
    let mut html_close: Vec<(usize, usize)> = Vec::new(); // (closing event index, mark index)
    let mut i = 0;
    while i < events.len() {
        let (ev, r) = &events[i];
        let src = &text[r.clone()];
        let leaf = |node: DocNode, marks: &[Mark]| Atom { node: DocNode { marks: marks.to_vec(), ..node }, src: r.clone(), verbatim: false };
        match ev {
            Event::Text(t) => {
                let verbatim = src == &**t;
                atoms.push(Atom { node: DocNode::text(t.to_string(), marks.clone()), src: r.clone(), verbatim });
            }
            Event::Code(t) => {
                let ticks = src.bytes().take_while(|b| *b == b'`').count();
                let inner = r.start + ticks..r.end.saturating_sub(ticks).max(r.start + ticks);
                let padded = inner.start + 1..inner.end.saturating_sub(1).max(inner.start + 1);
                let (span, verbatim) = if &text[inner.clone()] == &**t {
                    (inner, true)
                } else if text[inner.clone()].starts_with(' ') && text.get(padded.clone()) == Some(&**t) {
                    (padded, true)
                } else {
                    (r.clone(), false)
                };
                let mut m = marks.clone();
                m.push(Mark::new("code").with("ticks", ticks));
                atoms.push(Atom { node: DocNode::text(t.to_string(), m), src: span, verbatim });
            }
            Event::Start(tag) => {
                let mark = match tag {
                    Tag::Emphasis => {
                        stats.vote("em", &src[..1]);
                        Some(Mark::new("em").with("delim", &src[..1]))
                    }
                    Tag::Strong => {
                        stats.vote("strong", &src[..1]);
                        Some(Mark::new("strong").with("delim", &src[..1]))
                    }
                    Tag::Strikethrough => Some(Mark::new("strike").with("tildes", src.bytes().take_while(|b| *b == b'~').count())),
                    Tag::Link { link_type, dest_url, title, id } => Some(link_mark(*link_type, dest_url, title, id)),
                    Tag::Image { link_type, dest_url, title, id } => {
                        let end = matching_end(events, i);
                        let alt: String = events[i + 1..end]
                            .iter()
                            .filter_map(|(e, _)| match e {
                                Event::Text(t) | Event::Code(t) => Some(t.to_string()),
                                Event::SoftBreak | Event::HardBreak => Some(" ".to_string()),
                                _ => None,
                            })
                            .collect();
                        let inline = matches!(link_type, LinkType::Inline);
                        let mut node = DocNode::new("image")
                            .with("src", dest_url.to_string())
                            .with("alt", alt)
                            .with("title", if title.is_empty() { Value::Null } else { Value::from(title.to_string()) })
                            .with("width", Value::Null)
                            .with("form", if inline { "md" } else { "ref" });
                        node = node.with("raw", if inline { Value::Null } else { Value::from(src) });
                        node = node.with("label", if inline { Value::Null } else { Value::from(id.to_string()) });
                        atoms.push(leaf(node, &marks));
                        i = end;
                        None
                    }
                    _ => None,
                };
                if let Some(m) = mark {
                    // The editor holds one mark of a type per text: nested emphasis of the same type
                    // (`*(*foo*)*`) is one emphasis; the outer one stays.
                    let before = marks.len();
                    if !marks.iter().any(|x| x.ty == m.ty) {
                        marks.push(m);
                    }
                    open.push((before, atoms.len()));
                }
            }
            Event::End(_) => {
                if let Some((mark_index, atoms_before)) = open.pop() {
                    out.empty_span |= atoms.len() == atoms_before;
                    marks.truncate(mark_index);
                }
            }
            Event::InlineHtml(_) | Event::Html(_) => {
                if let Some(close) = pairs.get(&i) {
                    let tag = html_pair::parse_tag(src).expect("paired tags parse");
                    marks.push(match (tag.name.as_str(), tag.attrs.is_empty()) {
                        ("ins" | "u", true) => Mark::new("underline").with("tag", tag.name),
                        ("sub", true) => Mark::new("sub"),
                        ("sup", true) => Mark::new("sup"),
                        _ => Mark::new("html_span").with("tag", tag.name).with("open", src),
                    });
                    html_close.push((*close, marks.len() - 1));
                } else if let Some(k) = html_close.iter().position(|c| c.0 == i) {
                    let (_, mark_index) = html_close.remove(k);
                    if mark_index < marks.len() {
                        marks.remove(mark_index);
                    }
                } else if let Some(tag) = html_pair::parse_tag(src).filter(|t| t.name == "br" && !t.closing) {
                    let _ = tag;
                    atoms.push(leaf(DocNode::new("hard_break").with("style", "html"), &marks));
                } else if let Some(img) = html_pair::image_from_tag(src) {
                    atoms.push(leaf(img, &marks));
                } else {
                    atoms.push(leaf(DocNode::new("html_inline").with("src", src), &marks));
                }
            }
            Event::SoftBreak => atoms.push(leaf(DocNode::new("softbreak"), &marks)),
            Event::HardBreak => {
                let style = if src.starts_with('\\') { "backslash" } else { "spaces" };
                stats.vote("break", style);
                atoms.push(leaf(DocNode::new("hard_break").with("style", style), &marks));
            }
            Event::InlineMath(t) | Event::DisplayMath(t) => {
                let display = matches!(ev, Event::DisplayMath(_));
                let code = !display && t.len() >= 2 && t.starts_with('`') && t.ends_with('`');
                let tex = if code { &t[1..t.len() - 1] } else { &t[..] };
                let node = DocNode::new("math_inline")
                    .with("tex", tex.replace("\r\n", "\n").replace('\r', "\n"))
                    .with("display", display)
                    .with("form", if code { "code" } else { "dollar" });
                atoms.push(leaf(node, &marks));
            }
            Event::FootnoteReference(label) => atoms.push(leaf(DocNode::new("footnote_ref").with("label", label.to_string()), &marks)),
            Event::TaskListMarker(checked) => out.task = Some((*checked, r.clone())),
            Event::Rule => {}
        }
        i += 1;
    }
    let content = || events.iter().filter(|(e, _)| !matches!(e, Event::TaskListMarker(_)));
    out.span = content().next().map(|(first, r)| {
        let escaped = matches!(first, Event::Text(_)) && r.start > 0 && text.as_bytes()[r.start - 1] == b'\\';
        r.start - escaped as usize..content().map(|(_, r)| r.end).max().unwrap_or(r.end)
    });
    apply_autolinks(text, &mut atoms);
    if want_map {
        out.map = Some(build_map(text, &atoms));
    }
    out.nodes = merge_text(atoms.into_iter().map(|a| a.node).collect());
    out
}

/// Index of the `End` event that closes the `Start` at `start`.
pub fn matching_end(events: &[(Event<'_>, Span)], start: usize) -> usize {
    let mut depth = 0;
    for (k, (e, _)) in events.iter().enumerate().skip(start) {
        match e {
            Event::Start(_) => depth += 1,
            Event::End(_) => {
                depth -= 1;
                if depth == 0 {
                    return k;
                }
            }
            _ => {}
        }
    }
    events.len() - 1
}

fn link_mark(link_type: LinkType, dest: &str, title: &str, id: &str) -> Mark {
    let (form, label) = match link_type {
        LinkType::Inline => ("inline", None),
        LinkType::Reference | LinkType::ReferenceUnknown => ("full", Some(id)),
        LinkType::Collapsed | LinkType::CollapsedUnknown => ("collapsed", Some(id)),
        LinkType::Shortcut | LinkType::ShortcutUnknown => ("shortcut", Some(id)),
        LinkType::Autolink | LinkType::Email | LinkType::WikiLink { .. } => ("autolink", None),
    };
    let href = if matches!(link_type, LinkType::Email) { format!("mailto:{dest}") } else { dest.to_string() };
    Mark::new("link")
        .with("href", href)
        .with("title", if title.is_empty() { Value::Null } else { Value::from(title) })
        .with("form", form)
        .with("label", label.map(Value::from).unwrap_or(Value::Null))
}

/// Start of the bytes that produce a text atom: a backslash escape sits one byte before the event,
/// outside the previous atom (which ends at `floor`).
fn escape_start(text: &str, atom: &Atom, floor: usize) -> usize {
    let escaped = atom.node.is_text()
        && atom.src.start > floor
        && text.as_bytes()[atom.src.start - 1] == b'\\'
        && atom.node.txt().chars().next().is_some_and(|c| c.is_ascii_punctuation());
    atom.src.start - escaped as usize
}

/// GFM extended autolinks: a pass over runs of plain text atoms that are contiguous in the source.
fn apply_autolinks(text: &str, atoms: &mut Vec<Atom>) {
    let plain = |a: &Atom| a.node.is_text() && a.verbatim && !a.node.has_mark("link") && !a.node.has_mark("code");
    let mut i = 0;
    while i < atoms.len() {
        if !plain(&atoms[i]) {
            i += 1;
            continue;
        }
        let mut j = i + 1;
        while j < atoms.len() && plain(&atoms[j]) && atoms[j].src.start == atoms[j - 1].src.end && atoms[j].node.marks == atoms[i].node.marks {
            j += 1;
        }
        let run = atoms[i].src.start..atoms[j - 1].src.end;
        let links = autolink::find(&text[run.clone()]);
        if links.is_empty() {
            i = j;
            continue;
        }
        let marks = atoms[i].node.marks.clone();
        let mut pieces = Vec::new();
        let mut pos = run.start;
        let mut piece = |span: Span, href: Option<&str>| {
            if span.is_empty() {
                return;
            }
            let mut m = marks.clone();
            if let Some(href) = href {
                m.push(Mark::new("link").with("href", href).with("title", Value::Null).with("form", "bare").with("label", Value::Null));
            }
            pieces.push(Atom { node: DocNode::text(&text[span.clone()], m), src: span, verbatim: true });
        };
        for l in &links {
            piece(pos..run.start + l.start, None);
            piece(run.start + l.start..run.start + l.end, Some(&l.href));
            pos = run.start + l.end;
        }
        piece(pos..run.end, None);
        let added = pieces.len();
        atoms.splice(i..j, pieces);
        i += added;
    }
}

fn merge_text(nodes: Vec<DocNode>) -> Vec<DocNode> {
    let mut out: Vec<DocNode> = Vec::with_capacity(nodes.len());
    for n in nodes {
        match out.last_mut() {
            Some(last) if last.is_text() && n.is_text() && last.marks == n.marks => {
                last.text.as_mut().expect("text node").push_str(n.txt());
            }
            _ => out.push(n),
        }
    }
    out.retain(|n| !(n.is_text() && n.txt().is_empty()));
    out
}

fn build_map(text: &str, atoms: &[Atom]) -> InlineMap {
    let mut map = InlineMap { exact: true, ..Default::default() };
    let mut floor = 0;
    for a in atoms {
        let marks = map.markset_id(&marks_key(&a.node.marks));
        if !a.node.is_text() {
            map.units.push(Unit { kind: UnitKind::Leaf(leaf_key(&a.node)), marks, src: a.src.clone(), grouped: false });
        } else if a.verbatim {
            map.exact &= &text[a.src.clone()] == a.node.txt();
            let first = escape_start(text, a, floor);
            for (k, (off, c)) in a.node.txt().char_indices().enumerate() {
                let start = if k == 0 { first } else { a.src.start + off };
                let src = start..a.src.start + off + c.len_utf8();
                map.units.push(Unit { kind: UnitKind::Char(c), marks, src, grouped: false });
            }
        } else {
            for c in a.node.txt().chars() {
                map.units.push(Unit { kind: UnitKind::Char(c), marks, src: a.src.clone(), grouped: true });
            }
        }
        floor = a.src.end;
    }
    map
}

/// Units of content that has no source (the new side of a Tier A diff).
pub fn units_of(nodes: &[DocNode], map: &mut InlineMap) -> Vec<Unit> {
    let mut out = Vec::new();
    for n in nodes {
        let marks = map.markset_id(&marks_key(&n.marks));
        if n.is_text() {
            out.extend(n.txt().chars().map(|c| Unit { kind: UnitKind::Char(c), marks, src: 0..0, grouped: false }));
        } else {
            out.push(Unit { kind: UnitKind::Leaf(leaf_key(n)), marks, src: 0..0, grouped: false });
        }
    }
    out
}
