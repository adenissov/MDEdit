//! Container markers (§4.4 `patch_frame`): the original marker bytes with the container's own
//! changes applied, and markers for new containers.

use crate::arena::{Frame, Span};

/// A list item's opening (the lead of its original first child, which holds the marker) with a
/// changed task state or a switched marker character applied. Every other byte is kept.
pub fn patch_item(text: &str, lead: Span, frame: &Frame, checked: Option<bool>, marker_char: Option<char>) -> String {
    let Frame::ListItem { marker, task, .. } = frame else { return text[lead].to_string() };
    let mut s = text[lead.clone()].to_string();
    let rel = |pos: usize| pos.saturating_sub(lead.start);
    match (task, checked) {
        (Some(t), Some(want)) => {
            let is_checked = text[t.clone()].chars().nth(1).is_some_and(|c| c != ' ');
            if is_checked != want {
                s.replace_range(rel(t.start) + 1..rel(t.start) + 2, if want { "x" } else { " " });
            }
        }
        (Some(t), None) => {
            let end = t.end + text[t.end..].starts_with(' ') as usize;
            s.replace_range(rel(t.start)..rel(end), "");
        }
        (None, Some(want)) => s.push_str(if want { "[x] " } else { "[ ] " }),
        (None, None) => {}
    }
    if let Some(c) = marker_char {
        let at = rel(marker.end - 1);
        s.replace_range(at..at + 1, c.encode_utf8(&mut [0; 4]));
    }
    s
}

/// An alert's opening with its type token replaced.
pub fn patch_alert(text: &str, lead: Span, frame: &Frame, kind: &str) -> String {
    let mut s = text[lead.clone()].to_string();
    if let Frame::Alert { tag } = frame {
        if !text[tag.clone()].eq_ignore_ascii_case(kind) && tag.start >= lead.start && tag.end <= lead.end {
            s.replace_range(tag.start - lead.start..tag.end - lead.start, &kind.to_ascii_uppercase());
        }
    }
    s
}

/// The number an ordered item is written with.
pub fn item_number(text: &str, frame: &Frame) -> Option<u64> {
    match frame {
        Frame::ListItem { marker, .. } => text[marker.start..marker.end - 1].parse().ok(),
        _ => None,
    }
}

/// The marker character of an item: its bullet, or the delimiter of its number.
pub fn item_marker_char(text: &str, frame: &Frame) -> Option<char> {
    match frame {
        Frame::ListItem { marker, .. } => text[marker.clone()].chars().next_back(),
        _ => None,
    }
}

/// The other marker for a list that would merge with its neighbour (B11): `-` ↔ `*`, `.` ↔ `)`.
pub fn alternate_marker(c: char) -> char {
    match c {
        '-' => '*',
        '*' | '+' => '-',
        '.' => ')',
        _ => '.',
    }
}
