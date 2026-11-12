//! Slice arena: immutable generations and their entries (§3.2).

pub mod entry;
pub mod generation;
pub mod maps;
pub mod style;

pub use entry::{Frame, SliceEntry, Span};
pub use generation::{Generation, SliceArena};
pub use maps::{Unit, UnitKind};
pub use style::StyleProfile;
