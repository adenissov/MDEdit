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

/// Encodes `text` in a legacy encoding, keeping the original bytes of every line that did not change
/// (review DI-6): a WHATWG encoder does not give back every byte sequence its decoder read (Shift_JIS
/// `ED 40` decodes to a character the encoder writes as `FA 5C`; Big5 and GBK have such pairs too),
/// so re-encoding the whole text would change lines nobody touched. Lines are cut after each LF
/// (no multi-byte character of these encodings contains the byte 0x0A). A line is reused only when
/// its bytes decode, on their own and without errors, to exactly that line; the result is checked to
/// decode to `text`, else the plain encoding is used. Other encodings: `encode`.
pub fn encode_keeping(text: &str, enc: &EncodingSpec, original_bytes: &[u8], original_text: &str) -> Result<Vec<u8>, Unmappable> {
    let EncodingSpec::Legacy(e) = enc else { return encode(text, enc) };
    let plain = encode(text, enc)?;
    let byte_lines: Vec<&[u8]> = original_bytes.split_inclusive(|b| *b == b'\n').collect();
    let old_lines: Vec<std::borrow::Cow<'_, str>> = byte_lines.iter().map(|b| e.decode_without_bom_handling_and_without_replacement(b)).collect::<Option<_>>().unwrap_or_default();
    if old_lines.len() != byte_lines.len() || old_lines.concat() != original_text {
        return Ok(plain);
    }
    let old: Vec<&str> = old_lines.iter().map(|l| l.as_ref()).collect();
    let new: Vec<&str> = text.split_inclusive('\n').collect();
    let mut out = Vec::with_capacity(plain.len());
    // A coarser diff after the deadline only reuses fewer lines.
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(500);
    for op in similar::capture_diff_slices_deadline(similar::Algorithm::Myers, &old, &new, Some(deadline)) {
        let (tag, a, b) = op.as_tag_tuple();
        if tag == similar::DiffTag::Equal {
            byte_lines[a].iter().for_each(|l| out.extend_from_slice(l));
        } else if !b.is_empty() {
            out.extend_from_slice(&encode(&new[b].concat(), enc)?);
        }
    }
    let back = e.decode_without_bom_handling_and_without_replacement(&out);
    Ok(if back.as_deref() == Some(text) { out } else { plain })
}

/// The plain save of a file that is UTF-8 with stray bytes (B9a): every line whose text is unchanged
/// keeps its exact original bytes, stray bytes included; changed and new lines are written as UTF-8.
/// Lines are cut after each LF (no well-formed sequence contains 0x0A). The result is checked to read
/// back as `text` (B9a decoding) and to be detected again as UTF-8 or UTF-8 with stray bytes (contract
/// v1.5); else the whole text is written as UTF-8. Never fails: UTF-8 holds
/// every character.
pub fn encode_keeping_stray(text: &str, original_bytes: &[u8], original_text: &str, cp: &'static encoding_rs::Encoding) -> Vec<u8> {
    use crate::text::decode::decode_stray;
    let plain = text.as_bytes().to_vec();
    let byte_lines: Vec<&[u8]> = original_bytes.split_inclusive(|b| *b == b'\n').collect();
    let old_lines: Vec<String> = byte_lines.iter().map(|b| decode_stray(b, cp).0).collect();
    if old_lines.concat() != original_text {
        return plain;
    }
    let old: Vec<&str> = old_lines.iter().map(String::as_str).collect();
    let new: Vec<&str> = text.split_inclusive('\n').collect();
    let mut out = Vec::with_capacity(plain.len());
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(500);
    for op in similar::capture_diff_slices_deadline(similar::Algorithm::Myers, &old, &new, Some(deadline)) {
        let (tag, a, b) = op.as_tag_tuple();
        if tag == similar::DiffTag::Equal {
            byte_lines[a].iter().for_each(|l| out.extend_from_slice(l));
        } else if !b.is_empty() {
            out.extend_from_slice(new[b].concat().as_bytes());
        }
    }
    if decode_stray(&out, cp).0 != text {
        return plain;
    }
    // Contract v1.5, B9a exception: the kept bytes must still be detected as UTF-8 or as UTF-8 with
    // stray bytes (an edit that removes correct multi-byte characters can leave I > V, or V = 0, and
    // the file would reopen in the system code page, every correct character garbled). Otherwise the
    // whole text is written as UTF-8 without BOM, as after "Convert to UTF-8"; no question.
    // (The stray code page is single-byte, so detection with it gives UTF-8 exactly when B9 would.)
    if crate::text::decode::detect(&out, cp) != (crate::EncodingSpec::Utf8 { bom: false }) {
        return plain;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn untouched_lines_keep_their_bytes_in_legacy_encodings() {
        let sjis = EncodingSpec::Legacy(encoding_rs::SHIFT_JIS);
        let bytes = b"# A\r\n\r\n\xED\x40\r\n";
        let (old, _, _) = encoding_rs::SHIFT_JIS.decode(bytes);
        // the plain encoder changes the untouched line
        assert!(!encode(&old.replace("A", "B"), &sjis).unwrap().windows(2).any(|w| w == b"\xED\x40"));
        let out = encode_keeping(&old.replace("A", "B"), &sjis, bytes, &old).unwrap();
        assert_eq!(out, b"# B\r\n\r\n\xED\x40\r\n");
        // a new line with that character is written as the encoder writes it; the old line stays
        let text = format!("{old}{}\r\n", old.lines().nth(2).unwrap());
        assert_eq!(encode_keeping(&text, &sjis, bytes, &old).unwrap(), b"# A\r\n\r\n\xED\x40\r\n\xFA\x5C\r\n");
        // the last line without a line ending, a deleted line
        let big5 = EncodingSpec::Legacy(encoding_rs::BIG5);
        let bytes: &[u8] = b"a\n\xA4\xA4\nb";
        let (old, _, _) = encoding_rs::BIG5.decode(bytes);
        assert_eq!(encode_keeping(&old.replace("a\n", ""), &big5, bytes, &old).unwrap(), b"\xA4\xA4\nb");
        // unmappable characters are still reported
        assert!(encode_keeping("\u{1F600}", &sjis, b"x", "x").is_err());
    }

    #[test]
    fn utf8_with_stray_bytes_keeps_unchanged_lines_and_writes_changed_ones_as_utf8() {
        use crate::text::decode::{decode_stray, stray_counts};
        let cp = encoding_rs::WINDOWS_1252;
        let bytes: &[u8] = b"caf\xC3\xA9 \xE2\x80\x93 ok\r\na \x96 b\r\nDots \xB7 here\r\n";
        assert_eq!(stray_counts(bytes), (2, 2));
        let (old, n) = decode_stray(bytes, cp);
        assert_eq!((old.as_str(), n), ("caf\u{e9} \u{2013} ok\r\na \u{2013} b\r\nDots \u{b7} here\r\n", 2));
        // an edit on line 1: lines 2 and 3 keep their stray bytes
        let out = encode_keeping_stray(&old.replace("ok", "all ok"), bytes, &old, cp);
        assert_eq!(out, b"caf\xC3\xA9 \xE2\x80\x93 all ok\r\na \x96 b\r\nDots \xB7 here\r\n");
        // an edit on a stray line: that line is UTF-8, the other keeps its byte
        let out = encode_keeping_stray(&old.replace("a \u{2013} b", "a \u{2013} bb"), bytes, &old, cp);
        assert_eq!(out, b"caf\xC3\xA9 \xE2\x80\x93 ok\r\na \xE2\x80\x93 bb\r\nDots \xB7 here\r\n");
        // a character windows-1252 does not have is written as UTF-8
        let out = encode_keeping_stray(&old.replace("ok", "\u{3a9}"), bytes, &old, cp);
        assert!(out.starts_with(b"caf\xC3\xA9 \xE2\x80\x93 \xCE\xA9\r\na \x96 b"));
        // Table 3-7: a lone continuation byte, an overlong form, a surrogate, a cut sequence count byte by byte
        assert_eq!(stray_counts(b"\xC3\xA9\xA9"), (1, 1));
        assert_eq!(stray_counts(b"\xC0\xAF"), (0, 2));
        assert_eq!(stray_counts(b"\xED\xA0\x80"), (0, 3));
        assert_eq!(stray_counts(b"\xE2\x80"), (0, 2));
        assert_eq!(stray_counts(b"\xF4\x90\x80\x80 \xF0\x9F\x98\x80"), (1, 4));
    }
}
