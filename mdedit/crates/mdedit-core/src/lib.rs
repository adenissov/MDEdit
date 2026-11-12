//! MDEdit document core (ARCHITECTURE §3.2, §4, §7.2): decode and encode, parse to a
//! ProseMirror-shaped tree with source slices, emit a changed tree back to text
//! (verbatim blocks, Tier B regeneration, the line pass, neighbour repairs), and
//! guard the result by parsing it again. Pure Rust: no OS calls, no Tauri types.

pub mod arena;
pub mod emit;
pub mod export;
pub mod guard;
pub mod model;
pub mod parse;
pub mod posmap;
pub mod session;
pub mod text;

pub use arena::{Arena, Generation};
pub use emit::{EmitOptions, Emitted, emit, expected_tree};
pub use model::{Mark, Node};
pub use parse::parse;
pub use session::{SaveRequest, SaveResult, Session, Snapshot};
pub use text::eol::assemble;
pub use text::{Decoded, EncodingSpec, Eol, Unmappable, decode, encode};
