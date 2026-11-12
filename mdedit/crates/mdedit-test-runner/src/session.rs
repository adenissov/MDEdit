//! Executes one case against a driver and records what happened.

use crate::case::{Case, Input};
use crate::protocol::{DiskReply, Driver, DriverError, OpenReply, OpenRequest, StepReply};
use std::collections::{BTreeMap, BTreeSet};
use std::time::{Duration, Instant};

/// Everything the driver reported for one case.
#[derive(Clone, Debug, Default)]
pub struct Transcript {
    pub open: Option<Result<OpenReply, String>>,
    /// One entry per executed step (results of steps that were not run are absent).
    pub steps: Vec<Result<StepReply, String>>,
    /// Disk contents reported after the step with this index (`-1`: right after opening).
    pub disk: BTreeMap<i64, Result<DiskReply, String>>,
    /// The runner's own record of the file: input bytes, replaced by every
    /// write the driver reported, as it stood after each step (`-1`: after open).
    pub ledger: BTreeMap<i64, Option<Vec<u8>>>,
    /// Why execution stopped early, if it did.
    pub aborted: Option<String>,
    pub log: String,
    pub duration: Duration,
}

impl Transcript {
    pub fn step(&self, i: usize) -> Result<&StepReply, String> {
        match self.steps.get(i) {
            Some(Ok(r)) => Ok(r),
            Some(Err(e)) => Err(format!("step {i} failed: {e}")),
            None => Err(format!("step {i} was not run{}", self.aborted.as_ref().map(|a| format!(" ({a})")).unwrap_or_default())),
        }
    }
}

pub fn run_case(driver: &mut dyn Driver, case: &Case, timeout: Duration) -> Transcript {
    let start = Instant::now();
    let deadline = start + timeout;
    let mut t = Transcript::default();
    // where file_unchanged needs the disk
    let mut disk_points: BTreeSet<i64> = BTreeSet::new();
    for c in &case.expect {
        if c.check == "file_unchanged" {
            disk_points.insert(case.disk_point(c).map(|n| n as i64).unwrap_or(-1));
        }
    }
    let fail = |t: &mut Transcript, e: &DriverError| {
        t.aborted = Some(e.message());
    };
    if let Err(e) = driver.begin_case(deadline) {
        let _ = driver.take_log();
        t.open = Some(Err(format!("driver not ready: {}", e.message())));
        fail(&mut t, &e);
        t.log = driver.take_log();
        t.duration = start.elapsed();
        return t;
    }
    let _ = driver.take_log(); // output of earlier cases or of the restart
    let (bytes, file_name) = match &case.input {
        Input::File { bytes, file_name } => (Some(bytes.clone()), file_name.clone()),
        Input::New => (None, "Untitled.md".to_string()),
    };
    let mut ledger: Option<Vec<u8>> = bytes.clone();
    let req = OpenRequest { bytes, file_name, system_ansi: case.system_ansi.clone() };
    match driver.open(&req, deadline) {
        Ok(r) => t.open = Some(Ok(r)),
        Err(e) => {
            t.open = Some(Err(e.message()));
            fail(&mut t, &e);
            t.log = driver.take_log();
            t.duration = start.elapsed();
            return t;
        }
    }
    t.ledger.insert(-1, ledger.clone());
    if disk_points.contains(&-1) {
        let r = driver.read_disk(deadline);
        if let Err(e) = &r {
            if e.fatal() {
                fail(&mut t, e);
            }
        }
        t.disk.insert(-1, r.map_err(|e| e.message()));
        if t.aborted.is_some() {
            t.log = driver.take_log();
            t.duration = start.elapsed();
            return t;
        }
    }
    for (i, step) in case.steps.iter().enumerate() {
        match driver.step(i, step, deadline) {
            Ok(r) => {
                if let Some(s) = &r.save {
                    if let Some(w) = &s.written {
                        ledger = Some(w.clone());
                    }
                }
                t.steps.push(Ok(r));
            }
            Err(e) => {
                t.steps.push(Err(e.message()));
                // a refused step ends the case: later steps would act on an unknown state
                fail(&mut t, &e);
                if let DriverError::Refused(_) = e {
                    t.aborted = Some(format!("step {i} failed: {}", e.message()));
                }
                break;
            }
        }
        t.ledger.insert(i as i64, ledger.clone());
        if disk_points.contains(&(i as i64)) {
            let r = driver.read_disk(deadline);
            let fatal = r.as_ref().err().map(|e| e.fatal()).unwrap_or(false);
            if let Err(e) = &r {
                if fatal {
                    fail(&mut t, e);
                }
            }
            t.disk.insert(i as i64, r.map_err(|e| e.message()));
            if fatal {
                break;
            }
        }
    }
    t.log = driver.take_log();
    t.duration = start.elapsed();
    t
}
