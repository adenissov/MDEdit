//! mdedit-test-runner: the neutral runner of the MDEdit document-core suite.
//!
//! It knows nothing about how the core is built. It drives an implementation
//! through a child process speaking the JSON Lines protocol of PROTOCOL.md,
//! and evaluates every check of TEST-CONTRACT v1.2 §6 itself, from the bytes
//! the driver reports. The reference renderer of `equivalent_to` is comrak;
//! pulldown-cmark (the product's parser) is never used here.

pub mod case;
pub mod checks;
pub mod diff;
pub mod encoding;
pub mod equiv;
pub mod properties;
pub mod protocol;
pub mod replay;
pub mod report;
pub mod session;
