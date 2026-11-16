//! Regression tests of the whole-codebase review, part 2 (fix round, 2026-11-15): DC3, DC4, DC6, DI-6
//! and F-1. Built on the verifier's failing tests.

use mdedit_core::session::{SaveOptions, Session};
use mdedit_core::{Delta, DocNode, Generation, Sid, Snapshot};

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

fn retype(node: &mut DocNode, old: &str, new: &str) -> bool {
    if node.text.as_deref().is_some_and(|t| t.contains(old)) {
        node.text = node.text.as_ref().map(|t| t.replacen(old, new, 1));
        return true;
    }
    node.content.iter_mut().any(|c| retype(c, old, new))
}

/// A document of about `size` bytes, saved `saves` times with a one-character edit and the rebase,
/// as the webview does it. Returns the session, every generation in order and the evicted ids.
fn saved_often(size: usize, saves: usize, limits: Option<(usize, usize)>) -> (Session, String, Vec<std::sync::Arc<Generation>>, Vec<u32>) {
    let mut text = String::from("Title marker\n=====\n\n");
    while text.len() < size {
        text.push_str("* __bold__ item   with  spaces\n* second\n\nSub\n---\n\nPara text here.\n\n");
    }
    let (mut s, opened) = Session::open(text.as_bytes(), encoding_rs::WINDOWS_1252, None);
    if let Some((hot, cold)) = limits {
        s.arena.set_limits(hot, cold);
    }
    let g1 = opened.doc.unwrap();
    assert_eq!(g1.doc.sid().unwrap(), Sid::new(1, 0));
    let mut g = g1.clone();
    let mut evicted = Vec::new();
    let mut gens = vec![g1];
    for i in 0..saves {
        let mut doc = g.doc.clone();
        assert!(retype(&mut doc, "marker", "markerx"), "edit {i}");
        let (_bytes, c) = s.save_in_memory(&Snapshot::Delta { delta: delta_of(&g, &doc) }, &SaveOptions::default()).ok().expect("saved");
        evicted.extend(c.evicted.clone());
        g = s.arena.get(c.rebase.expect("rebase")[0].0.generation()).unwrap().clone();
        gens.push(g.clone());
    }
    (s, text, gens, evicted)
}

/// The first raw view (`$keep` of the loaded root) and undo back to every earlier state give the
/// exact bytes of those states, evicted or not.
fn check_resolvable(s: &mut Session, text: &str, gens: &[std::sync::Arc<Generation>]) {
    let out = s.to_text(&Delta::Keep { sid: Sid::new(1, 0) }, &[]);
    assert!(out.text == text, "the first raw view text (empty: {})", out.text.is_empty());
    for old in gens.iter().step_by(3).chain([&gens[2]]) {
        // the webview has forgotten the evicted sids, so it sends whole nodes
        let back = s.text_of(&Snapshot::Delta { delta: Delta::from_doc(&old.doc) }, None);
        assert!(back == *old.text, "undo to generation {} changed the bytes", old.id);
        // a delta with `$keep` of its untouched blocks
        let back = s.text_of(&Snapshot::Delta { delta: delta_of(old, &old.doc) }, None);
        assert!(back == *old.text, "keep of generation {} changed the bytes", old.id);
    }
    // an undo of everything but the first edit, then a save: the bytes of that state
    let mut doc = gens[1].doc.clone();
    assert!(retype(&mut doc, "markerx", "marker"));
    let (bytes, _) = s.save_in_memory(&Snapshot::Delta { delta: delta_of(&gens[1], &doc) }, &SaveOptions::default()).ok().expect("saved");
    assert!(bytes == text.as_bytes(), "edit, undo, save writes the original bytes");
}

/// DC3, at a small scale (the arena's limits lowered): 40 saves evict the first generations; they stay
/// resolvable, and their kept texts are small differences.
#[test]
fn evicted_generations_stay_resolvable() {
    let (mut s, text, gens, evicted) = saved_often(60_000, 40, Some((600_000, 64 << 20)));
    assert!(evicted.contains(&1) && evicted.len() > 20, "the scenario evicts: {evicted:?}");
    let (cold, bytes) = s.arena.cold_stats();
    // the opened text, one whole text every 16 (R2-6), small differences
    assert!(cold == evicted.len() && bytes < text.len() * (1 + cold.div_ceil(16)) + 1000 * cold, "cold texts: {cold} generations, {bytes} bytes");
    // the hot list keeps its budget
    assert!(s.arena.get(gens[10].id).is_none() && s.arena.get(gens[40].id).is_some());
    check_resolvable(&mut s, &text, &gens);
}

/// DC3: the verifier's repro as it was (1 MB, 40 saves, the real 32 MB limit). Slow in a debug build:
/// `cargo test --release -p mdedit-core --test review_fixes -- --ignored`.
#[test]
#[ignore]
fn evicted_generations_stay_resolvable_1mb() {
    let (mut s, text, gens, evicted) = saved_often(1_000_000, 40, None);
    assert!(evicted.contains(&1) && evicted.len() >= 5, "the scenario evicts: {evicted:?}");
    check_resolvable(&mut s, &text, &gens);
}

/// DC3: beyond the cold limit the oldest difference is dropped for good; a request that still names
/// it is refused (the host's command fails, nothing is written), never emitted as "" or restyled.
#[test]
fn a_generation_dropped_for_good_is_refused() {
    let (mut s, text, gens, evicted) = saved_often(20_000, 12, Some((100_000, 30)));
    assert!(evicted.contains(&3), "{evicted:?}");
    // the loaded generation is kept whole
    assert!(s.to_text(&Delta::Keep { sid: Sid::new(1, 0) }, &[]).text == text);
    let old = gens[1].clone();
    let refused = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| s.text_of(&Snapshot::Delta { delta: Delta::from_doc(&old.doc) }, None)));
    assert!(refused.is_err());
    // the newest generations still work
    let last = gens.last().unwrap();
    assert!(s.text_of(&Snapshot::Delta { delta: Delta::from_doc(&last.doc) }, None) == *last.text);
}

/// R2-6: a cold text is rebuilt from the nearest whole text (at most 16 differences); every cold
/// entry counts at least its overhead, so empty differences cannot pile up without limit; the
/// number of cold entries is capped; and the generations parsed again for one request are capped,
/// beyond which the request is refused (never emitted as "").
#[test]
fn cold_texts_are_cheap_to_rebuild_and_every_cold_entry_counts() {
    let (mut s, text, gens, evicted) = saved_often(20_000, 60, Some((100_000, 64 << 20)));
    assert!(evicted.len() > 40, "{evicted:?}");
    for id in &evicted {
        let steps = s.arena.rebuild_steps(*id).expect("cold");
        assert!(steps <= 16, "generation {id}: {steps} differences");
    }
    let (cold, bytes) = s.arena.cold_stats();
    assert!(bytes >= 64 * cold, "{bytes} bytes for {cold} entries");
    check_resolvable(&mut s, &text, &gens);
    // The entry cap: beyond it the oldest go (the opened generation stays whole).
    let (mut s, text, gens, evicted) = saved_often(20_000, 30, Some((100_000, 64 << 20)));
    s.arena.set_count_limits(5, 8, 32 << 20);
    let mut doc = gens.last().unwrap().doc.clone();
    assert!(retype(&mut doc, "marker", "markerx"));
    s.save_in_memory(&Snapshot::Delta { delta: delta_of(gens.last().unwrap(), &doc) }, &SaveOptions::default()).ok().expect("saved");
    assert!(s.arena.cold_stats().0 <= 5, "{:?}", s.arena.cold_stats());
    assert!(s.to_text(&Delta::Keep { sid: Sid::new(1, 0) }, &[]).text == text, "the opened generation is kept");
    let old = gens[evicted.len() / 2].clone();
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| s.text_of(&Snapshot::Delta { delta: Delta::from_doc(&old.doc) }, None))).is_err(), "dropped: refused");
    // The warm cap: a request naming more evicted generations than allowed is refused; one within
    // the cap is answered, and its generations go once no request names them.
    let (mut s, _text, gens, evicted) = saved_often(20_000, 30, Some((100_000, 64 << 20)));
    s.arena.set_count_limits(4096, 2, 32 << 20);
    let named: Vec<_> = evicted.iter().take(3).map(|id| gens.iter().find(|g| g.id == *id).unwrap().clone()).collect();
    // A root of the newest generation whose blocks are `$keep`s of first blocks of old ones.
    let mut root = match Delta::from_doc(&DocNode { content: Vec::new(), ..gens.last().unwrap().doc.clone() }) {
        Delta::Node(n) => n,
        _ => unreachable!(),
    };
    root.content = named.iter().map(|g| Delta::Keep { sid: g.sids_in_order()[0] }).collect();
    let three = Delta::Node(root.clone());
    let refused = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| s.text_of(&Snapshot::Delta { delta: three.clone() }, None)));
    assert!(refused.is_err(), "three evicted generations at once, two allowed: refused");
    root.content.truncate(2);
    let two = s.text_of(&Snapshot::Delta { delta: Delta::Node(root) }, None);
    assert!(!two.is_empty());
    assert_eq!(s.arena.warm_stats().0, 2);
    let last = gens.last().unwrap();
    assert!(s.text_of(&Snapshot::Delta { delta: Delta::Keep { sid: last.doc.sid().unwrap() } }, None) == *last.text);
    assert_eq!(s.arena.warm_stats().0, 0, "no longer named: dropped again");
}

/// DC4: a pasted reference link uses the definitions of the document it goes into.
#[test]
fn a_pasted_reference_link_uses_the_documents_definitions() {
    let text = "Old\n\n[gh]: https://github.com\n";
    let (mut s, opened) = Session::open(text.as_bytes(), encoding_rs::WINDOWS_1252, None);
    let g = opened.doc.unwrap();
    let frag = mdedit_core::parse_fragment("See [GitHub][gh].", &g.defs);
    let mut doc = g.doc.clone();
    doc.content[0] = frag[0].clone();
    let (out, _) = s.save_in_memory(&Snapshot::Delta { delta: delta_of(&g, &doc) }, &SaveOptions::default()).ok().expect("saved");
    assert_eq!(String::from_utf8(out).unwrap(), "See [GitHub][gh].\n\n[gh]: https://github.com\n");
    // the definitions as the webview sends them (the `link_defs` sources), any case of the label
    let defs = mdedit_core::defs_of("[GH]: https://github.com \"Hub\"");
    let frag = mdedit_core::parse_fragment("[a][gh] [b][none]", &defs);
    let json = serde_json::to_string(&frag).unwrap();
    assert!(json.contains("\"href\":\"https://github.com\"") && json.contains("\"title\":\"Hub\""), "{json}");
    assert!(json.contains("[b][none]"), "an undefined label stays text: {json}");
}

/// DC6: an index beyond 22 bits never names another generation.
#[test]
fn a_sid_index_never_spills_into_the_generation() {
    assert_eq!(Sid::try_new(4, 1 << 22), None);
    assert_eq!(Sid::try_new(4, Sid::MAX_INDEX).map(|s| (s.generation(), s.index())), Some((4, Sid::MAX_INDEX)));
    assert!(std::panic::catch_unwind(|| Sid::new(4, 1 << 22)).is_err());
}

/// DI-6: in Shift_JIS, a line nobody touched keeps its bytes after an edit elsewhere.
#[test]
fn legacy_encodings_keep_the_bytes_of_untouched_lines() {
    let bytes = b"# A\r\n\r\n\xED\x40\r\n";
    let (mut s, opened) = Session::open(bytes, encoding_rs::SHIFT_JIS, None);
    let g = opened.doc.unwrap();
    let mut doc = g.doc.clone();
    assert!(retype(&mut doc, "A", "B"));
    let (out, _) = s.save_in_memory(&Snapshot::Delta { delta: delta_of(&g, &doc) }, &SaveOptions::default()).ok().expect("saved");
    assert_eq!(out, b"# B\r\n\r\n\xED\x40\r\n");
}

/// F-1 (part-1 report §6): a footnote definition indented under another one, whose continuation
/// line looks like a third definition, is saved byte for byte when the webview sends whole nodes
/// (as it does for generations it has forgotten, DC3), also next to an edit.
#[test]
fn nested_footnote_definitions_are_kept_when_sent_as_whole_nodes() {
    for text in ["[^a0]: x\n    [^a1]: x\n        [^a2]: x\n", "> [^a]: x\n>     [^b]: y\n>         [^c]: z\n", "- [^a]: x\n      [^b]: y\n          [^c]: z\n"] {
        let (mut s, opened) = Session::open(text.as_bytes(), encoding_rs::UTF_8, None);
        let g = opened.doc.unwrap();
        let back = s.text_of(&Snapshot::Delta { delta: Delta::from_doc(&g.doc) }, None);
        assert_eq!(back, text);
        let mut doc = g.doc.clone();
        doc.content.insert(0, mdedit_core::parse_fragment("New", &Default::default()).remove(0));
        let back = s.text_of(&Snapshot::Delta { delta: Delta::from_doc(&doc) }, None);
        assert_eq!(back, format!("New\n\n{text}"));
    }
}
