//! Emitter (§4.4, §4.5): keep, splice (Tier A), re-prefix (Tier R), regenerate (Tier B).

pub mod escape;
pub mod frame;
pub mod regen_block;
pub mod regen_inline;
pub mod reprefix;
pub mod sep;
pub mod splice;
pub mod table;
pub mod walker;

use crate::FidelityWarning;

/// The output under construction. Bytes copied from the source keep their line endings; every line
/// ending the emitter writes itself is a `\n` whose position is recorded, so that the line-ending
/// pass (§4.9) can give it the ending of the original line or the dominant one.
#[derive(Default)]
pub struct Out {
    pub s: String,
    pub generated_eols: Vec<usize>,
    /// Address range of the base generation's text: a copied slice of it knows where it came from.
    base: (usize, usize),
    /// (offset in `s`, offset in the base text, length) of every slice copied from the base text.
    pub copied: Vec<(usize, usize, usize)>,
}

impl Out {
    /// An output whose source bytes come from `base`.
    pub fn over(base: &str) -> Out {
        Out { base: (base.as_ptr() as usize, base.len()), ..Default::default() }
    }

    /// An empty output over the same base text.
    pub fn sibling(&self) -> Out {
        Out { base: self.base, ..Default::default() }
    }

    /// Source bytes, unchanged. A slice of the base text is remembered with its origin, so that
    /// the line-ending pass knows which original lines are still in the output.
    pub fn verbatim(&mut self, text: &str) {
        let at = text.as_ptr() as usize;
        if at >= self.base.0 && at + text.len() <= self.base.0 + self.base.1 && !text.is_empty() {
            self.copied.push((self.s.len(), at - self.base.0, text.len()));
        }
        self.s.push_str(text);
    }

    /// Appends another output over the same base.
    pub fn append(&mut self, other: Out) {
        let shift = self.s.len();
        self.generated_eols.extend(other.generated_eols.iter().map(|i| shift + i));
        self.copied.extend(other.copied.iter().map(|(o, s, l)| (shift + o, *s, *l)));
        self.s.push_str(&other.s);
    }
    /// Text the emitter wrote; its line breaks are `\n`.
    pub fn generated(&mut self, text: &str) {
        let base = self.s.len();
        self.generated_eols.extend(text.bytes().enumerate().filter(|(_, b)| *b == b'\n').map(|(i, _)| base + i));
        self.s.push_str(text);
    }
}

pub struct EmitOut {
    pub text: String,
    pub warnings: Vec<FidelityWarning>,
}

/// A container around the block being written (outermost first); used to parse a block in its context.
#[derive(Clone, Debug, PartialEq)]
pub enum ChainEl {
    Quote,
    /// A list item whose continuation lines are indented by this many columns.
    Item(usize),
    Footnote,
}

/// Where a block is written.
#[derive(Clone, Debug, Default)]
pub struct Ctx {
    /// Continuation prefix of the container chain: written in front of every generated line.
    pub prefix: String,
    pub chain: Vec<ChainEl>,
    /// Inside an item of a tight list: blocks are separated by one line ending, not a blank line.
    pub tight: bool,
    /// Escalation level in force (0 = normal; from 1 nothing is reused; from 3 escaping is defensive).
    pub level: u8,
}

impl Ctx {
    pub fn child(&self, el: ChainEl) -> Ctx {
        let own = match &el {
            ChainEl::Quote => "> ".to_string(),
            ChainEl::Item(width) => " ".repeat(*width),
            ChainEl::Footnote => "    ".to_string(),
        };
        let mut chain = self.chain.clone();
        chain.push(el);
        Ctx { prefix: format!("{}{}", self.prefix, own), chain, tight: false, level: self.level }
    }

    /// A canonical opening for the chain (as if the block were the first child of each container),
    /// and the path of the block in the parse of `opening + block`.
    pub fn test_context(&self) -> (String, Vec<usize>) {
        let mut open = String::new();
        let mut path = vec![0];
        for el in &self.chain {
            match el {
                ChainEl::Quote => open.push_str("> "),
                ChainEl::Footnote => open.push_str("[^x]: "),
                ChainEl::Item(width) => {
                    // A marker exactly `width` columns wide: a bullet, or a number when the bullet
                    // would leave five or more spaces (an indented code block).
                    open.push_str(&if *width <= 5 { format!("-{}", " ".repeat(width.saturating_sub(1).max(1))) } else { format!("{}. ", "1".repeat(width - 2)) });
                    path.push(0);
                }
            }
            path.push(0);
        }
        (open, path)
    }

    /// The prefix as written on a blank line (no trailing spaces).
    pub fn blank_prefix(&self) -> &str {
        self.prefix.trim_end()
    }
}
