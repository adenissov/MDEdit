//! Encoding detection and decoding (B9, §8.1).

use crate::{Decoded, EncodingSpec};
use encoding_rs::Encoding;
use std::sync::Arc;

const SAMPLE: usize = 65_536;

/// B9 detection order: BOM, UTF-16 without BOM (exact thresholds), valid UTF-8, system ANSI code page.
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
    if std::str::from_utf8(bytes).is_ok() {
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
    let (text, lossy) = match &encoding {
        EncodingSpec::Utf8 { .. } => match std::str::from_utf8(body) {
            Ok(s) => (s.to_string(), false),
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
    Decoded { text: Arc::from(text), encoding, lossy }
}
