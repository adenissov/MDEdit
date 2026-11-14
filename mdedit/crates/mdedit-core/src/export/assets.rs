//! What the exports need around the document (§10): the size of an image from its header, the image
//! sources a document names, and a ZIP writer for the DOCX package.

use crate::model::doc::DocNode;
use std::io::Write;

/// An image type by its first bytes, for the types Word shows (PNG, JPEG, GIF, BMP) and the others
/// the view shows (SVG, WebP, AVIF, ICO), which DOCX gets rasterized by the page.
pub fn image_kind(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("gif")
    } else if bytes.starts_with(b"BM") && bytes.len() > 26 {
        Some("bmp")
    } else if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else if bytes.len() > 12 && &bytes[4..8] == b"ftyp" && (&bytes[8..12] == b"avif" || &bytes[8..12] == b"avis") {
        Some("avif")
    } else if bytes.starts_with(&[0, 0, 1, 0]) {
        Some("ico")
    } else {
        let head = String::from_utf8_lossy(&bytes[..bytes.len().min(1024)]).to_ascii_lowercase();
        head.contains("<svg").then_some("svg")
    }
}

/// Whether Word shows this type as a picture.
pub fn word_shows(kind: &str) -> bool {
    matches!(kind, "png" | "jpeg" | "gif" | "bmp")
}

/// The pixel size of a PNG, JPEG, GIF or BMP.
pub fn image_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let be32 = |b: &[u8]| u32::from_be_bytes([b[0], b[1], b[2], b[3]]);
    let le16 = |b: &[u8]| u16::from_le_bytes([b[0], b[1]]) as u32;
    match image_kind(bytes)? {
        "png" if bytes.len() >= 24 => Some((be32(&bytes[16..20]), be32(&bytes[20..24]))),
        "gif" if bytes.len() >= 10 => Some((le16(&bytes[6..8]), le16(&bytes[8..10]))),
        "bmp" if bytes.len() >= 26 => {
            let w = i32::from_le_bytes([bytes[18], bytes[19], bytes[20], bytes[21]]);
            let h = i32::from_le_bytes([bytes[22], bytes[23], bytes[24], bytes[25]]);
            Some((w.unsigned_abs(), h.unsigned_abs()))
        }
        "jpeg" => {
            // The first start-of-frame segment.
            let mut i = 2;
            while i + 9 < bytes.len() {
                if bytes[i] != 0xFF {
                    i += 1;
                    continue;
                }
                let marker = bytes[i + 1];
                if marker == 0xFF {
                    i += 1;
                    continue;
                }
                let len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
                if matches!(marker, 0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF) {
                    let h = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
                    let w = u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]) as u32;
                    return Some((w, h));
                }
                i += 2 + len;
            }
            None
        }
        _ => None,
    }
}

/// Every image source the document names, in order, once each: Markdown images and the `src` of
/// `<img>` and `<source>` in its HTML.
pub fn image_sources(doc: &DocNode) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    fn walk(n: &DocNode, out: &mut Vec<String>) {
        let mut add = |s: String| {
            if !s.is_empty() && !out.contains(&s) {
                out.push(s);
            }
        };
        match n.ty.as_str() {
            "image" => add(n.str("src").to_string()),
            "html_block" | "html_inline" => {
                for s in html_image_sources(n.str("src")) {
                    add(s);
                }
            }
            _ => {}
        }
        n.content.iter().for_each(|c| walk(c, out));
    }
    walk(doc, &mut out);
    out
}

/// The `src` values of `<img>` and `<source>` tags in a piece of HTML, after the sanitizer (so
/// exactly the images the view and the HTML export show).
pub fn html_image_sources(html: &str) -> Vec<String> {
    let found = std::sync::Mutex::new(Vec::new());
    let rewrite = |s: &str| {
        found.lock().expect("not poisoned").push(s.to_string());
        Some(s.to_string())
    };
    let _ = super::sanitize::sanitize(html, &rewrite);
    found.into_inner().unwrap_or_default()
}

/// A ZIP archive written in memory (deflate), enough for an Office Open XML package.
#[derive(Default)]
pub struct Zip {
    data: Vec<u8>,
    central: Vec<u8>,
    count: u16,
}

impl Zip {
    pub fn add(&mut self, name: &str, content: &[u8]) {
        let crc = crc32fast::hash(content);
        let mut enc = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
        enc.write_all(content).expect("writing to memory");
        let deflated = enc.finish().expect("writing to memory");
        let offset = self.data.len() as u32;
        let name_b = name.as_bytes();
        // A fixed date (1980-01-01): the package is the same for the same document.
        let (time, date) = (0u16, (0 << 9) | (1 << 5) | 1u16);
        let local = |out: &mut Vec<u8>| {
            out.extend_from_slice(&0x04034b50u32.to_le_bytes());
            out.extend_from_slice(&20u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&8u16.to_le_bytes());
            out.extend_from_slice(&time.to_le_bytes());
            out.extend_from_slice(&date.to_le_bytes());
            out.extend_from_slice(&crc.to_le_bytes());
            out.extend_from_slice(&(deflated.len() as u32).to_le_bytes());
            out.extend_from_slice(&(content.len() as u32).to_le_bytes());
            out.extend_from_slice(&(name_b.len() as u16).to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(name_b);
        };
        local(&mut self.data);
        self.data.extend_from_slice(&deflated);
        let c = &mut self.central;
        c.extend_from_slice(&0x02014b50u32.to_le_bytes());
        c.extend_from_slice(&20u16.to_le_bytes());
        c.extend_from_slice(&20u16.to_le_bytes());
        c.extend_from_slice(&0u16.to_le_bytes());
        c.extend_from_slice(&8u16.to_le_bytes());
        c.extend_from_slice(&time.to_le_bytes());
        c.extend_from_slice(&date.to_le_bytes());
        c.extend_from_slice(&crc.to_le_bytes());
        c.extend_from_slice(&(deflated.len() as u32).to_le_bytes());
        c.extend_from_slice(&(content.len() as u32).to_le_bytes());
        c.extend_from_slice(&(name_b.len() as u16).to_le_bytes());
        c.extend_from_slice(&[0u8; 8]);
        c.extend_from_slice(&0u32.to_le_bytes());
        c.extend_from_slice(&offset.to_le_bytes());
        c.extend_from_slice(name_b);
        self.count += 1;
    }

    pub fn finish(mut self) -> Vec<u8> {
        let start = self.data.len() as u32;
        let size = self.central.len() as u32;
        self.data.extend_from_slice(&self.central);
        self.data.extend_from_slice(&0x06054b50u32.to_le_bytes());
        self.data.extend_from_slice(&[0u8; 4]);
        self.data.extend_from_slice(&self.count.to_le_bytes());
        self.data.extend_from_slice(&self.count.to_le_bytes());
        self.data.extend_from_slice(&size.to_le_bytes());
        self.data.extend_from_slice(&start.to_le_bytes());
        self.data.extend_from_slice(&0u16.to_le_bytes());
        self.data
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_and_kinds() {
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend_from_slice(&300u32.to_be_bytes());
        png.extend_from_slice(&120u32.to_be_bytes());
        assert_eq!(image_kind(&png), Some("png"));
        assert_eq!(image_size(&png), Some((300, 120)));
        let gif = b"GIF89a\x10\x00\x20\x00";
        assert_eq!(image_size(gif), Some((16, 32)));
        assert_eq!(image_kind(b"<?xml version=\"1.0\"?><svg xmlns=\"http://www.w3.org/2000/svg\"/>"), Some("svg"));
        assert!(word_shows("jpeg") && !word_shows("svg"));
    }

    #[test]
    fn sources_of_a_document() {
        let doc = crate::parse_fragment("![a](a.png) <img src=\"b.png\" alt=\"b\">\n\n<p><img src=\"c.png\"><img src=\"a.png\"></p>\n", &Default::default());
        let doc = DocNode::new("doc").with_content(doc);
        assert_eq!(image_sources(&doc), vec!["a.png", "b.png", "c.png"]);
    }

    #[test]
    fn a_zip_lists_its_files() {
        let mut z = Zip::default();
        z.add("a.txt", b"hello hello hello");
        z.add("dir/b.xml", b"<x/>");
        let bytes = z.finish();
        assert!(bytes.starts_with(b"PK\x03\x04"));
        assert_eq!(&bytes[bytes.len() - 22..bytes.len() - 18], b"PK\x05\x06");
        assert_eq!(u16::from_le_bytes([bytes[bytes.len() - 12], bytes[bytes.len() - 11]]), 2);
    }
}
