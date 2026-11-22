//! Encoding detection and decoding (B9, §8.1).

use crate::{Decoded, EncodingSpec};
use encoding_rs::Encoding;
use std::sync::Arc;

const SAMPLE: usize = 65_536;

/// The length of the well-formed multi-byte UTF-8 sequence at the start of `b` (Unicode Table 3-7),
/// or 0 when there is none there (an ASCII byte, a byte that cannot start one, a sequence cut short
/// or with a wrong continuation byte, an overlong form, a surrogate, a code point above U+10FFFF).
fn well_formed(b: &[u8]) -> usize {
    let at = |i: usize, lo: u8, hi: u8| b.get(i).is_some_and(|x| (lo..=hi).contains(x));
    let tail = |from: usize, n: usize| (from..from + n).all(|i| at(i, 0x80, 0xBF));
    match b.first() {
        Some(0xC2..=0xDF) if tail(1, 1) => 2,
        Some(0xE0) if at(1, 0xA0, 0xBF) && tail(2, 1) => 3,
        Some(0xE1..=0xEC | 0xEE..=0xEF) if tail(1, 2) => 3,
        Some(0xED) if at(1, 0x80, 0x9F) && tail(2, 1) => 3,
        Some(0xF0) if at(1, 0x90, 0xBF) && tail(2, 2) => 4,
        Some(0xF1..=0xF3) if tail(1, 3) => 4,
        Some(0xF4) if at(1, 0x80, 0x8F) && tail(2, 2) => 4,
        _ => 0,
    }
}

/// B9a counts, scanning from the start: *V*, the well-formed multi-byte sequences, and *I*, the bytes
/// that are not part of one (each counts once; the scan goes on at the next byte).
pub fn stray_counts(bytes: &[u8]) -> (usize, usize) {
    let (mut v, mut i, mut at) = (0, 0, 0);
    while at < bytes.len() {
        if bytes[at] < 0x80 {
            at += 1;
            continue;
        }
        match well_formed(&bytes[at..]) {
            0 => {
                i += 1;
                at += 1;
            }
            n => {
                v += 1;
                at += n;
            }
        }
    }
    (v, i)
}

/// The 1-based numbers of the lines (cut after each LF) that hold stray bytes (B9a), in order, each once.
pub fn stray_lines(bytes: &[u8]) -> Vec<usize> {
    let (mut out, mut line, mut at) = (Vec::new(), 1usize, 0usize);
    while at < bytes.len() {
        let b = bytes[at];
        if b < 0x80 {
            if b == b'\n' {
                line += 1;
            }
            at += 1;
            continue;
        }
        match well_formed(&bytes[at..]) {
            0 => {
                if out.last() != Some(&line) {
                    out.push(line);
                }
                at += 1;
            }
            n => at += n,
        }
    }
    out
}

/// A file with no BOM that is not valid UTF-8 is UTF-8 with stray bytes when V ≥ 1 and I ≤ V (B9a).
fn is_stray_utf8(bytes: &[u8]) -> bool {
    let (v, i) = stray_counts(bytes);
    v >= 1 && i >= 1 && i <= v
}

/// The stray code page (B9a): the system ANSI code page when it is single-byte, else windows-1252
/// (code page 65001, unmapped pages, and the multi-byte pages 932, 936, 949, 950).
pub fn stray_code_page(ansi: &'static Encoding) -> &'static Encoding {
    if ansi.is_single_byte() { ansi } else { encoding_rs::WINDOWS_1252 }
}

/// Decodes UTF-8 with stray bytes (B9a): well-formed sequences as UTF-8, each stray byte on its own
/// as one character of `cp` (WHATWG mapping). Returns the text and the number of stray bytes.
pub fn decode_stray(bytes: &[u8], cp: &'static Encoding) -> (String, usize) {
    let mut out = String::with_capacity(bytes.len() + 16);
    let (mut at, mut stray) = (0, 0);
    while at < bytes.len() {
        let run = bytes[at..].iter().position(|b| *b >= 0x80).unwrap_or(bytes.len() - at);
        // ASCII runs, and the well-formed sequences, are valid UTF-8 on their own.
        out.push_str(std::str::from_utf8(&bytes[at..at + run]).expect("ASCII"));
        at += run;
        if at >= bytes.len() {
            break;
        }
        match well_formed(&bytes[at..]) {
            0 => {
                out.push_str(&cp.decode_without_bom_handling(&bytes[at..at + 1]).0);
                stray += 1;
                at += 1;
            }
            n => {
                out.push_str(std::str::from_utf8(&bytes[at..at + n]).expect("a well-formed sequence"));
                at += n;
            }
        }
    }
    (out, stray)
}

/// B9 detection order: BOM, UTF-16 without BOM (exact thresholds), valid UTF-8, UTF-8 with stray
/// bytes (B9a), system ANSI code page.
pub fn detect(bytes: &[u8], ansi: &'static Encoding) -> EncodingSpec {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return EncodingSpec::Utf8 { bom: true };
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return EncodingSpec::Utf16 { big_endian: false, bom: true };
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return EncodingSpec::Utf16 { big_endian: true, bom: true };
    }
    if let Some(big_endian) = utf16_without_bom(bytes) {
        return EncodingSpec::Utf16 { big_endian, bom: false };
    }
    if std::str::from_utf8(bytes).is_ok() || is_stray_utf8(bytes) {
        return EncodingSpec::Utf8 { bom: false };
    }
    // Code page 65001 (UTF-8) and pages without a single-byte mapping fall back to windows-1252.
    let unicode = [encoding_rs::UTF_8, encoding_rs::UTF_16LE, encoding_rs::UTF_16BE];
    EncodingSpec::Legacy(if unicode.contains(&ansi) { encoding_rs::WINDOWS_1252 } else { ansi })
}

/// The UTF-16-without-BOM test of B9. Returns the byte order (`true` = big endian).
fn utf16_without_bom(bytes: &[u8]) -> Option<bool> {
    if bytes.len() % 2 != 0 {
        return None;
    }
    let sample = &bytes[..bytes.len().min(SAMPLE)];
    let (mut even, mut odd) = (0usize, 0usize);
    for (i, b) in sample.iter().enumerate() {
        if *b == 0 {
            if i % 2 == 0 {
                even += 1
            } else {
                odd += 1
            }
        }
    }
    let zeros = even + odd;
    if zeros == 0 || zeros * 64 < sample.len() {
        return None;
    }
    let big_endian = if odd * 100 >= zeros * 95 {
        false
    } else if even * 100 >= zeros * 95 {
        true
    } else {
        return None;
    };
    decode_utf16(bytes, big_endian).1.then_some(big_endian)
}

/// Decodes UTF-16 code units; the flag is `true` when the decode was strict (no replacement).
fn decode_utf16(bytes: &[u8], big_endian: bool) -> (String, bool) {
    let units = bytes
        .chunks_exact(2)
        .map(|c| if big_endian { u16::from_be_bytes([c[0], c[1]]) } else { u16::from_le_bytes([c[0], c[1]]) });
    let mut strict = bytes.len() % 2 == 0;
    let mut out = String::with_capacity(bytes.len() / 2);
    for r in char::decode_utf16(units) {
        match r {
            Ok(c) => out.push(c),
            Err(_) => {
                strict = false;
                out.push('\u{FFFD}');
            }
        }
    }
    if bytes.len() % 2 != 0 {
        out.push('\u{FFFD}');
    }
    (out, strict)
}

/// Decodes a file. `forced` (Reopen with encoding) skips detection. The text never starts with the BOM.
pub fn decode(bytes: &[u8], ansi: &'static Encoding, forced: Option<EncodingSpec>) -> Decoded {
    // B9a applies to detection only: a forced encoding (Reopen with encoding) decodes as named.
    let detected = forced.is_none();
    // A forced encoding has a BOM exactly when the file starts with one.
    let encoding = match forced {
        Some(f) => {
            let with = f.clone().with_bom(true);
            let has = !with.bom_bytes().is_empty() && bytes.starts_with(with.bom_bytes());
            f.with_bom(has)
        }
        None => detect(bytes, ansi),
    };
    let bom = encoding.bom_bytes();
    let body = if !bom.is_empty() && bytes.starts_with(bom) { &bytes[bom.len()..] } else { bytes };
    let mut stray = (0, None);
    let (text, lossy) = match &encoding {
        EncodingSpec::Utf8 { bom } => match std::str::from_utf8(body) {
            Ok(s) => (s.to_string(), false),
            // Detected as UTF-8 without being valid: UTF-8 with stray bytes (B9a).
            Err(_) if detected && !bom => {
                let cp = stray_code_page(ansi);
                let (s, n) = decode_stray(body, cp);
                stray = (n, Some(cp));
                (s, false)
            }
            Err(_) => (String::from_utf8_lossy(body).into_owned(), true),
        },
        EncodingSpec::Utf16 { big_endian, .. } => {
            let (s, strict) = decode_utf16(body, *big_endian);
            (s, !strict)
        }
        EncodingSpec::Legacy(enc) => {
            let (s, had_errors) = enc.decode_without_bom_handling(body);
            (s.into_owned(), had_errors)
        }
    };
    Decoded { text: Arc::from(text), encoding, lossy, stray: stray.0, stray_cp: stray.1 }
}
