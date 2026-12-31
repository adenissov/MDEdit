//! Export and print commands (ARCHITECTURE §10; EX-1 … EX-4, CMD-11).
//!
//! - `export_dialog {format}`: the native Save dialog for an export (`html`, `pdf`, `docx`). The
//!   chosen path stays here (milestone 5 review F5: the page never names a file); the page gets a
//!   token. For HTML the dialog has an "Images" box: embedded in the file, or copied next to it.
//! - `export_prepare {snapshot, format}`: the document as a save would write it right now (milestone
//!   7 review F11: never the editor's model), parsed, turned into HTML with render jobs (formulas,
//!   diagrams, code colours) that only the page's libraries can do.
//! - `export_finish {id, results, target?}`: the page's results go in; HTML and DOCX are written to
//!   the chosen file with the atomic save routine, PDF and print get the body for the print overlay.
//! - `print_run {mode, target?}`: prints the page with its overlay: `pdf` to the chosen file,
//!   `dialog` through the browser's print dialog.

use crate::commands::doc::with_session;
use crate::error::{CmdError, CmdResult};
use crate::state::AppState;
use crate::strings::{plain, t};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::{Manager, WebviewWindow};

/// What an export writes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Html,
    Pdf,
    Docx,
    Print,
}

impl Format {
    pub fn parse(s: &str) -> Option<Format> {
        Some(match s {
            "html" => Format::Html,
            "pdf" => Format::Pdf,
            "docx" => Format::Docx,
            "print" => Format::Print,
            _ => return None,
        })
    }
    pub fn extension(self) -> &'static str {
        match self {
            Format::Html => "html",
            Format::Pdf => "pdf",
            Format::Docx => "docx",
            Format::Print => "",
        }
    }
}

/// How an HTML export carries its images (EX-1).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ImageMode {
    /// As `data:` URLs inside the file.
    Embed,
    /// Linked: images under the export's folder by their path from it; others copied into
    /// `<name>_files` next to it.
    Copy,
}

/// The file an export goes to, chosen in `export_dialog`.
pub struct ExportTarget {
    pub token: String,
    pub path: PathBuf,
    pub format: Format,
    pub images: ImageMode,
}

/// The page's settings of Page Setup, in inches, for WebView2.
#[cfg(windows)]
pub fn page_settings(app: &tauri::AppHandle) -> mdedit_platform::windows::print::PageSettings {
    let page = app.state::<AppState>().settings.lock().map(|s| crate::commands::settings::page_setup(s.get("pageSetup"))).unwrap_or_else(|_| crate::commands::settings::page_setup(None));
    let (_, w, h) = crate::commands::settings::PAPER.iter().find(|p| page["size"] == p.0).copied().unwrap_or(crate::commands::settings::PAPER[0]);
    let m: Vec<f64> = page["margins"].as_array().map(|a| a.iter().filter_map(Value::as_f64).collect()).unwrap_or_default();
    let mm = |i: usize| m.get(i).copied().unwrap_or(20.0) / 25.4;
    mdedit_platform::windows::print::PageSettings { width: w / 25.4, height: h / 25.4, landscape: page["landscape"].as_bool().unwrap_or(false), margins: [mm(0), mm(1), mm(2), mm(3)], browser_header_footer: false }
}

/// The name an export suggests: the document's name with the format's extension.
fn suggested_name(doc_name: &str, format: Format) -> String {
    let stem = Path::new(doc_name).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| doc_name.to_string());
    format!("{stem}.{}", format.extension())
}

/// `export_dialog {format}` → `{target, name}` or `null` when cancelled.
#[tauri::command]
pub async fn export_dialog(window: WebviewWindow, request: Value) -> CmdResult<Value> {
    let format = request.get("format").and_then(Value::as_str).and_then(Format::parse).filter(|f| *f != Format::Print).ok_or("export_dialog needs a format: html, pdf or docx")?;
    let (folder, name) = with_session(&window, move |s| {
        let folder = s.path.as_ref().and_then(|p| p.parent().map(Path::to_path_buf));
        Ok((folder, suggested_name(&s.name(), format)))
    })
    .await?;
    let images = [plain("export.images.embed", &[]), plain("export.images.copy", &[])];
    let answer = window.state::<AppState>().e2e_dialog_answer();
    let chosen: Option<(PathBuf, usize)> = match answer {
        Some(a) if a.get("cancel").and_then(Value::as_bool) == Some(true) => None,
        Some(a) => {
            let path = a.get("path").and_then(Value::as_str).filter(|p| !p.is_empty()).map(PathBuf::from).ok_or(CmdError::internal("an e2e dialog answer needs a path"))?;
            Some((path, usize::from(a.get("images").and_then(Value::as_str) == Some("copy"))))
        }
        None => show_dialog(&window, folder, &name, format, &images).await?,
    };
    let Some((path, image_choice)) = chosen else { return Ok(Value::Null) };
    // Never over a document that is open (this one or another window's): its window would still take
    // the file for its saved Markdown (review F9).
    if let Some(name) = open_document_at(window.app_handle(), &path) {
        return Err(CmdError::new("export-over-document", json!({"name": name})));
    }
    let name = path.file_name().map(|n| n.to_string_lossy().to_string());
    let target = with_session(&window, move |s| {
        let token = format!("x{:x}-{:x}", crate::files::recovery::now_ms(), s.save_targets);
        s.save_targets += 1;
        s.export_target = Some(ExportTarget { token: token.clone(), path, format, images: if image_choice == 1 { ImageMode::Copy } else { ImageMode::Embed } });
        Ok(token)
    })
    .await?;
    Ok(json!({"target": target, "name": name}))
}

/// The name of the open document whose file is `path`, if any.
fn open_document_at(app: &tauri::AppHandle, path: &Path) -> Option<String> {
    let sessions = app.state::<crate::session::Sessions>();
    sessions.labels().into_iter().find_map(|label| {
        let slot = sessions.find(&label)?;
        slot.with(|s| s.path.as_deref().filter(|p| crate::files::watch::same_path(p, path)).map(|_| s.name())).ok().flatten()
    })
}

#[cfg(windows)]
async fn show_dialog(window: &WebviewWindow, folder: Option<PathBuf>, name: &str, format: Format, images: &[String; 2]) -> CmdResult<Option<(PathBuf, usize)>> {
    let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    let (name, images) = (name.to_string(), images.to_vec());
    tauri::async_runtime::spawn_blocking(move || {
        let (filter, spec) = match format {
            Format::Html => (plain("filter.html", &[]), "*.html;*.htm"),
            Format::Pdf => (plain("filter.pdf", &[]), "*.pdf"),
            _ => (plain("filter.docx", &[]), "*.docx"),
        };
        let all = plain("filter.all", &[]);
        let filters = [(filter.as_str(), spec), (all.as_str(), "*.*")];
        let combo: Vec<String> = if format == Format::Html { images } else { Vec::new() };
        mdedit_platform::windows::dialogs::save_as(&mdedit_platform::windows::dialogs::SaveAs {
            owner,
            title: &plain(&format!("dialog.export.{}", format.extension()), &[]),
            folder: folder.as_deref(),
            file_name: &name,
            filters: &filters,
            filter: 0,
            default_extension: format.extension(),
            encoding_label: &t("dialog.export.images", &[]),
            encodings: &combo,
            encoding: 0,
        })
    })
    .await
    .map_err(CmdError::internal)?
    .map_err(|e| CmdError::new("dialog-failed", json!({"detail": e})))
}

#[cfg(not(windows))]
async fn show_dialog(_: &WebviewWindow, _: Option<PathBuf>, _: &str, _: Format, _: &[String; 2]) -> CmdResult<Option<(PathBuf, usize)>> {
    Err(CmdError::new("dialog-failed", json!({"detail": "no file dialog on this platform"})))
}

/// The chosen file of `token`, if it is the last one chosen for `format`.
fn target_path(s: &crate::session::DocSession, token: &str, format: Format) -> CmdResult<(PathBuf, ImageMode)> {
    match &s.export_target {
        Some(t) if t.token == token && t.format == format => Ok((t.path.clone(), t.images)),
        _ => Err(CmdError::from("unknown export target")),
    }
}

/// The printers an end-to-end test may print to: they write a file, nothing reaches paper.
const E2E_PRINTERS: [&str; 2] = ["Microsoft Print to PDF", "Microsoft XPS Document Writer"];

/// Whether an end-to-end test may print to `name`: only a printer that writes a file, never an empty
/// name (WebView2 prints that to the default printer, a physical one here; review F12).
#[cfg_attr(not(feature = "e2e"), allow(dead_code))]
fn e2e_printer_allowed(name: &str) -> bool {
    E2E_PRINTERS.contains(&name)
}

/// `print_run {mode: "pdf", target}` writes the page as PDF to the file chosen for it; `{mode:
/// "dialog"}` opens the print dialog. Answers `{status: "printed" | "shown"}`; a failure is
/// `{code: "print-failed", params: {detail}}`.
#[tauri::command]
pub async fn print_run(window: WebviewWindow, request: Value) -> CmdResult<Value> {
    let mode = request.get("mode").and_then(Value::as_str).unwrap_or("").to_string();
    #[cfg(windows)]
    {
        use std::sync::mpsc;
        let page = page_settings(window.app_handle());
        let (tx, rx) = mpsc::channel::<Result<(), String>>();
        match mode.as_str() {
            "pdf" => {
                let token = request.get("target").and_then(Value::as_str).unwrap_or("").to_string();
                let (path, _) = with_session(&window, move |s| target_path(s, &token, Format::Pdf)).await?;
                // End-to-end builds: `browserHeaderFooter` switches the browser's own header and footer on,
                // as the print dialog has them by default, so a test sees what that path prints (review F2).
                #[cfg(feature = "e2e")]
                let page = mdedit_platform::windows::print::PageSettings { browser_header_footer: request.get("browserHeaderFooter").and_then(Value::as_bool).unwrap_or(false), ..page };
                let tx2 = tx.clone();
                window.with_webview(move |wv| {
                    let r = mdedit_platform::windows::print::print_to_pdf(&wv.controller(), &wv.environment(), &path, &page, Box::new(move |r| drop(tx2.send(r))));
                    if let Err(e) = r {
                        let _ = tx.send(Err(e));
                    }
                })?;
                wait(rx).await?;
                Ok(json!({"status": "printed"}))
            }
            "dialog" => {
                // The end-to-end build prints to a printer it names (never a physical one) instead of
                // showing the dialog, which WebDriver cannot drive (§13.5). Not in the shipped build.
                #[cfg(feature = "e2e")]
                if let Some(printer) = window.state::<AppState>().e2e_dialog_answer().as_ref().and_then(|a| a.get("printer")).and_then(Value::as_str).map(String::from) {
                    // Only the printers that write a file; never an empty name, which WebView2 takes
                    // as the default printer (a physical one here; review F12).
                    if !e2e_printer_allowed(&printer) {
                        return Err(CmdError::new("print-failed", json!({"detail": format!("the test printer must be one of {E2E_PRINTERS:?}")})));
                    }
                    let tx2 = tx.clone();
                    window.with_webview(move |wv| {
                        let r = mdedit_platform::windows::print::print_to_printer(&wv.controller(), &wv.environment(), &printer, &page, Box::new(move |r| drop(tx2.send(r))));
                        if let Err(e) = r {
                            let _ = tx.send(Err(e));
                        }
                    })?;
                    wait(rx).await?;
                    return Ok(json!({"status": "printed"}));
                }
                window.with_webview(move |wv| {
                    let _ = tx.send(mdedit_platform::windows::print::show_print_ui(&wv.controller()));
                })?;
                wait(rx).await?;
                Ok(json!({"status": "shown"}))
            }
            _ => Err(CmdError::from("print_run needs a mode: pdf or dialog")),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (window, mode);
        Err(CmdError::new("print-failed", json!({"detail": "no printing on this platform"})))
    }
}

/// Waits for a print's outcome off the async runtime; a print that never reports fails after 5
/// minutes (a print to a file may wait for the user in the printer's own Save dialog).
async fn wait(rx: std::sync::mpsc::Receiver<Result<(), String>>) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(300)))
        .await
        .map_err(CmdError::internal)?
        .map_err(|_| CmdError::new("print-failed", json!({"detail": "no answer from the print engine"})))?
        .map_err(|detail| CmdError::new("print-failed", json!({"detail": detail})))
}

// ---- prepare and finish ------------------------------------------------------------------------

use base64::Engine as _;
use mdedit_core::export::{docx, html};
use mdedit_core::DocNode;
use std::collections::HashMap;
use std::sync::Arc;

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// An image of the document as an export finds it (by its source as written).
#[derive(Clone)]
struct Found {
    content_type: &'static str,
    bytes: Arc<Vec<u8>>,
    /// The file, for a local image.
    path: Option<PathBuf>,
}

/// An export between `export_prepare` and `export_finish`.
pub struct Prepared {
    id: String,
    format: Format,
    doc: DocNode,
    title: String,
    body: Option<html::Body>,
    jobs: Vec<html::RenderJob>,
    /// HTML file with linked images: the images copied next to it, (from, to).
    copies: Vec<(PathBuf, PathBuf)>,
    /// DOCX: the images found, by source.
    images: HashMap<String, Found>,
    /// Local images left out because they lie outside the document's folder (SP-1).
    outside: usize,
}

/// Whether a local image may go into an export (whole-codebase review SP-1): only files in the
/// document's folder or below it, compared after links and `..` are resolved on disk. A received
/// document cannot make the user's export carry other pictures of theirs (`../`, absolute paths,
/// images hidden in `<details>` or drawn 1 px wide).
fn inside_document_folder(file: &Path, doc_dir: Option<&Path>) -> bool {
    let Some(dir) = doc_dir else { return false };
    let (Ok(file), Ok(dir)) = (std::fs::canonicalize(file), std::fs::canonicalize(dir)) else { return false };
    let lower = |p: &Path| p.to_string_lossy().to_lowercase();
    let (f, d) = (lower(&file), lower(&dir));
    let d = d.trim_end_matches('\\');
    f.len() > d.len() && f.starts_with(d) && f.as_bytes()[d.len()] == b'\\'
}

/// The images an export carries, by source, and how many local ones were left out for lying outside
/// the document's folder. `load` finds an image as the view does (`protocol::load_image`). Print
/// shows what the view shows, so it keeps them.
fn export_images(sources: Vec<String>, format: Format, doc_dir: Option<&Path>, load: impl Fn(&str) -> Option<Found>) -> (HashMap<String, Found>, usize) {
    let mut found = HashMap::new();
    let mut outside = 0;
    for src in sources {
        let Some(f) = load(&src) else { continue };
        if format != Format::Print && f.path.as_deref().is_some_and(|p| !inside_document_folder(p, doc_dir)) {
            outside += 1;
            continue;
        }
        found.insert(src, f);
    }
    (found, outside)
}

/// The light style sheet of exports (V-7): GitHub's, MDEdit's additions, and KaTeX's with its fonts
/// when the document has formulas.
fn export_css(has_math: bool) -> String {
    let mut css = String::new();
    css.push_str(include_str!("../../../ui/node_modules/github-markdown-css/github-markdown-light.css"));
    css.push('\n');
    css.push_str(include_str!("../../../ui/src/render/export.css"));
    css.push_str("\nbody { margin: 0; background: #ffffff; }\n.markdown-body { box-sizing: border-box; min-width: 200px; max-width: 980px; margin: 0 auto; padding: 45px; }\n@media (max-width: 767px) { .markdown-body { padding: 15px; } }\n@media print { .markdown-body { max-width: none; padding: 0; } }\n");
    if has_math {
        css.push_str(include_str!(concat!(env!("OUT_DIR"), "/katex-embedded.css")));
    }
    css
}

/// The relative URL from `from_dir` to `file` (`/`-separated, percent-encoded where a URL needs it),
/// when `file` lies in or under `from_dir`.
fn relative_url(file: &Path, from_dir: &Path) -> Option<String> {
    let rel = file.strip_prefix(from_dir).ok()?;
    let parts: Vec<String> = rel.components().map(|c| url_segment(&c.as_os_str().to_string_lossy())).collect();
    (!parts.is_empty()).then(|| parts.join("/"))
}

fn url_segment(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~!$&'()*+,;=@".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// The file in `dir` for an image named `name` with these bytes: one that already holds exactly
/// these bytes (an earlier export's copy, review F6), else a free name (`a.png`, `a-1.png` …), never
/// one of `taken` and never a file with other content.
fn free_in(dir: &Path, name: &str, taken: &[PathBuf], bytes: &[u8]) -> PathBuf {
    let p = Path::new(name);
    let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "image".into());
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let mut i = 0;
    loop {
        let candidate = dir.join(if i == 0 { format!("{stem}{ext}") } else { format!("{stem}-{i}{ext}") });
        if !taken.contains(&candidate) {
            if !candidate.exists() {
                return candidate;
            }
            if std::fs::metadata(&candidate).is_ok_and(|m| m.len() == bytes.len() as u64) && std::fs::read(&candidate).is_ok_and(|b| b == bytes) {
                return candidate;
            }
        }
        i += 1;
    }
}

fn job_json(j: &html::RenderJob) -> Value {
    match &j.kind {
        html::JobKind::Math { display } => json!({"id": j.id, "kind": "math", "display": display, "src": j.src}),
        html::JobKind::Diagram => json!({"id": j.id, "kind": "diagram", "src": j.src}),
        html::JobKind::Code { lang } => json!({"id": j.id, "kind": "code", "lang": lang, "src": j.src}),
        html::JobKind::Image => json!({"id": j.id, "kind": "image", "src": j.src}),
    }
}

/// The view's protocol URL for an image source (`ui/src/app/images.ts` `imageUrl`).
fn protocol_url(src: &str) -> String {
    let s = src.trim();
    let lower = s.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        format!("http://mdimg.localhost/remote?u={}", html::encode_uri_component(s))
    } else {
        format!("http://mdimg.localhost/local?src={}", html::encode_uri_component(s))
    }
}

type Rewrite = Box<dyn Fn(&str) -> Option<String> + Send + Sync>;

/// How the images of an HTML body are written: through the protocol (print, PDF), embedded, or
/// linked (in or under the export's folder by their path from it, others copied into `<name>_files`
/// beside it, remote ones by their URL). Images that cannot be shown get the placeholder, as in the
/// view (IMG-1, IMG-6).
fn image_rewrite(format: Format, target: Option<&(PathBuf, ImageMode)>, found: &HashMap<String, Found>, copies: &mut Vec<(PathBuf, PathBuf)>) -> Rewrite {
    let found = found.clone();
    match (format, target.map(|t| t.1)) {
        (Format::Print | Format::Pdf, _) => Box::new(move |src: &str| found.get(src).map(|_| protocol_url(src))),
        (_, Some(ImageMode::Embed)) => Box::new(move |src: &str| found.get(src).map(|f| format!("data:{};base64,{}", f.content_type, b64(&f.bytes)))),
        _ => {
            let out = target.map(|t| t.0.clone()).unwrap_or_default();
            let out_dir = out.parent().map(Path::to_path_buf).unwrap_or_default();
            let files_dir = out_dir.join(format!("{}_files", out.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()));
            let mut urls: HashMap<String, String> = HashMap::new();
            let mut sources: Vec<&String> = found.keys().collect();
            sources.sort();
            for src in sources {
                let f = &found[src];
                let url = match &f.path {
                    None => src.trim().to_string(),
                    Some(p) => match relative_url(p, &out_dir) {
                        Some(u) => u,
                        None => {
                            let to = match copies.iter().find(|(from, _)| from == p) {
                                Some((_, to)) => to.clone(),
                                None => {
                                    let taken: Vec<PathBuf> = copies.iter().map(|c| c.1.clone()).collect();
                                    let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "image".into());
                                    let to = free_in(&files_dir, &name, &taken, &f.bytes);
                                    copies.push((p.clone(), to.clone()));
                                    to
                                }
                            };
                            relative_url(&to, &out_dir).unwrap_or_default()
                        }
                    },
                };
                urls.insert(src.clone(), url);
            }
            Box::new(move |src: &str| urls.get(src).cloned())
        }
    }
}

/// `export_prepare {snapshot, format, target?}` → `{id, jobs, raster, title}`. `target` is the
/// token of `export_dialog` (HTML, PDF, DOCX); print has none.
#[tauri::command]
pub async fn export_prepare(window: WebviewWindow, request: Value) -> CmdResult<Value> {
    let format = request.get("format").and_then(Value::as_str).and_then(Format::parse).ok_or("export_prepare needs a format")?;
    let token = request.get("target").and_then(Value::as_str).unwrap_or("").to_string();
    let snap = request.get("snapshot").cloned().ok_or("export_prepare needs a snapshot")?;
    let app = window.app_handle().clone();
    let slot = window.state::<crate::session::Sessions>().get(window.label())?;
    // 1. The text a save would write now, parsed (milestone 7 review F11: never the editor's model).
    let (doc, dir, allowed, name, target) = with_session(&window, move |s| {
        let snapshot = mdedit_core::wire::snapshot(&snap)?;
        let raw_dominant = snap.get("dominant").and_then(Value::as_str).and_then(mdedit_core::Eol::from_name);
        let text = s.core.text_of(&snapshot, raw_dominant);
        let mut doc = mdedit_core::parse::parse_generation(0, Arc::from(text)).doc;
        doc.strip_sids();
        let target = if format == Format::Print { None } else { Some(target_path(s, &token, format)?) };
        Ok((doc, s.path.as_ref().and_then(|p| p.parent().map(Path::to_path_buf)), crate::protocol::remote_allowed(&app, s), s.name(), target))
    })
    .await?;
    let id = format!("e{:x}", crate::files::recovery::now_ms());
    // 2. Its images, read (and remote ones fetched, when allowed) without holding the session.
    let prepared = tauri::async_runtime::spawn_blocking(move || -> CmdResult<Prepared> {
        let sources = mdedit_core::export::assets::image_sources(&doc);
        let (found, outside) = export_images(sources, format, dir.as_deref(), |src| {
            crate::protocol::load_image(&slot, src, dir.as_deref(), allowed).map(|(content_type, bytes, path)| Found { content_type, bytes, path })
        });
        let title = html::title(&doc).unwrap_or_else(|| Path::new(&name).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or(name.clone()));
        let alert = |k: &str| plain(&format!("alert.{k}"), &[]);
        let mut copies: Vec<(PathBuf, PathBuf)> = Vec::new();
        let (body, jobs) = if format == Format::Docx {
            let mut jobs = docx::jobs(&doc);
            // Images Word does not show (SVG, WebP, AVIF, ICO) are drawn by the page, from their bytes.
            for f in found.values() {
                let kind = mdedit_core::export::assets::image_kind(&f.bytes).unwrap_or("");
                if !mdedit_core::export::assets::word_shows(kind) {
                    jobs.add(html::JobKind::Image, &format!("data:{};base64,{}", f.content_type, b64(&f.bytes)));
                }
            }
            (None, jobs.list)
        } else {
            let rewrite = image_rewrite(format, target.as_ref(), &found, &mut copies);
            let opts = html::HtmlOptions { image: &*rewrite, alert_title: &alert, footnotes_label: plain("export.footnotes", &[]), code_jobs: true };
            let body = html::body(&doc, &opts);
            let jobs = body.jobs.list.clone();
            (Some(body), jobs)
        };
        let images = if format == Format::Docx { found } else { HashMap::new() };
        Ok(Prepared { id: String::new(), format, doc, title, body, jobs, copies, images, outside })
    })
    .await
    .map_err(CmdError::internal)??;
    let reply = json!({"id": id, "jobs": prepared.jobs.iter().map(job_json).collect::<Vec<_>>(), "raster": format == Format::Docx, "title": prepared.title});
    with_session(&window, move |s| {
        s.export = Some(Prepared { id, ..prepared });
        Ok(())
    })
    .await?;
    Ok(reply)
}

/// A picture the page rendered: `{id, png (base64), width, height}` (CSS pixels).
fn picture_of(r: &Value) -> Option<docx::Picture> {
    let data = r.get("png")?.as_str()?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.trim_start_matches("data:image/png;base64,")).ok()?;
    if mdedit_core::export::assets::image_kind(&bytes) != Some("png") {
        return None;
    }
    let (w, h) = (r.get("width")?.as_f64()?, r.get("height")?.as_f64()?);
    (w.is_finite() && h.is_finite() && w > 0.0 && h > 0.0).then(|| docx::Picture { bytes, kind: "png", width: w.min(10_000.0), height: h.min(10_000.0) })
}

struct DocxAssets<'a> {
    jobs: &'a [html::RenderJob],
    rendered: HashMap<usize, docx::Picture>,
    images: &'a HashMap<String, Found>,
}

impl docx::Assets for DocxAssets<'_> {
    fn rendered(&self, kind: &html::JobKind, src: &str) -> Option<docx::Picture> {
        let job = self.jobs.iter().find(|j| j.kind == *kind && j.src == src)?;
        self.rendered.get(&job.id).cloned()
    }
    fn image(&self, src: &str) -> Option<docx::Picture> {
        let f = self.images.get(src)?;
        if let Some(p) = docx::picture_of(f.bytes.to_vec()) {
            return Some(p);
        }
        // Drawn by the page (an image job, named by its data URL).
        let url = format!("data:{};base64,{}", f.content_type, b64(&f.bytes));
        let job = self.jobs.iter().find(|j| j.kind == html::JobKind::Image && j.src == url)?;
        self.rendered.get(&job.id).cloned()
    }
}

fn write_failed(path: &Path, e: mdedit_platform::fs::WriteError) -> CmdError {
    CmdError::new(e.code, json!({"path": path.to_string_lossy(), "detail": e.detail}))
}

/// `export_finish {id, results}`. HTML and DOCX: the file is written → `{status: "exported", name,
/// copied, folder, placeholders, outside}`. PDF and print: `{status: "ready", body, title,
/// placeholders, outside}` for the overlay. `outside`: local images left out because they lie
/// outside the document's folder (SP-1); `placeholders` counts the other images not included.
#[tauri::command]
pub async fn export_finish(window: WebviewWindow, request: Value) -> CmdResult<Value> {
    let id = request.get("id").and_then(Value::as_str).unwrap_or("").to_string();
    let results: Vec<Value> = request.get("results").and_then(Value::as_array).cloned().unwrap_or_default();
    let (prepared, target) = with_session(&window, move |s| {
        let p = s.export.take().filter(|p| p.id == id).ok_or(CmdError::from("no export in progress"))?;
        let target = s.export_target.as_ref().filter(|t| t.format == p.format).map(|t| t.path.clone());
        Ok((p, target))
    })
    .await?;
    let page = window.state::<AppState>().settings.lock().map(|s| crate::commands::settings::page_setup(s.get("pageSetup"))).unwrap_or_else(|_| crate::commands::settings::page_setup(None));
    tauri::async_runtime::spawn_blocking(move || -> CmdResult<Value> {
        let Prepared { format, doc, title, body, jobs, copies, images, outside, .. } = prepared;
        if format == Format::Docx {
            let path = target.ok_or(CmdError::from("no export target"))?;
            let rendered: HashMap<usize, docx::Picture> = results.iter().filter_map(|r| Some((r.get("id")?.as_u64()? as usize, picture_of(r)?))).collect();
            let assets = DocxAssets { jobs: &jobs, rendered, images: &images };
            let (_, w, h) = crate::commands::settings::PAPER.iter().find(|p| page["size"] == p.0).copied().unwrap_or(crate::commands::settings::PAPER[0]);
            let m: Vec<f64> = page["margins"].as_array().map(|a| a.iter().filter_map(Value::as_f64).collect()).unwrap_or_default();
            let margin = |i: usize| m.get(i).copied().unwrap_or(20.0);
            let alert = |k: &str| plain(&format!("alert.{k}"), &[]);
            let opts = docx::Options { title, alert_title: &alert, page: docx::Page { width: w, height: h, landscape: page["landscape"].as_bool().unwrap_or(false), margins: [margin(0), margin(1), margin(2), margin(3)] }, header: page["header"].as_bool().unwrap_or(false), footer: page["footer"].as_bool().unwrap_or(true) };
            let bytes = docx::docx(&doc, &assets, &opts);
            crate::files::save::write_atomically(&path, &bytes).map_err(|e| write_failed(&path, e))?;
            let placeholders = mdedit_core::export::assets::image_sources(&doc).iter().filter(|s| docx::Assets::image(&assets, s).is_none()).count();
            return Ok(json!({"status": "exported", "name": path.file_name().map(|n| n.to_string_lossy().to_string()), "placeholders": placeholders.saturating_sub(outside), "outside": outside}));
        }
        let body = body.ok_or(CmdError::internal("no body"))?;
        let html_results: HashMap<usize, String> = results.iter().filter_map(|r| Some((r.get("id")?.as_u64()? as usize, r.get("html")?.as_str()?.to_string()))).collect();
        let filled = html::fill(&body, &html_results);
        // Placeholders by distinct source, as `outside` counts them.
        let mut missing: Vec<&String> = body.placeholders.iter().collect();
        missing.sort();
        missing.dedup();
        let placeholders = missing.len().saturating_sub(outside);
        if format != Format::Html {
            return Ok(json!({"status": "ready", "body": filled, "title": title, "placeholders": placeholders, "outside": outside}));
        }
        let path = target.ok_or(CmdError::from("no export target"))?;
        let file = html::document(&title, html::front_matter(&doc, "lang").as_deref(), &export_css(body.has_math), &filled);
        for (from, to) in &copies {
            if let Some(dir) = to.parent() {
                std::fs::create_dir_all(dir).map_err(|e| CmdError::new("write-failed", json!({"path": dir.to_string_lossy(), "detail": e.to_string()})))?;
            }
            let bytes = std::fs::read(from).map_err(|e| CmdError::new("write-failed", json!({"path": from.to_string_lossy(), "detail": e.to_string()})))?;
            // An earlier export's copy with these bytes stays as it is.
            if std::fs::read(to).is_ok_and(|b| b == bytes) {
                continue;
            }
            crate::files::save::write_atomically(to, &bytes).map_err(|e| write_failed(to, e))?;
        }
        crate::files::save::write_atomically(&path, file.as_bytes()).map_err(|e| write_failed(&path, e))?;
        let folder = copies.first().and_then(|c| c.1.parent()).and_then(|d| d.file_name()).map(|n| n.to_string_lossy().to_string());
        Ok(json!({"status": "exported", "name": path.file_name().map(|n| n.to_string_lossy().to_string()), "copied": copies.len(), "folder": folder, "placeholders": placeholders, "outside": outside}))
    })
    .await
    .map_err(CmdError::internal)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_test_print_path_takes_only_printers_that_write_files() {
        assert!(e2e_printer_allowed("Microsoft Print to PDF") && e2e_printer_allowed("Microsoft XPS Document Writer"));
        for bad in ["", " ", "microsoft print to pdf", "Office Laser (USB001)", "Microsoft Print to PDF "] {
            assert!(!e2e_printer_allowed(bad), "{bad:?}");
        }
    }

    #[test]
    fn relative_urls_and_free_names() {
        let dir = Path::new("C:\\out");
        assert_eq!(relative_url(Path::new("C:\\out\\images\\a b.png"), dir).as_deref(), Some("images/a%20b.png"));
        assert_eq!(relative_url(Path::new("C:\\other\\a.png"), dir), None);
        let taken = vec![PathBuf::from("C:\\definitely-not-here-mdedit\\x_files\\a.png")];
        assert_eq!(free_in(Path::new("C:\\definitely-not-here-mdedit\\x_files"), "a.png", &taken, b"x"), PathBuf::from("C:\\definitely-not-here-mdedit\\x_files\\a-1.png"));
        // Review F6: an earlier copy with the same bytes is reused; one with other bytes is not touched.
        let dir = std::env::temp_dir().join(format!("mdedit-free-in-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("p.png"), b"same").unwrap();
        assert_eq!(free_in(&dir, "p.png", &[], b"same"), dir.join("p.png"));
        assert_eq!(free_in(&dir, "p.png", &[], b"other"), dir.join("p-1.png"));
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(suggested_name("notes.md", Format::Docx), "notes.docx");
        assert_eq!(protocol_url("images/a b.png"), "http://mdimg.localhost/local?src=images%2Fa%20b.png");
    }

    /// SP-1: an export carries local images only from the document's folder and below; `../`, other
    /// folders and absolute paths are left out (and counted), also when hidden or drawn 1 px wide.
    /// Before, `<details><img src="../secret.png" width="1"></details>` embedded the secret picture.
    #[test]
    fn exports_take_local_images_only_from_the_documents_folder() {
        let root = std::env::temp_dir().join(format!("mdedit-sp1-{}", std::process::id()));
        let a = root.join("a");
        std::fs::create_dir_all(a.join("images")).unwrap();
        let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        std::fs::write(root.join("secret.png"), &png).unwrap();
        std::fs::write(a.join("images").join("in.png"), &png).unwrap();
        std::fs::write(a.join("here.png"), &png).unwrap();
        let abs = root.join("secret.png").to_string_lossy().to_string();
        let md = format!("<details><img src=\"../secret.png\" width=\"1\"></details>\n\n![x](images/in.png) ![y](here.png) ![z](images/../../secret.png) ![w]({})\n", abs.replace('\\', "/"));
        let doc = mdedit_core::parse::parse_generation(0, std::sync::Arc::from(md.as_str())).doc;
        let srcs = mdedit_core::export::assets::image_sources(&doc);
        assert_eq!(srcs.len(), 5, "{srcs:?}");
        let load = |src: &str| {
            let path = crate::protocol::local_path(src, Some(&a)).ok()?;
            let bytes = std::fs::read(&path).ok()?;
            Some(Found { content_type: crate::images::sniff(&bytes)?, bytes: Arc::new(bytes), path: Some(path) })
        };
        for format in [Format::Html, Format::Pdf, Format::Docx] {
            let (found, outside) = export_images(srcs.clone(), format, Some(&a), load);
            let mut kept: Vec<&String> = found.keys().collect();
            kept.sort();
            assert_eq!(kept, vec!["here.png", "images/in.png"], "{format:?}");
            assert_eq!(outside, 3, "{format:?}");
            let target = (a.join("doc.html"), ImageMode::Embed);
            let rw = image_rewrite(Format::Html, Some(&target), &found, &mut Vec::new());
            assert_eq!(rw("../secret.png"), None, "the secret is a placeholder");
            assert!(rw("images/in.png").is_some_and(|u| u.starts_with("data:image/png;base64")));
        }
        // Print shows what the view shows.
        assert_eq!(export_images(srcs.clone(), Format::Print, Some(&a), load).1, 0);
        // An untitled document has no folder: no local image goes into an export.
        assert_eq!(export_images(vec![abs.clone()], Format::Html, None, |s| load(s)).0.len(), 0);
        let _ = std::fs::remove_dir_all(&root);
        assert_eq!(protocol_url("https://x.example/a.png"), "http://mdimg.localhost/remote?u=https%3A%2F%2Fx.example%2Fa.png");
    }

    /// SP-1 for BUG-020: a picture that raw HTML names by a drive path, in `src` or `srcset`, goes into
    /// an export only from the document's folder.
    #[test]
    fn a_drive_path_in_raw_html_is_exported_only_from_the_documents_folder() {
        let root = std::env::temp_dir().join(format!("mdedit-bug020-{}", std::process::id()));
        let a = root.join("a");
        std::fs::create_dir_all(&a).unwrap();
        let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        for p in [root.join("secret.png"), root.join("secret2.png"), a.join("in.png"), a.join("in2.png")] {
            std::fs::write(p, &png).unwrap();
        }
        let abs = |p: std::path::PathBuf| p.to_string_lossy().replace('\\', "/");
        let (secret, secret2, inside, inside2) = (abs(root.join("secret.png")), abs(root.join("secret2.png")), abs(a.join("in.png")), abs(a.join("in2.png")));
        let md = format!("<p><img src=\"{secret}\"><img src=\"{inside}\" srcset=\"{inside2} 1x, {secret2} 2x\"></p>\n");
        let doc = mdedit_core::parse::parse_generation(0, std::sync::Arc::from(md.as_str())).doc;
        let srcs = mdedit_core::export::assets::image_sources(&doc);
        assert_eq!(srcs.len(), 4, "{srcs:?}");
        let load = |src: &str| {
            let path = crate::protocol::local_path(src, Some(&a)).ok()?;
            let bytes = std::fs::read(&path).ok()?;
            Some(Found { content_type: crate::images::sniff(&bytes)?, bytes: Arc::new(bytes), path: Some(path) })
        };
        for format in [Format::Html, Format::Pdf, Format::Docx] {
            let (found, outside) = export_images(srcs.clone(), format, Some(&a), load);
            let mut kept: Vec<&String> = found.keys().collect();
            kept.sort();
            assert_eq!(kept, vec![&inside, &inside2], "{format:?}");
            assert_eq!(outside, 2, "{format:?}");
        }
        let _ = std::fs::remove_dir_all(&root);
    }
}
