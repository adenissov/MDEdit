//! Document commands (§7.3): start of a page, open payload, view handover, dirty flag.
//!
//! The session is resolved from the calling window's label. Large replies are raw JSON bytes
//! (`tauri::ipc::Response`), written straight from the parsed tree. Each command runs on the
//! blocking pool inside `catch_unwind`: a panic in the core fails that command only (§2.3). Errors
//! are `{code, params}` (review F9).

use crate::error::{CmdError, CmdResult};
use crate::session::{DocSession, RawReason, Sessions};
use crate::state::AppState;
use mdedit_core::wire::{self, eol_exceptions, exceptions_json, warnings_json};
use mdedit_core::{Delta, Eol, Generation};
use serde_json::{json, Value};
use tauri::ipc::Response;
use tauri::{Manager, WebviewWindow};

/// Runs `f` on the session of `window`, off the main thread and inside `catch_unwind`.
pub async fn with_session<T: Send + 'static>(window: &WebviewWindow, f: impl FnOnce(&mut DocSession) -> CmdResult<T> + Send + 'static) -> CmdResult<T> {
    let slot = window.state::<Sessions>().get(window.label())?;
    tauri::async_runtime::spawn_blocking(move || {
        slot.with(|s| std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(s))).unwrap_or_else(|_| Err(CmdError::new("core-failed", json!({})))))?
    })
    .await
    .map_err(CmdError::internal)?
}

/// A JSON object followed by the parsed document as `doc`, as bytes.
pub fn reply(fields: Value, doc: Option<&Generation>) -> Response {
    let mut line = fields.to_string();
    if let Some(g) = doc {
        line.pop();
        line.push_str(",\"doc\":");
        line.push_str(&serde_json::to_string(&g.doc).expect("a DocNode is always valid JSON"));
        line.push('}');
    }
    Response::new(line.into_bytes())
}

/// `FileMeta` of §7.3 (also for an untitled document, with `path: null`).
pub fn file_meta(s: &DocSession) -> Value {
    json!({
        "path": s.path.as_ref().map(|p| p.to_string_lossy()), "name": s.name(), "encoding": s.core.encoding.label(), "bom": s.core.encoding.has_bom(),
        "eol": s.core.dominant.name(), "mixedEol": s.core.mixed_eol, "lossy": s.core.lossy, "onDisk": s.stamp.is_some(),
        "readOnly": s.path.as_ref().and_then(|p| std::fs::metadata(p).ok()).is_some_and(|m| m.permissions().readonly()),
        // UTF-8 with stray bytes (contract B9a): how many, on which lines, read in which code page.
        "stray": s.core.stray, "strayLines": stray_lines(s), "strayEncoding": s.core.stray_cp.map(|e| e.name().to_ascii_lowercase()),
    })
}

/// The lines that hold stray bytes (B9a): the first ten, for the info bar.
fn stray_lines(s: &DocSession) -> Vec<usize> {
    match (&s.core.original_bytes, s.core.stray) {
        (Some(bytes), n) if n > 0 => mdedit_core::text::decode::stray_lines(bytes).into_iter().take(10).collect(),
        _ => Vec::new(),
    }
}

fn detected(s: &DocSession, raw: bool) -> Value {
    json!({"encoding": s.core.encoding.label(), "bom": s.core.encoding.has_bom(), "eol": s.core.dominant.name(),
        "mixed_eol": s.core.mixed_eol, "lossy": s.core.lossy, "stray": s.core.stray, "view": if raw { "raw" } else { "formatted" }})
}

/// A page starts: what it shows besides the document. The first window to ask also gets the
/// recovery copies an earlier process left behind (§8.5).
#[tauri::command]
pub async fn session_init(window: WebviewWindow) -> CmdResult<Value> {
    crate::timing::mark("session_init", window.label());
    let (mut info, title) = with_session(&window, |s| {
        s.page_started();
        // The view the document is in now (a reloaded page comes back in it, review of M12).
        let raw = s.raw_now();
        let info = json!({
            "file": file_meta(s), "mode": if raw { "raw" } else { "formatted" },
            "rawReason": match s.raw_reason.filter(|_| raw) { Some(RawReason::Large) => json!("large"), Some(RawReason::Cli) => json!("cli"), Some(RawReason::Extension) => json!("extension"), None => Value::Null },
            "error": s.open_error, "restore": s.restore.is_some(), "restoredConflict": s.restored_conflict,
            // Deleted or renamed outside (review DI-5): a reloaded page is told again.
            "fileGone": s.reported.gone_payload(),
        });
        Ok((info, s.title()))
    })
    .await?;
    let first = window.state::<AppState>().offers.lock().ok().and_then(|mut o| o.take());
    let mut offers = first.unwrap_or_default();
    // Interrupted saves found by the start-up scan (DI-1): waited for at most 1.5 s; a scan that
    // takes longer offers nothing this time (the files stay for the next start).
    if let Some(rx) = window.state::<AppState>().interrupted.lock().ok().and_then(|mut r| r.take()) {
        let late = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_millis(1500)).unwrap_or_default()).await.unwrap_or_default();
        offers.extend(late);
    }
    // A new page listens for close requests only once it says so (`window_ready`), and the offers
    // are only lent to it until then (review CF7). A reloaded page also gets the offers lent to
    // the page before it that were never acknowledged (review R2-3).
    if let Ok(slot) = window.state::<Sessions>().get(window.label()) {
        slot.page_listens.store(false, std::sync::atomic::Ordering::SeqCst);
        slot.lend_offers(offers);
        offers = slot.lent_offers();
    }
    info["recoveryOffers"] = json!(offers);
    let state = window.state::<AppState>();
    info["settings"] = state.settings.lock().map(|s| crate::commands::settings::ui_settings(&s)).unwrap_or(Value::Null);
    info["settingsNotice"] = state.settings.lock().ok().and_then(|mut s| s.take_notice()).unwrap_or(Value::Null);
    // A portable settings file that came from the web or another account was not used (review R2-2).
    info["portableNotice"] = state.settings.lock().ok().and_then(|mut s| s.take_portable_notice()).unwrap_or(Value::Null);
    // A registration that names another executable (W-2): the first window offers Repair.
    // Read on its own thread at start (review F3); waited for here, off the main thread.
    info["registration"] = tauri::async_runtime::spawn_blocking(crate::shellint::startup_notice).await.ok().flatten().unwrap_or(Value::Null);
    info["version"] = json!(window.app_handle().package_info().version.to_string());
    // The commit the build was made from (UI-9): a short ID, "+" for uncommitted changes, or "unknown".
    info["commit"] = json!(env!("MDEDIT_COMMIT"));
    info["webview"] = json!(tauri::webview_version().unwrap_or_default());
    let _ = window.set_title(&title);
    Ok(info)
}

/// `doc_payload`: formatted `{detected, doc}`; raw `{detected, text, dominant, exceptions}`. Asked
/// again (the page was reloaded), it serves the document as last loaded or saved (review F1).
#[tauri::command]
pub async fn doc_payload(window: WebviewWindow) -> CmdResult<Response> {
    let w = window.clone();
    let (response, title) = with_session(&window, |s| {
        let opened = s.payload();
        let mut fields = json!({"detected": detected(s, opened.raw_view)});
        if let Some((text, exceptions)) = &opened.text {
            fields["text"] = json!(text);
            fields["dominant"] = json!(s.core.dominant.name());
            fields["exceptions"] = exceptions_json(exceptions);
        }
        Ok((reply(fields, opened.doc.as_deref()), s.title()))
    })
    .await?;
    let _ = w.set_title(&title);
    crate::timing::mark("payload-sent", w.label());
    Ok(response)
}

/// The text a page applies as an unsaved edit on top of the file (a recovery copy or the last
/// checkpoint before a reload, §8.5): `{text, dominant, exceptions}`, or `null`.
#[tauri::command]
pub async fn doc_restore(window: WebviewWindow) -> CmdResult<Value> {
    with_session(&window, |s| {
        let Some(text) = s.restore.take() else { return Ok(Value::Null) };
        // Until the next checkpoint, this is what a reload must bring back.
        s.last_checkpoint.get_or_insert_with(|| text.clone());
        let stats = mdedit_core::text::eol::EolStats::of(&text);
        let dominant = if stats == Default::default() { s.core.dominant } else { stats.dominant() };
        let (lines, exceptions) = mdedit_core::text::eol::disassemble(&text, dominant);
        Ok(json!({"text": lines, "dominant": dominant.name(), "exceptions": exceptions_json(&exceptions)}))
    })
    .await
}

/// Formatted → raw (§5.1): `{delta, probes}` → `{text, dominant, exceptions, warnings, probes}`.
#[tauri::command]
pub async fn doc_to_text(window: WebviewWindow, request: Value) -> CmdResult<Response> {
    with_session(&window, move |s| {
        let delta = Delta::from_json(request.get("delta").ok_or("doc_to_text needs a delta")?)?;
        let probes = wire::doc_probes(request.get("probes"))?;
        let out = s.core.to_text(&delta, &probes);
        let fields = json!({"text": out.text, "dominant": out.dominant.name(), "exceptions": exceptions_json(&out.exceptions),
            "warnings": warnings_json(&out.warnings), "probes": out.probes});
        Ok(reply(fields, None))
    })
    .await
}

/// Raw → formatted (§5.1): `{unchanged: true, probes}` → `{unchanged, probes}`, or
/// `{text, exceptions, dominant, probes}` → `{gen, doc, probes, evicted}`.
#[tauri::command]
pub async fn text_to_doc(window: WebviewWindow, request: Value) -> CmdResult<Response> {
    with_session(&window, move |s| {
        let probes = wire::text_probes(request.get("probes"))?;
        if request.get("unchanged").and_then(Value::as_bool) == Some(true) {
            let mapped = s.core.map_unchanged(&probes).ok_or("no text was sent to the raw view")?;
            return Ok(reply(json!({"unchanged": true, "probes": mapped}), None));
        }
        let text = request.get("text").and_then(Value::as_str).ok_or("text_to_doc needs the text")?;
        let dominant = request.get("dominant").and_then(Value::as_str).and_then(Eol::from_name).ok_or("text_to_doc needs the dominant line ending")?;
        let out = s.core.to_doc(text, &eol_exceptions(request.get("exceptions")), dominant, &probes);
        Ok(reply(json!({"gen": out.generation.id, "probes": out.probes, "evicted": out.evicted}), Some(&out.generation)))
    })
    .await
}

/// The dirty flag flipped (§8.7): Rust sets the title (`*name - MDEdit`). `seq` numbers the flips of
/// one page; the calls run on the thread pool and may arrive out of order, so an older one is ignored
/// (review F8).
#[tauri::command]
pub async fn session_set_dirty(window: WebviewWindow, dirty: bool, seq: u64) -> CmdResult<()> {
    let w = window.clone();
    let title = with_session(&window, move |s| Ok(s.set_dirty(dirty, seq).then(|| s.title()))).await?;
    if let Some(t) = title {
        w.set_title(&t)?;
    }
    Ok(())
}

/// The page switched views (Ctrl+/): a reloaded page comes back in this one (review of M12). `seq`
/// numbers the switches of one page; an older call that arrives late is ignored.
#[tauri::command]
pub async fn session_set_view(window: WebviewWindow, view: String, seq: u64) -> CmdResult<()> {
    let raw = match view.as_str() {
        "raw" => true,
        "formatted" => false,
        other => return Err(CmdError::new("bad-request", json!({"view": other}))),
    };
    with_session(&window, move |s| {
        s.set_view(raw, seq);
        Ok(())
    })
    .await
}

/// The webview has rendered: show the window (§7.6). A page that was reloaded (a render-process
/// crash) gets the keyboard focus back. `listening` (default true): the page started and answers
/// close requests; false for a page that failed to start: a close then closes the window at once.
/// `offers_taken` (default: `listening`): the page shows the recovery offers it was given; if not,
/// they go to the next window that starts (review CF7).
#[tauri::command]
pub async fn window_ready(window: WebviewWindow, listening: Option<bool>, offers_taken: Option<bool>) -> CmdResult<()> {
    let listening = listening.unwrap_or(true);
    let offers_taken = offers_taken.unwrap_or(listening);
    if let Ok(slot) = window.state::<Sessions>().get(window.label()) {
        slot.page_listens.store(listening, std::sync::atomic::Ordering::SeqCst);
        crate::state::give_back_offers(&window.state::<AppState>().offers, slot.settle_offers(offers_taken));
    }
    window.show()?;
    crate::timing::mark("shown", window.label());
    let reloaded = with_session(&window, |s| Ok(s.page_loads > 1)).await?;
    // A new window comes to the front (F-2, BUG-004). Showing it is not enough: a file handed over
    // by a double-click arrives while Explorer is in front, and the page is ready only a second or
    // so later; by then the right to come to the front that the second launch handed over is often
    // gone, and Windows leaves the new window behind the one in front.
    #[cfg(windows)]
    if !reloaded {
        crate::docwin::bring_new_to_front(window.app_handle(), &window);
    }
    #[cfg(windows)]
    if reloaded {
        window.with_webview(|wv| {
            let _ = mdedit_platform::windows::focus_webview(&wv.controller());
        })?;
    }
    #[cfg(not(windows))]
    let _ = reloaded;
    Ok(())
}

/// Paste of plain text (§6.7): the text parsed as Markdown into nodes without sids. `defs`: the
/// sources of the document's reference definitions, which a pasted reference link uses (review DC4).
#[tauri::command]
pub async fn parse_fragment(text: String, defs: Option<String>) -> CmdResult<Value> {
    if text.len() > 8 * 1024 * 1024 || defs.as_ref().is_some_and(|d| d.len() > 8 * 1024 * 1024) {
        return Err("the pasted text is too long to convert".into());
    }
    tauri::async_runtime::spawn_blocking(move || std::panic::catch_unwind(|| json!({"nodes": mdedit_core::parse_fragment(&text, &mdedit_core::defs_of(defs.as_deref().unwrap_or("")))})).map_err(|_| CmdError::new("core-failed", json!({}))))
        .await
        .map_err(CmdError::internal)?
}
