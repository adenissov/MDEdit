//! Encoding of the saved text; unmappable characters (§8.1).

use super::decode::EncodingSpec;
use encoding_rs::EncoderResult;

/// The characters the target encoding cannot represent, each once, in order of first occurrence.
#[derive(Debug, Clone, PartialEq)]
pub struct Unmappable(pub Vec<char>);

pub fn encode(text: &str, enc: &EncodingSpec) -> Result<Vec<u8>, Unmappable> {
    match *enc {
        EncodingSpec::Utf8 { bom } => {
            let mut v = if bom { vec![0xEF, 0xBB, 0xBF] } else { Vec::new() };
            v.extend_from_slice(text.as_bytes());
            Ok(v)
        }
        EncodingSpec::Utf16 { big_endian, bom } => {
            let mut v = Vec::with_capacity(text.len() * 2 + 2);
            let mut push = |u: u16| v.extend_from_slice(&if big_endian { u.to_be_bytes() } else { u.to_le_bytes() });
            if bom {
                push(0xFEFF);
            }
            text.encode_utf16().for_each(push);
            Ok(v)
        }
        EncodingSpec::Legacy(e) => {
            let mut encoder = e.new_encoder();
            let mut out = Vec::with_capacity(text.len());
            let mut bad: Vec<char> = Vec::new();
            let mut src = text;
            loop {
                let need = encoder.max_buffer_length_from_utf8_without_replacement(src.len()).unwrap_or(src.len() * 4 + 16);
                let mut buf = vec![0u8; need.max(16)];
                let (res, read, written) = encoder.encode_from_utf8_without_replacement(src, &mut buf, true);
                out.extend_from_slice(&buf[..written]);
                src = &src[read..];
                match res {
                    EncoderResult::InputEmpty => break,
                    EncoderResult::OutputFull => continue,
                    EncoderResult::Unmappable(c) => {
                        if !bad.contains(&c) {
                            bad.push(c);
                        }
                    }
                }
            }
            if bad.is_empty() { Ok(out) } else { Err(Unmappable(bad)) }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unmappable_in_order() {
        let e = EncodingSpec::Legacy(encoding_rs::WINDOWS_1252);
        assert_eq!(encode("a → b Ω →", &e), Err(Unmappable(vec!['→', 'Ω'])));
        assert_eq!(encode("€", &e).unwrap(), vec![0x80]);
    }
}
