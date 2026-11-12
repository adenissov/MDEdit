//! Running a set of cases and reporting: human summary and machine JSON.

use crate::case::{Case, CaseError, Strength};
use crate::checks::{self, CheckResult};
use crate::protocol::Driver;
use crate::session::{self, Transcript};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::time::Duration;

#[derive(Clone, Debug)]
pub struct CaseReport {
    pub id: String,
    pub area: String,
    pub set: String,
    pub title: String,
    pub checks: Vec<CheckResult>,
    /// Case-level problem: load error, open failure, crash, timeout.
    pub error: Option<String>,
    pub duration_ms: u128,
    pub driver_log: String,
}

impl CaseReport {
    pub fn must_failures(&self) -> usize {
        self.checks.iter().filter(|c| !c.pass && c.strength == Strength::Must).count()
    }
    pub fn should_failures(&self) -> usize {
        self.checks.iter().filter(|c| !c.pass && c.strength == Strength::Should).count()
    }
    /// A case passes when none of its `must` checks fails and it has no case-level error.
    pub fn passed(&self) -> bool {
        self.must_failures() == 0 && self.error.is_none()
    }
}

#[derive(Default, Clone, Debug)]
pub struct AreaTotals {
    pub cases: usize,
    pub passed: usize,
    pub failed: usize,
    pub must_checks: usize,
    pub must_failures: usize,
    pub should_checks: usize,
    pub should_failures: usize,
}

pub struct Report {
    pub cases: Vec<CaseReport>,
    pub driver: Value,
    pub sets: Vec<String>,
}

pub fn case_report(case: &Case, t: &Transcript) -> CaseReport {
    let checks = checks::evaluate(case, t);
    let error = match (&t.open, &t.aborted) {
        (Some(Err(e)), _) => Some(e.clone()),
        (_, Some(a)) => Some(a.clone()),
        _ => None,
    };
    CaseReport {
        id: case.id.clone(),
        area: case.area.clone(),
        set: case.set.clone(),
        title: case.title.clone(),
        checks,
        error,
        duration_ms: t.duration.as_millis(),
        driver_log: t.log.clone(),
    }
}

pub fn error_report(e: &CaseError) -> CaseReport {
    CaseReport {
        id: e.id.clone(),
        area: e.area.clone(),
        set: e.set.clone(),
        title: String::new(),
        checks: Vec::new(),
        error: Some(format!("case could not be loaded: {}", e.message)),
        duration_ms: 0,
        driver_log: String::new(),
    }
}

pub fn run_cases(driver: &mut dyn Driver, cases: &[Case], timeout: Duration, mut progress: impl FnMut(&CaseReport)) -> Vec<CaseReport> {
    let mut out = Vec::new();
    for c in cases {
        let t = session::run_case(driver, c, timeout);
        let r = case_report(c, &t);
        progress(&r);
        out.push(r);
    }
    out
}

impl Report {
    pub fn totals(&self) -> (AreaTotals, BTreeMap<String, AreaTotals>) {
        let mut all = AreaTotals::default();
        let mut by: BTreeMap<String, AreaTotals> = BTreeMap::new();
        for c in &self.cases {
            for t in [&mut all, by.entry(c.area.clone()).or_default()] {
                t.cases += 1;
                if c.passed() {
                    t.passed += 1
                } else {
                    t.failed += 1
                }
                t.must_checks += c.checks.iter().filter(|x| x.strength == Strength::Must).count();
                t.should_checks += c.checks.iter().filter(|x| x.strength == Strength::Should).count();
                t.must_failures += c.must_failures();
                t.should_failures += c.should_failures();
            }
        }
        (all, by)
    }

    pub fn any_must_failure(&self) -> bool {
        self.cases.iter().any(|c| !c.passed())
    }

    pub fn summary(&self, verbose: bool) -> String {
        let (all, by) = self.totals();
        let mut s = String::new();
        s.push_str(&format!("{:<7} {:>6} {:>7} {:>7} {:>14} {:>16}\n", "area", "cases", "passed", "failed", "must failures", "should failures"));
        for (area, t) in &by {
            s.push_str(&format!(
                "{:<7} {:>6} {:>7} {:>7} {:>8}/{:<5} {:>9}/{:<6}\n",
                area, t.cases, t.passed, t.failed, t.must_failures, t.must_checks, t.should_failures, t.should_checks
            ));
        }
        s.push_str(&format!(
            "{:<7} {:>6} {:>7} {:>7} {:>8}/{:<5} {:>9}/{:<6}\n",
            "total", all.cases, all.passed, all.failed, all.must_failures, all.must_checks, all.should_failures, all.should_checks
        ));
        let failing: Vec<&CaseReport> = self.cases.iter().filter(|c| !c.passed()).collect();
        if !failing.is_empty() {
            s.push_str(&format!("\n{} case(s) with must failures:\n", failing.len()));
            let limit = if verbose { usize::MAX } else { 40 };
            for c in failing.iter().take(limit) {
                let first = c
                    .error
                    .clone()
                    .or_else(|| c.checks.iter().find(|x| !x.pass && x.strength == Strength::Must).map(|x| format!("{} [{}]", x.check, x.index)))
                    .unwrap_or_default();
                let first: String = first.lines().next().unwrap_or("").chars().take(110).collect();
                s.push_str(&format!("  {:<12} {}\n", c.id, first));
                if verbose {
                    for x in c.checks.iter().filter(|x| !x.pass) {
                        s.push_str(&format!("      {} {} [{}]: {}\n", x.strength.name(), x.check, x.index, x.detail.clone().unwrap_or_default().replace('\n', "\n        ")));
                    }
                }
            }
            if failing.len() > limit {
                s.push_str(&format!("  ... and {} more (see the JSON report)\n", failing.len() - limit));
            }
        }
        s
    }

    pub fn to_json(&self) -> Value {
        let (all, by) = self.totals();
        let tot = |t: &AreaTotals| {
            json!({"cases": t.cases, "passed": t.passed, "failed": t.failed, "must_checks": t.must_checks, "must_failures": t.must_failures,
                   "should_checks": t.should_checks, "should_failures": t.should_failures})
        };
        let by_area: serde_json::Map<String, Value> = by.iter().map(|(k, v)| (k.clone(), tot(v))).collect();
        let cases: Vec<Value> = self
            .cases
            .iter()
            .map(|c| {
                json!({
                    "id": c.id, "area": c.area, "set": c.set, "title": c.title,
                    "passed": c.passed(), "must_failures": c.must_failures(), "should_failures": c.should_failures(),
                    "error": c.error, "duration_ms": c.duration_ms as u64,
                    "driver_log": if c.driver_log.is_empty() { Value::Null } else { Value::String(tail(&c.driver_log, 4000)) },
                    "checks": c.checks.iter().map(|x| json!({
                        "index": x.index, "check": x.check, "strength": x.strength.name(), "after_step": x.after_step,
                        "pass": x.pass, "expected": x.expected, "actual": x.actual, "diff": x.detail,
                    })).collect::<Vec<_>>(),
                })
            })
            .collect();
        json!({
            "runner": format!("mdedit-test-runner {}", env!("CARGO_PKG_VERSION")),
            "contract": "TEST-CONTRACT v1.2",
            "protocol": crate::protocol::PROTOCOL,
            "driver": self.driver,
            "sets": self.sets,
            "summary": {"total": tot(&all), "by_area": by_area},
            "cases": cases,
        })
    }
}

fn tail(s: &str, n: usize) -> String {
    let c: Vec<char> = s.chars().collect();
    if c.len() <= n { s.to_string() } else { c[c.len() - n..].iter().collect() }
}
