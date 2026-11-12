//! Stub driver for mdedit-test-runner (PROTOCOL.md): it speaks the protocol
//! and answers every open and step with "not implemented", so the whole
//! pipeline runs end to end before any core exists. Coders replace it with
//! their own driver; it also serves as the smallest example of one.

use serde_json::{Value, json};
use std::io::{BufRead, Write};

fn main() {
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut out = stdout.lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let msg: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(e) => {
                eprintln!("stub driver: request is not JSON: {e}");
                continue;
            }
        };
        let reply = match msg.get("type").and_then(Value::as_str).unwrap_or("") {
            "hello" => json!({"type": "hello", "protocol": "mdedit-driver/1", "name": "stub", "version": env!("CARGO_PKG_VERSION")}),
            "reset" => json!({"type": "reset_ok"}),
            "open" => json!({"type": "opened", "ok": false, "error": "not implemented"}),
            "step" => json!({"type": "step_result", "index": msg.get("index").cloned().unwrap_or(Value::Null), "ok": false, "error": "not implemented"}),
            "read_disk" => json!({"type": "disk", "ok": false, "error": "not implemented"}),
            "shutdown" => break,
            other => json!({"type": "error", "error": format!("unknown request type {other:?}")}),
        };
        if writeln!(out, "{reply}").and_then(|_| out.flush()).is_err() {
            break;
        }
    }
}
