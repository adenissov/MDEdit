//! Slice arena: generations and their entries (§3.2).

pub mod generation;
pub mod style;

pub use generation::{Arena, Defs, Entry, Generation, Hint, TableStyle, norm_label, sid_of, split_sid};
pub use style::Style;
