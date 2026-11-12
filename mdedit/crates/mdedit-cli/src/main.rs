//! MDEdit developer tool (ARCHITECTURE §7.1, §13). Skeleton only (milestone 0).
//!
//! Planned subcommands: `roundtrip`, `dump-slices`, `corpus`, `emit-server`.

fn main() {
    let cmd = std::env::args().nth(1).unwrap_or_default();
    match cmd.as_str() {
        "" | "help" | "--help" | "-h" => {
            println!("mdedit-cli <roundtrip|dump-slices|corpus|emit-server>  (not implemented yet)");
        }
        other => {
            eprintln!("mdedit-cli: '{other}' is not implemented yet");
            std::process::exit(2);
        }
    }
}
