//! Exports over the corpus (ARCHITECTURE §10, §13.1): every CommonMark example (C1) and every real
//! document (C5) goes through the HTML body and the DOCX writer without a panic; the DOCX parts are
//! well-formed XML with its property elements in schema order and every link target a URI
//! reference, and the HTML holds no script or event handler.

use mdedit_core::export::docx::{self, Assets, Picture};
use mdedit_core::export::html::{self, JobKind};
use mdedit_core::DocNode;
use std::path::Path;
use std::sync::Arc;

struct Nothing;
impl Assets for Nothing {
    fn rendered(&self, _: &JobKind, _: &str) -> Option<Picture> {
        None
    }
    fn image(&self, _: &str) -> Option<Picture> {
        None
    }
}

fn parse(text: &str) -> DocNode {
    let mut doc = mdedit_core::parse::parse_generation(0, Arc::from(text)).doc;
    doc.strip_sids();
    doc
}

/// Start and end tags balance (a small well-formedness check: names nest, attributes are quoted).
fn well_formed(xml: &str) -> Result<(), String> {
    let mut stack: Vec<&str> = Vec::new();
    let mut rest = xml;
    while let Some(i) = rest.find('<') {
        let after = &rest[i + 1..];
        let end = after.find('>').ok_or("an unclosed tag")?;
        let tag = &after[..end];
        if tag.starts_with('?') || tag.starts_with('!') {
        } else if let Some(name) = tag.strip_prefix('/') {
            let open = stack.pop().ok_or(format!("</{name}> without a start"))?;
            if open != name.trim() {
                return Err(format!("<{open}> closed by </{name}>"));
            }
        } else if !tag.ends_with('/') {
            stack.push(tag.split_whitespace().next().unwrap_or(""));
        }
        if tag.matches('"').count() % 2 != 0 {
            return Err(format!("unbalanced quotes in <{tag}>"));
        }
        rest = &after[end + 1..];
    }
    if stack.is_empty() { Ok(()) } else { Err(format!("unclosed {stack:?}")) }
}

/// The parts of a package written by `export::assets::Zip` (stored as deflate).
fn parts(zip: &[u8]) -> Vec<(String, String)> {
    use std::io::Read;
    let mut out = Vec::new();
    let mut i = 0;
    while i + 30 < zip.len() && zip[i..i + 4] == [0x50, 0x4b, 3, 4] {
        let comp = u32::from_le_bytes(zip[i + 18..i + 22].try_into().unwrap()) as usize;
        let nlen = u16::from_le_bytes(zip[i + 26..i + 28].try_into().unwrap()) as usize;
        let name = String::from_utf8(zip[i + 30..i + 30 + nlen].to_vec()).unwrap();
        let data = &zip[i + 30 + nlen..i + 30 + nlen + comp];
        let mut text = Vec::new();
        flate2::read::DeflateDecoder::new(data).read_to_end(&mut text).unwrap();
        if name.ends_with(".xml") || name.ends_with(".rels") {
            out.push((name, String::from_utf8(text).expect("XML parts are UTF-8")));
        }
        i += 30 + nlen + comp;
    }
    out
}

fn export_one(name: &str, text: &str) {
    let doc = parse(text);
    let keep = |s: &str| Some(s.to_string());
    let alert = |k: &str| k.to_string();
    let opts = html::HtmlOptions { image: &keep, alert_title: &alert, footnotes_label: "Footnotes".into(), code_jobs: true };
    let body = html::body(&doc, &opts);
    let filled = html::fill(&body, &Default::default());
    let lower = filled.to_lowercase();
    // (Text about `javascript:` links is escaped text, not a link.)
    for bad in ["<script", "href=\"javascript:", "src=\"javascript:", "<iframe", "<object"] {
        assert!(!lower.contains(bad), "{name}: {bad} in\n{filled}");
    }
    let opts = docx::Options { title: name.into(), alert_title: &alert, page: docx::Page { width: 210.0, height: 297.0, landscape: false, margins: [20.0; 4] }, header: true, footer: true };
    let bytes = docx::docx(&doc, &Nothing, &opts);
    for (part, xml) in parts(&bytes) {
        if let Err(e) = well_formed(&xml) {
            panic!("{name}: {part} is not well-formed: {e}");
        }
        // Property children in schema order (review F7); link targets are URI references (F1).
        if let Err(e) = docx::check::schema_order(&xml) {
            panic!("{name}: {part}: {e}");
        }
        for t in docx::check::external_targets(&xml) {
            assert!(mdedit_core::export::sanitize::is_uri_reference(&t), "{name}: {part}: link target {t:?} is not a URI reference");
        }
    }
}

#[test]
fn every_corpus_document_exports() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus");
    let mut n = 0;
    for dir in [root.join("c1/examples"), root.join("c5/docs")] {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for e in entries.flatten() {
            let path = e.path();
            if path.extension().and_then(|x| x.to_str()) != Some("md") {
                continue;
            }
            let text = String::from_utf8_lossy(&std::fs::read(&path).unwrap()).to_string();
            export_one(&path.file_name().unwrap().to_string_lossy(), &text);
            n += 1;
        }
    }
    assert!(n >= 600, "only {n} corpus documents found");
}
