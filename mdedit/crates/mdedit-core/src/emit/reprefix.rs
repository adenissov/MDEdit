//! Tier R — re-prefix (§4.5): a pristine block that is no longer at home (wrapped, indented, moved)
//! is written from its own source lines with the old container prefixes replaced by the new ones.
//! The inline source of every line is reused exactly.

use crate::emit::Ctx;
use crate::parse::extents::strip_prefix;
use crate::text::eol::lines;

/// The lines of `body` under the continuation prefix of `ctx`. Used for paragraphs, headings and
/// tables, whose continuation lines never start with significant whitespace or `>`.
pub fn reprefix(body: &str, ctx: &Ctx) -> String {
    let mut out = String::with_capacity(body.len());
    for (i, l) in lines(body).iter().enumerate() {
        let line = &body[l.start..l.end];
        if i == 0 {
            out.push_str(line.trim_start_matches([' ', '\t']));
        } else {
            out.push('\n');
            out.push_str(&ctx.prefix);
            out.push_str(strip_prefix(line));
        }
    }
    out
}
