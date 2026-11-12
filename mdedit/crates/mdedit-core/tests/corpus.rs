//! Corpus properties of the core (ARCHITECTURE §13.2) over C1, C5, C6:
//! P1 an unedited save writes the input bytes; P3 a delta whose top-level blocks
//! are each `$keep` writes the input text; P4 every top-level block regenerated
//! (Tier B) reads back as the same document.

use mdedit_core::session::{SaveRequest, SaveResult, Session, Snapshot};
use mdedit_core::{EmitOptions, Eol, Node, emit, guard, parse};
use std::path::Path;

fn corpus() -> Vec<(String, Vec<u8>)> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus");
    let mut files = Vec::new();
    for dir in ["c1/examples", "c5/docs", "c6"] {
        for e in std::fs::read_dir(root.join(dir)).unwrap() {
            let p = e.unwrap().path();
            if p.extension().is_some_and(|x| x == "md" || x == "txt") {
                files.push((p.display().to_string(), std::fs::read(&p).unwrap()));
            }
        }
    }
    assert!(files.len() > 700);
    files
}

fn strip_sids(n: &Node) -> Node {
    let mut c = n.clone();
    c.attrs.remove("sid");
    c.content = n.content.iter().map(strip_sids).collect();
    c
}

#[test]
fn p1_identity_and_p3_reassembly() {
    for (name, bytes) in corpus() {
        let mut s = Session::open(Some(&bytes), "windows-1252", None);
        let keep = Node::new("$keep").with("sid", s.gen_.doc.sid().unwrap());
        let mut open = s.gen_.doc.clone();
        open.content = s.gen_.doc.content.iter().map(|k| Node::new("$keep").with("sid", k.sid().unwrap())).collect();
        for delta in [keep, open] {
            match s.save(&Snapshot::Delta { delta, force_eol: None }, &SaveRequest::default()) {
                SaveResult::Saved { bytes: out, .. } => assert_eq!(out, bytes, "{name}"),
                _ => panic!("{name}: not saved"),
            }
        }
    }
}

#[test]
fn p4_regeneration_reads_back() {
    let mut failed = Vec::new();
    for (name, bytes) in corpus() {
        let s = Session::open(Some(&bytes), "windows-1252", None);
        let mut delta = s.gen_.doc.clone();
        delta.content = s.gen_.doc.content.iter().map(strip_sids).collect();
        let e = emit(&s.arena, &delta, &EmitOptions { dominant: Eol::Lf, force_eol: None, new_doc: false });
        let back = parse(e.text.clone().into(), 0);
        if !guard::diff_top(&s.gen_.doc, &back.doc).is_empty() {
            failed.push(name);
        }
    }
    assert!(failed.is_empty(), "{} files do not read back after Tier B: {failed:#?}", failed.len());
}
