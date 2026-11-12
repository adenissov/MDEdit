//! Line endings (B7, §4.9, §8.2): statistics, line splitting, the raw-view assembly and the conversion pass.

use crate::Eol;

impl Eol {
    pub fn as_str(self) -> &'static str {
        match self {
            Eol::Lf => "\n",
            Eol::CrLf => "\r\n",
            Eol::Cr => "\r",
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Eol::Lf => "LF",
            Eol::CrLf => "CRLF",
            Eol::Cr => "CR",
        }
    }
    pub fn from_name(s: &str) -> Option<Eol> {
        match s.to_ascii_uppercase().as_str() {
            "LF" => Some(Eol::Lf),
            "CRLF" => Some(Eol::CrLf),
            "CR" => Some(Eol::Cr),
            _ => None,
        }
    }
}

/// Counts of each ending in a text.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct EolStats {
    pub lf: usize,
    pub crlf: usize,
    pub cr: usize,
}

impl EolStats {
    pub fn of(text: &str) -> EolStats {
        let mut s = EolStats::default();
        for l in lines(text) {
            match l.eol {
                Some(Eol::Lf) => s.lf += 1,
                Some(Eol::CrLf) => s.crlf += 1,
                Some(Eol::Cr) => s.cr += 1,
                None => {}
            }
        }
        s
    }
    /// The most frequent ending; on a tie CRLF, then LF (a text without endings is a tie: CRLF).
    pub fn dominant(&self) -> Eol {
        let max = self.lf.max(self.crlf).max(self.cr);
        if self.crlf == max {
            Eol::CrLf
        } else if self.lf == max {
            Eol::Lf
        } else {
            Eol::Cr
        }
    }
    pub fn mixed(&self) -> bool {
        [self.lf, self.crlf, self.cr].iter().filter(|n| **n > 0).count() > 1
    }
}

/// One line of a text: `start..end` is the content, `eol` its ending (none on a last line without one).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Line {
    pub start: usize,
    pub end: usize,
    pub eol: Option<Eol>,
}

impl Line {
    /// Offset just after the line ending.
    pub fn next(&self) -> usize {
        self.end + self.eol.map_or(0, |e| e.as_str().len())
    }
}

/// Splits a text into lines (CRLF, lone CR and LF all end a line). A text that ends with a line ending
/// has no extra empty line; an empty text has no lines.
pub fn lines(text: &str) -> Vec<Line> {
    let b = text.as_bytes();
    let mut out = Vec::new();
    let (mut start, mut i) = (0, 0);
    while i < b.len() {
        let eol = match b[i] {
            b'\n' => Some(Eol::Lf),
            b'\r' if b.get(i + 1) == Some(&b'\n') => Some(Eol::CrLf),
            b'\r' => Some(Eol::Cr),
            _ => None,
        };
        match eol {
            Some(e) => {
                out.push(Line { start, end: i, eol: Some(e) });
                i += e.as_str().len();
                start = i;
            }
            None => i += 1,
        }
    }
    if start < b.len() {
        out.push(Line { start, end: b.len(), eol: None });
    }
    out
}

/// Start of the line that holds `pos`.
pub fn line_start(text: &str, pos: usize) -> usize {
    text.as_bytes()[..pos].iter().rposition(|b| *b == b'\n' || *b == b'\r').map_or(0, |i| i + 1)
}

/// End of the line that holds `pos` (before its line ending).
pub fn line_end(text: &str, pos: usize) -> usize {
    text.as_bytes()[pos..].iter().position(|b| *b == b'\n' || *b == b'\r').map_or(text.len(), |i| pos + i)
}

/// Length of the line ending that starts at `pos` (0 when there is none).
pub fn eol_len_at(text: &str, pos: usize) -> usize {
    let b = text.as_bytes();
    match b.get(pos) {
        Some(b'\n') => 1,
        Some(b'\r') if b.get(pos + 1) == Some(&b'\n') => 2,
        Some(b'\r') => 1,
        _ => 0,
    }
}

/// Raw view: lines joined by '\n' plus the per-line exceptions give back the text with its endings (§4.9).
/// `exceptions` holds (zero-based line, ending) for every line whose ending is not the dominant one.
pub fn assemble(text: &str, exceptions: &[(u32, Eol)], dominant: Eol) -> String {
    let mut out = String::with_capacity(text.len() + text.len() / 32);
    let mut ex = exceptions.iter().peekable();
    for (i, part) in text.split('\n').enumerate() {
        if i > 0 {
            let line = (i - 1) as u32;
            while ex.peek().is_some_and(|e| e.0 < line) {
                ex.next();
            }
            out.push_str(match ex.peek() {
                Some(e) if e.0 == line => e.1.as_str(),
                _ => dominant.as_str(),
            });
        }
        out.push_str(part);
    }
    out
}

/// The inverse of [`assemble`]: lines joined by '\n'; endings other than the dominant one are listed.
pub fn disassemble(text: &str, dominant: Eol) -> (String, Vec<(u32, Eol)>) {
    let mut joined = String::with_capacity(text.len());
    let mut exceptions = Vec::new();
    for (i, l) in lines(text).iter().enumerate() {
        joined.push_str(&text[l.start..l.end]);
        if let Some(e) = l.eol {
            joined.push('\n');
            if e != dominant {
                exceptions.push((i as u32, e));
            }
        }
    }
    (joined, exceptions)
}

/// "Convert line endings": every ending becomes `to`; nothing else changes.
pub fn convert(text: &str, to: Eol) -> String {
    let mut out = String::with_capacity(text.len());
    for l in lines(text) {
        out.push_str(&text[l.start..l.end]);
        if l.eol.is_some() {
            out.push_str(to.as_str());
        }
    }
    out
}
