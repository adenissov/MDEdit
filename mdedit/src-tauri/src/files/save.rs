//! Atomic save (§8.3). One implementation for the application and the CLI emit server, in the
//! platform crate (review F2, F9); milestone 5 extends it there (`ReplaceFileW`, links).

pub use mdedit_platform::fs::write_atomically;
