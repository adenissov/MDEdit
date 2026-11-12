//! Text layer: decoding, encoding, line endings (§8.1, §8.2).

pub mod decode;
pub mod encode;
pub mod eol;

pub use decode::{Decoded, EncodingSpec, ansi_encoding, decode};
pub use encode::{Unmappable, encode};
pub use eol::{Eol, EolStats};
