//! Guard: every output is re-parsed and compared with the document before use (§4.4 step 3, §4.7).

pub mod compare;
pub mod escalate;
pub mod normalize;

use crate::arena::SliceArena;
use crate::model::doc::DocNode;
use crate::Delta;

/// The delta with every `$keep` replaced by that generation's parsed subtree: what the output must
/// read back as. A `$keep` whose generation is gone becomes an empty opaque block.
pub fn expected_tree(arena: &SliceArena, delta: &Delta) -> DocNode {
    match delta {
        Delta::Keep { sid } => match arena.entry(*sid) {
            Some((generation, entry)) => generation.node(entry).clone(),
            None => DocNode::new("raw_block").with("src", ""),
        },
        Delta::Node(n) => {
            let mut node = n.shell();
            node.content = n.content.iter().map(|c| expected_tree(arena, c)).collect();
            node
        }
    }
}
