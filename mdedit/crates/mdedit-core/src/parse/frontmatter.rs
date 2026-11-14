//! Front matter rule (B14, §4.1): the text starts with a line that is exactly `---` and a later
//! line is exactly `---` or `...`. "Exactly" excludes trailing spaces; the line ending is not part
//! of the line. The closing line may directly follow the opening one.

use crate::text::eol::{eol_len_at, line_end};

pub struct FrontMatter {
    /// End of the closing line, before its line ending.
    pub end: usize,
    /// Start of the text that follows (after the closing line's ending).
    pub next: usize,
    /// The lines between the delimiters, joined by '\n'.
    pub src: String,
    /// `---` or `...`.
    pub close: &'static str,
}

pub fn detect(text: &str) -> Option<FrontMatter> {
    let first_end = line_end(text, 0);
    if &text[..first_end] != "---" || eol_len_at(text, first_end) == 0 {
        return None;
    }
    let mut pos = first_end + eol_len_at(text, first_end);
    let mut inner: Vec<&str> = Vec::new();
    loop {
        let end = line_end(text, pos);
        let line = &text[pos..end];
        if line == "---" || line == "..." {
            let close = if line == "---" { "---" } else { "..." };
            return Some(FrontMatter { end, next: end + eol_len_at(text, end), src: inner.join("\n"), close });
        }
        let eol = eol_len_at(text, end);
        if eol == 0 {
            return None;
        }
        inner.push(line);
        pos = end + eol;
    }
}
