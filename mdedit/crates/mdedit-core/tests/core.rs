//! Core properties of ARCHITECTURE §13.2 that need no editor: identity (P1), tiling and no-op
//! reassembly (P2, P3), sound regeneration (P4), edit locality (P5), minimal escaping (P7), style
//! (P8), line endings and encodings (P10), and the worked examples of §4.10.

use mdedit_core::guard::compare::compare;
use mdedit_core::guard::normalize::Current;
use mdedit_core::{Delta, DocNode, EmitOptions, EncodingSpec, Eol, EolPolicy, Generation, SliceArena};
use std::path::PathBuf;
use std::sync::Arc;

struct Doc {
    arena: SliceArena,
    g: Arc<Generation>,
}

fn open(text: &str) -> Doc {
    let mut arena = SliceArena::new();
    let g = mdedit_core::parse(&mut arena, Arc::from(text));
    Doc { arena, g }
}

/// What the webview's `toDelta` does: every node equal to its parsed node is a `$keep`.
fn delta_of(g: &Generation, edited: &DocNode) -> Delta {
    let pristine = edited.sid().filter(|s| s.generation() == g.id).and_then(|s| g.entries.get(s.index())).is_some_and(|e| g.node(e) == edited);
    match (pristine, edited.sid()) {
        (true, Some(sid)) => Delta::Keep { sid },
        _ => {
            let Delta::Node(mut n) = Delta::from_doc(&DocNode { content: Vec::new(), ..edited.clone() }) else { unreachable!() };
            n.content = edited.content.iter().map(|c| delta_of(g, c)).collect();
            Delta::Node(n)
        }
    }
}

impl Doc {
    fn emit(&mut self, edited: &DocNode) -> mdedit_core::Emitted {
        let opts = EmitOptions { eol: EolPolicy::Preserve, probes: Vec::new(), dominant: self.g.eol.dominant(), new_document: false };
        let delta = delta_of(&self.g, edited);
        mdedit_core::emit(&mut self.arena, &delta, &opts)
    }
    /// The text after `edit` has changed the document tree.
    fn after(&mut self, edit: impl FnOnce(&mut DocNode)) -> String {
        let mut doc = self.g.doc.clone();
        edit(&mut doc);
        let e = self.emit(&doc);
        assert!(e.warnings.is_empty(), "unexpected fidelity warning: {:?}", e.warnings);
        e.text.to_string()
    }
}

/// Replaces `old` by `new` in the first text node that holds it.
fn retype(node: &mut DocNode, old: &str, new: &str) -> bool {
    if node.text.as_deref().is_some_and(|t| t.contains(old)) {
        node.text = node.text.as_ref().map(|t| t.replacen(old, new, 1));
        return true;
    }
    node.content.iter_mut().any(|c| retype(c, old, new))
}

fn paragraph(text: &str) -> DocNode {
    DocNode::new("paragraph").with_content(vec![DocNode::text(text, vec![])])
}

fn corpus(set: &str) -> Vec<PathBuf> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus").join(set);
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir).map(|d| d.filter_map(|e| e.ok()).map(|e| e.path()).collect()).unwrap_or_default();
    files.retain(|p| p.extension().is_some_and(|e| e == "md" || e == "txt"));
    files.sort();
    files
}

#[test]
fn p1_p3_p4_on_the_corpus() {
    let mut files = corpus("c1/examples");
    files.extend(corpus("c5/docs"));
    files.extend(corpus("c6"));
    assert!(files.len() > 700, "the corpus is missing");
    // Inputs that regeneration cannot write as the same tree (none at present).
    let inexpressible: [&str; 0] = [];
    for path in files {
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let bytes = std::fs::read(&path).unwrap();
        let decoded = mdedit_core::decode(&bytes, encoding_rs::WINDOWS_1252, None);
        if !decoded.lossy {
            assert_eq!(mdedit_core::encode(&decoded.text, &decoded.encoding).unwrap(), bytes, "P1 encode(decode): {name}");
        }
        let mut d = open(&decoded.text);
        let doc = d.g.doc.clone();
        // P3: every block a separate $keep, containers opened to the leaves.
        let e = d.emit(&doc);
        assert_eq!(&*e.text, &*decoded.text, "P1/P3: {name}");
        let mut marked = doc.clone();
        marked.attrs.insert("eol".into(), "".into()); // the root is opened, its children are kept
        assert_eq!(&*d.emit(&marked).text, &*decoded.text, "P3 root opened: {name}");
        // P4: everything regenerated reads back as the same document.
        let mut stripped = doc.clone();
        stripped.strip_sids();
        let e = d.emit(&DocNode { attrs: doc.attrs.clone(), ..stripped });
        let same = compare(&doc, &e.generation.doc, &Current::of(&doc)).is_empty() && e.warnings.is_empty();
        assert!(same || inexpressible.contains(&name.as_str()), "P4 regeneration: {name}\n{}", e.text);
    }
}

#[test]
fn p5_a_text_edit_stays_inside_its_block() {
    for path in corpus("c5/docs") {
        let text = std::fs::read_to_string(&path).unwrap();
        let mut d = open(&text);
        let targets: Vec<usize> = (0..d.g.doc.content.len()).filter(|i| d.g.doc.content[*i].ty == "paragraph").step_by(7).collect();
        for i in targets {
            let mut doc = d.g.doc.clone();
            let Some(first) = doc.content[i].content.iter_mut().find(|n| n.is_text() && n.marks.is_empty()) else { continue };
            first.text = Some(format!("{}Zq", first.txt()));
            let e = d.emit(&doc);
            let body = d.g.entries.iter().find(|e| e.node == [i]).unwrap().body.clone();
            assert_eq!(e.passes, 1, "{}: block {i} needed an escalation", path.display());
            assert_eq!(&e.text[..body.start], &text[..body.start], "{}: bytes before block {i} changed", path.display());
            assert_eq!(&e.text[e.text.len() - (text.len() - body.end)..], &text[body.end..], "{}: bytes after block {i} changed", path.display());
        }
    }
}

#[test]
fn worked_example_a_one_word() {
    let text = "# Notes\n\nThis is _very_ important: see the [style guide][sg] and\nthe [FAQ] before you \\*commit\\* anything &mdash; really.\n\n- one\n- two\n\n[sg]: https://example.com/style \"Style Guide\"\n[FAQ]: https://example.com/faq\n";
    let out = open(text).after(|doc| assert!(retype(doc, "important", "relevant")));
    assert_eq!(out, text.replace("important", "relevant"));
}

#[test]
fn worked_example_b_task_checkbox() {
    let text = "* Release checklist\n    * [x] bump version\n    * [ ] update changelog\n          (see CONTRIBUTING)\n    * [ ] tag\n\n  Notes for the release.\n+ Other\n";
    let out = open(text).after(|doc| {
        let item = &mut doc.content[0].content[0].content[1].content[1];
        assert_eq!(item.ty, "list_item");
        item.attrs.insert("checked".into(), true.into());
    });
    assert_eq!(out, text.replace("* [ ] update", "* [x] update"));
}

#[test]
fn worked_example_c_table_row() {
    let text = "| Item   | Qty | Price |\n|:-------|----:|------:|\n| Apple  |   3 |  1.20 |\n| Pear   |  10 |  0.80 |\n";
    let out = open(text).after(|doc| {
        let cell = |t: &str| DocNode::new("table_cell").with_content(vec![DocNode::text(t, vec![])]);
        let row = DocNode::new("table_row").with_content(vec![cell("Banana"), cell("12"), cell("0.50")]);
        doc.content[0].content.insert(2, row);
    });
    assert_eq!(out, text.replace("| Pear", "| Banana |  12 |  0.50 |\n| Pear"));
}

#[test]
fn p7_escapes_only_where_the_parser_needs_them() {
    let written = |text: &str| -> String {
        let out = open("Intro\n").after(|doc| doc.content.push(paragraph(text)));
        out.strip_prefix("Intro\n\n").and_then(|s| s.strip_suffix('\n')).unwrap_or_else(|| panic!("unexpected output {out:?}")).to_string()
    };
    for literal in ["[[link]]", "==x==", ":smile:", "snake_case", "2 * 3", "C:\\dir", "#tag", "1.5", "<3", "+1", "a|b", "x < y > z", "AT&T", "$5 and more"] {
        assert_eq!(written(literal), literal);
    }
    assert_eq!(written("*not emphasis*"), "\\*not emphasis\\*");
    assert_eq!(written("# not a heading"), "\\# not a heading");
    assert_eq!(written("1. not a list"), "1\\. not a list");
    assert_eq!(written("- not a list"), "\\- not a list");
    assert_eq!(written("> not a quote"), "\\> not a quote");
    assert_eq!(written("$x$ is text"), "\\$x\\$ is text");
    assert_eq!(written("mail bob@example.com now"), "mail bob\\@example.com now");
    assert_eq!(written("see www.example.com now"), "see www\\.example.com now");
    assert_eq!(written("a <b> tag and &amp; entity"), "a \\<b> tag and \\&amp; entity");
    assert_eq!(written("10\u{a0}km"), "10&nbsp;km");
}

#[test]
fn p8_new_content_follows_the_document_style() {
    let text = "Title\n=====\n\n* one _em_ __strong__\n* two\n\n~~~~\ncode\n~~~~\n\n* * *\n";
    let out = open(text).after(|doc| {
        let em = mdedit_core::Mark::new("em");
        doc.content.push(DocNode::new("paragraph").with_content(vec![DocNode::text("new", vec![em])]));
        doc.content.push(DocNode::new("horizontal_rule"));
        doc.content.push(DocNode::new("code_block").with("info", "py").with_content(vec![DocNode::text("x", vec![])]));
        doc.content.push(DocNode::new("heading").with("level", 2).with_content(vec![DocNode::text("Sub", vec![])]));
    });
    assert!(out.ends_with("\n\n_new_\n\n* * *\n\n~~~~py\nx\n~~~~\n\nSub\n---\n"), "{out}");
}

#[test]
fn neighbour_repairs() {
    // Two lists that would merge: the later one switches its marker (B11).
    let out = open("- a\n- b\n\ntext\n\n- c\n- d\n").after(|doc| drop(doc.content.remove(1)));
    assert_eq!(out, "- a\n- b\n\n* c\n* d\n");
    // A rule that would open front matter is respelled (B14).
    let out = open("Intro\n\n---\n\ntext\n\n---\n").after(|doc| drop(doc.content.remove(0)));
    assert_eq!(out, "***\n\ntext\n\n---\n");
    // An indented code block that would become list content is fenced.
    let out = open("- a\n\np\n\n    code\n").after(|doc| drop(doc.content.remove(1)));
    assert_eq!(out, "- a\n\n```\ncode\n```\n");
    // A block after a fence that was never closed closes it.
    let out = open("text\n\n```\ncode\n").after(|doc| doc.content.push(paragraph("After")));
    assert_eq!(out, "text\n\n```\ncode\n```\n\nAfter\n");
}

#[test]
fn p10_line_endings() {
    // Untouched lines keep their endings; new lines take the dominant one; the tail survives.
    let out = open("a\r\n\r\nb\r\n\r\nc\n").after(|doc| doc.content.push(paragraph("X")));
    assert_eq!(out, "a\r\n\r\nb\r\n\r\nc\n\r\nX\r\n");
    let out = open("Only paragraph").after(|doc| doc.content.push(paragraph("Added.")));
    assert_eq!(out, "Only paragraph\r\n\r\nAdded.");
    let out = open("text\n\n\n\n").after(|doc| doc.content.push(paragraph("X")));
    assert_eq!(out, "text\n\nX\n\n\n\n");
    assert_eq!(mdedit_core::text::eol::convert("a\rb\nc\r\nd\n\re", Eol::CrLf), "a\r\nb\r\nc\r\nd\r\n\r\ne");
    assert_eq!(mdedit_core::assemble("a\nb\nc", &[(1, Eol::Cr)], Eol::CrLf), "a\r\nb\rc");
}

#[test]
fn b9_encoding_detection() {
    let detect = |bytes: &[u8]| mdedit_core::decode(bytes, encoding_rs::WINDOWS_1252, None).encoding;
    assert_eq!(detect(b"\xEF\xBB\xBF# a"), EncodingSpec::Utf8 { bom: true });
    assert_eq!(detect(b"\xFF\xFEa\0"), EncodingSpec::Utf16 { big_endian: false, bom: true });
    assert_eq!(detect(b"\0#\0 \0a\0\n"), EncodingSpec::Utf16 { big_endian: true, bom: false });
    assert_eq!(detect(b"# a\n"), EncodingSpec::Utf8 { bom: false });
    assert_eq!(detect(b"caf\xE9"), EncodingSpec::Legacy(encoding_rs::WINDOWS_1252));
    assert_eq!(detect(b""), EncodingSpec::Utf8 { bom: false });
    // One zero byte per 64 bytes is the limit; below it the file is not UTF-16.
    let mut ascii = vec![b'a'; 128];
    ascii[1] = 0;
    assert_eq!(detect(&ascii), EncodingSpec::Utf8 { bom: false });
    ascii[3] = 0;
    assert_eq!(detect(&ascii), EncodingSpec::Utf16 { big_endian: false, bom: false });
    // Unmappable characters are listed once, in order of first occurrence.
    let err = mdedit_core::encode("a → Ω → b", &EncodingSpec::Legacy(encoding_rs::WINDOWS_1252)).unwrap_err();
    assert_eq!(err.chars, vec!['→', 'Ω']);
}

#[test]
fn b6_fidelity_warnings() {
    // A line break in a level-3 heading is written as a space, with a warning; level 2 is Setext, without.
    let broken = |level: u64| {
        let mut d = open("text\n");
        let mut doc = d.g.doc.clone();
        let content = vec![DocNode::text("a", vec![]), DocNode::new("hard_break"), DocNode::text("b", vec![])];
        doc.content.push(DocNode::new("heading").with("level", level).with_content(content));
        let e = d.emit(&doc);
        (e.text.to_string(), e.warnings.len())
    };
    assert_eq!(broken(3), ("text\n\n### a b\n".to_string(), 1));
    assert_eq!(broken(2), ("text\n\na\\\nb\n---\n".to_string(), 0));
}

#[test]
fn b2_an_inexpressible_block_is_saved_in_place() {
    // Emphasis on "(b)" between two letters: no delimiter can open or close there, so the block
    // cannot be written as itself (B6 (d)). The warning is raised and every other block keeps its
    // bytes (B2): no level regenerates or escapes the rest of the document.
    let text = "Title\n=====\n\nSome snake_case text (with parens), and 1.5 too.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nEdit here.\n\nLast *one* kept.\n";
    let mut d = open(text);
    let mut doc = d.g.doc.clone();
    let em = mdedit_core::Mark::new("em");
    doc.content[3].content = vec![DocNode::text("x", vec![]), DocNode::text("(b)", vec![em]), DocNode::text("c", vec![])];
    let e = d.emit(&doc);
    assert_eq!(e.warnings.iter().map(|w| w.block_path.clone()).collect::<Vec<_>>(), vec![vec![3]], "{}", e.text);
    let body = d.g.entries.iter().find(|e| e.node == [3]).unwrap().body.clone();
    assert_eq!(&e.text[..body.start], &text[..body.start], "bytes before the edited block changed:\n{}", e.text);
    assert_eq!(&e.text[e.text.len() - (text.len() - body.end)..], &text[body.end..], "bytes after the edited block changed:\n{}", e.text);
}

#[test]
fn p10_a_lone_cr_never_joins_the_next_line_ending() {
    // A kept line ending in a lone CR, then a new blank line in an LF file: "\r" + "\n" would be one
    // CRLF and the new paragraph would continue the old one. The blank line is written as a space.
    let out = open("a\n\nb\n\nw1x w2x\r").after(|doc| doc.content.push(paragraph("snake")));
    assert_eq!(out, "a\n\nb\n\nw1x w2x\r \nsnake\n");
    // A split line whose new part takes the dominant lone CR, then a kept blank line ending in LF.
    let out = open("a b\n\nc\r\rd\r\re\r").after(|doc| {
        doc.content[0].content = vec![DocNode::text("a", vec![]), DocNode::new("hard_break"), DocNode::text("b", vec![])];
    });
    assert_eq!(out, "a\\\nb\r \nc\r\rd\r\re\r");
}

#[test]
fn b6_a_hard_break_at_the_end_of_a_wrapped_line() {
    // Shift+Enter after the last word of a wrapped line leaves a hard break followed by the soft
    // break. Markdown writes that as one hard break; it is no fidelity warning, and only that line changes.
    let text = "# Title\n\nThe first line of a wrapped\nparagraph goes on here and\nends on this line.\n\nAnother paragraph.\n";
    let out = open(text).after(|doc| {
        let p = &mut doc.content[1].content;
        let soft = p.iter().position(|n| n.ty == "softbreak").expect("a wrapped paragraph");
        p.insert(soft, DocNode::new("hard_break"));
    });
    assert_eq!(out, text.replace("wrapped\n", "wrapped\\\n"));
}

#[test]
fn b4_bold_across_the_edge_of_italic_text() {
    // Bold on "words here", which starts inside italic text and ends after it: the writer closes the
    // bold with the italic and opens it again before " here". A `**` before a space cannot open, so
    // the space goes outside the bold, and the guard reads that as the same document.
    let (em, strong) = (mdedit_core::Mark::new("em"), mdedit_core::Mark::new("strong"));
    let text = "# Notes\n\nSome *quiet words* here and more.\n";
    let out = open(text).after(|doc| {
        doc.content[1].content = vec![
            DocNode::text("Some ", vec![]),
            DocNode::text("quiet ", vec![em.clone()]),
            DocNode::text("words", vec![em.clone(), strong.clone()]),
            DocNode::text(" here", vec![strong.clone()]),
            DocNode::text(" and more.", vec![]),
        ];
    });
    assert_eq!(out, "# Notes\n\nSome *quiet **words*** **here** and more.\n");
    // The mirror: bold on "Begin with", which ends inside the italic text.
    let text = "Begin *with italic words* end.\n";
    let out = open(text).after(|doc| {
        doc.content[0].content = vec![
            DocNode::text("Begin ", vec![strong.clone()]),
            DocNode::text("with", vec![strong.clone(), em.clone()]),
            DocNode::text(" italic words", vec![em.clone()]),
            DocNode::text(" end.", vec![]),
        ];
    });
    assert_eq!(out, "**Begin *with*** *italic words* end.\n");
}

#[test]
fn f3_a_save_that_was_not_written_changes_nothing() {
    use mdedit_core::session::{SaveOptions, SaveOutcome, Session};
    use mdedit_core::Snapshot;
    let (mut s, _) = Session::open(b"# T\n\ntext\n", encoding_rs::WINDOWS_1252, None);
    let edited = || Snapshot::Text { text: "# T\n\nedited\n".into(), eol_exceptions: vec![] };
    // Save As UTF-16 is prepared, but the host's write fails: no commit.
    let utf16 = SaveOptions { save_as: EncodingSpec::for_save_as("utf-16le"), ..Default::default() };
    let SaveOutcome::Ready(p) = s.prepare_save(&edited(), &utf16) else { panic!("not ready") };
    assert_eq!(&p.bytes[..2], b"\xff\xfe");
    drop(p);
    assert_eq!(s.encoding, EncodingSpec::Utf8 { bom: false });
    assert_eq!(s.original_bytes.as_deref(), Some(&b"# T\n\ntext\n"[..]));
    // The next plain save writes UTF-8, and only its commit makes it the original.
    let (bytes, _) = s.save_in_memory(&edited(), &SaveOptions::default()).ok().expect("saved");
    assert_eq!(bytes, b"# T\n\nedited\n");
    assert_eq!(&*s.original_text, "# T\n\nedited\n");
}

#[test]
fn f1_a_lossy_document_is_asked_about_before_any_save_over_its_file() {
    // Milestone 5 review F1: "Save with encoding" names an encoding but writes the same file.
    use mdedit_core::session::{SaveOptions, SaveOutcome, Session};
    use mdedit_core::Snapshot;
    // Latin-1 bytes forced to UTF-8: lossy, two U+FFFD.
    let original: &[u8] = b"Caf\xE9 and na\xEFve\n";
    let (mut s, _) = Session::open(original, encoding_rs::WINDOWS_1252, EncodingSpec::for_save_as("utf-8"));
    assert!(s.lossy);
    let unedited = || Snapshot::Text { text: "Caf\u{FFFD} and na\u{FFFD}ve\n".into(), eol_exceptions: vec![] };
    let utf16 = || SaveOptions { save_as: EncodingSpec::for_save_as("utf-16le"), ..Default::default() };
    // Unedited, but in another encoding over the same file: asked (the old code wrote U+FFFD).
    assert!(matches!(s.prepare_save(&unedited(), &utf16()), SaveOutcome::NeedsLossyConfirm));
    // Edited, with an encoding named: asked.
    let edited = Snapshot::Text { text: "Caf\u{FFFD} and na\u{FFFD}ve!\n".into(), eol_exceptions: vec![] };
    assert!(matches!(s.prepare_save(&edited, &utf16()), SaveOutcome::NeedsLossyConfirm));
    // Unedited in its own encoding: the original bytes, no question (B1).
    let SaveOutcome::Ready(p) = s.prepare_save(&unedited(), &SaveOptions::default()) else { panic!("not ready") };
    assert_eq!(p.bytes, original);
    // Save As to another file leaves the original bytes alone: no question.
    let other = SaveOptions { other_file: true, ..utf16() };
    assert!(matches!(s.prepare_save(&unedited(), &other), SaveOutcome::Ready(_)));
    // The answer "overwrite" writes.
    let confirmed = SaveOptions { confirm_lossy: true, ..utf16() };
    assert!(matches!(s.prepare_save(&unedited(), &confirmed), SaveOutcome::Ready(_)));
}

/// Contract v1.5, B9a "Exception": a plain save whose kept bytes would no longer be detected as UTF-8
/// or as UTF-8 with stray bytes writes the whole text as UTF-8 (the review of M11, HIGH finding).
#[test]
fn b9a_v15_a_kept_bytes_save_that_would_not_reopen_as_utf8_writes_the_whole_text() {
    use mdedit_core::session::{SaveOptions, Session};
    use mdedit_core::Snapshot;
    // (original bytes, the text after the edit with \n endings, whether the stray bytes are kept)
    let save = |original: &[u8], edit: &dyn Fn(&str) -> String| {
        let (mut s, _) = Session::open(original, encoding_rs::WINDOWS_1252, None);
        assert!(s.stray > 0, "{:?} is B9a", String::from_utf8_lossy(original));
        let edited = edit(&s.original_text.replace("\r\n", "\n"));
        let (bytes, _) = s.save_in_memory(&Snapshot::Text { text: edited, eol_exceptions: vec![] }, &SaveOptions::default()).ok().expect("saved, no question");
        let after = s.stray;
        (bytes, after)
    };
    // The review's example: V = 3, I = 2; line 1 becomes "café x" → V = 1, I = 2: the whole text as UTF-8.
    let (bytes, stray) = save(b"A \xE2\x80\x94 b \xE2\x80\x94 c \xE2\x80\x94\nBad \x96\x96 x\n", &|t| t.replacen("A \u{2014} b \u{2014} c \u{2014}", "caf\u{e9} x", 1));
    assert_eq!(bytes, "caf\u{e9} x\nBad \u{2013}\u{2013} x\n".as_bytes());
    assert_eq!(stray, 0, "the file is plain UTF-8 now");
    // CRLF, the same case: the line endings stay.
    let (bytes, _) = save(b"A \xE2\x80\x94 b \xE2\x80\x94 c \xE2\x80\x94\r\nBad \x96\x96 x\r\n", &|t| t.replacen("A \u{2014} b \u{2014} c \u{2014}", "caf\u{e9} x", 1));
    assert_eq!(bytes, "caf\u{e9} x\r\nBad \u{2013}\u{2013} x\r\n".as_bytes());
    // I = V after the edit: still B9a, the stray bytes are kept.
    let (bytes, stray) = save(b"\xC3\xA9 \xC3\xA9 \xC3\xA9\nBad \x96\x96\n", &|t| t.replacen("\u{e9} \u{e9} \u{e9}", "\u{e9} \u{e9}", 1));
    assert_eq!(bytes, b"\xC3\xA9 \xC3\xA9\nBad \x96\x96\n");
    assert_eq!(stray, 2);
    // V = 0 after the edit: the whole text as UTF-8.
    let (bytes, _) = save(b"\xC3\xA9\nBad \x96\n", &|t| t.replacen('\u{e9}', "e", 1));
    assert_eq!(bytes, "e\nBad \u{2013}\n".as_bytes());
    // An edit that puts U+FEFF at the start: the kept bytes would begin with EF BB BF, which B9 reads
    // as a BOM, not as UTF-8 without BOM or B9a: not detected again, so the whole text as UTF-8.
    let (bytes, stray) = save(b"A \xE2\x80\x94\nBad \x96\n", &|t| format!("\u{feff}{t}"));
    assert_eq!((bytes.as_slice(), stray), ("\u{feff}A \u{2014}\nBad \u{2013}\n".as_bytes(), 0));
    // The last line without a line ending.
    let (bytes, stray) = save(b"A \xE2\x80\x94\nBad \x96", &|t| t.replacen("A \u{2014}", "A", 1));
    assert_eq!((bytes.as_slice(), stray), ("A\nBad \u{2013}".as_bytes(), 0));
}

/// BUG-002, contract B9a (v1.4): a file that is UTF-8 except for a few Windows-1252 bytes opens as
/// UTF-8 with the stray bytes read as windows-1252 characters; a plain save keeps them on unchanged
/// lines and never asks; Convert to UTF-8 writes the whole text as UTF-8 at the next save; Save As
/// writes the text as shown; a forced reopen decodes as named (detection only).
#[test]
fn b9a_utf8_with_stray_bytes() {
    use mdedit_core::session::{SaveOptions, SaveOutcome, Session};
    use mdedit_core::Snapshot;
    let original: &[u8] = b"A \xE2\x80\x93 b \xE2\x80\x94\r\nBad \x96 line \xB7 here.\r\nLast\r\n";
    let shown = "A \u{2013} b \u{2014}\r\nBad \u{2013} line \u{b7} here.\r\nLast\r\n";
    let text = |t: &str| Snapshot::Text { text: t.replace("\r\n", "\n"), eol_exceptions: vec![] };
    let open = || Session::open(original, encoding_rs::WINDOWS_1252, None).0;
    let s = open();
    assert_eq!((s.encoding.clone(), s.lossy, s.stray, &*s.original_text), (EncodingSpec::Utf8 { bom: false }, false, 2, shown));
    assert_eq!(mdedit_core::text::decode::stray_lines(original), vec![2]);
    // An edit on another line: the stray line keeps its bytes; no question, even for Ω.
    let mut s = open();
    let SaveOutcome::Ready(p) = s.prepare_save(&text(&shown.replace("Last", "Last \u{3a9}")), &SaveOptions::default()) else { panic!("asked") };
    assert_eq!(p.bytes, b"A \xE2\x80\x93 b \xE2\x80\x94\r\nBad \x96 line \xB7 here.\r\nLast \xCE\xA9\r\n");
    s.commit_save(p);
    assert_eq!(s.stray, 2, "the file on disk still has its stray bytes");
    // Unedited: the original bytes (B1).
    let mut s = open();
    assert_eq!(s.save_in_memory(&text(shown), &SaveOptions::default()).ok().unwrap().0, original);
    // Convert to UTF-8: nothing written by itself; the next save (text unchanged) writes UTF-8.
    let mut s = open();
    assert!(s.convert_to_utf8());
    let (bytes, _) = s.save_in_memory(&text(shown), &SaveOptions::default()).ok().unwrap();
    assert_eq!(bytes, shown.as_bytes());
    assert_eq!((s.stray, s.convert_pending), (0, false));
    assert!(!s.convert_to_utf8(), "a plain UTF-8 file has nothing to convert");
    // Save As utf-8 and windows-1252: the text as shown.
    let mut s = open();
    let as_utf8 = SaveOptions { save_as: EncodingSpec::for_save_as("utf-8"), ..Default::default() };
    assert_eq!(s.save_in_memory(&text(shown), &as_utf8).ok().unwrap().0, shown.as_bytes());
    // Save As with the encoding left as it is (no `save_as`): to another file, or to any file chosen
    // in the Save As dialog, the whole text as shown too (review of M11, finding 1).
    for opts in [SaveOptions { other_file: true, ..Default::default() }, SaveOptions { whole_text: true, ..Default::default() }] {
        let mut s = open();
        assert_eq!(s.save_in_memory(&text(shown), &opts).ok().unwrap().0, shown.as_bytes());
        let mut s = open();
        let edited = shown.replace("Last", "Last!");
        assert_eq!(s.save_in_memory(&text(&edited), &opts).ok().unwrap().0, edited.as_bytes());
    }
    // A forced reopen as UTF-8 is not B9a: lossy, as before v1.4.
    let (s, _) = Session::open(original, encoding_rs::WINDOWS_1252, EncodingSpec::for_save_as("utf-8"));
    assert!(s.lossy && s.stray == 0);
    // The stray code page: the system's single-byte page, else windows-1252.
    let cyr = Session::open(b"\xC3\xA9 \xE2\x80\x93 \xEF", encoding_rs::WINDOWS_1251, None).0;
    assert_eq!(&*cyr.original_text, "\u{e9} \u{2013} \u{43f}");
    let sjis = Session::open(b"\xC3\xA9 \xB7", encoding_rs::SHIFT_JIS, None).0;
    assert_eq!(&*sjis.original_text, "\u{e9} \u{b7}");
}

/// Milestone 7 review F13: text typed into an empty footnote definition at the end of a file with a
/// final line ending keeps that line ending (B8).
#[test]
fn text_in_an_empty_last_footnote_keeps_the_final_line_ending() {
    for (input, want) in [
        ("Hello[^1]\r\n\r\n[^1]: \r\n", "Hello[^1]\r\n\r\n[^1]: A note.\r\n"),
        ("Hello[^1]\n\n[^1]:\n", "Hello[^1]\n\n[^1]: A note.\n"),
        ("Hello[^1]\r\n\r\n[^1]: ", "Hello[^1]\r\n\r\n[^1]: A note."),
    ] {
        let mut d = open(input);
        let out = d.after(|doc| {
            let def = doc.content.last_mut().unwrap();
            let p = def.content.first_mut().unwrap();
            p.content = vec![DocNode { ty: "text".into(), text: Some("A note.".into()), ..Default::default() }];
        });
        // (After "[^1]:" without a space the text may follow directly; the line ending is what counts.)
        assert_eq!(out.replace("]:A", "]: A"), want, "{input:?}");
    }
}

/// P11 finding (milestone 10): an empty pair of phrasing tags (an anchor `<a id="x"></a>`, as in the
/// Rust book) was a mark over nothing, so it vanished from the tree and an edit of its paragraph
/// dropped it without a warning. It is now two inline HTML atoms.
#[test]
fn p11_an_empty_html_pair_survives_an_edit_of_its_paragraph() {
    for text in ["See <a id=\"x\"></a>here.\n", "<a id=\"local-docs\"></a>\nSee here.\n", "See <span></span>here and <kbd></kbd>.\n"] {
        let out = open(text).after(|doc| assert!(retype(doc, "here", "there")));
        assert_eq!(out, text.replace("here", "there"), "{text:?}");
    }
}

/// Fuzz finding (milestone 10): reference definitions at the start of a list item or quote, or as
/// its only content, were missing from the tree (the item showed an empty paragraph), so typing
/// into that item dropped them without a warning. They are now `link_defs` blocks of the container.
#[test]
fn fuzz_definitions_at_the_start_of_a_container_are_blocks() {
    let text = "- [foo]: /url\n\n> [bar]: /b\n\n- [baz]: /z\n  text\n\nSee [foo], [bar] and [baz].\n";
    let d = open(text);
    let doc = &d.g.doc;
    assert_eq!(doc.content[0].content[0].content[0].ty, "link_defs", "{doc:?}");
    assert_eq!(doc.content[0].content[0].content[0].str("src"), "[foo]: /url");
    assert_eq!(doc.content[1].content[0].ty, "link_defs");
    assert_eq!(doc.content[2].content[0].content.iter().map(|c| c.ty.as_str()).collect::<Vec<_>>(), ["link_defs", "paragraph"]);
    // P3: kept, and with every container opened
    let mut opened = doc.clone();
    opened.attrs.insert("eol".into(), "".into());
    assert_eq!(&*open(text).emit(&opened).text, text);
    // an edit next to them keeps them
    let out = open(text).after(|doc| assert!(retype(doc, "text", "TEXT")));
    assert_eq!(out, text.replace("text", "TEXT"));
    let out = open(text).after(|doc| assert!(retype(doc, "See", "Read")));
    assert_eq!(out, text.replace("See", "Read"));
}
