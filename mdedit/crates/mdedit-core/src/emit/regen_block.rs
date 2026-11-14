//! Tier B for leaf blocks (§4.5, §6.3): paragraphs, headings and source blocks written from the model.

use crate::arena::StyleProfile;
use crate::emit::escape::Pieces;
use crate::emit::regen_inline::{write_inline, InlineStyle};
use crate::emit::Ctx;
use crate::guard::normalize::{prep_inline, Current};
use crate::model::doc::DocNode;
use serde_json::Value;
use unicode_width::UnicodeWidthStr;

#[derive(Clone, Copy)]
pub struct LeafStyle<'a> {
    pub profile: &'a StyleProfile,
    pub cur: &'a Current,
    pub ctx: &'a Ctx,
}

impl LeafStyle<'_> {
    fn inline(&self, one_line: bool) -> InlineStyle<'_> {
        InlineStyle { profile: self.profile, cur: self.cur, prefix: &self.ctx.prefix, in_table: false, one_line, defensive: self.ctx.level >= 3 }
    }
}

/// The content spans lines: a line break, or an inline atom whose source does (raw HTML, a formula).
fn has_break(nodes: &[DocNode]) -> bool {
    nodes.iter().any(|n| n.ty == "softbreak" || n.ty == "hard_break" || n.str("src").contains('\n') || n.str("tex").contains('\n'))
}

/// A paragraph or heading as pieces. `warning` is set when the block cannot hold its content (B6 (a)).
pub fn textblock(node: &DocNode, st: &LeafStyle<'_>, warning: &mut Option<String>) -> Pieces {
    let mut p = Pieces::default();
    let content = prep_inline(&node.content, st.cur, false);
    if node.ty != "heading" {
        write_inline(&content, &st.inline(false), &mut p);
        return p;
    }
    let level = node.num("level").unwrap_or(1).clamp(1, 6) as usize;
    let breaks = has_break(&content);
    // Levels 1–2 can be Setext, which holds line breaks; escalation writes ATX wherever it can.
    let wants_setext = match node.opt_str("style") {
        Some("setext") => true,
        Some(_) => false,
        None => st.profile.setext,
    };
    if level <= 2 && !content.is_empty() && (breaks || (wants_setext && st.ctx.level == 0)) {
        write_inline(&content, &st.inline(false), &mut p);
        let last_line = p.s.rsplit('\n').next().unwrap_or("");
        let width = last_line.width().saturating_sub(st.ctx.prefix.width()).max(3);
        p.raw(&format!("\n{}{}", st.ctx.prefix, if level == 1 { "=" } else { "-" }.repeat(width)));
        return p;
    }
    if breaks {
        *warning = Some(format!("a heading of level {level} cannot hold a line break"));
    }
    let content = if breaks { prep_inline(&node.content, st.cur, true) } else { content };
    p.raw(&"#".repeat(level));
    if content.is_empty() {
        return p;
    }
    p.raw(" ");
    let start = p.s.len();
    write_inline(&content, &st.inline(true), &mut p);
    // A `#` run at the end of the text would be read as a closing sequence.
    let run = p.s.bytes().rev().take_while(|b| *b == b'#').count();
    let run_start = p.s.len() - run;
    if run > 0 && p.lit[run_start] && (run_start == start || p.s[..run_start].ends_with(' ')) {
        p.pre.insert(run_start);
    }
    let closing = match node.attrs.get("closing") {
        Some(Value::Bool(b)) => *b,
        _ => st.profile.closing_hashes,
    };
    if closing {
        p.raw(&format!(" {}", "#".repeat(level)));
    }
    p
}

/// Longest run of `ch` that starts a line of `text` (after up to three spaces) and is alone on it
/// or, for backticks, followed by anything: a fence must be longer than that.
fn longest_fence_run(text: &str, ch: char) -> usize {
    text.split('\n').map(|l| l.trim_start_matches(' ').chars().take_while(|c| *c == ch).count()).max().unwrap_or(0)
}

/// Joins the lines of a block: the continuation prefix in front of every line but the first, without
/// trailing spaces on blank lines.
fn join_lines<'a>(lines: impl IntoIterator<Item = &'a str>, ctx: &Ctx) -> String {
    let mut out = String::new();
    for (i, l) in lines.into_iter().enumerate() {
        if i > 0 {
            out.push('\n');
            out.push_str(if l.is_empty() { ctx.blank_prefix() } else { &ctx.prefix });
        }
        out.push_str(l);
    }
    out
}

/// The fence for a block with this content: the hinted or profile character, long enough to hold it.
pub fn fence_for(content: &str, hint_char: Option<char>, hint_len: Option<usize>, info: &str, profile: &StyleProfile) -> String {
    let mut ch = hint_char.unwrap_or(profile.fence_char);
    if ch == '`' && info.contains('`') {
        ch = '~';
    }
    let len = hint_len.unwrap_or(profile.fence_len).max(3).max(longest_fence_run(content, ch) + 1);
    ch.to_string().repeat(len)
}

/// A source block (B18) or thematic break written from the model. `may_indent`: an indented code
/// block may stay indented here (not after a list, not at an escalated level).
pub fn source_block(node: &DocNode, st: &LeafStyle<'_>, may_indent: bool) -> String {
    let ctx = st.ctx;
    let fenced = |fence: String, info: &str, body: &str| {
        let open = format!("{fence}{info}");
        let lines = std::iter::once(open.as_str()).chain(body.split('\n').filter(|_| !body.is_empty())).chain([fence.as_str()]);
        join_lines(lines.collect::<Vec<_>>(), ctx)
    };
    match node.ty.as_str() {
        "code_block" => {
            let code = node.text_content();
            let (info, hint) = (node.str("info"), node.str("fence"));
            let edge_blank = code.split('\n').next().is_none_or(|l| l.trim().is_empty()) || code.rsplit('\n').next().is_none_or(|l| l.trim().is_empty());
            if hint == "indented" && info.is_empty() && may_indent && ctx.level < 3 && !edge_blank {
                let lines: Vec<String> = code.split('\n').map(|l| if l.is_empty() { String::new() } else { format!("    {l}") }).collect();
                return join_lines(lines.iter().map(String::as_str), ctx);
            }
            let hint_len = node.num("fenceLen").map(|n| n as usize);
            fenced(fence_for(&code, hint.chars().next().filter(|c| *c == '`' || *c == '~'), hint_len, info, st.profile), info, &code)
        }
        "math_block" if node.str("form") == "fence" => fenced(fence_for(node.str("tex"), Some('`'), Some(3), "math", st.profile), "math", node.str("tex")),
        "math_block" => fenced("$$".into(), "", node.str("tex")),
        "diagram" => {
            let info = if node.str("info").is_empty() { "mermaid" } else { node.str("info") };
            fenced(fence_for(node.str("src"), Some('`'), Some(3), info, st.profile), info, node.str("src"))
        }
        "front_matter" => {
            let close = if node.str("close") == "..." { "..." } else { "---" };
            let src = node.str("src");
            join_lines(std::iter::once("---").chain(src.split('\n').filter(|_| !src.is_empty())).chain([close]), ctx)
        }
        "horizontal_rule" => {
            let raw = node.str("raw");
            if raw.is_empty() { st.profile.rule.clone() } else { raw.to_string() }
        }
        // html_block, link_defs, raw_block: the source as it stands.
        _ => join_lines(node.str("src").split('\n'), ctx),
    }
}
