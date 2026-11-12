//! Loading cases (TEST-CONTRACT §4) from one or more case sets.
//!
//! A case set is a folder that holds `cases/` (JSON files, each an array of
//! cases) and `fixtures/`. Fixture paths are relative to the set's root
//! folder. Cases are kept as JSON values so that steps reach the driver
//! verbatim.

use base64::Engine;
use serde_json::Value;
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Strength {
    Must,
    Should,
}

impl Strength {
    pub fn name(self) -> &'static str {
        match self {
            Strength::Must => "must",
            Strength::Should => "should",
        }
    }
}

#[derive(Clone, Debug)]
pub enum Input {
    /// An existing file with these exact bytes.
    File { bytes: Vec<u8>, file_name: String },
    /// `{ "new": true }`: an untitled document.
    New,
}

impl Input {
    pub fn bytes(&self) -> Option<&[u8]> {
        match self {
            Input::File { bytes, .. } => Some(bytes),
            Input::New => None,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Check {
    /// Index in the case's `expect` array.
    pub index: usize,
    pub check: String,
    pub strength: Strength,
    pub after_step: Option<usize>,
    pub raw: Value,
}

#[derive(Clone, Debug)]
pub struct Case {
    pub id: String,
    pub area: String,
    pub title: String,
    /// Name of the case set (folder name) and the file it came from.
    pub set: String,
    pub source: PathBuf,
    pub input: Input,
    pub system_ansi: String,
    pub steps: Vec<Value>,
    pub expect: Vec<Check>,
    pub raw: Value,
}

/// A case that could not be loaded: reported as a failing case, never a crash.
#[derive(Clone, Debug)]
pub struct CaseError {
    pub id: String,
    pub area: String,
    pub set: String,
    pub source: PathBuf,
    pub message: String,
}

#[derive(Default, Debug)]
pub struct Loaded {
    pub cases: Vec<Case>,
    pub errors: Vec<CaseError>,
}

/// The operations that produce a save result (contract §6: "the last `save`
/// (or `save_as`, or `answer` that saves)"). `answer: cancel` does not save.
pub fn step_saves(step: &Value) -> bool {
    match step.get("op").and_then(Value::as_str) {
        Some("save") | Some("save_as") => true,
        Some("answer") => step.get("choice").and_then(Value::as_str) != Some("cancel"),
        _ => false,
    }
}

impl Case {
    /// Index of the last step that saves.
    pub fn last_save(&self) -> Option<usize> {
        self.steps.iter().rposition(step_saves)
    }

    /// The step a save-result check applies to.
    pub fn save_target(&self, c: &Check) -> Result<usize, String> {
        match c.after_step {
            Some(n) if n >= self.steps.len() => Err(format!("after_step {n} is past the last step")),
            Some(n) if !step_saves(&self.steps[n]) => {
                Err(format!("after_step {n} names a step that does not save ({})", op_of(&self.steps[n])))
            }
            Some(n) => Ok(n),
            None => self.last_save().ok_or_else(|| "the case has no step that saves".to_string()),
        }
    }

    /// The step after which `file_unchanged` reads the disk (`None`: right after opening).
    pub fn disk_point(&self, c: &Check) -> Option<usize> {
        match c.after_step {
            Some(n) => Some(n),
            None => self.steps.len().checked_sub(1),
        }
    }
}

pub fn op_of(step: &Value) -> &str {
    step.get("op").and_then(Value::as_str).unwrap_or("?")
}

/// The area of an ID such as `T-INL-001`.
pub fn area_of(id: &str) -> String {
    let parts: Vec<&str> = id.split('-').collect();
    if parts.len() >= 3 { parts[1].to_string() } else { "?".to_string() }
}

/// Resolves the root of a case set: a folder holding `cases/`, or the
/// `cases/` folder itself.
pub fn set_root(dir: &Path) -> (PathBuf, PathBuf) {
    if dir.join("cases").is_dir() {
        (dir.to_path_buf(), dir.join("cases"))
    } else if dir.file_name().map(|n| n == "cases").unwrap_or(false) {
        (dir.parent().unwrap_or(dir).to_path_buf(), dir.to_path_buf())
    } else {
        (dir.to_path_buf(), dir.to_path_buf())
    }
}

pub fn load_sets(dirs: &[PathBuf]) -> Result<Loaded, String> {
    let mut out = Loaded::default();
    for dir in dirs {
        if !dir.is_dir() {
            return Err(format!("case folder not found: {}", dir.display()));
        }
        let (root, cases_dir) = set_root(dir);
        let set = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| root.display().to_string());
        let mut files: Vec<PathBuf> = std::fs::read_dir(&cases_dir)
            .map_err(|e| format!("{}: {e}", cases_dir.display()))?
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().map(|x| x == "json").unwrap_or(false))
            .collect();
        files.sort();
        for f in files {
            load_file(&f, &root, &set, &mut out);
        }
    }
    // IDs must be unique across all sets
    let mut seen = std::collections::HashMap::new();
    let mut dups = Vec::new();
    for (i, c) in out.cases.iter().enumerate() {
        if let Some(j) = seen.insert(c.id.clone(), i) {
            dups.push((i, j));
        }
    }
    for (i, _) in dups.into_iter().rev() {
        let c = out.cases.remove(i);
        out.errors.push(CaseError {
            id: c.id.clone(),
            area: c.area.clone(),
            set: c.set.clone(),
            source: c.source.clone(),
            message: format!("duplicate case ID {}", c.id),
        });
    }
    Ok(out)
}

fn load_file(path: &Path, root: &Path, set: &str, out: &mut Loaded) {
    let err = |id: &str, message: String| CaseError {
        id: id.to_string(),
        area: area_of(id),
        set: set.to_string(),
        source: path.to_path_buf(),
        message,
    };
    let text = match std::fs::read(path) {
        Ok(t) => t,
        Err(e) => {
            out.errors.push(err("?", format!("cannot read: {e}")));
            return;
        }
    };
    let v: Value = match serde_json::from_slice(&text) {
        Ok(v) => v,
        Err(e) => {
            out.errors.push(err("?", format!("invalid JSON: {e}")));
            return;
        }
    };
    let Some(arr) = v.as_array() else {
        out.errors.push(err("?", "a case file must hold an array of cases".into()));
        return;
    };
    for (k, raw) in arr.iter().enumerate() {
        let id = raw.get("id").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| format!("{}#{k}", path.display()));
        match parse_case(raw, root, set, path) {
            Ok(c) => out.cases.push(c),
            Err(m) => out.errors.push(err(&id, m)),
        }
    }
}

pub fn parse_case(raw: &Value, root: &Path, set: &str, source: &Path) -> Result<Case, String> {
    let id = raw.get("id").and_then(Value::as_str).ok_or("missing id")?.to_string();
    let title = raw.get("title").and_then(Value::as_str).unwrap_or("").to_string();
    let input = parse_input(raw.get("input").ok_or("missing input")?, root)?;
    let system_ansi = raw
        .get("open")
        .and_then(|o| o.get("system_ansi"))
        .and_then(Value::as_str)
        .unwrap_or("windows-1252")
        .to_string();
    let steps = match raw.get("steps") {
        None => Vec::new(),
        Some(Value::Array(a)) => a.clone(),
        Some(_) => return Err("steps must be an array".into()),
    };
    for (i, s) in steps.iter().enumerate() {
        if s.get("op").and_then(Value::as_str).is_none() {
            return Err(format!("step {i} has no op"));
        }
    }
    let expect_raw = raw.get("expect").and_then(Value::as_array).ok_or("missing expect array")?;
    let mut expect = Vec::new();
    for (index, e) in expect_raw.iter().enumerate() {
        let check = e.get("check").and_then(Value::as_str).ok_or(format!("expect[{index}] has no check"))?.to_string();
        let strength = match e.get("strength").and_then(Value::as_str) {
            Some("must") => Strength::Must,
            Some("should") => Strength::Should,
            other => return Err(format!("expect[{index}] has strength {other:?}")),
        };
        let after_step = match e.get("after_step") {
            None => None,
            Some(v) => Some(v.as_u64().ok_or(format!("expect[{index}].after_step is not an integer"))? as usize),
        };
        if let Some(n) = after_step {
            if n >= steps.len() {
                return Err(format!("expect[{index}].after_step {n} is past the last step"));
            }
        }
        expect.push(Check { index, check, strength, after_step, raw: e.clone() });
    }
    Ok(Case {
        area: area_of(&id),
        id,
        title,
        set: set.to_string(),
        source: source.to_path_buf(),
        input,
        system_ansi,
        steps,
        expect,
        raw: raw.clone(),
    })
}

fn parse_input(v: &Value, root: &Path) -> Result<Input, String> {
    let file_name = v.get("file_name").and_then(Value::as_str).unwrap_or("doc.md").to_string();
    if v.get("new").and_then(Value::as_bool) == Some(true) {
        return Ok(Input::New);
    }
    if let Some(t) = v.get("text").and_then(Value::as_str) {
        return Ok(Input::File { bytes: t.as_bytes().to_vec(), file_name });
    }
    if let Some(b) = v.get("base64").and_then(Value::as_str) {
        let bytes = base64::engine::general_purpose::STANDARD.decode(b).map_err(|e| format!("input.base64: {e}"))?;
        return Ok(Input::File { bytes, file_name });
    }
    if let Some(f) = v.get("file").and_then(Value::as_str) {
        let p = root.join(f);
        let bytes = std::fs::read(&p).map_err(|e| format!("fixture {}: {e}", p.display()))?;
        let name = v
            .get("file_name")
            .and_then(Value::as_str)
            .map(str::to_string)
            .or_else(|| Path::new(f).file_name().map(|n| n.to_string_lossy().into_owned()))
            .unwrap_or(file_name);
        return Ok(Input::File { bytes, file_name: name });
    }
    Err("input must have text, file, base64 or new".into())
}

/// Case selection: `--id` patterns (exact, or with `*` wildcards) and `--area`.
#[derive(Default, Clone, Debug)]
pub struct Filter {
    pub ids: Vec<String>,
    pub areas: Vec<String>,
}

impl Filter {
    pub fn accepts(&self, id: &str, area: &str) -> bool {
        let id_ok = self.ids.is_empty() || self.ids.iter().any(|p| glob(p, id));
        let area_ok = self.areas.is_empty() || self.areas.iter().any(|a| a.eq_ignore_ascii_case(area));
        id_ok && area_ok
    }
}

/// `*` matches any run of characters; everything else is literal (case-insensitive).
pub fn glob(pattern: &str, s: &str) -> bool {
    let p: Vec<char> = pattern.to_ascii_uppercase().chars().collect();
    let s: Vec<char> = s.to_ascii_uppercase().chars().collect();
    fn go(p: &[char], s: &[char]) -> bool {
        match p.first() {
            None => s.is_empty(),
            Some('*') => (0..=s.len()).any(|k| go(&p[1..], &s[k..])),
            Some(c) => s.first() == Some(c) && go(&p[1..], &s[1..]),
        }
    }
    go(&p, &s)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn glob_and_area() {
        assert!(glob("T-INL-*", "T-INL-004"));
        assert!(glob("t-inl-004", "T-INL-004"));
        assert!(!glob("T-INL-00", "T-INL-004"));
        assert_eq!(area_of("T-ENC-013"), "ENC");
    }

    #[test]
    fn save_targets() {
        let c = parse_case(
            &json!({"id":"T-X-001","input":{"text":"a"},"steps":[{"op":"save"},{"op":"answer","choice":"cancel"},{"op":"answer","choice":"utf8"},{"op":"undo"}],
                "expect":[{"check":"bytes","text":"a","strength":"must"},{"check":"status","value":"saved","after_step":0,"strength":"must"},
                          {"check":"file_unchanged","strength":"must"},{"check":"bytes","text":"a","after_step":1,"strength":"must"}]}),
            Path::new("."),
            "s",
            Path::new("x.json"),
        )
        .unwrap();
        assert_eq!(c.save_target(&c.expect[0]), Ok(2));
        assert_eq!(c.save_target(&c.expect[1]), Ok(0));
        assert_eq!(c.disk_point(&c.expect[2]), Some(3));
        assert!(c.save_target(&c.expect[3]).is_err());
    }
}
