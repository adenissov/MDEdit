//! MDEdit developer tool (ARCHITECTURE §7.1, §13). Not shipped.
//!
//! - `emit-server`: a stdin/stdout JSON-lines server around `mdedit_core::session::Session`. The
//!   TypeScript tests and the contract-suite driver use it where the application uses Tauri commands
//!   (`doc_payload`, `doc_to_text`, `text_to_doc`, `doc_save`, §7.3).
//! - `roundtrip <files…>`: the core properties P1–P4 of §13.2 on real files.
//! - `dump-events <file>`, `dump-slices <file>`, `dump-doc <file>`: what the parser sees.

mod server;

use mdedit_core::guard::compare::compare;
use mdedit_core::guard::normalize::Current;
use mdedit_core::{Delta, DocNode, EmitOptions, Eol, EolPolicy, SliceArena};
use std::sync::Arc;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let file = |i: usize| -> String {
        let path = args.get(i).unwrap_or_else(|| usage());
        let bytes = std::fs::read(path).unwrap_or_else(|e| fail(&format!("{path}: {e}")));
        mdedit_core::decode(&bytes, encoding_rs::WINDOWS_1252, None).text.to_string()
    };
    match args.first().map(String::as_str) {
        Some("emit-server") => server::run(),
        Some("roundtrip") => roundtrip(&args[1..]),
        Some("bench") => {
            // bench <file>: where the time of an open and of a guarded emit goes.
            let text: Arc<str> = Arc::from(file(1));
            let time = |name: &str, f: &mut dyn FnMut()| {
                let best = (0..5).map(|_| { let t = std::time::Instant::now(); f(); t.elapsed() }).min().unwrap_or_default();
                println!("{name:28} {:8.1} ms", best.as_secs_f64() * 1000.0);
            };
            time("pulldown-cmark events", &mut || drop(mdedit_core::parse::events::parse(&text, 0)));
            time("convert (events + tree)", &mut || drop(mdedit_core::parse::convert(&text, true, false)));
            let mut arena = SliceArena::new();
            time("parse (generation)", &mut || drop(mdedit_core::parse(&mut arena, text.clone())));
            let g = mdedit_core::parse(&mut arena, text.clone());
            time("document to JSON", &mut || drop(serde_json::to_string(&g.doc)));
            let opts = EmitOptions { eol: EolPolicy::Preserve, probes: Vec::new(), dominant: g.eol.dominant(), new_document: false };
            let delta = opened(&g.doc, 0);
            time("emit + guard (root opened)", &mut || drop(mdedit_core::emit(&mut arena, &delta, &opts)));
        }
        Some("emit-delta") => {
            // emit-delta <file> <delta.json>: what a delta of the editor writes (for debugging).
            let mut arena = SliceArena::new();
            let g = mdedit_core::parse(&mut arena, Arc::from(file(1)));
            let json: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&args[2]).unwrap_or_else(|e| fail(&e.to_string()))).unwrap_or_else(|e| fail(&e.to_string()));
            let delta = Delta::from_json(&json).unwrap_or_else(|e| fail(&e));
            let opts = EmitOptions { eol: EolPolicy::Preserve, probes: Vec::new(), dominant: g.eol.dominant(), new_document: false };
            let e = mdedit_core::emit(&mut arena, &delta, &opts);
            print!("{}", e.text);
            eprintln!("passes {} warnings {:?}", e.passes, e.warnings);
        }
        Some("emit") => {
            // emit <file> <keep|open|regen>: what one emission mode writes (for debugging).
            let mut arena = SliceArena::new();
            let g = mdedit_core::parse(&mut arena, Arc::from(file(1)));
            let opts = EmitOptions { eol: EolPolicy::Preserve, probes: Vec::new(), dominant: g.eol.dominant(), new_document: false };
            let delta = match args.get(2).map(String::as_str) {
                Some("regen") => {
                    let mut stripped = g.doc.clone();
                    stripped.strip_sids();
                    Delta::from_doc(&DocNode { attrs: g.doc.attrs.clone(), ..stripped })
                }
                Some("open") => opened(&g.doc, 64),
                _ => Delta::Keep { sid: g.sid(0) },
            };
            let e = mdedit_core::emit(&mut arena, &delta, &opts);
            print!("{}", e.text);
            eprintln!("passes {} warnings {:?} same text {}", e.passes, e.warnings, *e.text == *g.text);
        }
        Some("dump-events") => print!("{}", mdedit_core::parse::events::dump(&file(1))),
        Some("dump-doc") => {
            let mut arena = SliceArena::new();
            let g = mdedit_core::parse(&mut arena, Arc::from(file(1)));
            println!("{}", serde_json::to_string_pretty(&g.doc).expect("json"));
        }
        Some("dump-slices") => {
            let mut arena = SliceArena::new();
            let g = mdedit_core::parse(&mut arena, Arc::from(file(1)));
            for (i, e) in g.entries.iter().enumerate() {
                println!("{i:4} {:14} parent {:?} gap {:?} prefix {:?} body {:?}", e.ty, e.parent, g.slice(&e.gap), g.slice(&e.line_prefix), g.slice(&e.body));
            }
            println!("tail {:?}", g.slice(&g.tail));
        }
        _ => usage(),
    }
}

fn usage() -> ! {
    eprintln!("mdedit-cli <emit-server | roundtrip <files…> | dump-events <file> | dump-slices <file> | dump-doc <file>>");
    std::process::exit(2)
}

fn fail(message: &str) -> ! {
    eprintln!("mdedit-cli: {message}");
    std::process::exit(1)
}

/// Every block of `doc` as its own `$keep`, containers opened down to `depth` levels.
fn opened(doc: &DocNode, depth: usize) -> Delta {
    let Delta::Node(mut node) = Delta::from_doc(&DocNode { content: Vec::new(), ..doc.clone() }) else { unreachable!() };
    node.content = doc
        .content
        .iter()
        .map(|c| match c.sid() {
            Some(_) if depth > 0 && c.content.iter().any(|x| x.sid().is_some()) => opened(c, depth - 1),
            Some(sid) => Delta::Keep { sid },
            None => Delta::from_doc(c),
        })
        .collect();
    Delta::Node(node)
}

/// P1 identity, P2 tiling (checked by the parser), P3 no-op reassembly, P4 regeneration is sound.
fn roundtrip(paths: &[String]) {
    let mut failures = 0;
    let (mut level0, mut files) = (0, 0);
    for path in paths {
        let Ok(bytes) = std::fs::read(path) else { continue };
        let decoded = mdedit_core::decode(&bytes, encoding_rs::WINDOWS_1252, None);
        let encoded = mdedit_core::encode(&decoded.text, &decoded.encoding);
        let mut arena = SliceArena::new();
        let g = mdedit_core::parse(&mut arena, decoded.text.clone());
        let opts = EmitOptions { eol: EolPolicy::Preserve, probes: Vec::new(), dominant: g.eol.dominant(), new_document: false };
        let mut check = |name: &str, ok: bool| {
            if !ok {
                failures += 1;
                println!("FAIL {name}: {path}");
            }
        };
        files += 1;
        check("P1 encode(decode)", decoded.lossy || encoded.is_ok_and(|b| b == bytes));
        check("P1 $keep(root)", *mdedit_core::emit(&mut arena, &Delta::Keep { sid: g.sid(0) }, &opts).text == *decoded.text);
        for depth in [0, 1, 64] {
            let e = mdedit_core::emit(&mut arena, &opened(&g.doc, depth), &opts);
            check(&format!("P3 reassembly at depth {depth}"), *e.text == *decoded.text && e.passes == 1);
        }
        // P4: everything regenerated by Tier B must read back as the same document.
        let mut stripped = g.doc.clone();
        stripped.strip_sids();
        let forced = Delta::from_doc(&DocNode { attrs: g.doc.attrs.clone(), ..stripped });
        let e = mdedit_core::emit(&mut arena, &forced, &opts);
        let cur = Current::of(&g.doc);
        let same = compare(&g.doc, &e.generation.doc, &cur).is_empty();
        level0 += (e.passes == 1) as usize;
        check("P4 regeneration", same && e.warnings.is_empty());
    }
    println!("{files} files, {failures} failures; Tier B accepted at level 0 for {level0} files");
    let _ = Eol::Lf;
    std::process::exit((failures > 0) as i32);
}
