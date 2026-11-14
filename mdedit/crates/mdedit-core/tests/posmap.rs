//! Position maps (ARCHITECTURE §5.2, property P9 of §13.2): text offset → document probe → text
//! offset is the identity on content positions and monotonic everywhere; document probes name a
//! block of the tree and an offset inside it.

use mdedit_core::{map_to_doc, map_to_text, DocNode, DocProbe, Generation, SliceArena, TextProbe};
use std::path::PathBuf;
use std::sync::Arc;

fn parse(text: &str) -> Arc<Generation> {
    mdedit_core::parse(&mut SliceArena::new(), Arc::from(text))
}

/// Text position of byte `b` (lines end at LF, CRLF or a lone CR).
fn probe_at(text: &str, b: usize) -> TextProbe {
    let mut line = 0;
    let mut start = 0;
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < b {
        match bytes[i] {
            b'\r' if bytes.get(i + 1) == Some(&b'\n') && i + 1 < b => {
                i += 2;
                line += 1;
                start = i;
                continue;
            }
            b'\r' if bytes.get(i + 1) == Some(&b'\n') => break, // between CR and LF: not a position
            b'\n' | b'\r' => {
                line += 1;
                start = i + 1;
            }
            _ => {}
        }
        i += 1;
    }
    TextProbe { line, col: text[start..b].encode_utf16().count() }
}

/// Size of a node's content in ProseMirror units.
fn pm_size(n: &DocNode) -> usize {
    n.content.iter().map(|c| if c.is_text() { c.txt().encode_utf16().count() } else { 1 }).sum()
}

/// Every probe names a node of the tree, and its offset fits that node.
fn check_probe(g: &Generation, p: &DocProbe, what: &str) {
    let node = g.doc.at(&p.path).unwrap_or_else(|| panic!("{what}: path {:?} is not in the tree", p.path));
    let max = match node.ty.as_str() {
        "code_block" => node.text_content().encode_utf16().count(),
        "paragraph" | "heading" | "table_header" | "table_cell" => pm_size(node),
        _ => 0,
    };
    assert!(p.offset <= max, "{what}: offset {} beyond {} in {} at {:?}", p.offset, max, node.ty, p.path);
}

fn order(p: &DocProbe) -> (Vec<usize>, usize) {
    (p.path.clone(), p.offset)
}

/// The checks of P9 on one text, at every character boundary.
fn p9(text: &str, what: &str) {
    let g = parse(text);
    // Every position of a small text; in a large one every 5th, and every line start and end.
    let step = if text.len() > 8_000 { 5 } else { 1 };
    let offsets: Vec<usize> = (0..=text.len())
        .filter(|b| text.is_char_boundary(*b) && !(text[..*b].ends_with('\r') && text[*b..].starts_with('\n')))
        .filter(|b| b % step == 0 || *b == text.len() || matches!(text.as_bytes().get(*b), Some(b'\n' | b'\r')) || text[..*b].ends_with('\n'))
        .collect();
    let probes: Vec<TextProbe> = offsets.iter().map(|b| probe_at(text, *b)).collect();
    let docs = map_to_doc(&g, &probes);
    let back = map_to_text(&g, &docs);
    let again = map_to_doc(&g, &back);
    for (i, d) in docs.iter().enumerate() {
        check_probe(&g, d, what);
        // Monotonic.
        if i > 0 {
            assert!(order(&docs[i - 1]) <= order(d), "{what}: not monotonic at byte {}: {:?} then {:?}", offsets[i], docs[i - 1], d);
            assert!((back[i - 1].line, back[i - 1].col) <= (back[i].line, back[i].col), "{what}: text side not monotonic at byte {}", offsets[i]);
        }
        // A document position comes back as itself (except in a block that has no source: the empty
        // paragraph that stands in for an empty container or follows a lone front matter).
        let synthetic = g.entries.iter().any(|e| e.node == d.path && e.body.is_empty());
        assert!(synthetic || &again[i] == d, "{what}: document probe {d:?} not stable (byte {}): {:?}", offsets[i], again[i]);
    }
    // Content positions: in a block whose source is its text (a plain paragraph, a code line), text →
    // document → text is the identity.
    for (i, b) in offsets.iter().enumerate() {
        let leaf = g.entries.iter().filter(|e| e.children.is_empty() && e.body.start <= *b && *b < e.body.end).last();
        let Some(e) = leaf else { continue };
        let node = g.node(e);
        let plain = e.ty == "paragraph" && node.content.len() == 1 && node.content[0].marks.is_empty() && node.content[0].txt() == &text[e.body.clone()];
        if plain {
            assert_eq!(back[i], probes[i], "{what}: content position at byte {b} moved");
        }
    }
}

fn corpus(set: &str) -> Vec<PathBuf> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../corpus").join(set);
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir).map(|d| d.filter_map(|e| e.ok()).map(|e| e.path()).collect()).unwrap_or_default();
    files.retain(|p| p.extension().is_some_and(|e| e == "md" || e == "txt"));
    files.sort();
    files
}

#[test]
fn p9_on_the_corpus() {
    let mut files = corpus("c1/examples");
    files.extend(corpus("c5/docs"));
    files.extend(corpus("c6"));
    assert!(files.len() > 700, "the corpus is missing");
    for path in files {
        let bytes = std::fs::read(&path).unwrap();
        let decoded = mdedit_core::decode(&bytes, encoding_rs::WINDOWS_1252, None);
        p9(&decoded.text, &path.file_name().unwrap().to_string_lossy());
    }
}

/// Maps the position marked `‸` in `src` (raw view) to the document and back.
fn round(src: &str) -> (DocProbe, String) {
    let b = src.find('‸').expect("a caret");
    let text = src.replacen('‸', "", 1);
    let g = parse(&text);
    let d = map_to_doc(&g, &[probe_at(&text, b)]).remove(0);
    let t = map_to_text(&g, std::slice::from_ref(&d)).remove(0);
    let lines: Vec<&str> = text.split('\n').collect();
    let line = lines[t.line];
    let mut units = 0;
    let byte = line.char_indices().find(|(_, c)| {
        let past = units >= t.col;
        units += c.len_utf16();
        past
    });
    let byte = byte.map_or(line.len(), |(i, _)| i);
    let mut shown: Vec<String> = lines.iter().map(|s| s.to_string()).collect();
    shown[t.line] = format!("{}‸{}", &line[..byte], &line[byte..]);
    (d, shown.join("\n"))
}

fn dp(path: &[usize], offset: usize) -> DocProbe {
    DocProbe { path: path.to_vec(), offset }
}

#[test]
fn characters_inside_marks_links_and_escapes() {
    assert_eq!(round("Some **bo‸ld** text\n"), (dp(&[0], 7), "Some **bo‸ld** text\n".into()));
    // On syntax: the start of what follows; it comes back there.
    assert_eq!(round("Some *‸*bold** text\n"), (dp(&[0], 5), "Some **‸bold** text\n".into()));
    assert_eq!(round("Some **bold*‸* text\n"), (dp(&[0], 9), "Some **bold**‸ text\n".into()));
    assert_eq!(round("A [li‸nk](http://x.y/z) b\n"), (dp(&[0], 4), "A [li‸nk](http://x.y/z) b\n".into()));
    assert_eq!(round("A [link](http://x‸.y/z) b\n"), (dp(&[0], 6), "A [link](http://x.y/z)‸ b\n".into()));
    assert_eq!(round("a \\*b‸c\n"), (dp(&[0], 4), "a \\*b‸c\n".into()));
    assert_eq!(round("a &amp; b‸\n"), (dp(&[0], 5), "a &amp; b‸\n".into()));
    // The end of a paragraph is the end of its line, after the closing syntax.
    assert_eq!(round("Some **bold‸**\n"), (dp(&[0], 9), "Some **bold**‸\n".into()));
    // Characters outside the BMP count two units.
    assert_eq!(round("x 😀 y‸z\n"), (dp(&[0], 6), "x 😀 y‸z\n".into()));
}

#[test]
fn blocks_lines_and_containers() {
    assert_eq!(round("# Ti‸tle\n"), (dp(&[0], 2), "# Ti‸tle\n".into()));
    assert_eq!(round("#‸ Title\n"), (dp(&[0], 0), "# ‸Title\n".into()));
    assert_eq!(round("one\ntw‸o\n"), (dp(&[0], 6), "one\ntw‸o\n".into()));
    assert_eq!(round("- a\n- b‸b\n"), (dp(&[0, 1, 0], 1), "- a\n- b‸b\n".into()));
    assert_eq!(round("> quo‸te\n"), (dp(&[0, 0], 3), "> quo‸te\n".into()));
    // A blank line belongs to the next block.
    assert_eq!(round("one\n‸\ntwo\n"), (dp(&[1], 0), "one\n\n‸two\n".into()));
    // Past the last block: the end of it.
    assert_eq!(round("one\n\n‸"), (dp(&[0], 3), "one‸\n\n".into()));
    // Line endings: CRLF and lone CR are one line break each.
    assert_eq!(round("one\r\ntw‸o\r\n"), (dp(&[0], 6), "one\r\ntw‸o\r\n".into()));
}

#[test]
fn code_blocks_tables_and_atoms() {
    assert_eq!(round("```js\nlet ‸a = 1;\nb\n```\n"), (dp(&[0], 4), "```js\nlet ‸a = 1;\nb\n```\n".into()));
    assert_eq!(round("```js\nlet a = 1;\nb‸\n```\n"), (dp(&[0], 12), "```js\nlet a = 1;\nb‸\n```\n".into()));
    assert_eq!(round("``‸`\nx\n```\n"), (dp(&[0], 0), "```\n‸x\n```\n".into()));
    assert_eq!(round("- ```\n  co‸de\n  ```\n"), (dp(&[0, 0, 0], 2), "- ```\n  co‸de\n  ```\n".into()));
    assert_eq!(round("    inde‸nted\n"), (dp(&[0], 4), "    inde‸nted\n".into()));
    assert_eq!(round("| a | b |\n|---|---|\n| c | d‸d |\n"), (dp(&[0, 1, 1], 1), "| a | b |\n|---|---|\n| c | d‸d |\n".into()));
    assert_eq!(round("$$\nx‸^2\n$$\n"), (dp(&[0], 0), "‸$$\nx^2\n$$\n".into()));
}

#[test]
fn the_session_maps_probes_in_both_handovers() {
    use mdedit_core::session::Session;
    use mdedit_core::{Delta, Sid};
    let (mut s, opened) = Session::open(b"# Title\r\n\r\nSome **bold** text\r\n", encoding_rs::UTF_8, None);
    let g = opened.doc.unwrap();
    // Formatted -> raw: the caret after "bo" in the paragraph.
    let out = s.to_text(&Delta::Keep { sid: Sid(g.doc.sid().unwrap().0) }, &[dp(&[1], 7)]);
    assert_eq!(out.probes, vec![TextProbe { line: 2, col: 9 }]);
    // Back without a change: mapped with the parse of the text sent to the raw view.
    assert_eq!(s.map_unchanged(&[TextProbe { line: 0, col: 4 }]), Some(vec![dp(&[0], 2)]));
    // Back after a raw edit: a new generation, and the probe as a position in it.
    let back = s.to_doc(&out.text.replace("Some", "Any"), &out.exceptions, out.dominant, &[TextProbe { line: 2, col: 8 }]);
    assert_eq!(back.probes, vec![dp(&[1], 6)]);
    assert!(back.evicted.is_empty());
}
