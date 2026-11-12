//! Parser: source text to generation (§4.1).

pub mod autolink;
pub mod frontmatter;
pub mod inline;
pub mod tree;

pub use tree::{normalize_eol, options, parse};
