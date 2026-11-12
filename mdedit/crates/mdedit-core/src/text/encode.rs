//! Encoding for save (B9, §8.1). Nothing is ever written lossily: unmappable characters are reported.

use crate::{EncodingSpec, Unmappable};

impl EncodingSpec {
    /// The BOM this spec writes (empty when it has none).
    pub fn bom_bytes(&self) -> &'static [u8] {
        match self {
            EncodingSpec::Utf8 { bom: true } => &[0xEF, 0xBB, 0xBF],
            EncodingSpec::Utf16 { big_endian: false, bom: true } => &[0xFF, 0xFE],
            EncodingSpec::Utf16 { big_endian: true, bom: true } => &[0xFE, 0xFF],
            _ => &[],
        }
    }

    pub fn with_bom(self, bom: bool) -> EncodingSpec {
        match self {
            EncodingSpec::Utf8 { .. } => EncodingSpec::Utf8 { bom },
            EncodingSpec::Utf16 { big_endian, .. } => EncodingSpec::Utf16 { big_endian, bom },
            other => other,
        }
    }

    pub fn has_bom(&self) -> bool {
        !self.bom_bytes().is_empty()
    }

    /// WHATWG label (`utf-8`, `utf-16le`, `windows-1252`, ...).
    pub fn label(&self) -> String {
        match self {
            EncodingSpec::Utf8 { .. } => "utf-8".into(),
            EncodingSpec::Utf16 { big_endian: false, .. } => "utf-16le".into(),
            EncodingSpec::Utf16 { big_endian: true, .. } => "utf-16be".into(),
            EncodingSpec::Legacy(e) => e.name().to_ascii_lowercase(),
        }
    }

    /// The spec a Save As choice writes: UTF-16 and `utf-8-bom` with a BOM, everything else without (B9).
    pub fn for_save_as(label: &str) -> Option<EncodingSpec> {
        let l = label.trim().to_ascii_lowercase();
        if l == "utf-8-bom" {
            return Some(EncodingSpec::Utf8 { bom: true });
        }
        let enc = encoding_rs::Encoding::for_label(l.as_bytes())?;
        Some(if enc == encoding_rs::UTF_8 {
            EncodingSpec::Utf8 { bom: false }
        } else if enc == encoding_rs::UTF_16LE {
            EncodingSpec::Utf16 { big_endian: false, bom: true }
        } else if enc == encoding_rs::UTF_16BE {
            EncodingSpec::Utf16 { big_endian: true, bom: true }
        } else {
            EncodingSpec::Legacy(enc)
        })
    }
}

/// Encodes `text` with the BOM of `enc`. Fails with the unmappable characters, in order of first occurrence.
pub fn encode(text: &str, enc: &EncodingSpec) -> Result<Vec<u8>, Unmappable> {
    let mut out = enc.bom_bytes().to_vec();
    match enc {
        EncodingSpec::Utf8 { .. } => out.extend_from_slice(text.as_bytes()),
        EncodingSpec::Utf16 { big_endian, .. } => {
            out.reserve(text.len() * 2);
            for u in text.encode_utf16() {
                out.extend_from_slice(&if *big_endian { u.to_be_bytes() } else { u.to_le_bytes() });
            }
        }
        EncodingSpec::Legacy(e) => {
            let (bytes, _, unmappable) = e.encode(text);
            if unmappable {
                let mut chars: Vec<char> = Vec::new();
                let mut buf = [0u8; 4];
                for c in text.chars().filter(|c| !c.is_ascii()) {
                    if !chars.contains(&c) && e.encode(c.encode_utf8(&mut buf)).2 {
                        chars.push(c);
                    }
                }
                return Err(Unmappable { chars });
            }
            out.extend_from_slice(&bytes);
        }
    }
    Ok(out)
}
