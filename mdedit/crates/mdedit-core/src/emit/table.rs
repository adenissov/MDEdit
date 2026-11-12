//! Tables written from the model (§4.5, §4.8, §4.10c): per-table style (outer pipes, cell padding,
//! aligned or not), `|` always escaped, a hard break as `<br>` (B11), and a space after a cell that
//! ends in a backslash (B13).

use crate::arena::Frame;
use crate::emit::escape::{settle_or_defend, Check, Pieces};
use crate::emit::regen_inline::{write_inline, InlineStyle};
use crate::guard::normalize::{prep_inline, Current};
use crate::arena::StyleProfile;
use crate::model::doc::DocNode;
use serde_json::Value;
use unicode_width::UnicodeWidthStr;

#[derive(Clone, Debug)]
pub struct TableStyle {
    pub outer_pipes: bool,
    pub padded: bool,
    pub aligned: bool,
    /// Width of each column's cells including their padding (aligned tables).
    pub col_widths: Vec<usize>,
}

impl Default for TableStyle {
    /// New tables: outer pipes, one space of padding, aligned (B10).
    fn default() -> Self {
        TableStyle { outer_pipes: true, padded: true, aligned: true, col_widths: Vec::new() }
    }
}

impl TableStyle {
    pub fn of(frame: &Frame) -> TableStyle {
        match frame {
            Frame::Table { outer_pipes, padded, aligned, col_widths, .. } => {
                TableStyle { outer_pipes: *outer_pipes, padded: *padded, aligned: *aligned, col_widths: col_widths.clone() }
            }
            _ => TableStyle::default(),
        }
    }
    fn pad(&self) -> usize {
        self.padded as usize
    }
}

/// The text of one cell, escaped so that it reads back as the cell's content.
pub fn cell_text(cell: &DocNode, profile: &StyleProfile, cur: &Current, defensive: bool) -> String {
    let st = InlineStyle { profile, cur, prefix: "", in_table: true, one_line: true, defensive };
    let mut p = Pieces::default();
    write_inline(&prep_inline(&cell.content, cur, false), &st, &mut p);
    let expected = DocNode { ty: "table_header".into(), ..cell.clone() };
    let check = Check { before: "| ", after: " |\n| --- |", path: &[0, 0], cell: true };
    settle_or_defend(&p, &expected, &check, cur, defensive)
}

pub fn aligns_of(table: &DocNode) -> Vec<String> {
    table.attrs.get("aligns").and_then(Value::as_array).map(|a| a.iter().map(|v| v.as_str().unwrap_or("").to_string()).collect()).unwrap_or_default()
}

/// One row. `widths`: pad every cell to its column's width (aligned tables).
pub fn row_line(cells: &[String], style: &TableStyle, aligns: &[String], widths: Option<&[usize]>) -> String {
    let pad = " ".repeat(style.pad());
    let padded: Vec<String> = cells
        .iter()
        .enumerate()
        .map(|(k, c)| {
            // A cell that ends in a backslash keeps a space before the next pipe (B13).
            let guard = if c.ends_with('\\') && !style.padded { " " } else { "" };
            let cell = format!("{pad}{c}{guard}{pad}");
            let fill = widths.and_then(|w| w.get(k)).map_or(0, |w| w.saturating_sub(cell.width()));
            match aligns.get(k).map(String::as_str) {
                Some("right") => format!("{}{cell}", " ".repeat(fill)),
                Some("center") => format!("{}{cell}{}", " ".repeat(fill / 2), " ".repeat(fill - fill / 2)),
                _ => format!("{cell}{}", " ".repeat(fill)),
            }
        })
        .collect();
    let edge_empty = cells.first().is_none_or(|c| c.is_empty()) || cells.last().is_none_or(|c| c.is_empty());
    if style.outer_pipes || cells.len() < 2 || edge_empty {
        format!("|{}|", padded.join("|"))
    } else {
        padded.join("|").trim().to_string()
    }
}

pub fn delimiter_line(aligns: &[String], columns: usize, style: &TableStyle, widths: Option<&[usize]>) -> String {
    let cells: Vec<String> = (0..columns)
        .map(|k| {
            let inner = widths.and_then(|w| w.get(k)).map_or(3, |w| w.saturating_sub(2 * style.pad())).max(3);
            match aligns.get(k).map(String::as_str) {
                Some("left") => format!(":{}", "-".repeat(inner - 1)),
                Some("right") => format!("{}:", "-".repeat(inner - 1)),
                Some("center") => format!(":{}:", "-".repeat(inner - 2)),
                _ => "-".repeat(inner),
            }
        })
        .collect();
    row_line(&cells, &TableStyle { aligned: false, ..style.clone() }, &[], None)
}

/// The delimiter row `row` with the alignment of every column set to `aligns`; each cell keeps its
/// width and spacing where the new alignment fits. `None` when the row cannot be read cell by cell.
pub fn patch_delimiter(row: &str, aligns: &[String]) -> Option<String> {
    let trimmed = row.trim_end();
    let inner = trimmed.strip_prefix('|').unwrap_or(trimmed);
    let inner = inner.strip_suffix('|').unwrap_or(inner);
    let cells: Vec<&str> = inner.split('|').collect();
    if cells.len() != aligns.len() {
        return None;
    }
    let patched: Vec<String> = cells
        .iter()
        .zip(aligns)
        .map(|(cell, align)| {
            let core = cell.trim();
            let (left, right) = (&cell[..cell.len() - cell.trim_start().len()], &cell[cell.trim_end().len()..]);
            let (lead, tail) = match align.as_str() {
                "left" => (":", ""),
                "right" => ("", ":"),
                "center" => (":", ":"),
                _ => ("", ""),
            };
            let dashes = core.len().max(3).saturating_sub(lead.len() + tail.len()).max(1);
            format!("{left}{lead}{}{tail}{right}", "-".repeat(dashes))
        })
        .collect();
    let (open, close) = (if trimmed.starts_with('|') { "|" } else { "" }, if trimmed.ends_with('|') { "|" } else { "" });
    Some(format!("{open}{}{close}", patched.join("|")))
}

/// A whole table: header, delimiter row and body rows as lines.
pub fn table_lines(rows: &[Vec<String>], aligns: &[String], style: &TableStyle) -> Vec<String> {
    let columns = rows.first().map_or(0, Vec::len);
    let widths: Option<Vec<usize>> = style.aligned.then(|| {
        (0..columns).map(|k| rows.iter().filter_map(|r| r.get(k)).map(|c| c.width()).max().unwrap_or(0).max(3) + 2 * style.pad()).collect()
    });
    let mut lines = Vec::with_capacity(rows.len() + 1);
    for (i, row) in rows.iter().enumerate() {
        lines.push(row_line(row, style, aligns, widths.as_deref()));
        if i == 0 {
            lines.push(delimiter_line(aligns, columns, style, widths.as_deref()));
        }
    }
    lines
}
