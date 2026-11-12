//! Front-matter cut (§4.1 rule, B14).

/// If the text starts with a line that is exactly `---` and a later line is exactly
/// `---` or `...`, returns (end of the closing line without its ending, end of the
/// closing line with its ending).
pub fn front_matter(text: &str) -> Option<(usize, usize)> {
    let mut pos = 0;
    let mut first = true;
    for (content, eol) in crate::text::eol::lines(text) {
        let end = pos + content.len();
        let next = end + eol.map_or(0, |e| e.as_str().len());
        if first {
            if content != "---" || eol.is_none() {
                return None;
            }
            first = false;
        } else if content == "---" || content == "..." {
            return Some((end, next));
        }
        pos = next;
    }
    None
}

#[cfg(test)]
mod tests {
    #[test]
    fn rule() {
        use super::front_matter;
        assert_eq!(front_matter("---\na: 1\n...\n\ntext\n"), Some((12, 13)));
        assert_eq!(front_matter("---\n---\n"), Some((7, 8)));
        assert_eq!(front_matter("--- \ntitle: x\n---\n"), None);
        assert_eq!(front_matter("---\ntitle: x\n\ntext\n"), None);
    }
}
