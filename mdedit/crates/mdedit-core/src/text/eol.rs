//! Line-ending statistics and the dominant ending (§8.2, B7).

use serde::{Deserialize, Serialize};

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Eol {
    #[serde(rename = "LF")]
    Lf,
    #[serde(rename = "CRLF")]
    CrLf,
    #[serde(rename = "CR")]
    Cr,
}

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

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub struct EolStats {
    pub lf: usize,
    pub crlf: usize,
    pub cr: usize,
}

impl EolStats {
    pub fn of(text: &str) -> EolStats {
        let mut s = EolStats::default();
        for (_, e) in lines(text) {
            match e {
                Some(Eol::Lf) => s.lf += 1,
                Some(Eol::CrLf) => s.crlf += 1,
                Some(Eol::Cr) => s.cr += 1,
                None => {}
            }
        }
        s
    }
    /// The most frequent ending; on a tie (also 0-0-0) CRLF (B7).
    pub fn dominant(&self) -> Eol {
        let max = self.lf.max(self.crlf).max(self.cr);
        let n = [self.lf, self.crlf, self.cr].iter().filter(|&&c| c == max).count();
        if n > 1 || self.crlf == max {
            Eol::CrLf
        } else if self.lf == max {
            Eol::Lf
        } else {
            Eol::Cr
        }
    }
    pub fn mixed(&self) -> bool {
        [self.lf, self.crlf, self.cr].iter().filter(|&&c| c > 0).count() > 1
    }
}

/// Splits text into lines: (content, ending). CRLF first, then lone CR, then LF;
/// the last line has no ending (it is empty when the text ends with one).
pub fn lines(text: &str) -> Vec<(&str, Option<Eol>)> {
    let b = text.as_bytes();
    let mut out = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'\r' => {
                let crlf = b.get(i + 1) == Some(&b'\n');
                out.push((&text[start..i], Some(if crlf { Eol::CrLf } else { Eol::Cr })));
                i += if crlf { 2 } else { 1 };
                start = i;
            }
            b'\n' => {
                out.push((&text[start..i], Some(Eol::Lf)));
                i += 1;
                start = i;
            }
            _ => i += 1,
        }
    }
    out.push((&text[start..], None));
    out
}

/// Rewrites every line ending (the "Convert line endings" command).
pub fn convert(text: &str, to: Eol) -> String {
    let mut s = String::with_capacity(text.len());
    for (c, e) in lines(text) {
        s.push_str(c);
        if e.is_some() {
            s.push_str(to.as_str());
        }
    }
    s
}

/// Raw-view text: lines joined by '\n' plus the lines whose ending is not the
/// dominant one (§4.9, `eolMarks`).
pub fn assemble(text: &str, exceptions: &[(u32, Eol)], dominant: Eol) -> String {
    let mut ex = exceptions.to_vec();
    ex.sort_by_key(|e| e.0);
    let mut k = 0;
    let mut s = String::with_capacity(text.len() + text.len() / 32);
    let parts: Vec<&str> = text.split('\n').collect();
    for (i, line) in parts.iter().enumerate() {
        s.push_str(line);
        if i + 1 < parts.len() {
            while k < ex.len() && (ex[k].0 as usize) < i {
                k += 1;
            }
            let e = if k < ex.len() && ex[k].0 as usize == i { ex[k].1 } else { dominant };
            s.push_str(e.as_str());
        }
    }
    s
}

/// The inverse of `assemble`: '\n'-joined lines and the exceptions to `dominant`.
pub fn split_exceptions(text: &str, dominant: Eol) -> (String, Vec<(u32, Eol)>) {
    let mut s = String::with_capacity(text.len());
    let mut ex = Vec::new();
    for (i, (c, e)) in lines(text).into_iter().enumerate() {
        s.push_str(c);
        if let Some(e) = e {
            s.push('\n');
            if e != dominant {
                ex.push((i as u32, e));
            }
        }
    }
    (s, ex)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dominant_and_ties() {
        assert_eq!(EolStats::of("a\nb\nc\r\nd\r\n").dominant(), Eol::CrLf);
        assert_eq!(EolStats::of("a\rb\rc\n").dominant(), Eol::Cr);
        assert_eq!(EolStats::of("abc").dominant(), Eol::CrLf);
        assert!(EolStats::of("a\rb\rc\n").mixed());
    }
    #[test]
    fn assemble_roundtrip() {
        let t = "a\r\nb\nc\rd\r\r\ne";
        let (s, ex) = split_exceptions(t, Eol::Lf);
        assert_eq!(s, "a\nb\nc\nd\n\ne");
        assert_eq!(assemble(&s, &ex, Eol::Lf), t);
    }
}
