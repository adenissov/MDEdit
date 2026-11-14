//! Emitter (§4.4, §4.5): delta → text, verified by the guard, with escalation.

pub mod escape;
pub mod regen_block;
pub mod regen_inline;
pub mod restore;
pub mod walker;

use crate::arena::{Arena, Defs, Generation, Style, norm_label};
use crate::guard;
use crate::model::Node;
use crate::parse;
use crate::text::{Eol, eol};
use std::collections::HashSet;
use walker::{Ctx, Em, Ent, Out, Prev};

pub struct EmitOptions {
    /// Ending of every line the emitter writes (the file's dominant one, B7).
    pub dominant: Eol,
    /// "Convert line endings": every ending of the output becomes this one.
    pub force_eol: Option<Eol>,
    /// An untitled document: it ends with a final line ending (B7).
    pub new_doc: bool,
}

pub struct Emitted {
    pub text: String,
    pub warnings: Vec<String>,
    /// 1 = accepted at level 0.
    pub passes: u8,
}

/// The delta with every `$keep` replaced by the node it stands for (§7.2 `expected_tree`).
pub fn expected_tree(arena: &Arena, n: &Node) -> Node {
    if let Some(sid) = n.keep_sid() {
        let (g, i) = arena.entry(sid).expect("$keep of an unknown sid");
        return g.node(i).clone();
    }
    let mut c = n.clone();
    c.content = n.content.iter().map(|k| expected_tree(arena, k)).collect();
    c
}

/// The link definitions in effect (from the document's `link_defs` blocks), and the
/// definitions as Markdown (footnote labels included) for block checks.
fn current_defs(doc: &Node) -> (Defs, String) {
    fn walk(n: &Node, md: &mut String) {
        match n.ty.as_str() {
            "link_defs" => md.push_str(&format!("{}\n\n", n.str_attr("src"))),
            "footnote_def" => md.push_str(&format!("[^{}]: x\n\n", n.str_attr("label"))),
            _ => {}
        }
        n.content.iter().filter(|k| !k.is_inline()).for_each(|k| walk(k, md));
    }
    let mut md = String::new();
    walk(doc, &mut md);
    let mut defs = Defs::new();
    let p = pulldown_cmark::Parser::new_ext(&md, parse::options());
    for (label, d) in p.reference_definitions().iter() {
        defs.insert(norm_label(label), (d.dest.to_string(), d.title.as_deref().unwrap_or("").to_string()));
    }
    (defs, md.trim_end().to_string())
}

/// An empty paragraph has no Markdown form (it reads as nothing), so it is left out,
/// unless it is all its parent holds (an empty document or item).
fn drop_empty(arena: &Arena, n: &Node) -> Node {
    let mut c = n.clone();
    let empty = |k: &Node| match k.keep_sid() {
        Some(sid) => arena.entry(sid).is_some_and(|(g, i)| g.node(i).ty == "paragraph" && g.node(i).content.is_empty()),
        None => k.ty == "paragraph" && k.content.is_empty(),
    };
    if !c.is_inline() && c.content.len() > 1 && c.content.iter().any(|k| !empty(k)) {
        c.content.retain(|k| !empty(k));
    }
    c.content = c.content.iter().map(|k| if k.is_inline() || k.keep_sid().is_some() { k.clone() } else { drop_empty(arena, k) }).collect();
    c
}

pub fn emit(arena: &Arena, delta: &Node, opts: &EmitOptions) -> Emitted {
    let delta = &drop_empty(arena, delta);
    let root_gen: Option<&Generation> = delta.keep_sid().or(delta.sid()).and_then(|s| arena.entry(s)).filter(|(_, i)| *i == 0).map(|(g, _)| g.as_ref());
    if let (Some(g), Some(_)) = (root_gen, delta.keep_sid()) {
        let text = g.text.to_string();
        let text = opts.force_eol.map_or(text.clone(), |e| eol::convert(&text, e));
        return Emitted { text, warnings: Vec::new(), passes: 1 };
    }
    let expected = expected_tree(arena, delta);
    let (defs, defs_md) = current_defs(&expected);
    let style = root_gen.map_or_else(Style::default, |g| g.style.clone());
    let defs_changed = root_gen.is_some_and(|g| g.defs != defs);
    let mut force: HashSet<usize> = HashSet::new();
    let mut level = 0;
    let mut best: Option<(usize, String, Vec<String>)> = None;
    for pass in 0..4u8 {
        let mut em = Em {
            arena,
            out: Out::default(),
            defs: defs.clone(),
            defs_md: defs_md.clone(),
            defs_changed,
            style: style.clone(),
            dominant: opts.dominant,
            seen: HashSet::new(),
            warnings: Vec::new(),
            force: force.clone(),
            level,
            warned: HashSet::new(),
            top: 0,
            unclosed: None,
        };
        em.root(delta, opts.new_doc);
        let mut text = restore::finish(&em.out, arena, root_gen.map(|g| g.id), opts.dominant);
        respell_rule(&mut text, &expected, &style);
        if let Some(e) = opts.force_eol {
            text = eol::convert(&text, e);
        }
        let parsed = parse::parse(text.clone().into(), 0);
        let bad: Vec<usize> = guard::diff_top(&expected, &parsed.doc).into_iter().filter(|i| !em.warned.contains(i)).collect();
        if bad.is_empty() {
            return Emitted { text, warnings: em.warnings, passes: pass + 1 };
        }
        if std::env::var_os("MDEDIT_GUARD_DEBUG").is_some() {
            let (ne, na) = (guard::Norm::of(&expected), guard::Norm::of(&parsed.doc));
            eprintln!("guard pass {pass}: blocks {bad:?} differ");
            for &i in &bad {
                let (e, a) = (ne.key(&expected.content[i]), parsed.doc.content.get(i).map_or(String::new(), |n| na.key(n)));
                let at = e.chars().zip(a.chars()).take_while(|(x, y)| x == y).count().saturating_sub(40);
                let cut = |s: &str| s.chars().skip(at).take(240).collect::<String>();
                eprintln!("  expected {:?}\n  actual   {:?}", cut(&e), cut(&a));
            }
        }
        if best.as_ref().is_none_or(|b| bad.len() < b.0) {
            best = Some((bad.len(), text, em.warnings));
        }
        // escalate: regenerate the differing top-level blocks, then their neighbours,
        // then with defensive escaping (§4.4 step 3)
        if bad.iter().all(|i| force.contains(i)) {
            let n = expected.content.len();
            let around: Vec<usize> = force.iter().flat_map(|&i| [i.saturating_sub(1), (i + 1).min(n.saturating_sub(1))]).collect();
            force.extend(around);
            level += 1;
        }
        force.extend(bad);
    }
    let (_, text, mut warnings) = best.unwrap();
    warnings.push("the saved text does not read back as the same document".into());
    Emitted { text, warnings, passes: 4 }
}

/// B14 repair: a thematic break that would start front matter is respelled.
fn respell_rule(text: &mut String, expected: &Node, style: &Style) {
    let first = expected.content.first();
    if first.is_some_and(|f| f.ty == "horizontal_rule") && parse::frontmatter::front_matter(text).is_some() {
        let r = if style.hr == "***" { "___" } else { "***" };
        text.replace_range(..3, r);
    }
}

impl<'a> Em<'a> {
    pub fn root(&mut self, delta: &'a Node, new_doc: bool) {
        let (node, _, ent) = self.resolve(delta);
        let pe = ent.filter(|(_, x)| *x == 0);
        let ctx = Ctx { prefix: String::new(), home: pe.is_some(), tight: false };
        self.out.restore = true;
        let last = self.children(node, &node.content, pe, &ctx, true);
        self.tail(pe, last.as_ref(), new_doc);
    }

    /// The end of the document (§4.4 tail rule, B7, B8).
    fn tail(&mut self, pe: Option<Ent<'a>>, last: Option<&Prev<'a>>, new_doc: bool) {
        self.out.restore = true;
        if new_doc {
            self.out.gen_("\n");
            return;
        }
        let Some((g, _)) = pe else { return };
        let end = g.entries[0].end;
        let t = &g.text[end..];
        let last_orig = g.doc.content.last().and_then(Node::sid).map(|s| crate::arena::split_sid(s).1);
        if last.is_some_and(|l| l.entry.is_some() && l.entry == last_orig.map(|i| (g.id, i))) {
            self.out.verb(g, end, g.text.len());
            return;
        }
        let eol_len = if t.starts_with("\r\n") { 2 } else if t.starts_with(['\n', '\r']) { 1 } else { 0 };
        if eol_len > 0 {
            self.out.gen_("\n");
        }
        if t[eol_len..].chars().all(char::is_whitespace) {
            self.out.verb(g, end + eol_len, g.text.len());
        }
    }
}
