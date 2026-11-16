//! Whole-codebase review VA-1: deeply nested quotes and lists. Before the nesting cap, a few hundred
//! levels (a 500-byte file) overflowed the stack while parsing, serializing, dropping or emitting,
//! which aborts the whole process; 60 levels already broke serde_json's 128-level limit on the IPC.
//!
//! A stack overflow cannot be caught, so the driver test runs every case in a child process (this
//! same test binary) and reports how it ended. Each case: open, the document's JSON through
//! serde_json both ways (the IPC), emit, and save — untouched, as a full delta sent back from the
//! page, and after an edit elsewhere — each byte-identical where nothing was edited.

use mdedit_core::parse::tree::MAX_CONTAINER_DEPTH;
use mdedit_core::session::{SaveOptions, Session};
use mdedit_core::{Delta, DocNode, Snapshot};

fn input(kind: &str, depth: usize) -> String {
    match kind {
        "quote" => ">".repeat(depth) + " x\n",
        "list" => "- ".repeat(depth) + "x\n",
        "ordered" => "1. ".repeat(depth) + "x\n",
        // Growing quotes, one level a line, then back out.
        "quote-lines" => (0..depth).chain((0..depth).rev()).map(|i| ">".repeat(i + 1) + " line\n").collect(),
        // Lists indented one level a line.
        "list-lines" => (0..depth).map(|i| "  ".repeat(i) + "- item\n").collect(),
        // A quote in an item in a quote …
        "mixed" => "> - ".repeat(depth) + "x\n",
        "images" => "![".repeat(depth) + "x" + &"](u)".repeat(depth) + "\n",
        "links" => "[".repeat(depth) + "x" + &"](u)".repeat(depth) + "\n",
        "emph" => "*a ".repeat(depth) + "x" + &"*".repeat(depth) + "\n",
        "strong" => "**a ".repeat(depth) + "x" + &"**".repeat(depth) + "\n",
        "under" => "_a ".repeat(depth) + "x" + &"_".repeat(depth) + "\n",
        "strike" => "~~a ".repeat(depth) + "x" + &"~~".repeat(depth) + "\n",
        "html" => "<span>".repeat(depth) + "x" + &"</span>".repeat(depth) + "\n",
        "htmlblock" => "<div>\n".repeat(depth) + "x\n",
        "code-in-quote" => ">".repeat(depth) + "     code\n",
        "table-in-quote" => format!("{} | a | b |\n{} |---|---|\n{} | c | d |\n", ">".repeat(depth), ">".repeat(depth), ">".repeat(depth)),
        _ => unreachable!(),
    }
}

fn node_depth(n: &DocNode) -> usize {
    1 + n.content.iter().map(node_depth).max().unwrap_or(0)
}

fn json_depth(v: &serde_json::Value) -> usize {
    match v {
        serde_json::Value::Array(a) => 1 + a.iter().map(json_depth).max().unwrap_or(0),
        serde_json::Value::Object(o) => 1 + o.values().map(json_depth).max().unwrap_or(0),
        _ => 0,
    }
}

fn retitle(n: &mut DocNode) -> bool {
    if n.ty == "heading" {
        n.content = vec![DocNode::text("Changed", vec![])];
        return true;
    }
    n.content.iter_mut().any(retitle)
}

/// The page can nest deeper than a file parses (Increase Quote, Tab in a list): whatever deserializes
/// under serde_json's limit is saved (or refused) without a crash.
fn page_nesting(kind: &str, depth: usize) {
    let (mut s, _) = Session::open(b"x\n", encoding_rs::WINDOWS_1252, None);
    let mut n = DocNode::new("paragraph").with_content(vec![DocNode::text("deep", vec![])]);
    for _ in 0..depth {
        n = if kind == "page-quotes" { DocNode::new("blockquote").with_content(vec![n]) } else { DocNode::new("bullet_list").with("tight", true).with("marker", "-").with_content(vec![DocNode::new("list_item").with_content(vec![n])]) };
    }
    let doc = DocNode::new("doc").with_content(vec![n]);
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&serde_json::to_string(&doc).unwrap()) else { return };
    let delta = Delta::from_json(&value).unwrap();
    let _ = s.save_in_memory(&Snapshot::Delta { delta }, &SaveOptions::default());
}

/// One case, in the child process: panics (exit 101) on a wrong result; a stack overflow aborts.
fn run_case(kind: &str, depth: usize) {
    if kind.starts_with("page-") {
        return page_nesting(kind, depth);
    }
    let body = input(kind, depth);
    let text = format!("# Title\n\n{body}");
    let (mut s, opened) = Session::open(text.as_bytes(), encoding_rs::WINDOWS_1252, None);
    let g = opened.doc.expect("a formatted document");
    let nodes = node_depth(&g.doc);
    // doc + containers (capped) + a table, its row, a cell and its text.
    assert!(nodes <= MAX_CONTAINER_DEPTH + 5, "{kind} {depth}: tree {nodes} deep");
    // The IPC: the document to the page and back as JSON.
    let json = serde_json::to_string(&g.doc).expect("serialized");
    let value: serde_json::Value = serde_json::from_str(&json).expect("the document's JSON reads back (serde_json's 128-level limit)");
    assert!(json_depth(&value) < 100, "{kind} {depth}: JSON {} deep", json_depth(&value));
    let delta = Delta::from_json(&value).expect("a delta");
    // The raw view: the root kept.
    let root = g.doc.sid().expect("root sid");
    assert_eq!(s.to_text(&Delta::Keep { sid: root }, &[]).text, text, "{kind} {depth}: raw view text");
    // Saved untouched, from the page's full delta.
    let (bytes, _) = s.save_in_memory(&Snapshot::Delta { delta }, &SaveOptions::default()).ok().expect("saved");
    assert_eq!(String::from_utf8(bytes).unwrap(), text, "{kind} {depth}: saved unchanged");
    // An edit elsewhere: only the heading changes.
    let (mut s, opened) = Session::open(text.as_bytes(), encoding_rs::WINDOWS_1252, None);
    let mut doc = opened.doc.unwrap().doc.clone();
    assert!(retitle(&mut doc));
    let value: serde_json::Value = serde_json::from_str(&serde_json::to_string(&doc).unwrap()).unwrap();
    let (bytes, _) = s.save_in_memory(&Snapshot::Delta { delta: Delta::from_json(&value).unwrap() }, &SaveOptions::default()).ok().expect("saved after an edit");
    assert_eq!(String::from_utf8(bytes).unwrap(), format!("# Changed\n\n{body}"), "{kind} {depth}: edit elsewhere");
}

#[test]
fn nesting_child() {
    let (Ok(kind), Ok(depth)) = (std::env::var("MDEDIT_NESTING_KIND"), std::env::var("MDEDIT_NESTING_DEPTH")) else { return };
    let depth: usize = depth.parse().unwrap();
    // The app parses on threads with the default 2 MB stack (loader threads, async commands).
    std::thread::Builder::new().stack_size(2 << 20).spawn(move || run_case(&kind, depth)).unwrap().join().unwrap();
}

#[test]
fn deep_nesting_opens_and_saves_byte_identically() {
    if std::env::var("MDEDIT_NESTING_KIND").is_ok() {
        return;
    }
    let exe = std::env::current_exe().unwrap();
    let mut failed = Vec::new();
    let cases: &[(&str, &[usize])] = &[
        ("quote", &[1, 31, 32, 33, 64, 500, 20_000]),
        ("list", &[1, 15, 16, 17, 64, 500, 20_000]),
        ("ordered", &[16, 17, 2_000]),
        ("quote-lines", &[40, 300]),
        ("list-lines", &[20, 300]),
        ("mixed", &[10, 11, 3_000]),
        ("images", &[200, 5_000]),
        ("links", &[200, 5_000]),
        ("emph", &[200, 5_000]),
        ("strong", &[200, 5_000]),
        ("under", &[200, 5_000]),
        ("strike", &[200, 5_000]),
        ("html", &[200, 5_000]),
        ("htmlblock", &[200, 5_000]),
        ("code-in-quote", &[31, 33, 3_000]),
        ("table-in-quote", &[31, 33, 3_000]),
        ("page-quotes", &[33, 50, 62, 64]),
        ("page-lists", &[17, 25, 31, 32]),
    ];
    for (kind, depths) in cases {
        for depth in *depths {
            let o = std::process::Command::new(&exe)
                .args(["nesting_child", "--exact", "--nocapture", "--test-threads=1"])
                .env("MDEDIT_NESTING_KIND", kind)
                .env("MDEDIT_NESTING_DEPTH", depth.to_string())
                .env_remove("RUST_MIN_STACK")
                .output()
                .unwrap();
            if !o.status.success() {
                let err = String::from_utf8_lossy(&o.stderr);
                let why = err.lines().find(|l| l.contains("overflow") || l.contains("panicked") || l.contains("assert")).unwrap_or("").to_string();
                failed.push(format!("{kind} x{depth}: {:?} {why}", o.status.code()));
            }
        }
    }
    assert!(failed.is_empty(), "{failed:#?}");
}
