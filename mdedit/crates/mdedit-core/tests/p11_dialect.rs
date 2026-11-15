//! P11, the dialect check (ARCHITECTURE §13.2): the block structure MDEdit's parser and converter
//! give every corpus document, against comrak with GitHub's options (the oracle the contract's
//! `equivalent_to` check renders with). B14 (front matter), B15 (alerts) and B16 (a lone `<img>`)
//! are applied to comrak's tree by the neutral runner's own functions, so both sides follow the
//! contract where comrak departs from it.
//!
//! Corpus: C1 (the 652 CommonMark examples), C5 (28 real documents) and the input and target
//! documents of `3-tests/suite` (read only; the holdout set is never read). C2–C4 do not exist.
//!
//! Every difference is written to `<target tmp>/p11-differences.txt`. The test fails only on a
//! difference that is not in the reviewed list `tests/p11_known.txt` (document id, fingerprint of
//! the difference, category, reason), and on a listed entry that no longer differs.

use comrak::nodes::{AstNode, ListType, NodeValue, TableAlignment};
use comrak::Arena;
use mdedit_core::DocNode;
use mdedit_test_runner::equiv;
use serde_json::Value;
use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// (id, text) of every corpus document.
fn corpus() -> Vec<(String, String)> {
    let mut docs = Vec::new();
    let c1 = root().join("corpus/c1/examples");
    let mut names: Vec<_> = std::fs::read_dir(&c1).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    names.sort();
    for n in names {
        let text = std::fs::read_to_string(c1.join(&n)).unwrap();
        docs.push((format!("c1/{}", n.trim_end_matches(".md")), text));
    }
    let c5 = root().join("corpus/c5/docs");
    let mut names: Vec<_> = std::fs::read_dir(&c5).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    names.sort();
    for n in names {
        let bytes = std::fs::read(c5.join(&n)).unwrap();
        let text = String::from_utf8(bytes).expect("C5 is UTF-8");
        docs.push((format!("c5/{}", n.trim_end_matches(".md")), text.trim_start_matches('\u{feff}').to_string()));
    }
    let suite = root().join("../3-tests/suite");
    let cases = suite.join("cases");
    let mut names: Vec<_> = std::fs::read_dir(&cases).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    names.sort();
    for n in names {
        let all: Value = serde_json::from_str(&std::fs::read_to_string(cases.join(&n)).unwrap()).unwrap();
        for case in all.as_array().unwrap() {
            let id = case["id"].as_str().unwrap();
            let input = &case["input"];
            let text = if let Some(t) = input["text"].as_str() {
                Some(t.to_string())
            } else if let Some(f) = input["file"].as_str() {
                std::fs::read(suite.join(f)).ok().and_then(|b| String::from_utf8(b).ok()).map(|t| t.trim_start_matches('\u{feff}').to_string())
            } else {
                None
            };
            if let Some(t) = text {
                docs.push((format!("suite/{id}/input"), t));
            }
            for (k, e) in case["expect"].as_array().into_iter().flatten().enumerate() {
                if let Some(m) = e["markdown"].as_str() {
                    docs.push((format!("suite/{id}/target{k}"), m.to_string()));
                }
            }
        }
    }
    // the same text twice (a case's target often equals another's input) is checked once
    let mut seen = std::collections::HashSet::new();
    docs.retain(|(_, t)| seen.insert(t.clone()));
    docs
}

// ---- the skeleton: one line per block, indented by depth -----------------------------------------

/// Source text as the skeleton shows it: line endings compare as LF (the editor model keeps
/// lines; the line-ending pass of §4.9 restores the endings).
fn esc(s: &str) -> String {
    format!("{:?}", s.replace("\r\n", "\n").replace('\r', "\n"))
}

fn first_word(info: &str) -> &str {
    info.split_whitespace().next().unwrap_or("")
}

/// Footnote definitions are compared as a set (comrak moves them to the end of the document).
struct Skel {
    main: String,
    /// The text of every text block (paragraph, heading, cell), one line each, in document order.
    texts: String,
    footnotes: BTreeMap<String, String>,
}

fn mdedit_skeleton(text: &str) -> Skel {
    let doc = mdedit_core::parse::parse_generation(0, Arc::from(text)).doc;
    let mut s = Skel { main: String::new(), texts: String::new(), footnotes: BTreeMap::new() };
    for c in &doc.content {
        md_block(c, 0, &mut s.main, &mut s.footnotes);
    }
    md_texts(&doc, &mut s.texts);
    s
}

fn md_block(n: &DocNode, depth: usize, out: &mut String, fns: &mut BTreeMap<String, String>) {
    let pad = "  ".repeat(depth);
    let line = match n.ty.as_str() {
        "front_matter" | "link_defs" => return,
        // an empty paragraph is skipped by the emitter and the guard (§6.2), unless it holds an
        // empty link or emphasis (`[](x)`), which the converter keeps as an attribute
        "paragraph" if n.content.is_empty() && !n.flag("empty_span") => return,
        "paragraph" => "p".to_string(),
        "heading" => format!("h{}", n.num("level").unwrap_or(0)),
        "blockquote" => "quote".to_string(),
        "alert" => format!("alert {}", n.str("kind")),
        "bullet_list" => format!("ul tight={}", n.flag("tight")),
        "ordered_list" => format!("ol start={} tight={}", n.num("start").unwrap_or(1), n.flag("tight")),
        "list_item" => match n.attrs.get("checked").and_then(Value::as_bool) {
            None => "li".to_string(),
            Some(c) => format!("li task checked={c}"),
        },
        "code_block" => {
            let fenced = n.str("fence") != "indented";
            format!("code fenced={fenced} info={} {}", esc(first_word(n.str("info"))), esc(&n.text_content()))
        }
        "diagram" => format!("code fenced=true info={} {}", esc(first_word(n.str("info"))), esc(n.str("src"))),
        "math_block" => format!("math {}", esc(n.str("tex").trim())),
        "html_block" => format!("html {}", esc(n.str("src").trim_start_matches(' ').trim_end_matches('\n'))),
        "horizontal_rule" => "hr".to_string(),
        "table" => {
            let aligns: Vec<&str> = n.attrs.get("aligns").and_then(Value::as_array).map(|a| a.iter().map(|v| v.as_str().unwrap_or("none")).collect()).unwrap_or_default();
            format!("table aligns={}", aligns.join(","))
        }
        "table_row" => {
            let header = n.content.first().is_some_and(|c| c.ty == "table_header");
            format!("{} cells={}", if header { "thead" } else { "tr" }, n.content.len())
        }
        "footnote_def" => {
            let mut body = String::new();
            for c in &n.content {
                md_block(c, 1, &mut body, fns);
            }
            fns.entry(n.str("label").to_lowercase()).or_insert(body);
            return;
        }
        other => format!("{other} {}", esc(n.str("src"))),
    };
    let _ = writeln!(out, "{pad}{line}");
    if matches!(n.ty.as_str(), "blockquote" | "alert" | "bullet_list" | "ordered_list" | "list_item" | "table") {
        for c in &n.content {
            md_block(c, depth + 1, out, fns);
        }
    }
}

fn comrak_skeleton(text: &str) -> Skel {
    let (_, body) = equiv::split_front_matter(text);
    let arena = Arena::new();
    let opts = equiv::comrak_options();
    let doc = comrak::parse_document(&arena, body, &opts);
    equiv::apply_b15(&arena, doc, body);
    equiv::apply_b16(&arena, doc);
    let mut s = Skel { main: String::new(), texts: String::new(), footnotes: BTreeMap::new() };
    for c in doc.children() {
        cm_block(c, 0, &mut s.main, &mut s.footnotes);
    }
    cm_texts(doc, &mut s.texts);
    s
}

fn cm_block<'a>(n: &'a AstNode<'a>, depth: usize, out: &mut String, fns: &mut BTreeMap<String, String>) {
    let pad = "  ".repeat(depth);
    let mut descend = false;
    let line = match &n.data.borrow().value {
        NodeValue::Paragraph => {
            let kids: Vec<_> = n.children().collect();
            match &kids[..] {
                [] => return,
                [k] => match &k.data.borrow().value {
                    NodeValue::Math(m) if m.display_math => format!("math {}", esc(m.literal.trim())),
                    _ => "p".to_string(),
                },
                _ => "p".to_string(),
            }
        }
        NodeValue::Heading(h) => format!("h{}", h.level),
        NodeValue::BlockQuote => {
            descend = true;
            "quote".to_string()
        }
        NodeValue::Alert(a) => {
            descend = true;
            format!("alert {}", format!("{:?}", a.alert_type).to_lowercase())
        }
        NodeValue::List(l) => {
            descend = true;
            match l.list_type {
                ListType::Bullet => format!("ul tight={}", l.tight),
                ListType::Ordered => format!("ol start={} tight={}", l.start, l.tight),
            }
        }
        NodeValue::Item(_) => {
            descend = true;
            "li".to_string()
        }
        NodeValue::TaskItem(t) => {
            descend = true;
            format!("li task checked={}", t.symbol.is_some())
        }
        NodeValue::CodeBlock(c) => {
            let literal = c.literal.replace("\r\n", "\n").replace('\r', "\n");
            let code = literal.strip_suffix('\n').unwrap_or(&literal);
            if c.fenced && first_word(&c.info) == "math" {
                format!("math {}", esc(code.trim()))
            } else {
                format!("code fenced={} info={} {}", c.fenced, esc(first_word(&c.info)), esc(code))
            }
        }
        NodeValue::HtmlBlock(h) => format!("html {}", esc(h.literal.trim_start_matches(' ').trim_end_matches('\n'))),
        NodeValue::ThematicBreak => "hr".to_string(),
        NodeValue::Table(t) => {
            descend = true;
            let a: Vec<&str> = t
                .alignments
                .iter()
                .map(|a| match a {
                    TableAlignment::None => "none",
                    TableAlignment::Left => "left",
                    TableAlignment::Center => "center",
                    TableAlignment::Right => "right",
                })
                .collect();
            format!("table aligns={}", a.join(","))
        }
        NodeValue::TableRow(header) => format!("{} cells={}", if *header { "thead" } else { "tr" }, n.children().count()),
        NodeValue::FootnoteDefinition(f) => {
            let mut body = String::new();
            for c in n.children() {
                cm_block(c, 1, &mut body, fns);
            }
            fns.entry(f.name.to_lowercase()).or_insert(body);
            return;
        }
        other => format!("other {other:?}"),
    };
    let _ = writeln!(out, "{pad}{line}");
    if descend {
        for c in n.children() {
            cm_block(c, depth + 1, out, fns);
        }
    }
}

// ---- the text of the text blocks (inline HTML left out: MDEdit pairs some tags into marks) -----

fn md_texts(n: &DocNode, out: &mut String) {
    if mdedit_core::model::doc::is_textblock(&n.ty) && !(n.ty == "paragraph" && n.content.is_empty() && !n.flag("empty_span")) {
        let is_math = n.ty == "paragraph" && matches!(&n.content[..], [m] if m.ty == "math_inline" && m.flag("display"));
        if !is_math {
            let t: String = n.content.iter().map(md_inline).collect();
            let _ = writeln!(out, "{} {}", n.ty, esc(&t));
        }
        return;
    }
    if n.ty == "footnote_def" {
        return;
    }
    n.content.iter().for_each(|c| md_texts(c, out));
}

fn md_inline(n: &DocNode) -> String {
    match n.ty.as_str() {
        "text" => n.txt().to_string(),
        "softbreak" | "hard_break" => "\n".to_string(),
        "image" if n.str("form") == "html" => String::new(),
        "image" => format!("[img {}]", n.str("src")),
        "math_inline" => format!("[math {}]", n.str("tex").trim()),
        "footnote_ref" => format!("[^{}]", n.str("label").to_lowercase()),
        _ => String::new(),
    }
}

fn cm_texts<'a>(n: &'a AstNode<'a>, out: &mut String) {
    let ty = match &n.data.borrow().value {
        NodeValue::Paragraph => Some("paragraph"),
        NodeValue::Heading(_) => Some("heading"),
        NodeValue::TableCell => Some(match n.parent().map(|r| matches!(r.data.borrow().value, NodeValue::TableRow(true))) {
            Some(true) => "table_header",
            _ => "table_cell",
        }),
        NodeValue::FootnoteDefinition(_) => return,
        _ => None,
    };
    if let Some(ty) = ty {
        let kids: Vec<_> = n.children().collect();
        let is_math = ty == "paragraph" && matches!(&kids[..], [k] if matches!(&k.data.borrow().value, NodeValue::Math(m) if m.display_math));
        if !is_math && !(ty == "paragraph" && kids.is_empty()) {
            let mut t = String::new();
            for k in kids {
                cm_inline(k, &mut t);
            }
            let _ = writeln!(out, "{ty} {}", esc(&t));
        }
        return;
    }
    n.children().for_each(|c| cm_texts(c, out));
}

fn cm_inline<'a>(n: &'a AstNode<'a>, out: &mut String) {
    match &n.data.borrow().value {
        NodeValue::Text(t) => out.push_str(t),
        NodeValue::Code(c) => out.push_str(&c.literal),
        NodeValue::SoftBreak | NodeValue::LineBreak => out.push('\n'),
        // MDEdit reads `<br>` as a hard break (§6.3); the other inline HTML is left out
        NodeValue::HtmlInline(h) => {
            let tag = h.trim_start_matches('<').trim_end_matches('>').trim_end_matches('/').trim().to_ascii_lowercase();
            if tag == "br" {
                out.push('\n');
            }
        }
        NodeValue::Image(l) => {
            let _ = write!(out, "[img {}]", l.url);
        }
        NodeValue::Math(m) => {
            let _ = write!(out, "[math {}]", m.literal.trim());
        }
        NodeValue::FootnoteReference(f) => {
            let _ = write!(out, "[^{}]", f.name.to_lowercase());
        }
        _ => n.children().for_each(|c| cm_inline(c, out)),
    }
}

// ---- differences ---------------------------------------------------------------------------------

/// FNV-1a, 32 bits: a stable fingerprint of a difference.
fn fingerprint(s: &str) -> String {
    let mut h: u32 = 0x811c_9dc5;
    for b in s.bytes() {
        h ^= b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    format!("{h:08x}")
}

/// A line diff of two skeletons (each changed run with its line numbers), plus the footnote
/// definitions that differ.
fn describe(m: &Skel, c: &Skel) -> Option<String> {
    let mut d = String::new();
    if m.main != c.main {
        let ml: Vec<&str> = m.main.lines().collect();
        let cl: Vec<&str> = c.main.lines().collect();
        for op in similar::capture_diff_slices(similar::Algorithm::Myers, &ml, &cl) {
            if let similar::DiffOp::Equal { .. } = op {
                continue;
            }
            let (o, n) = (op.old_range(), op.new_range());
            let _ = writeln!(d, "  @ mdedit block line {}, comrak block line {}", o.start + 1, n.start + 1);
            for l in &ml[o] {
                let _ = writeln!(d, "  mdedit: {l}");
            }
            for l in &cl[n] {
                let _ = writeln!(d, "  comrak: {l}");
            }
        }
    }
    if m.main == c.main && m.texts != c.texts {
        let ml: Vec<&str> = m.texts.lines().collect();
        let cl: Vec<&str> = c.texts.lines().collect();
        for op in similar::capture_diff_slices(similar::Algorithm::Myers, &ml, &cl) {
            if let similar::DiffOp::Equal { .. } = op {
                continue;
            }
            let (o, n) = (op.old_range(), op.new_range());
            let _ = writeln!(d, "  @ text block {}", o.start + 1);
            for l in &ml[o] {
                let _ = writeln!(d, "  mdedit text: {l}");
            }
            for l in &cl[n] {
                let _ = writeln!(d, "  comrak text: {l}");
            }
        }
    }
    if m.footnotes != c.footnotes {
        for (k, v) in &m.footnotes {
            if c.footnotes.get(k) != Some(v) {
                let _ = writeln!(d, "  mdedit footnote [^{k}]:\n{}", v.lines().map(|l| format!("    {l}")).collect::<Vec<_>>().join("\n"));
            }
        }
        for (k, v) in &c.footnotes {
            if m.footnotes.get(k) != Some(v) {
                let _ = writeln!(d, "  comrak footnote [^{k}]:\n{}", v.lines().map(|l| format!("    {l}")).collect::<Vec<_>>().join("\n"));
            }
        }
    }
    (!d.is_empty()).then_some(d)
}

struct Known {
    fingerprint: String,
    category: String,
    reason: String,
}

fn known(path: &Path) -> BTreeMap<String, Known> {
    let mut out = BTreeMap::new();
    for l in std::fs::read_to_string(path).unwrap().lines() {
        let l = l.trim_end();
        if l.is_empty() || l.starts_with('#') {
            continue;
        }
        let f: Vec<&str> = l.splitn(4, '\t').collect();
        assert_eq!(f.len(), 4, "p11_known.txt: id<TAB>fingerprint<TAB>category<TAB>reason: {l}");
        assert!(!f[3].trim().is_empty(), "p11_known.txt: every entry needs a reason: {l}");
        out.insert(f[0].to_string(), Known { fingerprint: f[1].to_string(), category: f[2].to_string(), reason: f[3].to_string() });
    }
    out
}

#[test]
fn p11_block_structure_matches_comrak_or_is_triaged() {
    let docs = corpus();
    let known = known(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/p11_known.txt"));
    let mut report = String::new();
    let mut untriaged = Vec::new();
    let mut differing = std::collections::BTreeSet::new();
    let mut per_category: BTreeMap<String, usize> = BTreeMap::new();
    let mut sets: BTreeMap<&str, usize> = BTreeMap::new();
    for (id, text) in &docs {
        *sets.entry(id.split('/').next().unwrap()).or_default() += 1;
        let m = mdedit_skeleton(text);
        let c = comrak_skeleton(text);
        let Some(d) = describe(&m, &c) else { continue };
        let fp = fingerprint(&d);
        differing.insert(id.clone());
        let verdict = match known.get(id) {
            Some(k) if k.fingerprint == fp => {
                *per_category.entry(k.category.clone()).or_default() += 1;
                format!("{} — {}", k.category, k.reason)
            }
            Some(k) => {
                untriaged.push(format!("{id} (listed with {}, now {fp})", k.fingerprint));
                "UNTRIAGED (the difference changed)".to_string()
            }
            None => {
                untriaged.push(format!("{id} {fp}"));
                "UNTRIAGED".to_string()
            }
        };
        let _ = writeln!(report, "== {id} [{fp}] {verdict}\n{d}");
    }
    let stale: Vec<&String> = known.keys().filter(|k| !differing.contains(*k)).collect();
    let mut head = format!("P11 dialect check: MDEdit (pulldown-cmark + converter) vs comrak 0.59.0 (GitHub options, B14-B16 as in the runner)\n");
    let _ = writeln!(head, "documents: {} ({})", docs.len(), sets.iter().map(|(k, v)| format!("{k} {v}")).collect::<Vec<_>>().join(", "));
    let _ = writeln!(head, "documents with a difference: {}", differing.len());
    for (k, v) in &per_category {
        let _ = writeln!(head, "  {k}: {v}");
    }
    let _ = writeln!(head, "untriaged: {}; stale list entries: {}\n", untriaged.len(), stale.len());
    let out = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("p11-differences.txt");
    std::fs::write(&out, format!("{head}{report}")).unwrap();
    assert!(untriaged.is_empty() && stale.is_empty(), "P11: untriaged differences {untriaged:#?}; stale entries {stale:?}; see {}", out.display());
}

/// A triage aid: `P11_SHOW=<file> cargo test -p mdedit-core --test p11_dialect show -- --nocapture`
/// prints both skeletons of one file.
#[test]
fn show() {
    let Ok(path) = std::env::var("P11_SHOW") else { return };
    let text = std::fs::read_to_string(path).unwrap();
    let (m, c) = (mdedit_skeleton(&text), comrak_skeleton(&text));
    println!("--- mdedit\n{}{:?}\n--- comrak\n{}{:?}", m.main, m.footnotes, c.main, c.footnotes);
    if std::env::var("P11_JSON").is_ok() {
        let doc = mdedit_core::parse::parse_generation(0, Arc::from(text.as_str())).doc;
        println!("{}", serde_json::to_string_pretty(&doc).unwrap());
    }
}
