//! Style profile of a document (§4.6, B10): what new and rewritten content looks like.

use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq)]
pub struct StyleProfile {
    pub em: char,
    pub strong: char,
    pub bullet: char,
    pub ordered_delim: char,
    /// Ordered lists are numbered 1, 1, 1 instead of 1, 2, 3.
    pub all_ones: bool,
    /// Width of a bullet marker with its spaces (`- ` = 2, `-   ` = 4).
    pub marker_width: usize,
    pub setext: bool,
    pub closing_hashes: bool,
    pub fence_char: char,
    pub fence_len: usize,
    pub rule: String,
    /// Hard breaks are written as two spaces instead of a backslash.
    pub break_spaces: bool,
}

impl Default for StyleProfile {
    fn default() -> Self {
        StyleProfile {
            em: '*',
            strong: '*',
            bullet: '-',
            ordered_delim: '.',
            all_ones: false,
            marker_width: 2,
            setext: false,
            closing_hashes: false,
            fence_char: '`',
            fence_len: 3,
            rule: "---".into(),
            break_spaces: false,
        }
    }
}

/// Evidence counted while a document is converted.
#[derive(Default)]
pub struct StyleStats {
    votes: HashMap<(&'static str, String), usize>,
}

impl StyleStats {
    pub fn vote(&mut self, aspect: &'static str, value: impl ToString) {
        *self.votes.entry((aspect, value.to_string())).or_default() += 1;
    }

    /// The most frequent value of an aspect; ties go to the smaller string, so the result is deterministic.
    fn winner(&self, aspect: &str) -> Option<&str> {
        self.votes
            .iter()
            .filter(|((a, _), _)| *a == aspect)
            .max_by(|(ka, na), (kb, nb)| na.cmp(nb).then(kb.1.cmp(&ka.1)))
            .map(|((_, v), _)| v.as_str())
    }

    pub fn profile(&self) -> StyleProfile {
        let d = StyleProfile::default();
        let ch = |aspect: &str, default: char| self.winner(aspect).and_then(|v| v.chars().next()).unwrap_or(default);
        StyleProfile {
            em: ch("em", d.em),
            strong: ch("strong", d.strong),
            bullet: ch("bullet", d.bullet),
            ordered_delim: ch("ordered_delim", d.ordered_delim),
            all_ones: self.winner("numbering") == Some("ones"),
            marker_width: self.winner("marker_width").and_then(|v| v.parse().ok()).unwrap_or(d.marker_width),
            setext: self.winner("heading") == Some("setext"),
            closing_hashes: self.winner("closing") == Some("yes"),
            fence_char: ch("fence_char", d.fence_char),
            fence_len: self.winner("fence_len").and_then(|v| v.parse().ok()).unwrap_or(d.fence_len),
            rule: self.winner("rule").map(str::to_string).unwrap_or(d.rule),
            break_spaces: self.winner("break") == Some("spaces"),
        }
    }
}
