//! Property-based tests of `3-tests/suite/PROPERTIES.md`, expressed through
//! the same driver protocol: a generated input, generated steps, and checks
//! (contract checks of §6 plus a few property-specific oracles that the
//! runner computes from the bytes). Nothing here knows how the core works.
//!
//! Generation uses proptest with a fixed seed. A generated case is built from
//! a vector of choices (Hypothesis style): proptest shrinks the vector, and
//! smaller choices mean simpler documents, so a failure is reported with a
//! small case that can be added to the data cases as it is.
//!
//! Implemented: P-01, P-02, P-03, P-04 (templates), P-05, P-06, P-07, P-08,
//! P-09, P-10, P-11, P-12, P-13 (subset of aspects), P-14 (top-level fenced
//! code), P-17. Not implemented: P-15, P-16 (they need a model of the table
//! and list commands, i.e. a second implementation of the editing semantics);
//! see README.md.

use crate::case::{self, Case, Strength};
use crate::checks;
use crate::encoding::{self, EncKind, Eol};
use crate::equiv;
use crate::protocol::{self, Driver};
use crate::session::{self, Transcript};
use proptest::prelude::*;
use proptest::test_runner::{Config, RngAlgorithm, TestCaseError, TestError, TestRng, TestRunner};
use serde_json::{Value, json};
use std::cell::RefCell;
use std::time::Duration;

pub struct Options {
    /// Generated inputs per property.
    pub cases: u32,
    pub seed: u64,
    /// Property IDs to run (empty: all implemented).
    pub only: Vec<String>,
    pub timeout: Duration,
}

pub struct PropReport {
    pub id: String,
    pub title: String,
    pub implemented: bool,
    pub runs: u32,
    /// Minimal failing case and the failing checks (must).
    pub failure: Option<(Value, Vec<String>)>,
    /// Number of generated cases with `should` failures (quality targets).
    pub should_failures: u32,
    pub note: String,
}

impl PropReport {
    pub fn must_failed(&self) -> bool {
        self.failure.is_some()
    }
}

/// Every property of PROPERTIES.md, and whether the runner implements it.
pub const PROPERTIES: &[(&str, &str, bool)] = &[
    ("P-01", "An unedited save is the identity on any bytes", true),
    ("P-02", "Edits undone in full restore the original bytes", true),
    ("P-03", "An edit changes only its own top-level block", true),
    ("P-04", "Inserting, deleting or moving a block never changes the meaning of the other blocks", true),
    ("P-05", "Plain-text edits change only the edited characters", true),
    ("P-06", "Typed or inserted text comes back as the same text", true),
    ("P-07", "No escape without need", true),
    ("P-08", "Line endings are conserved", true),
    ("P-09", "\"Convert line endings\" changes line endings only", true),
    ("P-10", "Encoding detection follows the B9 procedure (v1.2)", true),
    ("P-11", "Encodings round-trip, and unrepresentable characters are never lost silently", true),
    ("P-12", "A raw edit is a text replacement and nothing else", true),
    ("P-13", "New content follows the document's style (B10, B11)", true),
    ("P-14", "Source blocks contain exactly what was put into them", true),
    ("P-15", "Table commands keep the grid, the alignments and the per-table style", false),
    ("P-16", "List operations keep the list tree", false),
    ("P-17", "Undo and redo follow the two-history model", true),
];

// ---- choice source --------------------------------------------------------------

/// Reads choices; past the end every choice is 0 (the simplest option).
pub struct Src<'a> {
    v: &'a [u32],
    i: usize,
}

impl<'a> Src<'a> {
    pub fn new(v: &'a [u32]) -> Self {
        Src { v, i: 0 }
    }
    /// A number in `0..n`.
    pub fn pick(&mut self, n: usize) -> usize {
        let x = self.v.get(self.i).copied().unwrap_or(0);
        self.i += 1;
        if n <= 1 { 0 } else { x as usize % n }
    }
    pub fn range(&mut self, lo: usize, hi: usize) -> usize {
        lo + self.pick(hi - lo + 1)
    }
    pub fn chance(&mut self, pct: usize) -> bool {
        // choice 0 means "no", so shrinking removes optional features
        let x = self.v.get(self.i).copied().unwrap_or(0);
        self.i += 1;
        x != 0 && (x as usize % 100) < pct
    }
    pub fn one<'b, T>(&mut self, xs: &'b [T]) -> &'b T {
        &xs[self.pick(xs.len())]
    }
}

// ---- G-DOC (a reduced block grammar) ------------------------------------------

#[derive(Clone, Debug)]
pub struct Block {
    /// Outline word of the contract (`paragraph`, `heading:2`, `list:bullet`, ...).
    pub kind: String,
    /// Source lines without endings.
    pub lines: Vec<String>,
    /// Unique words that are plain visible text of this block.
    pub words: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct Doc {
    pub blocks: Vec<Block>,
    /// Blank lines after each block (the last value: trailing blank lines).
    pub gaps: Vec<usize>,
    /// Line ending of every line, in order.
    pub eols: Vec<Eol>,
    pub final_eol: bool,
    /// 1-based input line ranges of the blocks.
    pub ranges: Vec<(usize, usize)>,
    pub text: String,
}

struct Words(usize);
impl Words {
    fn next(&mut self) -> String {
        self.0 += 1;
        format!("w{}x", self.0)
    }
}

fn gen_block(s: &mut Src, w: &mut Words, first: bool, prev_kind: &str) -> Block {
    let mut words = Vec::new();
    let word = |w: &mut Words, words: &mut Vec<String>| {
        let x = w.next();
        words.push(x.clone());
        x
    };
    let k = s.pick(11);
    match k {
        1 => {
            let level = s.range(1, 6);
            let a = word(w, &mut words);
            let b = word(w, &mut words);
            let closing = if s.chance(30) { format!(" {}", "#".repeat(level)) } else { String::new() };
            Block { kind: format!("heading:{level}"), lines: vec![format!("{} {a} {b}{closing}", "#".repeat(level))], words }
        }
        2 => {
            let level = s.range(1, 2);
            let a = word(w, &mut words);
            let b = word(w, &mut words);
            let u = if level == 1 { "=".repeat(s.range(3, 6)) } else { "-".repeat(s.range(3, 6)) };
            Block { kind: format!("heading:{level}"), lines: vec![format!("{a} {b}"), u], words }
        }
        3 if prev_kind != "list:bullet" => {
            let m = *s.one(&["-", "*", "+"]);
            let n = s.range(1, 3);
            let lines = (0..n).map(|_| format!("{m} {} {}", word(w, &mut words), word(w, &mut words))).collect();
            Block { kind: "list:bullet".into(), lines, words }
        }
        4 if prev_kind != "list:ordered" => {
            let d = *s.one(&[".", ")"]);
            let start = s.range(1, 3);
            let n = s.range(1, 3);
            let lines = (0..n).map(|i| format!("{}{d} {} {}", start + i, word(w, &mut words), word(w, &mut words))).collect();
            Block { kind: "list:ordered".into(), lines, words }
        }
        5 => {
            let n = s.range(1, 2);
            let p = if s.chance(30) { ">" } else { "> " };
            let lines = (0..n).map(|_| format!("{p}{} {}", word(w, &mut words), word(w, &mut words))).collect();
            Block { kind: "quote".into(), lines, words }
        }
        6 => {
            let ch = if s.chance(30) { '~' } else { '`' };
            let len = s.range(3, 5);
            let fence: String = std::iter::repeat_n(ch, len).collect();
            let info = *s.one(&["", "rust", "py"]);
            let mut lines = vec![format!("{fence}{info}")];
            for _ in 0..s.range(1, 3) {
                lines.push(format!("let {} = 1;", w.next()));
            }
            lines.push(fence);
            let kind = if info.is_empty() { "code".to_string() } else { format!("code:{info}") };
            Block { kind, lines, words }
        }
        7 if !first => {
            let hr = *s.one(&["***", "___", "* * *", "- - -"]);
            Block { kind: "hr".into(), lines: vec![hr.into()], words }
        }
        8 => {
            let a = word(w, &mut words);
            let b = word(w, &mut words);
            let c = word(w, &mut words);
            let d = word(w, &mut words);
            let lines = if s.chance(50) {
                vec![format!("| {a} | {b} |"), "| --- | --- |".into(), format!("| {c} | {d} |")]
            } else {
                vec![format!("{a} | {b}"), "--|--".into(), format!("{c} | {d}")]
            };
            Block { kind: "table".into(), lines, words }
        }
        9 => Block { kind: "math".into(), lines: vec!["$$".into(), format!("x_{} = y", s.range(1, 9)), "$$".into()], words },
        _ => {
            // paragraph of 1-3 lines, some words formatted
            let n = s.range(1, 3);
            let mut lines = Vec::new();
            for _ in 0..n {
                let a = word(w, &mut words);
                let b = w.next();
                let c = word(w, &mut words);
                let fmt = match s.pick(4) {
                    1 => format!("*{b}*"),
                    2 => format!("**{b}**"),
                    3 => format!("`{b}`"),
                    _ => {
                        words.push(b.clone());
                        b
                    }
                };
                lines.push(format!("{a} {fmt} {c}"));
            }
            Block { kind: "paragraph".into(), lines, words }
        }
    }
}

/// Generates a document of `min..=max` blocks with document-level line-ending style.
pub fn gen_doc(s: &mut Src, min: usize, max: usize) -> Doc {
    let n = s.range(min, max);
    let mut w = Words(0);
    let mut blocks: Vec<Block> = Vec::new();
    for i in 0..n {
        let prev = blocks.last().map(|b| b.kind.clone()).unwrap_or_default();
        blocks.push(gen_block(s, &mut w, i == 0, &prev));
    }
    let gaps: Vec<usize> = (0..n).map(|i| if i + 1 < n { s.range(1, 2) } else if s.chance(30) { s.range(1, 2) } else { 0 }).collect();
    let style = s.pick(4); // 0 LF, 1 CRLF, 2 mixed LF/CRLF, 3 mixed with CR
    let final_eol = !s.chance(25);
    assemble(blocks, gaps, style, final_eol, s)
}

fn assemble(blocks: Vec<Block>, gaps: Vec<usize>, style: usize, final_eol: bool, s: &mut Src) -> Doc {
    let mut lines: Vec<String> = Vec::new();
    let mut ranges = Vec::new();
    for (b, g) in blocks.iter().zip(&gaps) {
        let start = lines.len() + 1;
        lines.extend(b.lines.iter().cloned());
        ranges.push((start, lines.len()));
        for _ in 0..*g {
            lines.push(String::new());
        }
    }
    // without a final line ending, trailing blank lines cannot exist
    if !final_eol {
        while lines.len() > 1 && lines.last().map(|l| l.is_empty()).unwrap_or(false) {
            lines.pop();
        }
    }
    let mut eols = Vec::new();
    let mut text = String::new();
    for (i, l) in lines.iter().enumerate() {
        text.push_str(l);
        let last = i + 1 == lines.len();
        if last && !final_eol {
            eols.push(Eol::None);
            break;
        }
        let e = match style {
            0 => Eol::Lf,
            1 => Eol::CrLf,
            2 => *s.one(&[Eol::Lf, Eol::Lf, Eol::CrLf]),
            _ => *s.one(&[Eol::Lf, Eol::CrLf, Eol::Cr]),
        };
        // a lone CR followed by an empty line ending in LF would read as one CRLF
        let e = if e == Eol::Lf && l.is_empty() && eols.last() == Some(&Eol::Cr) { Eol::Cr } else { e };
        text.push_str(match e {
            Eol::Lf => "\n",
            Eol::CrLf => "\r\n",
            Eol::Cr => "\r",
            Eol::None => "",
        });
        eols.push(e);
    }
    Doc { blocks, gaps, eols, final_eol, ranges, text }
}

/// The outline comrak (with B14-B16) gives; used to discard documents that do
/// not parse as intended.
pub fn reference_outline(text: &str) -> Vec<String> {
    use comrak::nodes::{ListType, NodeValue};
    let (fm, rest) = equiv::split_front_matter(text);
    let arena = comrak::Arena::new();
    let opts = equiv::comrak_options();
    let root = comrak::parse_document(&arena, rest, &opts);
    equiv::apply_b15(&arena, root, rest);
    equiv::apply_b16(&arena, root);
    let mut out = Vec::new();
    if fm.is_some() {
        out.push("front_matter".to_string());
    }
    let mut prev_defs = false;
    for n in root.children() {
        let v = n.data.borrow().value.clone();
        let word = match v {
            NodeValue::Heading(h) => format!("heading:{}", h.level),
            NodeValue::Paragraph => "paragraph".into(),
            NodeValue::BlockQuote => "quote".into(),
            NodeValue::Alert(a) => format!("alert:{}", a.alert_type.default_title().to_lowercase()),
            NodeValue::List(l) => {
                let task = n.children().any(|i| matches!(i.data.borrow().value, NodeValue::TaskItem(_)));
                if task {
                    "list:task".into()
                } else if l.list_type == ListType::Ordered {
                    "list:ordered".into()
                } else {
                    "list:bullet".into()
                }
            }
            NodeValue::CodeBlock(c) => {
                let lang = c.info.split_whitespace().next().unwrap_or("").to_string();
                match lang.as_str() {
                    "math" => "math".into(),
                    "mermaid" => "diagram".into(),
                    "" => "code".into(),
                    l => format!("code:{l}"),
                }
            }
            NodeValue::Math(_) => "math".into(),
            NodeValue::HtmlBlock(_) => "html".into(),
            NodeValue::Table(_) => "table".into(),
            NodeValue::ThematicBreak => "hr".into(),
            NodeValue::FootnoteDefinition(_) => "footnote_definition".into(),
            _ => "other".into(),
        };
        // a paragraph holding only display math is the math block `$$...$$`
        let word = if word == "paragraph" {
            let kids: Vec<_> = n.children().collect();
            if kids.len() == 1 && matches!(&kids[0].data.borrow().value, NodeValue::Math(m) if m.display_math) { "math".into() } else { word }
        } else {
            word
        };
        let _ = &mut prev_defs;
        out.push(word);
    }
    out
}

fn doc_ok(d: &Doc) -> bool {
    let want: Vec<String> = d.blocks.iter().map(|b| b.kind.clone()).collect();
    reference_outline(&d.text) == want
}

/// A document that parses as intended (falls back to plain paragraphs).
pub fn gen_good_doc(s: &mut Src, min: usize, max: usize) -> Doc {
    for _ in 0..4 {
        let d = gen_doc(s, min, max);
        if doc_ok(&d) && d.blocks.iter().any(|b| !b.words.is_empty()) {
            return d;
        }
    }
    // paragraphs only, LF
    let mut w = Words(0);
    let blocks: Vec<Block> = (0..min.max(1))
        .map(|_| {
            let a = w.next();
            let b = w.next();
            Block { kind: "paragraph".into(), lines: vec![format!("{a} {b}")], words: vec![a, b] }
        })
        .collect();
    let gaps = (0..blocks.len()).map(|i| if i + 1 < blocks.len() { 1 } else { 0 }).collect();
    assemble(blocks, gaps, 0, true, s)
}

// ---- running a generated case -----------------------------------------------------

/// A property-specific oracle over the transcript (besides the contract checks).
type Oracle = Box<dyn Fn(&Case, &Transcript) -> Result<(), String>>;

pub struct Gen {
    pub case: Value,
    pub oracles: Vec<(String, Oracle)>,
    /// A second session whose saved bytes must equal the first one's (P-17, P-12).
    pub twin: Option<Value>,
}

impl Gen {
    fn new(case: Value) -> Self {
        Gen { case, oracles: Vec::new(), twin: None }
    }
}

fn mk(id: &str, n: u32, input: Value, steps: Vec<Value>, expect: Vec<Value>) -> Value {
    json!({"id": format!("{id}-GEN-{n:03}"), "title": format!("generated by {id}"), "input": input, "steps": steps, "expect": expect})
}

fn to_case(v: &Value) -> Result<Case, String> {
    case::parse_case(v, std::path::Path::new("."), "properties", std::path::Path::new("<generated>"))
}

/// Runs one generated case; returns must failures and the should-failure count.
fn execute(driver: &mut dyn Driver, g: &Gen, timeout: Duration) -> (Vec<String>, usize) {
    let case = match to_case(&g.case) {
        Ok(c) => c,
        Err(e) => return (vec![format!("generator produced an invalid case: {e}")], 0),
    };
    let t = session::run_case(driver, &case, timeout);
    let results = checks::evaluate(&case, &t);
    let mut must = Vec::new();
    if let Some(Err(e)) = &t.open {
        must.push(format!("open: {e}"));
    } else if let Some(a) = &t.aborted {
        must.push(a.clone());
    }
    let mut should = 0;
    for r in &results {
        if !r.pass {
            if r.strength == Strength::Must {
                let d: String = r.detail.clone().unwrap_or_default().chars().take(600).collect();
                must.push(format!("{} [{}]: {d}", r.check, r.index));
            } else {
                should += 1;
            }
        }
    }
    if t.aborted.is_none() {
        for (name, o) in &g.oracles {
            if let Err(e) = o(&case, &t) {
                must.push(format!("{name}: {e}"));
            }
        }
    }
    if let (Some(twin), true) = (&g.twin, must.is_empty()) {
        match to_case(twin) {
            Err(e) => must.push(format!("generator produced an invalid twin case: {e}")),
            Ok(tc) => {
                let t2 = session::run_case(driver, &tc, timeout);
                let a = last_written(&case, &t);
                let b = last_written(&tc, &t2);
                match (a, b) {
                    (Some(a), Some(b)) if a == b => {}
                    (Some(a), Some(b)) => must.push(format!("the two sessions saved different bytes: {}", checks::byte_difference(&b, &a))),
                    (_, None) => must.push(format!("the reference session did not save ({:?})", t2.aborted)),
                    (None, _) => must.push("the session did not save".into()),
                }
            }
        }
    }
    (must, should)
}

fn last_written(case: &Case, t: &Transcript) -> Option<Vec<u8>> {
    let i = case.last_save()?;
    t.step(i).ok()?.save.as_ref()?.written.clone()
}

fn written_text(case: &Case, t: &Transcript) -> Result<(Vec<u8>, String), String> {
    let i = case.last_save().ok_or("no save")?;
    let save = t.step(i)?.save.as_ref().ok_or("no save result")?;
    let out = checks::output_view(case, i, save);
    let bytes = out.bytes.ok_or("nothing written")?.to_vec();
    Ok((bytes, out.text.unwrap_or_default()))
}

type Generator = fn(&mut Src, u32) -> Gen;

pub fn generator(id: &str) -> Option<Generator> {
    Some(match id {
        "P-01" => p01,
        "P-02" => p02,
        "P-03" => p03,
        "P-04" => p04,
        "P-05" => p05,
        "P-06" => p06,
        "P-07" => p07,
        "P-08" => p08,
        "P-09" => p09,
        "P-10" => p10,
        "P-11" => p11,
        "P-12" => p12,
        "P-13" => p13,
        "P-14" => p14,
        "P-17" => p17,
        _ => return None,
    })
}

/// Generates one case of a property from a choice vector (also for tests).
pub fn generate(id: &str, choices: &[u32], n: u32) -> Option<Gen> {
    let g = generator(id)?;
    Some(g(&mut Src::new(choices), n))
}

pub fn run_all(driver: &mut dyn Driver, opts: &Options) -> Vec<PropReport> {
    let mut out = Vec::new();
    for (id, title, implemented) in PROPERTIES {
        if !opts.only.is_empty() && !opts.only.iter().any(|o| o.eq_ignore_ascii_case(id)) {
            continue;
        }
        if !implemented {
            out.push(PropReport {
                id: id.to_string(),
                title: title.to_string(),
                implemented: false,
                runs: 0,
                failure: None,
                should_failures: 0,
                note: "not implemented in the runner (needs a model of the editing commands; see README.md)".into(),
            });
            continue;
        }
        out.push(run_property(driver, id, title, opts));
    }
    out
}

fn seed_bytes(seed: u64, id: &str) -> [u8; 32] {
    let mut b = [0u8; 32];
    b[..8].copy_from_slice(&seed.to_le_bytes());
    for (i, c) in id.bytes().enumerate() {
        b[8 + i % 24] ^= c;
    }
    b
}

pub fn run_property(driver: &mut dyn Driver, id: &str, title: &str, opts: &Options) -> PropReport {
    let make = generator(id).expect("implemented property");
    let config = Config { cases: opts.cases, max_shrink_iters: 256, failure_persistence: None, ..Config::default() };
    let mut runner = TestRunner::new_with_rng(config, TestRng::from_seed(RngAlgorithm::ChaCha, &seed_bytes(opts.seed, id)));
    let driver = RefCell::new(driver);
    let counter = RefCell::new(0u32);
    let should = RefCell::new(0u32);
    let last_fail: RefCell<Option<Vec<String>>> = RefCell::new(None);
    let strategy = proptest::collection::vec(any::<u32>(), 0..160);
    let result = runner.run(&strategy, |choices| {
        let n = {
            let mut c = counter.borrow_mut();
            *c += 1;
            *c
        };
        let g = make(&mut Src::new(&choices), n);
        let mut d = driver.borrow_mut();
        let (must, sh) = execute(&mut **d, &g, opts.timeout);
        if sh > 0 {
            *should.borrow_mut() += 1;
        }
        if must.is_empty() {
            Ok(())
        } else {
            *last_fail.borrow_mut() = Some(must.clone());
            Err(TestCaseError::fail(must.join("\n")))
        }
    });
    let runs = *counter.borrow();
    let failure = match result {
        Ok(()) => None,
        Err(TestError::Fail(_, minimal)) => {
            let g = make(&mut Src::new(&minimal), 0);
            // re-run the minimal case to report its own failures
            let mut d = driver.borrow_mut();
            let (must, _) = execute(&mut **d, &g, opts.timeout);
            let reasons = if must.is_empty() { last_fail.borrow().clone().unwrap_or_default() } else { must };
            Some((g.case, reasons))
        }
        Err(TestError::Abort(why)) => Some((Value::Null, vec![format!("property run aborted: {why}")])),
    };
    let should_failures = *should.borrow();
    PropReport { id: id.into(), title: title.into(), implemented: true, runs, failure, should_failures, note: String::new() }
}

pub fn summary(reports: &[PropReport]) -> String {
    let mut s = String::from("properties (PROPERTIES.md):\n");
    for r in reports {
        let status = if !r.implemented {
            "not implemented".to_string()
        } else if let Some((case, why)) = &r.failure {
            let first: String = why.first().cloned().unwrap_or_default().lines().next().unwrap_or("").chars().take(100).collect();
            let id = case.get("id").and_then(Value::as_str).unwrap_or("?");
            format!("FAIL after {} run(s), minimal case {id}: {first}", r.runs)
        } else {
            format!("ok ({} runs{})", r.runs, if r.should_failures > 0 { format!(", {} with should failures", r.should_failures) } else { String::new() })
        };
        s.push_str(&format!("  {} {:<60} {status}\n", r.id, r.title.chars().take(60).collect::<String>()));
    }
    s
}

pub fn to_json(reports: &[PropReport]) -> Value {
    Value::Array(
        reports
            .iter()
            .map(|r| {
                json!({"id": r.id, "title": r.title, "implemented": r.implemented, "runs": r.runs, "passed": r.implemented && r.failure.is_none(),
                       "should_failures": r.should_failures, "note": r.note,
                       "minimal_failing_case": r.failure.as_ref().map(|f| f.0.clone()),
                       "failures": r.failure.as_ref().map(|f| f.1.clone())})
            })
            .collect(),
    )
}

// ---- helpers for the generators ------------------------------------------------------

fn text_input(t: &str, file_name: &str) -> Value {
    json!({"text": t, "file_name": file_name})
}

fn b64_input(b: &[u8], file_name: &str) -> Value {
    json!({"base64": protocol::b64(b), "file_name": file_name})
}

fn must(check: &str, mut fields: Value) -> Value {
    fields["check"] = json!(check);
    fields["strength"] = json!("must");
    fields
}

fn should(check: &str, mut fields: Value) -> Value {
    fields["check"] = json!(check);
    fields["strength"] = json!("should");
    fields
}

fn eol_str(e: Eol) -> &'static str {
    match e {
        Eol::Lf => "\n",
        Eol::CrLf => "\r\n",
        Eol::Cr => "\r",
        Eol::None => "",
    }
}

/// The B2 range of block `k`: its lines and the blank lines that separate it
/// from its neighbours (trailing blank lines at the end are not separating).
fn b2_range(d: &Doc, k: usize) -> (usize, usize) {
    let (a, b) = d.ranges[k];
    let from = if k == 0 { a } else { d.ranges[k - 1].1 + 1 };
    let to = if k + 1 < d.blocks.len() { d.ranges[k + 1].0 - 1 } else { b };
    (from, to)
}

/// A reference to top-level block `k` by its first word (never a nested node).
fn top_ref(d: &Doc, k: usize) -> Value {
    let kind = match d.blocks[k].kind.split(':').next().unwrap() {
        "paragraph" => "paragraph",
        "heading" => "heading",
        "list" => "list",
        "quote" => "quote",
        "table" => "table",
        _ => "block",
    };
    json!({"containing": d.blocks[k].words[0], "kind": kind})
}

fn editable_blocks(d: &Doc) -> Vec<usize> {
    (0..d.blocks.len()).filter(|&i| !d.blocks[i].words.is_empty()).collect()
}

fn byte_stats(text: &str) -> (usize, usize, usize) {
    let mut c = (0, 0, 0);
    for e in encoding::line_endings(text) {
        match e {
            Eol::Lf => c.0 += 1,
            Eol::CrLf => c.1 += 1,
            Eol::Cr => c.2 += 1,
            Eol::None => {}
        }
    }
    c
}

/// G-BYTES, reduced: biased byte strings up to 600 bytes.
fn gen_bytes(s: &mut Src) -> Vec<u8> {
    let n = s.range(0, 40);
    let mut v = Vec::new();
    for _ in 0..n {
        match s.pick(12) {
            0..=3 => v.extend_from_slice(s.one(&[&b"text "[..], b"# h", b"- a", b"---", b"> q", b"|a|", b"```", b"*x*", b"$x$"])),
            4 => v.extend_from_slice(s.one(&[&b"\r\n"[..], b"\n", b"\r", b"\r\r\n", b"\n\r"])),
            5 => v.extend_from_slice(s.one(&[&[0xEF, 0xBB, 0xBF][..], &[0xFF, 0xFE], &[0xFE, 0xFF]])),
            6 => v.push(0),
            7 => v.push(0x80 + s.pick(128) as u8),
            8 => v.extend_from_slice(s.one(&[&[0xE2, 0x82][..], &[0xC3], &[0xF0, 0x9F, 0x98]])),
            9 => v.extend_from_slice(s.one(&[&[0x00, 0xD8][..], &[0xDC, 0x00], &[0x41, 0x00]])),
            _ => v.push(b'a' + s.pick(26) as u8),
        }
    }
    if s.chance(30) {
        let bom: &[u8] = s.one(&[&[0xEF, 0xBB, 0xBF][..], &[0xFF, 0xFE], &[0xFE, 0xFF]]);
        let mut b = bom.to_vec();
        b.extend(v);
        v = b;
    }
    v
}

const ANSI: &[&str] = &["windows-1252", "windows-1251", "windows-1250", "windows-1253", "utf-8"];

/// A text in a given encoding that B9 detects as that encoding.
fn gen_encoded(s: &mut Src) -> (Vec<u8>, &'static str, EncKind, bool, String) {
    // PROPERTIES.md v1.4: a single-byte file is constrained so that B9 detects its encoding, so it is
    // never UTF-8 with stray bytes (B9a). Such a draw is replaced by another.
    loop {
        let r = gen_encoded_once(s);
        if !matches!(r.2, EncKind::Legacy(_)) || encoding::decode_b9a(&r.0, r.1).is_none() {
            return r;
        }
    }
}

fn gen_encoded_once(s: &mut Src) -> (Vec<u8>, &'static str, EncKind, bool, String) {
    let d = gen_good_doc(s, 1, 3);
    let base = d.text.clone();
    match s.pick(8) {
        0 => (base.as_bytes().to_vec(), "windows-1252", EncKind::Utf8, false, base),
        1 => {
            let mut b = vec![0xEF, 0xBB, 0xBF];
            b.extend(base.as_bytes());
            (b, "windows-1252", EncKind::Utf8, true, base)
        }
        2 | 3 => {
            let le = s.pick(2) == 0;
            let k = if le { EncKind::Utf16Le } else { EncKind::Utf16Be };
            let bom = s.pick(2) == 0;
            (encoding::encode_with_bom(&base, k, bom).unwrap(), "windows-1252", k, bom, base)
        }
        x => {
            // single-byte: add characters of the code page so that the bytes are not UTF-8
            let (label, extra) = match x {
                4 => ("windows-1252", "café crème"),
                5 => ("windows-1251", "Привет мир"),
                6 => ("windows-1250", "Łódź żółw"),
                _ => ("windows-1253", "Καλημέρα"),
            };
            let t = format!("{extra} {base}");
            let k = EncKind::from_label(label).unwrap();
            (encoding::encode(&t, k).unwrap(), label, k, false, t)
        }
    }
}

// ---- the properties ------------------------------------------------------------

/// P-01: open then save writes exactly the input bytes (also after view switches).
fn p01(s: &mut Src, n: u32) -> Gen {
    let file = *s.one(&["doc.md", "doc.markdown", "notes.txt"]);
    let ansi = *s.one(ANSI);
    let bytes = if s.pick(2) == 0 { gen_bytes(s) } else { gen_encoded(s).0 };
    let mut steps = Vec::new();
    for _ in 0..s.pick(4) {
        steps.push(json!({"op":"switch_view"}));
    }
    steps.push(json!({"op":"save"}));
    let mut c = mk("P-01", n, b64_input(&bytes, file), steps, vec![must("bytes_equal_input", json!({})), must("status", json!({"value":"saved"}))]);
    c["open"] = json!({"system_ansi": ansi});
    Gen::new(c)
}

/// One formatted-view edit that keeps a unique word findable (for P-02, P-17).
fn formatted_edit(s: &mut Src, d: &Doc, used: &mut Vec<String>) -> Option<Value> {
    let words: Vec<&String> = d.blocks.iter().flat_map(|b| &b.words).filter(|w| !used.contains(w)).collect();
    if words.is_empty() {
        return None;
    }
    let w = words[s.pick(words.len())].clone();
    used.push(w.clone());
    Some(match s.pick(3) {
        0 => json!({"op":"replace","select":w,"with":format!("{w}r")}),
        1 => json!({"op":"toggle_mark","select":w,"mark":*s.one(&["bold","italic","strike","code"])}),
        _ => json!({"op":"type","at":{"after":w},"text":" typed"}),
    })
}

fn raw_edit(s: &mut Src, d: &Doc, used: &mut Vec<String>) -> Option<Value> {
    let words: Vec<&String> = d.blocks.iter().flat_map(|b| &b.words).filter(|w| !used.contains(w)).collect();
    if words.is_empty() {
        return None;
    }
    let w = words[s.pick(words.len())].clone();
    used.push(w.clone());
    let with = s.one(&["R", "two\nlines", "", "*x*", "\n\n# new\n"]).to_string();
    Some(json!({"op":"raw_replace","find":w,"with":format!("{w}{with}")}))
}

/// P-02: n edits then undo until the history is empty: the input bytes.
fn p02(s: &mut Src, n: u32) -> Gen {
    let d = gen_good_doc(s, 2, 5);
    let mut used = Vec::new();
    let mut steps = Vec::new();
    let mut undos = 0;
    match s.pick(4) {
        0 => {
            for _ in 0..s.range(1, 4) {
                if let Some(e) = formatted_edit(s, &d, &mut used) {
                    steps.push(e);
                    undos += 1;
                }
            }
        }
        1 => {
            steps.push(json!({"op":"switch_view"}));
            for _ in 0..s.range(1, 4) {
                if let Some(e) = raw_edit(s, &d, &mut used) {
                    steps.push(e);
                    undos += 1;
                }
            }
        }
        2 => {
            for _ in 0..s.range(0, 2) {
                if let Some(e) = formatted_edit(s, &d, &mut used) {
                    steps.push(e);
                    undos += 1;
                }
            }
            steps.push(json!({"op":"switch_view"}));
            let mut raw = 0;
            for _ in 0..s.range(1, 3) {
                if let Some(e) = raw_edit(s, &d, &mut used) {
                    steps.push(e);
                    raw += 1;
                }
            }
            steps.push(json!({"op":"switch_view"}));
            // B20: the visit to raw view is one entry in formatted view
            if raw > 0 {
                undos += 1;
            }
        }
        _ => {
            if let Some(e) = formatted_edit(s, &d, &mut used) {
                steps.push(e);
                undos += 1;
            }
            steps.push(json!({"op":"convert_eol","to":*s.one(&["LF","CRLF"])}));
            undos += 1;
        }
    }
    if s.chance(50) && undos > 0 {
        steps.push(json!({"op":"undo","count":undos}));
        // redo k then undo k
        if s.chance(50) {
            steps.push(json!({"op":"redo","count":1}));
            steps.push(json!({"op":"undo"}));
        }
    } else {
        for _ in 0..undos {
            steps.push(json!({"op":"undo"}));
        }
    }
    steps.push(json!({"op":"save"}));
    Gen::new(mk("P-02", n, text_input(&d.text, "doc.md"), steps, vec![must("bytes_equal_input", json!({}))]))
}

/// A plain-text edit of a word in block `k` (P-03, P-05): the step and the expected text.
fn word_edit(s: &mut Src, d: &Doc, k: usize) -> (Value, String) {
    let words = &d.blocks[k].words;
    let w = words[s.pick(words.len())].clone();
    let alphabet = ["Z", "new", "two words", "x9", ""];
    let mut with = alphabet[s.pick(alphabet.len())].to_string();
    if with.is_empty() {
        with = "q".into();
    }
    let new_text = d.text.replacen(&w, &with, 1);
    (json!({"op":"replace","select":w,"with":with}), new_text)
}

/// P-03: an edit in block k changes only block k and its separating blank lines.
fn p03(s: &mut Src, n: u32) -> Gen {
    let d = gen_good_doc(s, 3, 6);
    let ed = editable_blocks(&d);
    let k = ed[s.pick(ed.len())];
    let (step, new_text) = word_edit(s, &d, k);
    let (a, b) = b2_range(&d, k);
    let expect = vec![must("unchanged_except", json!({"lines":[a,b]})), must("equivalent_to", json!({"markdown": new_text}))];
    Gen::new(mk("P-03", n, text_input(&d.text, "doc.md"), vec![step, json!({"op":"save"})], expect))
}

/// P-05: the same edit; exact bytes are the quality target (should), meaning must.
fn p05(s: &mut Src, n: u32) -> Gen {
    let d = gen_good_doc(s, 1, 5);
    let ed = editable_blocks(&d);
    let k = ed[s.pick(ed.len())];
    let (step, new_text) = word_edit(s, &d, k);
    let expect = vec![should("bytes", json!({"text": new_text})), must("equivalent_to", json!({"markdown": new_text}))];
    Gen::new(mk("P-05", n, text_input(&d.text, "doc.md"), vec![step, json!({"op":"save"})], expect))
}

/// Markdown that reads as the literal text `t`: every ASCII punctuation escaped.
pub fn escape_all(t: &str) -> String {
    let mut o = String::new();
    for c in t.chars() {
        if c.is_ascii_punctuation() {
            o.push('\\');
        }
        if c == '\u{a0}' {
            o.push_str("&nbsp;");
        } else {
            o.push(c);
        }
    }
    o
}

fn gen_text(s: &mut Src) -> String {
    let frags = [
        "*", "_", "`", "~", "[", "]", "(", ")", "<", ">", "&", "#", "+", "-", "=", "|", "\\", "!", ":", ".", "$", "^", "1.", "1)", "[x]",
        "[!NOTE]", "www.a.co", "http://a.co", "bob@a.co", "&amp;", "<b>", "---", "===", "```", "$x$", "$5 and $6", "\u{a0}", "word", "a",
        "7", " ",
    ];
    let n = s.range(1, 8);
    let mut t = String::new();
    for _ in 0..n {
        t.push_str(frags[s.pick(frags.len())]);
        if s.chance(40) {
            t.push(' ');
        }
    }
    let t = t.trim().to_string();
    if t.is_empty() { "word".into() } else { t }
}

/// Inserts a new paragraph after block `k` in the Markdown of `d` (target for equivalent_to).
fn insert_after(d: &Doc, k: usize, md: &str) -> String {
    let lines: Vec<&str> = encoding::split_lines(d.text.as_bytes(), encoding::Unit::Byte).into_iter().map(|(l, _)| std::str::from_utf8(l).unwrap()).collect();
    let end = d.ranges[k].1;
    let mut o: String = lines[..end].concat();
    if !o.ends_with('\n') && !o.ends_with('\r') {
        o.push('\n');
    }
    // after a lone CR a pushed LF joins it into one CRLF (no blank line)
    o.push(if o.ends_with('\r') { '\r' } else { '\n' });
    o.push_str(md);
    o.push_str("\n\n");
    o.push_str(&lines[end..].concat());
    o
}

/// P-06: inserted text comes back as the same text, of the intended kind.
fn p06(s: &mut Src, n: u32) -> Gen {
    let d = gen_good_doc(s, 1, 3);
    let ed = editable_blocks(&d);
    let k = ed[s.pick(ed.len())];
    let after = top_ref(&d, k);
    let t = gen_text(s);
    let target = insert_after(&d, k, &escape_all(&t));
    let steps = vec![json!({"op":"insert_block","after":after,"block":{"kind":"paragraph","text":t}}), json!({"op":"save"})];
    let mut expect = vec![must("equivalent_to", json!({"markdown": target}))];
    if t.contains('\u{a0}') {
        expect.push(must("contains", json!({"text": "&nbsp;"})));
    }
    Gen::new(mk("P-06", n, text_input(&d.text, "doc.md"), steps, expect))
}

/// P-07: text that already reads literally is written unescaped.
fn p07(s: &mut Src, n: u32) -> Gen {
    let pool = ["snake_case_name", "2 * 3 * 4", "#hashtag", "a|b", "C:\\dir\\file", "1.5", "[[wiki]]", "x < y", "==text==", ":smile:", "+1", "<3", "a_b_c"];
    let t = pool[s.pick(pool.len())].to_string();
    let d = gen_good_doc(s, 1, 2);
    let ed = editable_blocks(&d);
    let k = ed[s.pick(ed.len())];
    let after = top_ref(&d, k);
    // literal check with the reference renderer: t alone is a paragraph with text t
    let lit = equiv::render_body(&format!("{t}\n")) == equiv::normalize_html(&format!("<p>{}</p>", t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")));
    let expect = if lit {
        vec![must("contains", json!({"text": t})), must("equivalent_to", json!({"markdown": insert_after(&d, k, &t)}))]
    } else {
        vec![must("equivalent_to", json!({"markdown": insert_after(&d, k, &escape_all(&t))}))]
    };
    let steps = vec![json!({"op":"insert_block","after":after,"block":{"kind":"paragraph","text":t}}), json!({"op":"save"})];
    Gen::new(mk("P-07", n, text_input(&d.text, "doc.md"), steps, expect))
}

/// P-08: line endings are conserved by edits other than convert_eol.
fn p08(s: &mut Src, n: u32) -> Gen {
    let d = gen_good_doc(s, 2, 5);
    let ed = editable_blocks(&d);
    let k = ed[s.pick(ed.len())];
    let w = d.blocks[k].words[0].clone();
    let splittable = matches!(d.blocks[k].kind.split(':').next(), Some("paragraph" | "quote" | "list"));
    let step = match if splittable { s.pick(4) } else { s.pick(2) } {
        0 => json!({"op":"replace","select":w,"with":"edited"}),
        1 => json!({"op":"insert_block","after":top_ref(&d, k),"block":{"kind":"paragraph","text":"Inserted"}}),
        2 => json!({"op":"enter","at":{"before":w}}),
        _ => json!({"op":"shift_enter","at":{"after":w}}),
    };
    let input = d.text.clone();
    let mut g = Gen::new(mk("P-08", n, text_input(&d.text, "doc.md"), vec![step, json!({"op":"save"})], vec![]));
    g.oracles.push((
        "line endings conserved".into(),
        Box::new(move |c, t| {
            let (_, out) = written_text(c, t)?;
            let dom = encoding::dominant_eol(&input);
            let (a, b) = (byte_stats(&input), byte_stats(&out));
            let pairs = [(Eol::Lf, a.0, b.0), (Eol::CrLf, a.1, b.1), (Eol::Cr, a.2, b.2)];
            for (e, i, o) in pairs {
                if e != dom && o > i {
                    return Err(format!("{} endings grew from {i} to {o} (dominant {})", e.name(), dom.name()));
                }
            }
            let ends = |t: &str| t.ends_with('\n') || t.ends_with('\r');
            if ends(&input) != ends(&out) {
                return Err(format!("final line ending: input {}, output {}", ends(&input), ends(&out)));
            }
            let trailing = |t: &str| {
                let ls = encoding::split_lines(t.as_bytes(), encoding::Unit::Byte);
                ls.iter().rev().take_while(|(l, _)| l.iter().all(|c| *c == b'\r' || *c == b'\n')).count()
            };
            if trailing(&input) != trailing(&out) {
                return Err(format!("trailing blank lines: input {}, output {}", trailing(&input), trailing(&out)));
            }
            Ok(())
        }),
    ));
    g
}

/// The P-09 tokenizer: CRLF first, then lone CR, then LF.
pub fn convert_eol(text: &str, to: &str) -> String {
    let mut o = String::new();
    for (l, e) in encoding::split_lines(text.as_bytes(), encoding::Unit::Byte) {
        let cut = match e {
            Eol::CrLf => 2,
            Eol::None => 0,
            _ => 1,
        };
        o.push_str(std::str::from_utf8(&l[..l.len() - cut]).unwrap());
        if e != Eol::None {
            o.push_str(if to == "LF" { "\n" } else { "\r\n" });
        }
    }
    o
}

/// P-09: convert_eol replaces every ending and nothing else, in the original encoding.
fn p09(s: &mut Src, n: u32) -> Gen {
    let d = gen_good_doc(s, 1, 4);
    let mut text = d.text.clone();
    if s.chance(40) {
        text.push_str(s.one(&["a\r\r\nb", "\n\r\n\r", "x\r\n\r\n\ry"]));
    }
    let to = *s.one(&["LF", "CRLF"]);
    let twice = s.chance(30);
    let (enc, bom) = *s.one(&[(EncKind::Utf8, false), (EncKind::Utf8, true), (EncKind::Utf16Le, true), (EncKind::Utf16Be, true)]);
    let bytes = encoding::encode_with_bom(&text, enc, bom).unwrap();
    let expected = encoding::encode_with_bom(&convert_eol(&text, to), enc, bom).unwrap();
    let mut steps = vec![json!({"op":"convert_eol","to":to})];
    if twice {
        steps.push(json!({"op":"convert_eol","to":to}));
    }
    steps.push(json!({"op":"save"}));
    let expect = vec![must("bytes", json!({"base64": protocol::b64(&expected)}))];
    Gen::new(mk("P-09", n, b64_input(&bytes, "doc.md"), steps, expect))
}

/// P-10: detection equals the reference B9 v1.2, including the boundaries. Inputs that are UTF-8
/// with stray bytes (B9a, v1.4) are left to the suite's cases: they are drawn again.
fn p10(s: &mut Src, n: u32) -> Gen {
    let ansi = *s.one(ANSI);
    let mut bytes = p10_bytes(s);
    while encoding::decode_b9a(&bytes, ansi).is_some() {
        bytes = p10_bytes(s);
    }
    let r = encoding::detect_b9(&bytes, ansi);
    let expect = vec![must("detected", json!({"encoding": r.enc.label(), "bom": r.bom, "lossy": r.lossy}))];
    let mut c = mk("P-10", n, b64_input(&bytes, "doc.md"), vec![], expect);
    c["open"] = json!({"system_ansi": ansi});
    Gen::new(c)
}

fn p10_bytes(s: &mut Src) -> Vec<u8> {
    match s.pick(4) {
        0 => gen_bytes(s),
        1 => gen_encoded(s).0,
        2 => {
            // zero bytes x 64 == sample length, and one less
            let len = 64 * s.range(1, 8);
            let zeros = len / 64 - s.pick(2);
            let mut v = vec![b'a'; len];
            for z in 0..zeros {
                v[(2 * z + 1).min(len - 1)] = 0;
            }
            v
        }
        _ => {
            // 95 % of the zero bytes on one parity, and just below
            let mut v = vec![b'b'; 400];
            let odd = 19 * s.range(1, 2);
            let even = odd / 19 + s.pick(2);
            for z in 0..odd {
                v[2 * z + 1] = 0;
            }
            for z in 0..even {
                v[300 + 2 * z] = 0;
            }
            v
        }
    }
}

/// P-11: inserted characters are saved in the file's encoding, or the save asks.
fn p11(s: &mut Src, n: u32) -> Gen {
    let (bytes, ansi, enc, bom, text) = gen_encoded(s);
    let ins = s.one(&["plain", "€", "Ω", "→", "Привет", "żółw", "😀", "é"]).to_string();
    // the edit: in raw view, after the first word of the text
    let anchor: String = text.split_whitespace().next().unwrap_or("").to_string();
    let new_text = text.replacen(&anchor, &format!("{anchor} {ins}"), 1);
    let steps0 = vec![json!({"op":"switch_view"}), json!({"op":"raw_replace","find":anchor,"with":format!("{anchor} {ins}")}), json!({"op":"save"})];
    let mut steps = steps0.clone();
    let mut expect = Vec::new();
    match encoding::encode(&new_text, enc) {
        Ok(_) => {
            let out = encoding::encode_with_bom(&new_text, enc, bom).unwrap();
            expect.push(must("status", json!({"value":"saved"})));
            expect.push(must("bytes", json!({"base64": protocol::b64(&out)})));
            expect.push(must("output_encoding", json!({"encoding": enc.label(), "bom": bom})));
        }
        Err(bad) => {
            let chars: Vec<String> = bad.iter().map(|c| c.to_string()).collect();
            expect.push(must("status", json!({"value":"needs-encoding-choice","chars":chars,"after_step":2})));
            expect.push(must("file_unchanged", json!({"after_step":2})));
            if s.pick(2) == 0 {
                steps.push(json!({"op":"answer","choice":"utf8"}));
                expect.push(must("status", json!({"value":"saved"})));
                expect.push(must("bytes", json!({"base64": protocol::b64(new_text.as_bytes())})));
                expect.push(must("output_encoding", json!({"encoding":"utf-8","bom":false})));
            } else {
                steps.push(json!({"op":"answer","choice":"cancel"}));
                expect.push(must("file_unchanged", json!({"after_step":3})));
            }
        }
    }
    let mut c = mk("P-11", n, b64_input(&bytes, "doc.md"), steps, expect);
    c["open"] = json!({"system_ansi": ansi});
    Gen::new(c)
}

/// Raw replacement on decoded text: `\n` in `find` matches any line ending;
/// `\n` in `with` is the dominant ending.
pub fn raw_replace(text: &str, find: &str, with: &str) -> Option<String> {
    #[derive(PartialEq)]
    enum U<'a> {
        C(char),
        E(&'a str),
    }
    let mut units: Vec<(usize, usize, U)> = Vec::new(); // (start, end, unit)
    let b = text.as_bytes();
    let mut i = 0;
    for (p, c) in text.char_indices() {
        if p < i {
            continue;
        }
        if c == '\r' && b.get(p + 1) == Some(&b'\n') {
            units.push((p, p + 2, U::E("\r\n")));
            i = p + 2;
        } else if c == '\r' || c == '\n' {
            units.push((p, p + 1, U::E(&text[p..p + 1])));
            i = p + 1;
        } else {
            units.push((p, p + c.len_utf8(), U::C(c)));
            i = p + c.len_utf8();
        }
    }
    let pat: Vec<char> = find.chars().collect();
    if pat.is_empty() {
        return None;
    }
    'outer: for st in 0..units.len() {
        if st + pat.len() > units.len() {
            break;
        }
        for (k, pc) in pat.iter().enumerate() {
            let ok = match &units[st + k].2 {
                U::C(c) => c == pc,
                U::E(_) => *pc == '\n',
            };
            if !ok {
                continue 'outer;
            }
        }
        let from = units[st].0;
        let to = units[st + pat.len() - 1].1;
        let dom = eol_str(encoding::dominant_eol(text));
        return Some(format!("{}{}{}", &text[..from], with.replace('\n', dom), &text[to..]));
    }
    None
}

/// P-12: a raw edit writes the input with exactly that replacement.
fn p12(s: &mut Src, n: u32) -> Gen {
    let d = gen_good_doc(s, 1, 4);
    let text = d.text.clone();
    // find: a word, or a word plus the line ending after its line
    let words: Vec<&String> = d.blocks.iter().flat_map(|b| &b.words).collect();
    let find = if words.is_empty() || s.chance(30) {
        let lines: Vec<&str> = text.split(['\n', '\r']).filter(|l| !l.is_empty()).collect();
        let l = lines[s.pick(lines.len())];
        if text.contains(&format!("{l}\n")) || text.contains(&format!("{l}\r")) { format!("{l}\n") } else { l.to_string() }
    } else {
        words[s.pick(words.len())].clone()
    };
    let with = s.one(&["X", "", "---", "```", "> ", "\n\n", "a\nb", "| t |"]).to_string();
    let Some(expected) = raw_replace(&text, &find, &with) else {
        return p01(s, n);
    };
    let back = s.chance(40);
    let mut steps = vec![json!({"op":"switch_view"}), json!({"op":"raw_replace","find":find,"with":with})];
    if back {
        steps.push(json!({"op":"switch_view"}));
    }
    steps.push(json!({"op":"save"}));
    Gen::new(mk("P-12", n, text_input(&text, "doc.md"), steps, vec![must("bytes", json!({"text": expected}))]))
}

/// P-13 (subset of aspects): new content follows the document's style.
fn p13(s: &mut Src, n: u32) -> Gen {
    let a = "w1x";
    let b = "w2x";
    let (text, step, regex) = match s.pick(6) {
        0 => {
            // emphasis delimiter `_` inferred from the document
            (format!("Some _old_ text and _more_.\n\n{a} {b}\n"), json!({"op":"toggle_mark","select":b,"mark":"italic"}), format!(r"(^|\n){a} _{b}_\r?\n"))
        }
        1 => (format!("Some __old__ text.\n\n{a} {b}\n"), json!({"op":"toggle_mark","select":b,"mark":"bold"}), format!(r"(^|\n){a} __{b}__\r?\n")),
        2 => {
            let m = *s.one(&["+", "*"]);
            (
                format!("{m} one\n{m} two\n\nmiddle\n\n{a} {b}\n"),
                json!({"op":"wrap","block":{"containing":b,"kind":"paragraph"},"in":"bullet_list"}),
                format!(r"(^|\n)\{m} {a} {b}\r?\n"),
            )
        }
        3 => {
            let hr = *s.one(&["***", "___", "* * *"]);
            (
                format!("{a}\n\n{hr}\n\n{b}\n"),
                json!({"op":"insert_block","after":{"containing":b,"kind":"paragraph"},"block":{"kind":"hr"}}),
                format!(r"{b}\r?\n\r?\n{}(\r?\n|$)", regex_escape(hr)),
            )
        }
        4 => {
            let f = *s.one(&["~~~", "````"]);
            (
                format!("{f}\ncode\n{f}\n\n{a} {b}\n"),
                json!({"op":"insert_block","after":{"containing":b,"kind":"paragraph"},"block":{"kind":"code","language":"","code":"new"}}),
                format!(r"{b}\r?\n\r?\n{f}\r?\nnew\r?\n{f}(\r?\n|$)"),
            )
        }
        _ => {
            // no evidence: defaults (`*` emphasis)
            (format!("{a} {b}\n"), json!({"op":"toggle_mark","select":b,"mark":"italic"}), format!(r"^{a} \*{b}\*\r?\n$"))
        }
    };
    let expect = vec![must("matches", json!({"regex": regex}))];
    Gen::new(mk("P-13", n, text_input(&text, "doc.md"), vec![step, json!({"op":"save"})], expect))
}

fn regex_escape(s: &str) -> String {
    let mut o = String::new();
    for c in s.chars() {
        if "\\^$.|?*+()[]{}".contains(c) {
            o.push('\\');
        }
        o.push(c);
    }
    o
}

/// P-14: a top-level fenced code block receives content c by source_replace.
fn p14(s: &mut Src, n: u32) -> Gen {
    let mut d = gen_good_doc(s, 1, 3);
    // put a fenced code block in a random place
    let ch = if s.chance(30) { '~' } else { '`' };
    let len = s.range(3, 6);
    let fence: String = std::iter::repeat_n(ch, len).collect();
    let k = s.pick(d.blocks.len() + 1);
    let code = Block { kind: "code:txt".into(), lines: vec![format!("{fence}txt"), "old".into(), fence.clone()], words: vec![] };
    let mut blocks = d.blocks.clone();
    blocks.insert(k, code);
    // address the inserted block by its ordinal among the code blocks
    let ordinal = 1 + blocks[..k].iter().filter(|b| b.kind.starts_with("code")).count();
    let gaps = (0..blocks.len()).map(|i| if i + 1 < blocks.len() { 1 } else { 0 }).collect();
    d = assemble(blocks, gaps, 0, true, s);
    if !doc_ok(&d) {
        return p01(s, n);
    }
    let pool = ["plain", "", "```", "~~~~", "````` x", "> quote", "- item", "1. one", "# h", "    four", "\tTab", "trail  ", "$$", "---", "...", "<!--"];
    let c: Vec<String> = (0..s.range(0, 5)).map(|_| pool[s.pick(pool.len())].to_string()).collect();
    // [""] and [] both give `with: ""`; the empty source has no content line
    let c: Vec<String> = if c.len() == 1 && c[0].is_empty() { vec![] } else { c };
    let content = c.join("\n");
    // target: a fence longer than any run of the fence character in c
    let longest = c.iter().map(|l| l.trim_start().chars().take_while(|x| *x == ch).count()).max().unwrap_or(0);
    let tf: String = std::iter::repeat_n(ch, len.max(longest + 1)).collect();
    let mut target_block = format!("{tf}txt\n");
    for l in &c {
        target_block.push_str(l);
        target_block.push('\n');
    }
    target_block.push_str(&tf);
    let lines: Vec<&str> = encoding::split_lines(d.text.as_bytes(), encoding::Unit::Byte).into_iter().map(|(l, _)| std::str::from_utf8(l).unwrap()).collect();
    let (a, b) = d.ranges[k];
    let mut target: String = lines[..a - 1].concat();
    target.push_str(&target_block);
    target.push('\n');
    target.push_str(&lines[b..].concat());
    let steps = vec![json!({"op":"source_replace","block":{"source":ordinal,"kind":"code"},"with":content}), json!({"op":"save"})];
    // lines outside the block keep their bytes; the fence lines may change (lengthened)
    let ranges = vec![[a, b]];
    let expect = vec![
        must("equivalent_to", json!({"markdown": target})),
        must("unchanged_except", json!({"lines": ranges})),
        must("fidelity_warning", json!({"value": false})),
    ];
    Gen::new(mk("P-14", n, text_input(&d.text, "doc.md"), steps, expect))
}

/// P-04 (templates): insert or delete a block next to hazardous neighbours.
fn p04(s: &mut Src, n: u32) -> Gen {
    // (input, step, target Markdown with the same meaning)
    let t = match s.pick(8) {
        0 => ("Text\n".to_string(), json!({"op":"insert_block","after":{"containing":"Text","kind":"paragraph"},"block":{"kind":"hr"}}), "Text\n\n***\n"),
        1 => ("<div>\nx\n</div>\n".to_string(), json!({"op":"insert_block","after":{"source":1,"kind":"html"},"block":{"kind":"paragraph","text":"After"}}), "<div>\nx\n</div>\n\nAfter\n"),
        2 => ("- a\n- b\n".to_string(), json!({"op":"insert_block","after":{"containing":"a","kind":"list"},"block":{"kind":"list","style":"bullet","items":["c"]}}), "- a\n- b\n\n* c\n"),
        3 => ("Intro\n\n---\n\ntext\n\n---\n".to_string(), json!({"op":"delete_block","block":{"containing":"Intro","kind":"paragraph"}}), "***\n\ntext\n\n***\n"),
        4 => ("- a\n\np\n\n- b\n".to_string(), json!({"op":"delete_block","block":{"containing":"p","kind":"paragraph"}}), "- a\n\n* b\n"),
        5 => ("- a\n\np\n\n    code\n".to_string(), json!({"op":"delete_block","block":{"containing":"p","kind":"paragraph"}}), "- a\n\n```\ncode\n```\n"),
        6 => ("# Title\n\nOne\n\nTwo\n".to_string(), json!({"op":"move_block","block":{"containing":"Two","kind":"paragraph"},"before":{"containing":"One","kind":"paragraph"}}), "# Title\n\nTwo\n\nOne\n"),
        _ => ("First\n\nLast\n".to_string(), json!({"op":"insert_block","before":{"containing":"First","kind":"paragraph"},"block":{"kind":"heading","level":2,"text":"Head"}}), "## Head\n\nFirst\n\nLast\n"),
    };
    let (input, step, target) = t;
    let expect = vec![must("equivalent_to", json!({"markdown": target}))];
    Gen::new(mk("P-04", n, text_input(&input, "doc.md"), vec![step, json!({"op":"save"})], expect))
}

/// The B20 model of P-17. Edits act on distinct unique words, so they commute
/// and the document is described by the set of edits in effect. A history
/// entry is a delta (edits added or removed); a visit to the other view
/// arrives in this view as one entry holding the visit's net delta (none when
/// the visit changed nothing); a new entry clears that view's redo stack.
#[derive(Default)]
pub struct B20Model {
    /// Net count per edit (index into `edits`): 0 or 1.
    state: Vec<i32>,
    pub edits: Vec<Value>,
    done: [Vec<Vec<(usize, i32)>>; 2],
    undone: [Vec<Vec<(usize, i32)>>; 2],
    visit: Vec<(usize, i32)>,
    pub view: usize,
}

impl B20Model {
    fn apply(&mut self, delta: &[(usize, i32)], sign: i32) {
        for &(e, d) in delta {
            self.state[e] += d * sign;
            self.visit.push((e, d * sign));
        }
    }
    pub fn edit(&mut self, e: Value) {
        self.edits.push(e);
        self.state.push(0);
        let delta = vec![(self.edits.len() - 1, 1)];
        self.apply(&delta, 1);
        self.done[self.view].push(delta);
        self.undone[self.view].clear();
    }
    /// Returns false when there is nothing to undo.
    pub fn undo(&mut self) -> bool {
        let Some(d) = self.done[self.view].pop() else { return false };
        self.apply(&d, -1);
        self.undone[self.view].push(d);
        true
    }
    pub fn redo(&mut self) -> bool {
        let Some(d) = self.undone[self.view].pop() else { return false };
        self.apply(&d, 1);
        self.done[self.view].push(d);
        true
    }
    pub fn switch(&mut self) {
        let other = 1 - self.view;
        let mut net: Vec<(usize, i32)> = Vec::new();
        for &(e, d) in &self.visit {
            match net.iter_mut().find(|x| x.0 == e) {
                Some(x) => x.1 += d,
                None => net.push((e, d)),
            }
        }
        net.retain(|x| x.1 != 0);
        if !net.is_empty() {
            self.done[other].push(net);
            self.undone[other].clear();
        }
        self.visit.clear();
        self.view = other;
    }
    /// The edits in effect, in the order they were first made.
    pub fn in_effect(&self) -> Vec<Value> {
        (0..self.edits.len()).filter(|&i| self.state[i] > 0).map(|i| self.edits[i].clone()).collect()
    }
}

/// P-17: an interleaving of edits, view switches, undo and redo saves the same
/// bytes as a fresh session that performs only the edits in effect (B20).
fn p17(s: &mut Src, n: u32) -> Gen {
    let d = gen_good_doc(s, 2, 4);
    let mut used = Vec::new();
    let mut m = B20Model::default();
    let mut steps = Vec::new();
    for _ in 0..s.range(2, 12) {
        match s.pick(5) {
            0 | 1 => {
                let e = if m.view == 0 { formatted_edit(s, &d, &mut used) } else { raw_edit(s, &d, &mut used) };
                if let Some(e) = e {
                    steps.push(e.clone());
                    m.edit(e);
                }
            }
            2 => {
                steps.push(json!({"op":"switch_view"}));
                m.switch();
            }
            3 => {
                if m.undo() {
                    steps.push(json!({"op":"undo"}));
                }
            }
            _ => {
                if m.redo() {
                    steps.push(json!({"op":"redo"}));
                }
            }
        }
    }
    steps.push(json!({"op":"save"}));
    // the fresh session: each edit in effect, in the view it was made in
    let mut twin_steps = Vec::new();
    let mut tv = 0;
    for e in m.in_effect() {
        let need = if e["op"] == "raw_replace" { 1 } else { 0 };
        if tv != need {
            twin_steps.push(json!({"op":"switch_view"}));
            tv = need;
        }
        twin_steps.push(e);
    }
    twin_steps.push(json!({"op":"save"}));
    let mut g = Gen::new(mk("P-17", n, text_input(&d.text, "doc.md"), steps, vec![must("status", json!({"value":"saved"}))]));
    g.twin = Some(mk("P-17", n, text_input(&d.text, "doc.md"), twin_steps, vec![]));
    g
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_documents_parse_as_intended() {
        let mut ok = 0;
        for seed in 0..300u32 {
            let v: Vec<u32> = (0..120u32).map(|i| seed.wrapping_mul(2654435761).wrapping_add(i.wrapping_mul(40503)) ^ (i << 7)).collect();
            let d = gen_doc(&mut Src::new(&v), 1, 6);
            if doc_ok(&d) {
                ok += 1;
            }
            let g = gen_good_doc(&mut Src::new(&v), 1, 6);
            assert!(doc_ok(&g), "{:?}", g.text);
        }
        assert!(ok > 200, "only {ok} of 300 generated documents parse as intended");
    }

    #[test]
    fn every_generator_produces_valid_cases() {
        for (id, _, implemented) in PROPERTIES {
            if !implemented {
                assert!(generator(id).is_none());
                continue;
            }
            for seed in 0..60u32 {
                let v: Vec<u32> = (0..160u32).map(|i| seed.wrapping_mul(747796405).wrapping_add(i.wrapping_mul(2891336453)) >> 3).collect();
                let g = generate(id, &v, seed).unwrap();
                to_case(&g.case).unwrap_or_else(|e| panic!("{id}: {e}: {}", g.case));
                if let Some(t) = &g.twin {
                    to_case(t).unwrap();
                }
            }
            // the empty choice vector is the simplest case
            let g = generate(id, &[], 0).unwrap();
            to_case(&g.case).unwrap();
        }
    }

    #[test]
    fn raw_replace_semantics() {
        assert_eq!(raw_replace("a\r\nb\nc", "a\nb", "x").unwrap(), "xc".replace('c', "\nc"));
        assert_eq!(raw_replace("a\r\nb\r\nc", "b", "1\n2").unwrap(), "a\r\n1\r\n2\r\nc");
        assert_eq!(raw_replace("abc", "z", "y"), None);
    }

    #[test]
    fn convert_eol_tokenizer() {
        assert_eq!(convert_eol("a\r\r\nb", "LF"), "a\n\nb");
        assert_eq!(convert_eol("\n\r\n\r", "CRLF"), "\r\n\r\n\r\n");
    }

    #[test]
    fn escape_all_reads_literally() {
        for t in ["*a*", "1. x", "# h", "[x](y)", "<b>", "a\\b", "www.a.co", "$x$", "`c`", "|a|", "---"] {
            let md = escape_all(t);
            let want = equiv::normalize_html(&format!("<p>{}</p>", t.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")));
            assert_eq!(equiv::render_body(&md), want, "{t} -> {md}");
        }
    }

    #[test]
    fn b20_model() {
        let e = |i: u32| json!({"op":"replace","select":format!("w{i}x"),"with":"z"});
        // formatted edit, switch, raw edit x2, switch, undo: the raw visit is undone as one step
        let mut m = B20Model::default();
        m.edit(e(1));
        m.switch();
        m.edit(e(2));
        m.edit(e(3));
        m.switch();
        assert!(m.undo());
        assert_eq!(m.in_effect(), vec![e(1)]);
        assert!(m.redo());
        assert_eq!(m.in_effect(), vec![e(1), e(2), e(3)]);
        assert!(m.undo() && m.undo());
        assert!(m.in_effect().is_empty());
        // a visit that changes nothing adds no entry
        let mut m = B20Model::default();
        m.edit(e(1));
        m.switch();
        m.switch();
        assert!(m.undo());
        assert!(!m.undo());
        assert!(m.in_effect().is_empty());
        // raw edit, switch, undo in formatted view, switch back: raw view received the undo as a visit
        let mut m = B20Model::default();
        m.switch();
        m.edit(e(1));
        m.switch();
        assert!(m.undo());
        m.switch();
        assert!(m.undo()); // undoes the formatted visit, which re-applies e1
        assert_eq!(m.in_effect(), vec![e(1)]);
        // a new edit clears the redo stack
        let mut m = B20Model::default();
        m.edit(e(1));
        assert!(m.undo());
        m.edit(e(2));
        assert!(!m.redo());
        assert_eq!(m.in_effect(), vec![e(2)]);
    }
}
