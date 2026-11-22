//! Encodings, BOMs, the reference B9 detection, and line splitting.
//!
//! Everything here is computed by the runner itself from bytes; nothing is
//! taken from the driver. B9 is implemented exactly as TEST-CONTRACT v1.2
//! states it (it is also the oracle of property P-10).

use encoding_rs::Encoding;

/// An encoding as the contract names it (WHATWG labels).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EncKind {
    Utf8,
    Utf16Le,
    Utf16Be,
    /// A single-byte (or other non-Unicode) WHATWG encoding.
    Legacy(&'static Encoding),
}

impl EncKind {
    /// Resolves a WHATWG label (`utf-8`, `utf-16le`, `windows-1252`, `latin1`, ...).
    /// `utf-8-bom` is not a WHATWG label and is handled by [`save_as_target`].
    pub fn from_label(label: &str) -> Option<EncKind> {
        let enc = Encoding::for_label(label.trim().as_bytes())?;
        Some(Self::from_encoding(enc))
    }

    pub fn from_encoding(enc: &'static Encoding) -> EncKind {
        if enc == encoding_rs::UTF_8 {
            EncKind::Utf8
        } else if enc == encoding_rs::UTF_16LE {
            EncKind::Utf16Le
        } else if enc == encoding_rs::UTF_16BE {
            EncKind::Utf16Be
        } else {
            EncKind::Legacy(enc)
        }
    }

    /// The canonical WHATWG name (`UTF-8`, `UTF-16LE`, `windows-1252`).
    pub fn name(&self) -> &'static str {
        match self {
            EncKind::Utf8 => "UTF-8",
            EncKind::Utf16Le => "UTF-16LE",
            EncKind::Utf16Be => "UTF-16BE",
            EncKind::Legacy(e) => e.name(),
        }
    }

    /// The lower-case label used in reports (`utf-8`, `utf-16le`, `windows-1252`).
    pub fn label(&self) -> String {
        self.name().to_ascii_lowercase()
    }

    pub fn bom(&self) -> &'static [u8] {
        match self {
            EncKind::Utf8 => &[0xEF, 0xBB, 0xBF],
            EncKind::Utf16Le => &[0xFF, 0xFE],
            EncKind::Utf16Be => &[0xFE, 0xFF],
            EncKind::Legacy(_) => &[],
        }
    }

    /// Width of a code unit for line splitting.
    pub fn unit(&self) -> Unit {
        match self {
            EncKind::Utf16Le => Unit::U16Le,
            EncKind::Utf16Be => Unit::U16Be,
            _ => Unit::Byte,
        }
    }
}

/// Two labels name the same encoding.
pub fn same_encoding(a: &str, b: &str) -> bool {
    match (EncKind::from_label(a), EncKind::from_label(b)) {
        (Some(x), Some(y)) => x == y,
        _ => false,
    }
}

/// The BOM at the start of `bytes`, if any (UTF-8 first, then UTF-16 LE, BE).
pub fn sniff_bom(bytes: &[u8]) -> Option<EncKind> {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        Some(EncKind::Utf8)
    } else if bytes.starts_with(&[0xFF, 0xFE]) {
        Some(EncKind::Utf16Le)
    } else if bytes.starts_with(&[0xFE, 0xFF]) {
        Some(EncKind::Utf16Be)
    } else {
        None
    }
}

/// The system ANSI code page the runner simulates (contract §4): a WHATWG
/// label; `utf-8` (code page 65001) or an unknown label means windows-1252.
pub fn system_ansi(label: &str) -> &'static Encoding {
    match Encoding::for_label(label.trim().as_bytes()) {
        Some(e) if e != encoding_rs::UTF_8 && e != encoding_rs::UTF_16LE && e != encoding_rs::UTF_16BE => e,
        _ => encoding_rs::WINDOWS_1252,
    }
}

/// Result of the reference B9 detection.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Detection {
    pub enc: EncKind,
    pub bom: bool,
    pub lossy: bool,
    /// Decoded text, BOM removed, replacement characters where lossy.
    pub text: String,
    /// UTF-8 with stray bytes (B9a, v1.4): the number of stray bytes; 0 for every other file.
    pub stray: usize,
}

/// B9 v1.2, step by step.
pub fn detect_b9(bytes: &[u8], ansi_label: &str) -> Detection {
    if let Some(enc) = sniff_bom(bytes) {
        let body = &bytes[enc.bom().len()..];
        let (text, lossy) = decode(body, enc);
        return Detection { enc, bom: true, lossy, text, stray: 0 };
    }
    if let Some(enc) = utf16_without_bom(bytes) {
        let (text, lossy) = decode(bytes, enc);
        debug_assert!(!lossy);
        return Detection { enc, bom: false, lossy, text, stray: 0 };
    }
    if let Ok(s) = std::str::from_utf8(bytes) {
        return Detection { enc: EncKind::Utf8, bom: false, lossy: false, text: s.to_string(), stray: 0 };
    }
    if let Some((text, stray)) = decode_b9a(bytes, ansi_label) {
        return Detection { enc: EncKind::Utf8, bom: false, lossy: false, text, stray };
    }
    let enc = EncKind::Legacy(system_ansi(ansi_label));
    let (text, lossy) = decode(bytes, enc);
    Detection { enc, bom: false, lossy, text, stray: 0 }
}

/// B9a (v1.4): the length of the well-formed multi-byte UTF-8 sequence at the start of `b`
/// (Unicode Table 3-7), 0 when none starts there.
fn b9a_sequence(b: &[u8]) -> usize {
    let cont = |i: usize, lo: u8, hi: u8| matches!(b.get(i), Some(x) if *x >= lo && *x <= hi);
    let (len, lo, hi) = match b.first() {
        Some(0xC2..=0xDF) => (2, 0x80, 0xBF),
        Some(0xE0) => (3, 0xA0, 0xBF),
        Some(0xE1..=0xEC) | Some(0xEE..=0xEF) => (3, 0x80, 0xBF),
        Some(0xED) => (3, 0x80, 0x9F),
        Some(0xF0) => (4, 0x90, 0xBF),
        Some(0xF1..=0xF3) => (4, 0x80, 0xBF),
        Some(0xF4) => (4, 0x80, 0x8F),
        _ => return 0,
    };
    if cont(1, lo, hi) && (2..len).all(|i| cont(i, 0x80, 0xBF)) { len } else { 0 }
}

/// B9a (v1.4): a file without a BOM that is not valid UTF-8 is "UTF-8 with stray bytes" when it
/// has V >= 1 well-formed multi-byte sequences and I <= V bytes outside them. Then it is read as
/// UTF-8 with each stray byte decoded on its own in the stray code page (the system ANSI code page
/// when it is single-byte, else windows-1252). Returns the text and I; `None` when B9a does not apply.
pub fn decode_b9a(bytes: &[u8], ansi_label: &str) -> Option<(String, usize)> {
    if sniff_bom(bytes).is_some() || std::str::from_utf8(bytes).is_ok() {
        return None;
    }
    let ansi = system_ansi(ansi_label);
    let cp = if ansi.is_single_byte() { ansi } else { encoding_rs::WINDOWS_1252 };
    let (mut v, mut i, mut at) = (0usize, 0usize, 0usize);
    let mut text = String::new();
    while at < bytes.len() {
        let b = bytes[at];
        if b < 0x80 {
            text.push(b as char);
            at += 1;
            continue;
        }
        let n = b9a_sequence(&bytes[at..]);
        if n > 0 {
            text.push_str(std::str::from_utf8(&bytes[at..at + n]).ok()?);
            v += 1;
            at += n;
        } else {
            text.push_str(&cp.decode_without_bom_handling(&bytes[at..at + 1]).0);
            i += 1;
            at += 1;
        }
    }
    (v >= 1 && i <= v).then_some((text, i))
}

/// The UTF-16-without-BOM test of B9 v1.2.
pub fn utf16_without_bom(bytes: &[u8]) -> Option<EncKind> {
    if bytes.len() % 2 != 0 {
        return None;
    }
    let sample = &bytes[..bytes.len().min(65_536)];
    let mut odd = 0usize;
    let mut even = 0usize;
    for (i, b) in sample.iter().enumerate() {
        if *b == 0 {
            if i % 2 == 1 {
                odd += 1
            } else {
                even += 1
            }
        }
    }
    let zeros = odd + even;
    // at least one zero byte per 64 bytes; a file with no zero byte is never UTF-16
    if zeros == 0 || zeros * 64 < sample.len() {
        return None;
    }
    let candidate = if odd * 100 >= zeros * 95 {
        EncKind::Utf16Le
    } else if even * 100 >= zeros * 95 {
        EncKind::Utf16Be
    } else {
        return None;
    };
    if strict_utf16(bytes, candidate == EncKind::Utf16Be).is_some() {
        Some(candidate)
    } else {
        None
    }
}

fn units(bytes: &[u8], be: bool) -> impl Iterator<Item = u16> + '_ {
    bytes.chunks_exact(2).map(move |c| if be { u16::from_be_bytes([c[0], c[1]]) } else { u16::from_le_bytes([c[0], c[1]]) })
}

/// Strict UTF-16 decode: even length, no unpaired surrogate.
pub fn strict_utf16(bytes: &[u8], be: bool) -> Option<String> {
    if bytes.len() % 2 != 0 {
        return None;
    }
    char::decode_utf16(units(bytes, be)).collect::<Result<String, _>>().ok()
}

/// Decodes `bytes` (BOM already removed) in `enc`, replacing errors with U+FFFD.
/// Returns the text and whether any replacement happened.
pub fn decode(bytes: &[u8], enc: EncKind) -> (String, bool) {
    match enc {
        EncKind::Utf8 => match std::str::from_utf8(bytes) {
            Ok(s) => (s.to_string(), false),
            Err(_) => (String::from_utf8_lossy(bytes).into_owned(), true),
        },
        EncKind::Utf16Le | EncKind::Utf16Be => {
            let be = enc == EncKind::Utf16Be;
            let mut lossy = bytes.len() % 2 != 0;
            let mut s = String::new();
            for r in char::decode_utf16(units(bytes, be)) {
                match r {
                    Ok(c) => s.push(c),
                    Err(_) => {
                        lossy = true;
                        s.push('\u{FFFD}')
                    }
                }
            }
            if bytes.len() % 2 != 0 {
                s.push('\u{FFFD}');
            }
            (s, lossy)
        }
        EncKind::Legacy(e) => {
            let (cow, had_errors) = e.decode_without_bom_handling(bytes);
            (cow.into_owned(), had_errors)
        }
    }
}

/// Encodes `text` in `enc` (no BOM). On failure returns the unrepresentable
/// characters in order of first occurrence, each once.
pub fn encode(text: &str, enc: EncKind) -> Result<Vec<u8>, Vec<char>> {
    match enc {
        EncKind::Utf8 => Ok(text.as_bytes().to_vec()),
        EncKind::Utf16Le => Ok(text.encode_utf16().flat_map(|u| u.to_le_bytes()).collect()),
        EncKind::Utf16Be => Ok(text.encode_utf16().flat_map(|u| u.to_be_bytes()).collect()),
        EncKind::Legacy(e) => {
            let mut bad: Vec<char> = Vec::new();
            let mut out = Vec::new();
            let mut buf = [0u8; 4];
            for c in text.chars() {
                let (bytes, _, unmappable) = e.encode(c.encode_utf8(&mut buf));
                // encoding_rs maps an unmappable character to a numeric character reference
                if unmappable {
                    if !bad.contains(&c) {
                        bad.push(c);
                    }
                } else {
                    out.extend_from_slice(&bytes);
                }
            }
            if bad.is_empty() {
                Ok(out)
            } else {
                Err(bad)
            }
        }
    }
}

/// Encodes with a BOM when asked.
pub fn encode_with_bom(text: &str, enc: EncKind, bom: bool) -> Result<Vec<u8>, Vec<char>> {
    let mut out = if bom { enc.bom().to_vec() } else { Vec::new() };
    out.extend(encode(text, enc)?);
    Ok(out)
}

/// The encoding and BOM that `save_as` with this argument must write (B9 v1.2).
pub fn save_as_target(arg: &str) -> Option<(EncKind, bool)> {
    let a = arg.trim().to_ascii_lowercase();
    match a.as_str() {
        "utf-8-bom" | "utf8-bom" => Some((EncKind::Utf8, true)),
        _ => {
            let k = EncKind::from_label(&a)?;
            let bom = matches!(k, EncKind::Utf16Le | EncKind::Utf16Be);
            Some((k, bom))
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Unit {
    Byte,
    U16Le,
    U16Be,
}

impl Unit {
    fn width(self) -> usize {
        if self == Unit::Byte { 1 } else { 2 }
    }
    fn at(self, b: &[u8], i: usize) -> Option<u16> {
        match self {
            Unit::Byte => b.get(i).map(|x| *x as u16),
            Unit::U16Le => (i + 1 < b.len()).then(|| u16::from_le_bytes([b[i], b[i + 1]])),
            Unit::U16Be => (i + 1 < b.len()).then(|| u16::from_be_bytes([b[i], b[i + 1]])),
        }
    }
}

/// Line endings as the contract names them.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Eol {
    Lf,
    CrLf,
    Cr,
    None,
}

impl Eol {
    pub fn name(self) -> &'static str {
        match self {
            Eol::Lf => "LF",
            Eol::CrLf => "CRLF",
            Eol::Cr => "CR",
            Eol::None => "none",
        }
    }
}

/// Splits raw bytes (BOM removed) into lines; each line keeps its ending.
/// Endings: CRLF, lone CR, lone LF, counted in code units of `unit`. A final
/// segment without an ending is a line; an empty input has no lines.
pub fn split_lines(bytes: &[u8], unit: Unit) -> Vec<(&[u8], Eol)> {
    let w = unit.width();
    let mut out = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i + w <= bytes.len() {
        let u = unit.at(bytes, i).unwrap();
        if u == 0x0A {
            out.push((&bytes[start..i + w], Eol::Lf));
            i += w;
            start = i;
        } else if u == 0x0D {
            if unit.at(bytes, i + w) == Some(0x0A) {
                out.push((&bytes[start..i + 2 * w], Eol::CrLf));
                i += 2 * w;
            } else {
                out.push((&bytes[start..i + w], Eol::Cr));
                i += w;
            }
            start = i;
        } else {
            i += w;
        }
    }
    if start < bytes.len() {
        out.push((&bytes[start..], Eol::None));
    }
    out
}

/// Line endings of a decoded text, in order (`none` for a final line without one).
pub fn line_endings(text: &str) -> Vec<Eol> {
    split_lines(text.as_bytes(), Unit::Byte).into_iter().map(|(_, e)| e).collect()
}

/// The dominant ending of B7: most frequent of LF, CRLF, CR; on a tie CRLF.
pub fn dominant_eol(text: &str) -> Eol {
    let (mut lf, mut crlf, mut cr) = (0usize, 0usize, 0usize);
    for e in line_endings(text) {
        match e {
            Eol::Lf => lf += 1,
            Eol::CrLf => crlf += 1,
            Eol::Cr => cr += 1,
            Eol::None => {}
        }
    }
    let max = lf.max(crlf).max(cr);
    if crlf == max {
        Eol::CrLf
    } else if lf == max {
        Eol::Lf
    } else {
        Eol::Cr
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn b9_bom_first() {
        let d = detect_b9(&[0xEF, 0xBB, 0xBF, b'a'], "windows-1252");
        assert_eq!((d.enc, d.bom, d.lossy, d.text.as_str()), (EncKind::Utf8, true, false, "a"));
        let d = detect_b9(&[0xFF, 0xFE, b'a', 0], "windows-1252");
        assert_eq!((d.enc, d.bom, d.text.as_str()), (EncKind::Utf16Le, true, "a"));
        let d = detect_b9(&[0xFE, 0xFF, 0, b'a'], "windows-1252");
        assert_eq!((d.enc, d.bom, d.text.as_str()), (EncKind::Utf16Be, true, "a"));
        // odd length after a UTF-16 BOM: lossy
        let d = detect_b9(&[0xFF, 0xFE, b'a', 0, b'b'], "windows-1252");
        assert!(d.lossy);
        // unpaired surrogate after a BOM: lossy
        let d = detect_b9(&[0xFF, 0xFE, 0x41, 0x00, 0x00, 0xD8, 0x0A, 0x00], "windows-1252");
        assert!(d.lossy);
    }

    #[test]
    fn b9_utf16_without_bom_thresholds() {
        // "# a\n" as UTF-16 BE without BOM
        let be: Vec<u8> = "# a\n".encode_utf16().flat_map(|u| u.to_be_bytes()).collect();
        assert_eq!(detect_b9(&be, "windows-1252").enc, EncKind::Utf16Be);
        let le: Vec<u8> = "# a\n".encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
        assert_eq!(detect_b9(&le, "windows-1252").enc, EncKind::Utf16Le);
        // 128 bytes of ASCII with one zero byte at an odd offset: too few zeros
        let mut v = vec![b'a'; 128];
        v[5] = 0;
        assert_eq!(detect_b9(&v, "windows-1252").enc, EncKind::Utf8);
        // exactly one zero per 64 bytes: zeros*64 == len -> UTF-16 if decodable
        let mut v = vec![b'a'; 128];
        v[5] = 0;
        v[7] = 0;
        assert_eq!(utf16_without_bom(&v), Some(EncKind::Utf16Le));
        // one zero less than needed
        let mut v = vec![b'a'; 130];
        v[5] = 0;
        v[7] = 0;
        assert_eq!(utf16_without_bom(&v), None);
        // odd length is never UTF-16
        assert_eq!(utf16_without_bom(&[b'a', 0, b'b']), None);
        // 95 % on one parity: 19 odd, 1 even -> LE; 18 odd, 2 even -> neither
        let mut v = vec![b'a'; 128];
        for k in 0..19 {
            v[2 * k + 1] = 0;
        }
        v[100] = 0;
        assert_eq!(utf16_without_bom(&v), Some(EncKind::Utf16Le));
        let mut v = vec![b'a'; 128];
        for k in 0..18 {
            v[2 * k + 1] = 0;
        }
        v[100] = 0;
        v[102] = 0;
        assert_eq!(utf16_without_bom(&v), None);
    }

    #[test]
    fn b9_fallbacks() {
        // valid UTF-8 (including ASCII) is UTF-8
        assert_eq!(detect_b9(b"plain", "windows-1251").enc, EncKind::Utf8);
        // invalid UTF-8 falls back to the system code page
        let d = detect_b9(b"caf\xE9", "windows-1252");
        assert_eq!(d.enc, EncKind::Legacy(encoding_rs::WINDOWS_1252));
        assert_eq!(d.text, "café");
        // code page 65001 -> windows-1252
        assert_eq!(detect_b9(b"caf\xE9", "utf-8").enc, EncKind::Legacy(encoding_rs::WINDOWS_1252));
        assert_eq!(detect_b9(b"\xCF\xF0", "windows-1251").enc, EncKind::Legacy(encoding_rs::WINDOWS_1251));
        // empty file: UTF-8
        assert_eq!(detect_b9(b"", "windows-1252").enc, EncKind::Utf8);
        // B9a (v1.4): V >= 1 and I <= V is UTF-8 with stray bytes; the stray code page is the
        // system's single-byte one, else windows-1252.
        let d = detect_b9(b"caf\xC3\xA9 \x96 ok", "windows-1252");
        assert_eq!((d.enc, d.stray, d.text.as_str()), (EncKind::Utf8, 1, "caf\u{e9} \u{2013} ok"));
        assert_eq!(detect_b9(b"caf\xC3\xA9 \x96\xB7", "windows-1252").enc, EncKind::Legacy(encoding_rs::WINDOWS_1252));
        assert_eq!(detect_b9(b"\xC3\xA9 \xB7", "shift_jis").text, "\u{e9} \u{b7}");
        assert_eq!(detect_b9(b"\xC3\xA9 \xEF", "windows-1251").text, "\u{e9} \u{43f}");
        assert_eq!(detect_b9(b"\xC3\xA9 \xED\xA0\x80", "windows-1252").enc, EncKind::Legacy(encoding_rs::WINDOWS_1252));
        assert_eq!(detect_b9(b"\xEF\xBB\xBF\xC3\xA9 \x96", "windows-1252").stray, 0);
    }

    #[test]
    fn encode_legacy_reports_unmappable_once_in_order() {
        let e = EncKind::Legacy(encoding_rs::WINDOWS_1252);
        assert_eq!(encode("€", e).unwrap(), vec![0x80]);
        assert_eq!(encode("a→Ω→", e).unwrap_err(), vec!['→', 'Ω']);
    }

    #[test]
    fn split_lines_units() {
        let l = split_lines(b"a\r\nb\rc\n\nd", Unit::Byte);
        let ends: Vec<Eol> = l.iter().map(|x| x.1).collect();
        assert_eq!(ends, vec![Eol::CrLf, Eol::Cr, Eol::Lf, Eol::Lf, Eol::None]);
        assert_eq!(l[0].0, b"a\r\n");
        // UTF-16 LE: the code unit U+0D0A (bytes 0A 0D) is not a line ending
        let bytes = [0x0A, 0x0D, b'x', 0, 0x0D, 0, 0x0A, 0];
        let l = split_lines(&bytes, Unit::U16Le);
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].1, Eol::CrLf);
        assert!(split_lines(b"", Unit::Byte).is_empty());
    }

    #[test]
    fn dominant() {
        assert_eq!(dominant_eol("a\nb\r\n"), Eol::CrLf);
        assert_eq!(dominant_eol("abc"), Eol::CrLf);
        assert_eq!(dominant_eol("a\nb\nc\r\n"), Eol::Lf);
        assert_eq!(dominant_eol("a\rb\rc\n"), Eol::Cr);
    }
}
