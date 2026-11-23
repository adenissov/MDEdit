//! File commands (§7.3, §8): save and Save As (one save path, `mdedit_core::wire::save`, with the
//! shared atomic write), the file dialogs, open and new, reload and reopen, recovery checkpoints.

use crate::commands::doc::{file_meta, with_session};
use crate::docwin::{self, Opening, Target};
use crate::error::{CmdError, CmdResult};
use crate::files::recovery::{self, RecoveryCopy};
use crate::files::save::{compare, write_document, DiskStamp, OnDisk};
use crate::files::watch::{self, Reported};
use crate::session::{DocSession, Sessions};
use crate::state::AppState;
use crate::strings::{plain, t};
use mdedit_core::wire::{self, exceptions_json};
use mdedit_core::{EncodingSpec, Eol};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

fn path_param(v: Option<&Value>) -> Option<PathBuf> {
    v.and_then(Value::as_str).filter(|p| !p.is_empty()).map(PathBuf::from)
}

/// `doc_save {snapshot, target?, encoding?, utf8?, overwrite?, force?}` (§4.4, §8.3).
///
/// - `target`: Save As to the file chosen in `doc_save_dialog` (its token); without it, the
///   document's own file.
///   An untitled document answers `{status: "needs-path"}`.
/// - `encoding`: write with this encoding (Save As, "Save with encoding"); B9 decides the BOM.
/// - `force`: the user chose to overwrite a file another program changed (`{status: "conflict"}`).
///
/// Answers as `wire::save` (`saved`, `needs-encoding-choice`, `needs-lossy-confirm`, `error`), with
/// the new `file` after a save.
#[tauri::command]
pub async fn doc_save(window: WebviewWindow, request: Value) -> CmdResult<Value> {
    let (w, app) = (window.clone(), window.app_handle().clone());
    let label = window.label().to_string();
    // The image sources of a Save As to another folder, with both folders: checked on disk after the
    // session is released (review R2-7).
    let (mut result, title, moved) = with_session(&window, move |s| {
        let mut moved = None;
        // Save As: the file chosen in the dialog, by its token (review F5).
        let save_as = match request.get("target").and_then(Value::as_str) {
            Some(token) => match &s.save_target {
                Some((t, p)) if t == token => Some(p.clone()),
                _ => return Err(CmdError::from("unknown Save As target")),
            },
            None => None,
        };
        let Some(path) = save_as.clone().or_else(|| s.path.clone()) else {
            return Ok((json!({"status": "needs-path"}), s.title(), None));
        };
        let same_file = s.path.as_deref().is_some_and(|p| watch::same_path(p, &path));
        // §8.3 step 1: never overwrite what another program wrote without the user's answer.
        let force = request.get("force").and_then(Value::as_bool).unwrap_or(false);
        if same_file && !force {
            let changed = match s.stamp.as_mut() {
                Some(stamp) => matches!(compare(&path, stamp, true), OnDisk::Changed(_)),
                // Bound to a name that had no file: one that appeared since is another program's
                // (review F12).
                None => path.exists(),
            };
            if changed {
                return Ok((json!({"status": "conflict"}), s.title(), None));
            }
        }
        let mut core_request = request.clone();
        // The lossy question is asked for every save over the document's own file (review F1).
        core_request["otherFile"] = json!(!same_file);
        // A Save As writes the text as shown, also with the encoding unchanged (B9a; review of M11, 1).
        core_request["wholeText"] = json!(save_as.is_some());
        if let Some(enc) = request.get("encoding").filter(|e| e.is_string()) {
            core_request["saveAs"] = enc.clone();
        }
        let mut stamp = None;
        let mut detected = None;
        let ansi = s.ansi;
        let mut result = wire::save(&mut s.core, &core_request, |bytes| {
            write_document(&path, bytes).map_err(|e| {
                let code = e.code;
                wire::WriteFailure { code, params: json!({"path": path.to_string_lossy(), "detail": e.detail, "kept": e.kept.map(|k| k.to_string_lossy().to_string())}) }
            })?;
            stamp = Some(DiskStamp::written(&path, bytes));
            detected = Some(mdedit_core::text::decode::detect(bytes, ansi));
            Ok(())
        })?;
        if result["status"] == "saved" {
            // The encoding just written is the document's from now on, also for Reload, the
            // watcher and recovery (review F2).
            s.forced = forced_after_save(&s.core.encoding, detected.as_ref());
            let rebind = !same_file || s.watcher.is_none();
            // Save As to another folder (review CF3): relative images that no longer resolve are
            // counted for a notice; the page shows the images as they resolve from the new folder.
            // Only the sources are collected here; the files are looked at once the session is
            // released, off the main thread (review R2-7).
            let old_dir = s.path.as_ref().and_then(|p| p.parent()).map(Path::to_path_buf);
            let new_dir = path.parent().map(Path::to_path_buf);
            if let (false, Some(old), Some(new)) = (same_file, &old_dir, &new_dir) {
                if !watch::same_path(old, new) {
                    let generation = mdedit_core::parse::parse_generation(0, s.core.original_text.clone());
                    let srcs = mdedit_core::export::assets::image_sources(&generation.doc);
                    result["folderChanged"] = json!(true);
                    moved = Some((srcs, old.clone(), new.clone()));
                }
            }
            s.saved(path.clone(), stamp);
            s.save_target = None;
            if let Some(seq) = request.get("checkpointSeq").and_then(Value::as_u64) {
                s.checkpoints_saved(seq);
            }
            if rebind {
                docwin::loaded(&app, &label, s);
            } else {
                if let Ok(mut settings) = app.state::<AppState>().settings.lock() {
                    crate::recent::add(&mut settings, &path);
                }
                crate::shellint::recent_document(&path);
            }
            result["file"] = file_meta(s);
        }
        Ok((result, s.title(), moved))
    })
    .await?;
    if let Some((srcs, old, new)) = moved {
        let left = tauri::async_runtime::spawn_blocking(move || crate::images::left_behind(&srcs, &old, &new)).await.unwrap_or(0);
        result["imagesLeftBehind"] = json!(left);
    }
    let _ = w.set_title(&title);
    Ok(result)
}

/// After a save in `written`: the encoding a reload must force, because detection would read those
/// bytes as `detected` (a code page other than the system's, a forced UTF-8 that reads as ANSI ...);
/// `None` when detection finds it by itself (review F2).
pub fn forced_after_save(written: &EncodingSpec, detected: Option<&EncodingSpec>) -> Option<EncodingSpec> {
    (detected != Some(written)).then(|| written.clone())
}

/// The encodings Save As offers (as Notepad: UTF-8, UTF-8 with BOM, UTF-16 LE / BE, ANSI), plus the
/// document's own when it is another code page; and the one to select.
fn encoding_choices(current: &EncodingSpec, ansi: &'static encoding_rs::Encoding, preselect: Option<&str>) -> (Vec<(String, String)>, usize) {
    let mut items: Vec<(String, String)> = ["utf-8", "utf-8-bom", "utf-16le", "utf-16be"].iter().map(|k| (k.to_string(), plain(&format!("encoding.{k}"), &[]))).collect();
    let ansi_label = ansi.name().to_ascii_lowercase();
    items.push((ansi_label.clone(), plain("encoding.ansi", &[("name", ansi.name())])));
    let own = match current {
        EncodingSpec::Utf8 { bom: false } => "utf-8".to_string(),
        EncodingSpec::Utf8 { bom: true } => "utf-8-bom".to_string(),
        EncodingSpec::Utf16 { big_endian: false, .. } => "utf-16le".to_string(),
        EncodingSpec::Utf16 { big_endian: true, .. } => "utf-16be".to_string(),
        EncodingSpec::Legacy(e) => e.name().to_ascii_lowercase(),
    };
    if !items.iter().any(|(k, _)| *k == own) {
        items.push((own.clone(), own.clone()));
    }
    let want = preselect.map(|p| p.to_ascii_lowercase()).unwrap_or(own);
    let selected = items.iter().position(|(k, _)| *k == want).unwrap_or(0);
    (items, selected)
}

/// The Save As dialog with its encoding box (§8.1): `{encoding?}` (to select first) →
/// `{target, name, encoding, changed}` or `null` when cancelled; `target` is a token for the chosen file. `changed` is false when the encoding is still
/// the document's own: the save then keeps the file's encoding and BOM exactly.
#[tauri::command]
pub async fn doc_save_dialog(window: WebviewWindow, request: Value) -> CmdResult<Value> {
    let preselect = request.get("encoding").and_then(Value::as_str).map(String::from);
    let ansi = window.state::<AppState>().ansi;
    let (folder, name, current) = with_session(&window, |s| {
        let folder = s.path.as_ref().and_then(|p| p.parent().map(Path::to_path_buf));
        let name = s.path.as_ref().and_then(|p| p.file_name()).map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| format!("{}.md", plain("app.untitled", &[])));
        Ok((folder, name, s.core.encoding.clone()))
    })
    .await?;
    let (items, selected) = encoding_choices(&current, ansi, preselect.as_deref());
    let own = encoding_choices(&current, ansi, None).1;
    let answer = window.state::<AppState>().e2e_dialog_answer();
    let chosen: Option<(PathBuf, usize)> = match answer {
        Some(a) if a.get("cancel").and_then(Value::as_bool) == Some(true) => None,
        Some(a) => {
            let path = path_param(a.get("path")).ok_or(CmdError::internal("an e2e dialog answer needs a path"))?;
            let enc = a.get("encoding").and_then(Value::as_str).and_then(|e| items.iter().position(|(k, _)| k == e)).unwrap_or(selected);
            Some((path, enc))
        }
        None => show_save_dialog(&window, folder, &name, &items, selected).await?,
    };
    let Some((path, i)) = chosen else { return Ok(Value::Null) };
    // The path stays here; the page gets a token for it (review F5: the page never names a file).
    let name = path.file_name().map(|n| n.to_string_lossy().to_string());
    let target = with_session(&window, move |s| {
        let token = format!("{:x}-{:x}", crate::files::recovery::now_ms(), s.save_targets);
        s.save_targets += 1;
        s.save_target = Some((token.clone(), path));
        Ok(token)
    })
    .await?;
    Ok(json!({"target": target, "name": name, "encoding": items[i].0, "changed": i != own || preselect.is_some()}))
}

#[cfg(windows)]
async fn show_save_dialog(window: &WebviewWindow, folder: Option<PathBuf>, name: &str, items: &[(String, String)], selected: usize) -> CmdResult<Option<(PathBuf, usize)>> {
    let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    let filter = if name.to_lowercase().ends_with(".txt") { 1 } else { 0 };
    let (name, labels) = (name.to_string(), items.iter().map(|(_, l)| l.clone()).collect::<Vec<_>>());
    tauri::async_runtime::spawn_blocking(move || {
        let filters = [(plain("filter.markdown", &[]), "*.md;*.markdown".to_string()), (plain("filter.text", &[]), "*.txt".to_string()), (plain("filter.all", &[]), "*.*".to_string())];
        let f: Vec<(&str, &str)> = filters.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        mdedit_platform::windows::dialogs::save_as(&mdedit_platform::windows::dialogs::SaveAs {
            owner,
            title: &plain("dialog.saveAs.title", &[]),
            folder: folder.as_deref(),
            file_name: &name,
            filters: &f,
            filter,
            default_extension: "md",
            encoding_label: &t("dialog.encoding", &[]),
            encodings: &labels,
            encoding: selected,
        })
    })
    .await
    .map_err(CmdError::internal)?
    .map_err(|e| CmdError::new("dialog-failed", json!({"detail": e})))
}

#[cfg(not(windows))]
async fn show_save_dialog(_: &WebviewWindow, _: Option<PathBuf>, _: &str, _: &[(String, String)], _: usize) -> CmdResult<Option<(PathBuf, usize)>> {
    Err(CmdError::new("dialog-failed", json!({"detail": "no file dialog on this platform"})))
}

#[cfg(windows)]
async fn show_open_dialog(window: &WebviewWindow, folder: Option<PathBuf>) -> CmdResult<Vec<PathBuf>> {
    let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    tauri::async_runtime::spawn_blocking(move || {
        let filters = [(plain("filter.markdown", &[]), "*.md;*.markdown;*.txt".to_string()), (plain("filter.text", &[]), "*.txt".to_string()), (plain("filter.all", &[]), "*.*".to_string())];
        let f: Vec<(&str, &str)> = filters.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        mdedit_platform::windows::dialogs::open(owner, &plain("dialog.open.title", &[]), &f, folder.as_deref(), true)
    })
    .await
    .map_err(CmdError::internal)?
    .map_err(|e| CmdError::new("dialog-failed", json!({"detail": e})))
}

#[cfg(not(windows))]
async fn show_open_dialog(_: &WebviewWindow, _: Option<PathBuf>) -> CmdResult<Vec<PathBuf>> {
    Err(CmdError::new("dialog-failed", json!({"detail": "no file dialog on this platform"})))
}

/// `doc_open {recent?}` (§12.3): a file of the recent list, or without it the Open dialog (several files may be chosen). Each
/// file opens by the rule of §12.3. → `{target: "this" | "new" | "focused-existing" | "cancelled" |
/// "missing"}`; "this" means the calling page must reload (it took the file).
#[tauri::command]
pub async fn doc_open(window: WebviewWindow, request: Value) -> CmdResult<Value> {
    let app = window.app_handle().clone();
    // A path from the page only if it is on the recent list (review F5); other files come from the
    // dialog, the command line, a drop or a later launch.
    let recent = path_param(request.get("recent"));
    if let Some(p) = &recent {
        let listed = app.state::<AppState>().settings.lock().map(|s| crate::recent::list(&s)).unwrap_or_default();
        if !listed.iter().any(|x| watch::same_path(Path::new(x), p)) {
            return Err(CmdError::from("not a recent file"));
        }
    }
    let paths = match recent {
        Some(p) if !p.is_file() => {
            // A recent entry that no longer exists is removed when chosen (§8.6).
            if let Ok(mut settings) = app.state::<AppState>().settings.lock() {
                crate::recent::remove(&mut settings, &p);
            }
            return Ok(json!({"target": "missing", "path": p.to_string_lossy()}));
        }
        Some(p) => vec![p],
        None => {
            let answer = app.state::<AppState>().e2e_dialog_answer();
            match answer {
                Some(a) => a.get("paths").and_then(Value::as_array).map(|v| v.iter().filter_map(|p| p.as_str().map(PathBuf::from)).collect()).unwrap_or_default(),
                None => {
                    let folder = with_session(&window, |s| Ok(s.path.as_ref().and_then(|p| p.parent().map(Path::to_path_buf)))).await?;
                    show_open_dialog(&window, folder).await?
                }
            }
        }
    };
    if paths.is_empty() {
        return Ok(json!({"target": "cancelled"}));
    }
    let label = window.label().to_string();
    let targets = tauri::async_runtime::spawn_blocking(move || -> CmdResult<Vec<Target>> {
        paths.into_iter().map(|path| docwin::open(&app, Some(&label), Opening::File { path, raw: false }).map_err(CmdError::from)).collect()
    })
    .await
    .map_err(CmdError::internal)??;
    let first = targets.iter().find(|t| **t == Target::This).or(targets.first()).copied().unwrap_or(Target::New);
    Ok(json!({"target": first.name()}))
}

/// Ctrl+N: a new window with an untitled document (§12.3).
#[tauri::command]
pub async fn doc_new(app: AppHandle) -> CmdResult<()> {
    docwin::open_window(&app, Opening::Untitled)?;
    Ok(())
}

fn read_for(s: &DocSession) -> CmdResult<(PathBuf, Vec<u8>, DiskStamp)> {
    let path = s.path.clone().ok_or_else(|| CmdError::new("no-file", json!({"name": s.name()})))?;
    let (bytes, stamp) = DiskStamp::read(&path).map_err(|e| CmdError::new("open-failed", json!({"path": path.to_string_lossy(), "detail": e.to_string()})))?;
    Ok((path, bytes, stamp))
}

/// Reload after an external change (§8.4): the file on disk becomes the original, and its text comes
/// back as `{text, dominant, exceptions, file}`; the webview applies it as one undoable change and
/// makes it the clean state, so Ctrl+Z brings back what the reload replaced.
#[tauri::command]
pub async fn doc_reload(window: WebviewWindow) -> CmdResult<Value> {
    with_session(&window, |s| {
        let (_, bytes, stamp) = read_for(s)?;
        let ansi = s.ansi;
        s.core.reload(&bytes, ansi, s.forced.clone());
        s.stamp = Some(stamp);
        s.reported = Reported::Same;
        let (text, exceptions) = mdedit_core::text::eol::disassemble(&s.core.original_text, s.core.dominant);
        Ok(json!({"text": text, "dominant": s.core.dominant.name(), "exceptions": exceptions_json(&exceptions), "file": file_meta(s)}))
    })
    .await
}

/// "Convert to UTF-8" of the info bar for a file that is UTF-8 with stray bytes (contract B9a): the
/// next save writes the whole text as UTF-8; nothing is written now. → `true` when it applies.
#[tauri::command]
pub async fn doc_convert_utf8(window: WebviewWindow) -> CmdResult<bool> {
    with_session(&window, |s| Ok(s.core.convert_to_utf8())).await
}

/// "Reopen with encoding" (§8.1): the file is read again with `encoding`, as a fresh document with an
/// empty history (the webview reloads its page), in the view the page is in now (`view`: "raw" or
/// "formatted"; contract v1.6 B19 — without it, the starting view of B19). The webview has asked
/// first if there were unsaved changes.
#[tauri::command]
pub async fn doc_reopen(window: WebviewWindow, request: Value) -> CmdResult<()> {
    let label = request.get("encoding").and_then(Value::as_str).unwrap_or_default().to_string();
    let forced = EncodingSpec::for_save_as(&label).ok_or_else(|| CmdError::new("unknown-encoding", json!({"encoding": label})))?;
    let view = match request.get("view").and_then(Value::as_str) {
        None => None,
        Some("raw") => Some(true),
        Some("formatted") => Some(false),
        Some(other) => return Err(CmdError::new("bad-request", json!({"view": other}))),
    };
    let (app, win) = (window.app_handle().clone(), window.label().to_string());
    let slot = window.state::<Sessions>().get(&win)?;
    tauri::async_runtime::spawn_blocking(move || -> CmdResult<()> {
        let (path, cli, ansi) = slot.with(|s| (s.path.clone(), s.raw_reason == Some(crate::session::RawReason::Cli), s.ansi))?;
        let path = path.ok_or_else(|| CmdError::new("no-file", json!({})))?;
        let start = match view {
            Some(raw) => crate::session::StartView::Keep { raw, cli },
            None => crate::session::StartView::Rule { cli },
        };
        let mut fresh = DocSession::open_in(&path, start, ansi, Some(forced));
        if let Some(e) = fresh.open_error.take() {
            return Err(e);
        }
        docwin::loaded(&app, &win, &mut fresh);
        if let Some(old) = slot.fill(fresh) {
            if let Some(copy) = old.recovery {
                copy.delete();
            }
        }
        Ok(())
    })
    .await
    .map_err(CmdError::internal)?
}

/// "Follow the new name" after the file was renamed outside (§8.4): binds the document to the path
/// the watcher reported (the page names none; review F5). → `{file, changed}`. When the bytes there
/// are not the ones MDEdit last read or wrote (another program changed the file after renaming
/// it), the old stamp stays, so the next save answers `conflict`, and `changed` makes the page show
/// the change bar (review F3).
#[tauri::command]
pub async fn doc_follow(window: WebviewWindow) -> CmdResult<Value> {
    let (app, label, w) = (window.app_handle().clone(), window.label().to_string(), window.clone());
    let (reply, title) = with_session(&window, move |s| {
        let Reported::Gone(Some(path)) = s.reported.clone() else {
            return Err(CmdError::new("no-file", json!({"name": s.name()})));
        };
        let (_, now) = DiskStamp::read(&path).map_err(|e| CmdError::new("open-failed", json!({"path": path.to_string_lossy(), "detail": e.to_string()})))?;
        let changed = s.stamp.as_ref().is_none_or(|old| old.hash != now.hash);
        s.path = Some(path);
        if changed {
            s.reported = Reported::Changed(now.hash);
        } else {
            s.stamp = Some(now);
            s.reported = Reported::Same;
        }
        docwin::loaded(&app, &label, s);
        Ok((json!({"file": file_meta(s), "changed": changed}), s.title()))
    })
    .await?;
    let _ = w.set_title(&title);
    Ok(reply)
}

/// A recovery checkpoint (§8.5): the document as a save would write it, into the recovery folder.
#[tauri::command]
pub async fn recovery_checkpoint(window: WebviewWindow, request: Value) -> CmdResult<Value> {
    let root = window.state::<AppState>().recovery_root.clone();
    with_session(&window, move |s| {
        let snap = request.get("snapshot").ok_or("recovery_checkpoint needs a snapshot")?;
        let snapshot = wire::snapshot(snap)?;
        let raw_dominant = snap.get("dominant").and_then(Value::as_str).and_then(Eol::from_name);
        // Sent before the last save (review F9): the save already holds this or newer content.
        let seq = request.get("seq").and_then(Value::as_u64).unwrap_or(u64::MAX);
        if !s.accept_checkpoint(seq) {
            return Ok(json!({"written": false}));
        }
        let text = s.core.text_of(&snapshot, raw_dominant);
        s.last_checkpoint = Some(text.clone());
        let Some(root) = root else { return Ok(json!({"written": false})) };
        if s.recovery.is_none() {
            s.recovery = Some(RecoveryCopy::create(&root, &s.id).map_err(|e| CmdError::internal(format!("recovery folder: {e}")))?);
        }
        let meta = json!({
            "originalPath": s.path.as_ref().map(|p| p.to_string_lossy()),
            "encoding": s.core.encoding.label(), "bom": s.core.encoding.has_bom(),
            "forcedEncoding": s.forced.as_ref().map(|f| if *f == (EncodingSpec::Utf8 { bom: true }) { "utf-8-bom".to_string() } else { f.label() }),
            "eol": s.core.dominant.name(), "view": request.get("view").cloned().unwrap_or(Value::Null),
            "savedHash": s.stamp.as_ref().map(|st| format!("{:x}", st.hash)),
            "updatedAt": recovery::now_ms(),
        });
        s.recovery.as_ref().expect("created above").write(&text, &meta).map_err(CmdError::internal)?;
        Ok(json!({"written": true}))
    })
    .await
}

/// The document is clean again (undone back to the file): its recovery copy goes.
#[tauri::command]
pub async fn recovery_discard(window: WebviewWindow) -> CmdResult<()> {
    with_session(&window, |s| {
        s.last_checkpoint = None;
        if let Some(copy) = s.recovery.take() {
            copy.delete();
        }
        Ok(())
    })
    .await
}

/// The answer to the recovery dialog (§8.5): `{restore: [id], discard: [id]}`. Restored documents
/// open by the rule of §12.3 (the first one into the calling window when it holds an untouched
/// untitled document: then `{reload: true}`). Copies not named stay for the next start.
#[tauri::command]
pub async fn recovery_resolve(window: WebviewWindow, request: Value) -> CmdResult<Value> {
    let app = window.app_handle().clone();
    let label = window.label().to_string();
    let ids = |k: &str| request.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect::<Vec<_>>()).unwrap_or_default();
    // Only copies this start offered (review F5); each is resolved once.
    let (restore, discard) = {
        let state = app.state::<AppState>();
        let mut offered = state.offered.lock().map_err(|_| CmdError::internal("poisoned"))?;
        let mut take = |k: &str| ids(k).into_iter().filter(|id| offered.remove(id)).collect::<Vec<_>>();
        (take("restore"), take("discard"))
    };
    tauri::async_runtime::spawn_blocking(move || -> CmdResult<Value> {
        let state = app.state::<AppState>();
        for id in &discard {
            docwin::discard(&state, id);
        }
        let mut reload = false;
        let mut kept = Vec::new();
        for id in restore {
            // The file is already open in a window (review F4): restore into it when it was never
            // changed; otherwise focus it and keep the copy for the next start.
            let original = docwin::recovered(&state, &id).and_then(|r| r.original);
            if let Some(win) = original.as_deref().and_then(|p| docwin::window_with(&app, p)) {
                let slot = app.state::<Sessions>().get(&win)?;
                let applied = slot.with(|s| {
                    if s.ever_dirty || s.restore.is_some() {
                        return false;
                    }
                    let Some(r) = docwin::recovered(&state, &id) else { return false };
                    docwin::apply_recovered(&state, s, r);
                    true
                })?;
                docwin::focus(&app, &win);
                if !applied {
                    kept.push(original.and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_string())).unwrap_or_default());
                    state.offered.lock().map_err(|_| CmdError::internal("poisoned"))?.insert(id);
                } else if win == label {
                    reload = true;
                } else {
                    let _ = app.emit_to(tauri::EventTarget::webview_window(&win), "reload-page", ());
                }
                continue;
            }
            reload |= docwin::open(&app, Some(&label), Opening::Restore(id))? == Target::This;
        }
        Ok(json!({"reload": reload, "kept": kept}))
    })
    .await
    .map_err(CmdError::internal)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_encoding_written_is_forced_only_where_detection_would_miss_it() {
        use mdedit_core::text::decode::detect;
        let ansi = encoding_rs::WINDOWS_1252;
        let utf8 = EncodingSpec::Utf8 { bom: false };
        // Reopened as windows-1251, saved as UTF-8: detection finds UTF-8, nothing forced.
        let bytes = "Привет".as_bytes();
        assert_eq!(forced_after_save(&utf8, Some(&detect(bytes, ansi))), None);
        // Saved as windows-1251: detection would say windows-1252, so 1251 is forced.
        let cp1251 = EncodingSpec::Legacy(encoding_rs::WINDOWS_1251);
        let (b, _, _) = encoding_rs::WINDOWS_1251.encode("Привет");
        assert_eq!(forced_after_save(&cp1251, Some(&detect(&b, ansi))), Some(cp1251.clone()));
        // UTF-16 LE with BOM is found by detection.
        let le = EncodingSpec::Utf16 { big_endian: false, bom: true };
        assert_eq!(forced_after_save(&le, Some(&detect(&[0xff, 0xfe, b'a', 0], ansi))), None);
    }

    #[test]
    fn save_as_offers_the_documents_own_encoding_selected() {
        let ansi = encoding_rs::WINDOWS_1252;
        let (items, sel) = encoding_choices(&EncodingSpec::Utf16 { big_endian: false, bom: false }, ansi, None);
        assert_eq!(items[sel].0, "utf-16le");
        let (items, sel) = encoding_choices(&EncodingSpec::Legacy(encoding_rs::WINDOWS_1251), ansi, None);
        assert_eq!(items.len(), 6);
        assert_eq!(items[sel].0, "windows-1251");
        assert_eq!(items[4].1, "ANSI (windows-1252)");
        let (items, sel) = encoding_choices(&EncodingSpec::Utf8 { bom: false }, ansi, Some("utf-8-bom"));
        assert_eq!(items[sel].0, "utf-8-bom");
    }
}
