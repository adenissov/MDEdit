//! Encoding detection and decoding (B9, §8.1).

use encoding_rs::Encoding;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum EncodingSpec {
    Utf8 { bom: bool },
    Utf16 { big_endian: bool, bom: bool },
    Legacy(&'static Encoding),
}

impl EncodingSpec {
    pub fn label(&self) -> String {
        match self {
            EncodingSpec::Utf8 { .. } => "utf-8".into(),
            EncodingSpec::Utf16 { big_endian: false, .. } => "utf-16le".into(),
            EncodingSpec::Utf16 { big_endian: true, .. } => "utf-16be".into(),
            EncodingSpec::Legacy(e) => e.name().to_ascii_lowercase(),
        }
    }
    pub fn bom(&self) -> bool {
        match self {
            EncodingSpec::Utf8 { bom } | EncodingSpec::Utf16 { bom, .. } => *bom,
            EncodingSpec::Legacy(_) => false,
        }
    }
    /// A Save As encoding name: `utf-8`, `utf-8-bom`, `utf-16le`, `utf-16be` (with a BOM)
    /// or a WHATWG label of a single-byte encoding (B9).
    pub fn from_save_as(name: &str) -> Option<EncodingSpec> {
        match name.to_ascii_lowercase().as_str() {
            "utf-8" | "utf8" => Some(EncodingSpec::Utf8 { bom: false }),
            "utf-8-bom" => Some(EncodingSpec::Utf8 { bom: true }),
            "utf-16le" | "utf-16" => Some(EncodingSpec::Utf16 { big_endian: false, bom: true }),
            "utf-16be" => Some(EncodingSpec::Utf16 { big_endian: true, bom: true }),
            l => Encoding::for_label(l.as_bytes()).map(legacy_or_utf),
        }
    }
}

fn legacy_or_utf(e: &'static Encoding) -> EncodingSpec {
    if e == encoding_rs::UTF_8 {
        EncodingSpec::Utf8 { bom: false }
    } else if e == encoding_rs::UTF_16LE {
        EncodingSpec::Utf16 { big_endian: false, bom: true }
    } else if e == encoding_rs::UTF_16BE {
        EncodingSpec::Utf16 { big_endian: true, bom: true }
    } else {
        EncodingSpec::Legacy(e)
    }
}

pub struct Decoded {
    pub text: String,
    pub encoding: EncodingSpec,
    pub lossy: bool,
}

/// The system ANSI code page as the session simulates it: windows-1252 when the
/// code page is 65001 (`utf-8`) or unknown (B9).
pub fn ansi_encoding(label: &str) -> &'static Encoding {
    match Encoding::for_label(label.as_bytes()) {
        Some(e) if e != encoding_rs::UTF_8 && e != encoding_rs::UTF_16LE && e != encoding_rs::UTF_16BE => e,
        _ => encoding_rs::WINDOWS_1252,
    }
}

pub fn decode(bytes: &[u8], ansi: &'static Encoding, forced: Option<EncodingSpec>) -> Decoded {
    // a forced Unicode encoding keeps the BOM the file has ("Reopen with encoding")
    let enc = match forced {
        Some(EncodingSpec::Utf8 { .. }) => EncodingSpec::Utf8 { bom: bytes.starts_with(&[0xEF, 0xBB, 0xBF]) },
        Some(EncodingSpec::Utf16 { big_endian, .. }) => EncodingSpec::Utf16 { big_endian, bom: bytes.starts_with(if big_endian { &[0xFE, 0xFF] } else { &[0xFF, 0xFE] }) },
        Some(f) => f,
        None => detect(bytes, ansi),
    };
    let body = match enc {
        EncodingSpec::Utf8 { bom: true } if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) => &bytes[3..],
        EncodingSpec::Utf16 { big_endian: false, bom: true } if bytes.starts_with(&[0xFF, 0xFE]) => &bytes[2..],
        EncodingSpec::Utf16 { big_endian: true, bom: true } if bytes.starts_with(&[0xFE, 0xFF]) => &bytes[2..],
        _ => bytes,
    };
    let (text, lossy) = match enc {
        EncodingSpec::Utf8 { .. } => match std::str::from_utf8(body) {
            Ok(s) => (s.to_string(), false),
            Err(_) => (String::from_utf8_lossy(body).into_owned(), true),
        },
        EncodingSpec::Utf16 { big_endian, .. } => {
            let (s, ok) = utf16(body, big_endian);
            (s, !ok)
        }
        EncodingSpec::Legacy(e) => match e.decode_without_bom_handling_and_without_replacement(body) {
            Some(s) => (s.into_owned(), false),
            None => (e.decode_without_bom_handling(body).0.into_owned(), true),
        },
    };
    Decoded { text, encoding: enc, lossy }
}

fn utf16(b: &[u8], be: bool) -> (String, bool) {
    let units = b.chunks(2).filter(|c| c.len() == 2).map(|c| if be { u16::from_be_bytes([c[0], c[1]]) } else { u16::from_le_bytes([c[0], c[1]]) });
    let mut ok = b.len().is_multiple_of(2);
    let mut s = String::with_capacity(b.len() / 2);
    for r in char::decode_utf16(units) {
        match r {
            Ok(c) => s.push(c),
            Err(_) => {
                ok = false;
                s.push('\u{FFFD}');
            }
        }
    }
    if b.len() % 2 == 1 {
        s.push('\u{FFFD}');
    }
    (s, ok)
}

/// B9: BOM; else UTF-16 without BOM by the zero-byte test and a strict decode;
/// else valid UTF-8; else the ANSI code page.
pub fn detect(b: &[u8], ansi: &'static Encoding) -> EncodingSpec {
    if b.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return EncodingSpec::Utf8 { bom: true };
    }
    if b.starts_with(&[0xFF, 0xFE]) {
        return EncodingSpec::Utf16 { big_endian: false, bom: true };
    }
    if b.starts_with(&[0xFE, 0xFF]) {
        return EncodingSpec::Utf16 { big_endian: true, bom: true };
    }
    if !b.is_empty() && b.len().is_multiple_of(2) {
        let sample = &b[..b.len().min(65536)];
        let zeros = sample.iter().filter(|&&x| x == 0).count();
        if zeros > 0 && zeros * 64 >= sample.len() {
            let odd = sample.iter().enumerate().filter(|(i, x)| **x == 0 && i % 2 == 1).count();
            let even = zeros - odd;
            for (be, n) in [(false, odd), (true, even)] {
                if n * 100 >= zeros * 95 && utf16(b, be).1 {
                    return EncodingSpec::Utf16 { big_endian: be, bom: false };
                }
            }
        }
    }
    if std::str::from_utf8(b).is_ok() {
        return EncodingSpec::Utf8 { bom: false };
    }
    EncodingSpec::Legacy(ansi)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn detection() {
        let w = encoding_rs::WINDOWS_1252;
        assert_eq!(detect(b"# a\n", w), EncodingSpec::Utf8 { bom: false });
        assert_eq!(detect(&[0, b'#', 0, b' ', 0, b'a', 0, b'\n'], w), EncodingSpec::Utf16 { big_endian: true, bom: false });
        assert_eq!(detect(b"caf\xE9", w), EncodingSpec::Legacy(w));
        let d = decode(&[0xFF, 0xFE, 0x41, 0x00, 0x42], w, None);
        assert!(d.lossy);
    }
}
