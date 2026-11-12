//! The driver protocol (PROTOCOL.md): JSON Lines over a child process's
//! stdin/stdout, and the `Driver` trait the runner executes cases against.

use base64::Engine;
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::sync::{Arc, Mutex};
use std::time::Instant;

pub const PROTOCOL: &str = "mdedit-driver/1";

pub fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

pub fn unb64(s: &str) -> Result<Vec<u8>, String> {
    base64::engine::general_purpose::STANDARD.decode(s).map_err(|e| format!("invalid base64: {e}"))
}

/// What the runner asks the driver to open.
#[derive(Clone, Debug)]
pub struct OpenRequest {
    /// `None` for `{ "new": true }`.
    pub bytes: Option<Vec<u8>>,
    pub file_name: String,
    pub system_ansi: String,
}

impl OpenRequest {
    pub fn to_json(&self) -> Value {
        match &self.bytes {
            Some(b) => json!({"type":"open","input":{"kind":"file","file_name":self.file_name,"base64":b64(b)},"system_ansi":self.system_ansi}),
            None => json!({"type":"open","input":{"kind":"new"},"system_ansi":self.system_ansi}),
        }
    }
}

/// The driver's open result: `detected` fields and the `blocks` outline, as reported.
#[derive(Clone, Debug, Default)]
pub struct OpenReply {
    pub detected: serde_json::Map<String, Value>,
    pub blocks: Option<Vec<String>>,
}

/// A save result as reported by the driver.
#[derive(Clone, Debug, Default)]
pub struct SaveReply {
    pub status: Option<String>,
    pub chars: Option<Vec<String>>,
    /// `None`: nothing written.
    pub written: Option<Vec<u8>>,
    /// Encoding and BOM of the written file as the driver reports them.
    pub encoding: Option<String>,
    pub bom: Option<bool>,
}

#[derive(Clone, Debug, Default)]
pub struct StepReply {
    pub save: Option<SaveReply>,
    pub fidelity_warnings: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DiskReply {
    Missing,
    Bytes(Vec<u8>),
}

/// Why a request failed.
#[derive(Clone, Debug)]
pub enum DriverError {
    /// The driver answered `ok: false` (the case fails; the session continues).
    Refused(String),
    /// Malformed or unexpected reply (the driver is restarted).
    Protocol(String),
    /// The driver process exited or could not be started (it is restarted).
    Crash(String),
    /// The per-case deadline passed (the driver is killed and restarted).
    Timeout,
}

impl DriverError {
    pub fn message(&self) -> String {
        match self {
            DriverError::Refused(m) => format!("driver error: {m}"),
            DriverError::Protocol(m) => format!("protocol error: {m}"),
            DriverError::Crash(m) => format!("driver crashed: {m}"),
            DriverError::Timeout => "timeout".to_string(),
        }
    }
    /// The session cannot continue after this error.
    pub fn fatal(&self) -> bool {
        !matches!(self, DriverError::Refused(_))
    }
}

/// An implementation under test, as the runner sees it.
pub trait Driver {
    /// Prepares a fresh session for the next case (`reset`).
    fn begin_case(&mut self, deadline: Instant) -> Result<(), DriverError>;
    fn open(&mut self, req: &OpenRequest, deadline: Instant) -> Result<OpenReply, DriverError>;
    fn step(&mut self, index: usize, step: &Value, deadline: Instant) -> Result<StepReply, DriverError>;
    fn read_disk(&mut self, deadline: Instant) -> Result<DiskReply, DriverError>;
    /// Driver output on stderr since the last call (for the report).
    fn take_log(&mut self) -> String {
        String::new()
    }
    /// The driver's hello (name, version), if any.
    fn identity(&self) -> Value {
        Value::Null
    }
}

// ---- parsing replies --------------------------------------------------------

fn expect_type(v: &Value, t: &str) -> Result<(), DriverError> {
    match v.get("type").and_then(Value::as_str) {
        Some(x) if x == t => Ok(()),
        other => Err(DriverError::Protocol(format!("expected a '{t}' reply, got type {other:?}"))),
    }
}

fn refused(v: &Value) -> Option<DriverError> {
    if v.get("ok").and_then(Value::as_bool) == Some(false) {
        let msg = v.get("error").and_then(Value::as_str).unwrap_or("(no message)").to_string();
        Some(DriverError::Refused(msg))
    } else {
        None
    }
}

pub fn parse_open_reply(v: &Value) -> Result<OpenReply, DriverError> {
    expect_type(v, "opened")?;
    if let Some(e) = refused(v) {
        return Err(e);
    }
    if v.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(DriverError::Protocol("'opened' needs ok: true or false".into()));
    }
    let detected = match v.get("detected") {
        None | Some(Value::Null) => serde_json::Map::new(),
        Some(Value::Object(m)) => m.clone(),
        Some(_) => return Err(DriverError::Protocol("'detected' must be an object".into())),
    };
    let blocks = match v.get("blocks") {
        None | Some(Value::Null) => None,
        Some(Value::Array(a)) => Some(
            a.iter()
                .map(|x| x.as_str().map(str::to_string).ok_or_else(|| DriverError::Protocol("'blocks' must be strings".into())))
                .collect::<Result<Vec<_>, _>>()?,
        ),
        Some(_) => return Err(DriverError::Protocol("'blocks' must be an array".into())),
    };
    Ok(OpenReply { detected, blocks })
}

pub fn parse_step_reply(v: &Value, index: usize) -> Result<StepReply, DriverError> {
    expect_type(v, "step_result")?;
    match v.get("index").and_then(Value::as_u64) {
        Some(i) if i as usize == index => {}
        other => return Err(DriverError::Protocol(format!("step_result index {other:?}, expected {index}"))),
    }
    if let Some(e) = refused(v) {
        return Err(e);
    }
    if v.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(DriverError::Protocol("'step_result' needs ok: true or false".into()));
    }
    let fidelity_warnings = match v.get("fidelity_warnings") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(a)) => a.iter().map(|w| w.as_str().map(str::to_string).unwrap_or_else(|| w.to_string())).collect(),
        Some(_) => return Err(DriverError::Protocol("'fidelity_warnings' must be an array".into())),
    };
    let save = match v.get("save") {
        None | Some(Value::Null) => None,
        Some(Value::Object(s)) => Some(parse_save(s)?),
        Some(_) => return Err(DriverError::Protocol("'save' must be an object or null".into())),
    };
    Ok(StepReply { save, fidelity_warnings })
}

fn parse_save(s: &serde_json::Map<String, Value>) -> Result<SaveReply, DriverError> {
    let p = |m: &str| DriverError::Protocol(m.to_string());
    let status = match s.get("status") {
        None | Some(Value::Null) => None,
        Some(Value::String(x)) => Some(x.clone()),
        Some(_) => return Err(p("save.status must be a string")),
    };
    let chars = match s.get("chars") {
        None | Some(Value::Null) => None,
        Some(Value::Array(a)) => Some(a.iter().map(|c| c.as_str().map(str::to_string).ok_or_else(|| p("save.chars must be strings"))).collect::<Result<Vec<_>, _>>()?),
        Some(_) => return Err(p("save.chars must be an array")),
    };
    let written = match s.get("written") {
        None | Some(Value::Null) => None,
        Some(Value::String(b)) => Some(unb64(b).map_err(|e| p(&format!("save.written: {e}")))?),
        Some(_) => return Err(p("save.written must be base64 or null")),
    };
    let encoding = s.get("encoding").and_then(Value::as_str).map(str::to_string);
    let bom = s.get("bom").and_then(Value::as_bool);
    Ok(SaveReply { status, chars, written, encoding, bom })
}

pub fn parse_disk_reply(v: &Value) -> Result<DiskReply, DriverError> {
    expect_type(v, "disk")?;
    if let Some(e) = refused(v) {
        return Err(e);
    }
    match v.get("exists").and_then(Value::as_bool) {
        Some(false) => Ok(DiskReply::Missing),
        Some(true) => {
            let b = v.get("base64").and_then(Value::as_str).ok_or_else(|| DriverError::Protocol("disk.base64 missing".into()))?;
            Ok(DiskReply::Bytes(unb64(b).map_err(DriverError::Protocol)?))
        }
        None => Err(DriverError::Protocol("disk.exists must be true or false".into())),
    }
}

// ---- the child-process driver ----------------------------------------------

enum Line {
    Text(String),
    Eof,
}

struct Proc {
    child: Child,
    stdin: ChildStdin,
    lines: Receiver<Line>,
}

/// Drives an implementation through a child process (`--driver "<command line>"`).
pub struct ProcessDriver {
    argv: Vec<String>,
    proc: Option<Proc>,
    stderr: Arc<Mutex<Vec<u8>>>,
    hello: Value,
    startup_timeout: std::time::Duration,
    /// Set after a fatal error: the next case starts a new process.
    needs_restart: bool,
    pub starts: usize,
}

impl ProcessDriver {
    pub fn new(command_line: &str, startup_timeout: std::time::Duration) -> Result<Self, String> {
        let argv = split_command_line(command_line);
        if argv.is_empty() {
            return Err("empty --driver command line".into());
        }
        Ok(ProcessDriver {
            argv,
            proc: None,
            stderr: Arc::new(Mutex::new(Vec::new())),
            hello: Value::Null,
            startup_timeout,
            needs_restart: true,
            starts: 0,
        })
    }

    fn kill(&mut self) {
        if let Some(mut p) = self.proc.take() {
            let _ = p.child.kill();
            let _ = p.child.wait();
        }
    }

    fn start(&mut self) -> Result<(), DriverError> {
        self.kill();
        self.starts += 1;
        let mut cmd = Command::new(&self.argv[0]);
        cmd.args(&self.argv[1..]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = cmd.spawn().map_err(|e| DriverError::Crash(format!("cannot start '{}': {e}", self.argv[0])))?;
        let stdin = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        let mut stderr = child.stderr.take().unwrap();
        let (tx, rx) = channel();
        std::thread::spawn(move || {
            let mut r = BufReader::new(stdout);
            loop {
                let mut s = String::new();
                match r.read_line(&mut s) {
                    Ok(0) | Err(_) => {
                        let _ = tx.send(Line::Eof);
                        break;
                    }
                    Ok(_) => {
                        if tx.send(Line::Text(s)).is_err() {
                            break;
                        }
                    }
                }
            }
        });
        let buf = self.stderr.clone();
        std::thread::spawn(move || {
            let mut chunk = [0u8; 4096];
            loop {
                match std::io::Read::read(&mut stderr, &mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let mut b = buf.lock().unwrap();
                        b.extend_from_slice(&chunk[..n]);
                        let len = b.len();
                        if len > 256 * 1024 {
                            b.drain(..len - 128 * 1024);
                        }
                    }
                }
            }
        });
        self.proc = Some(Proc { child, stdin, lines: rx });
        let deadline = Instant::now() + self.startup_timeout;
        let reply = self.request(&json!({"type":"hello","protocol":PROTOCOL}), deadline)?;
        expect_type(&reply, "hello")?;
        if reply.get("protocol").and_then(Value::as_str) != Some(PROTOCOL) {
            return Err(DriverError::Protocol(format!("driver speaks protocol {:?}, runner speaks {PROTOCOL}", reply.get("protocol"))));
        }
        self.hello = reply;
        self.needs_restart = false;
        Ok(())
    }

    fn request(&mut self, msg: &Value, deadline: Instant) -> Result<Value, DriverError> {
        let r = self.request_inner(msg, deadline);
        if let Err(e) = &r {
            if e.fatal() {
                self.kill();
                self.needs_restart = true;
            }
        }
        r
    }

    fn request_inner(&mut self, msg: &Value, deadline: Instant) -> Result<Value, DriverError> {
        let p = self.proc.as_mut().ok_or_else(|| DriverError::Crash("driver not running".into()))?;
        let mut line = serde_json::to_string(msg).unwrap();
        line.push('\n');
        if let Err(e) = p.stdin.write_all(line.as_bytes()).and_then(|_| p.stdin.flush()) {
            let code = p.child.try_wait().ok().flatten().map(|s| s.to_string()).unwrap_or_default();
            return Err(DriverError::Crash(format!("cannot write to the driver: {e} {code}")));
        }
        loop {
            let now = Instant::now();
            if now >= deadline {
                return Err(DriverError::Timeout);
            }
            match p.lines.recv_timeout(deadline - now) {
                Ok(Line::Text(s)) => {
                    let t = s.trim();
                    if t.is_empty() {
                        continue;
                    }
                    return serde_json::from_str(t).map_err(|e| {
                        let shown: String = t.chars().take(200).collect();
                        DriverError::Protocol(format!("reply is not JSON ({e}): {shown}"))
                    });
                }
                Ok(Line::Eof) | Err(RecvTimeoutError::Disconnected) => {
                    std::thread::sleep(std::time::Duration::from_millis(20));
                    let code = p.child.try_wait().ok().flatten().map(|s| s.to_string()).unwrap_or_else(|| "stdout closed".into());
                    return Err(DriverError::Crash(format!("driver exited ({code})")));
                }
                Err(RecvTimeoutError::Timeout) => return Err(DriverError::Timeout),
            }
        }
    }
}

impl Drop for ProcessDriver {
    fn drop(&mut self) {
        if let Some(p) = self.proc.as_mut() {
            let _ = p.stdin.write_all(b"{\"type\":\"shutdown\"}\n");
            let _ = p.stdin.flush();
            let t = Instant::now();
            while t.elapsed() < std::time::Duration::from_millis(500) {
                if let Ok(Some(_)) = p.child.try_wait() {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
        }
        self.kill();
    }
}

impl Driver for ProcessDriver {
    fn begin_case(&mut self, deadline: Instant) -> Result<(), DriverError> {
        if self.needs_restart || self.proc.is_none() {
            return self.start();
        }
        let r = self.request(&json!({"type":"reset"}), deadline)?;
        expect_type(&r, "reset_ok").inspect_err(|_| {
            self.kill();
            self.needs_restart = true;
        })
    }
    fn open(&mut self, req: &OpenRequest, deadline: Instant) -> Result<OpenReply, DriverError> {
        let v = self.request(&req.to_json(), deadline)?;
        let r = parse_open_reply(&v);
        self.fail_on_protocol(r)
    }
    fn step(&mut self, index: usize, step: &Value, deadline: Instant) -> Result<StepReply, DriverError> {
        let v = self.request(&json!({"type":"step","index":index,"step":step}), deadline)?;
        let r = parse_step_reply(&v, index);
        self.fail_on_protocol(r)
    }
    fn read_disk(&mut self, deadline: Instant) -> Result<DiskReply, DriverError> {
        let v = self.request(&json!({"type":"read_disk"}), deadline)?;
        let r = parse_disk_reply(&v);
        self.fail_on_protocol(r)
    }
    fn take_log(&mut self) -> String {
        let mut b = self.stderr.lock().unwrap();
        let s = String::from_utf8_lossy(&b).into_owned();
        b.clear();
        s
    }
    fn identity(&self) -> Value {
        self.hello.clone()
    }
}

impl ProcessDriver {
    fn fail_on_protocol<T>(&mut self, r: Result<T, DriverError>) -> Result<T, DriverError> {
        if let Err(e) = &r {
            if e.fatal() {
                self.kill();
                self.needs_restart = true;
            }
        }
        r
    }
}

/// Splits a command line: whitespace separates arguments, double quotes group
/// (a backslash escapes a quote inside quotes).
pub fn split_command_line(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_q = false;
    let mut have = false;
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' => {
                in_q = !in_q;
                have = true;
            }
            '\\' if in_q && chars.peek() == Some(&'"') => {
                cur.push('"');
                chars.next();
            }
            c if c.is_whitespace() && !in_q => {
                if have {
                    out.push(std::mem::take(&mut cur));
                    have = false;
                }
            }
            c => {
                cur.push(c);
                have = true;
            }
        }
    }
    if have {
        out.push(cur);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_line() {
        assert_eq!(split_command_line(r#"node "C:\a b\d.js" --x"#), vec!["node", r"C:\a b\d.js", "--x"]);
        assert_eq!(split_command_line(r#"a "" b"#), vec!["a", "", "b"]);
    }

    #[test]
    fn replies() {
        let v = json!({"type":"step_result","index":2,"ok":true,"save":{"status":"saved","written":b64(b"x"),"encoding":"utf-8","bom":false},"fidelity_warnings":["w"]});
        let r = parse_step_reply(&v, 2).unwrap();
        assert_eq!(r.save.unwrap().written.unwrap(), b"x");
        assert_eq!(r.fidelity_warnings, vec!["w"]);
        assert!(parse_step_reply(&v, 3).is_err());
        let v = json!({"type":"step_result","index":0,"ok":false,"error":"not implemented"});
        assert!(matches!(parse_step_reply(&v, 0), Err(DriverError::Refused(_))));
        let v = json!({"type":"disk","exists":false});
        assert_eq!(parse_disk_reply(&v).unwrap(), DiskReply::Missing);
    }
}
