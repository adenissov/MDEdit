// The core over Tauri commands (ARCHITECTURE §7.3): the application's implementation of `Core`, plus
// the window's file, recovery and shell commands. Large replies are raw JSON bytes
// (`tauri::ipc::Response`). A failed command rejects with `{code, params}` (review F9).

import { invoke } from "@tauri-apps/api/core";
import type { Eol, EolExceptions } from "./cm/eol.ts";
import type { Core, DocProbe, Opened, SaveOptions, SaveResult, Snapshot, TextProbe, ToDoc, ToText } from "./ipc.ts";
import type { Delta } from "./pm/delta.ts";
import type { UiSettings } from "./shell/registry.ts";

export type FileMeta = {
  path: string | null;
  name: string;
  encoding: string;
  bom: boolean;
  eol: Eol;
  mixedEol: boolean;
  readOnly: boolean;
  lossy: boolean;
  /** UTF-8 with stray bytes (contract B9a): how many, the first lines that hold them, their code page. */
  stray?: number;
  strayLines?: number[];
  strayEncoding?: string | null;
  /** The file exists (a path given on the command line that does not exist yet has none). */
  onDisk: boolean;
};

/** `kind: "interrupted"`: the temporary file of a save that did not finish (review F7). */
export type RecoveryOffer = { id: string; path: string | null; updatedAt: number | null; chars?: number; kind?: "interrupted" };

export type SessionInfo = {
  file: FileMeta;
  mode: "formatted" | "raw";
  rawReason: "large" | "cli" | "extension" | null;
  error: { code: string; params?: Record<string, unknown> } | null;
  /** The page applies a recovered text as an unsaved edit (`doc_restore`). */
  restore: boolean;
  restoredConflict: boolean;
  /** The file was deleted or renamed outside before this page started (review DI-5). */
  fileGone?: FileChanged | null;
  recoveryOffers: RecoveryOffer[];
  /** The settings the page knows (§11.5). */
  settings: UiSettings;
  /** The settings file could not be read: kept aside (`kept`) or left alone and not written (`unwritable`). */
  settingsNotice?: { kind: "kept" | "unwritable"; path: string } | null;
  /** A portable settings file beside the program was not used: it came from the web or belongs to another account (review R2-2). */
  portableNotice?: { path: string; reason: "downloaded" | "foreign" } | null;
  version?: string;
  /** The commit the build was made from (UI-9): a short ID, with "+" for uncommitted changes, or "unknown". */
  commit?: string;
  webview?: string;
  /** The file types are registered for another executable (W-2): the first window offers Repair. */
  registration?: Registration | null;
};

/** The file types' registration (W-1, W-2): `stale` names the executable it points to. */
export type Registration = { status: "none" | "ok" | "stale"; reason?: "moved" | "incomplete" | null; registeredExe: string | null; exe: string; settingsOpened?: boolean; repaired?: boolean };

/** Text with its line endings, as the raw view holds it. */
export type IncomingText = { text: string; dominant: Eol; exceptions: EolExceptions };

/** The file chosen in Save As stays in Rust; `target` names it (review F5). */
export type SaveChoice = { target: string; name: string | null; encoding: string; changed: boolean };

export type FileChanged = { kind: "modified" | "deleted" | "renamed" | "unchanged"; newPath?: string; newName?: string };

const decoder = new TextDecoder();

async function raw<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const reply = await invoke<ArrayBuffer | string | object>(cmd, args);
  if (reply instanceof ArrayBuffer) return JSON.parse(decoder.decode(reply)) as T;
  return (typeof reply === "string" ? JSON.parse(reply) : reply) as T;
}

export class TauriCore implements Core {
  sessionInit(): Promise<SessionInfo> {
    return invoke<SessionInfo>("session_init");
  }

  payload(): Promise<Opened> {
    return raw<Opened>("doc_payload");
  }

  restored(): Promise<IncomingText | null> {
    return invoke<IncomingText | null>("doc_restore");
  }

  toText(delta: Delta, probes: DocProbe[] = []): Promise<ToText> {
    return raw<ToText>("doc_to_text", { request: { delta, probes } });
  }

  toDoc(text: string, exceptions: EolExceptions, dominant: Eol, probes: TextProbe[] = []): Promise<ToDoc> {
    return raw<ToDoc>("text_to_doc", { request: { text, exceptions, dominant, probes } });
  }

  async mapUnchanged(probes: TextProbe[]): Promise<DocProbe[]> {
    return (await raw<{ probes: DocProbe[] }>("text_to_doc", { request: { unchanged: true, probes } })).probes;
  }

  save(snapshot: Snapshot, options: SaveOptions = {}): Promise<SaveResult & { file?: FileMeta }> {
    const { saveAs, utf8, overwrite, target, force, checkpointSeq } = options;
    return invoke("doc_save", { request: { snapshot, encoding: saveAs, utf8, overwrite, target, force, checkpointSeq } });
  }

  /** The Save As dialog (with its encoding box); `null` when cancelled. */
  saveDialog(encoding?: string): Promise<SaveChoice | null> {
    return invoke("doc_save_dialog", { request: { encoding } });
  }

  /** A file of the recent list (`recent`), or the Open dialog. */
  open(recent?: string): Promise<{ target: "this" | "new" | "focused-existing" | "cancelled" | "missing"; path?: string }> {
    return invoke("doc_open", { request: { recent } });
  }

  newWindow(): Promise<void> {
    return invoke("doc_new");
  }

  reload(): Promise<IncomingText & { file: FileMeta }> {
    return invoke("doc_reload");
  }

  /** "Convert to UTF-8" (B9a): the next save writes the whole text as UTF-8. */
  convertToUtf8(): Promise<boolean> {
    return invoke<boolean>("doc_convert_utf8");
  }

  /** Reopen with Encoding (§8.1), in `view`, the view the document is in now (contract v1.6 B19). */
  reopen(encoding: string, view: "raw" | "formatted"): Promise<void> {
    return invoke("doc_reopen", { request: { encoding, view } });
  }

  /** Binds the document to the name the watcher reported; `changed`: the bytes there are not the ones MDEdit knows. */
  follow(): Promise<{ file: FileMeta; changed: boolean }> {
    return invoke("doc_follow");
  }

  /** `seq` numbers the page's checkpoints; one sent before a save is dropped (review F9). */
  checkpoint(snapshot: Snapshot, view: "pm" | "cm", seq: number): Promise<{ written: boolean }> {
    return invoke("recovery_checkpoint", { request: { snapshot, view, seq } });
  }

  discardCheckpoint(): Promise<void> {
    return invoke("recovery_discard");
  }

  /** `kept`: names already open with changes; their copies stay for the next start. */
  resolveRecovery(restore: string[], discard: string[]): Promise<{ reload: boolean; kept: string[] }> {
    return invoke("recovery_resolve", { request: { restore, discard } });
  }

  closeAck(): Promise<void> {
    return invoke("close_ack");
  }

  close(): Promise<void> {
    return invoke("session_close");
  }

  exit(): Promise<void> {
    return invoke("app_exit");
  }

  recent(): Promise<{ items: { path: string; name: string | null }[] }> {
    return invoke("recent_list");
  }

  clearRecent(): Promise<void> {
    return invoke("recent_clear");
  }

  /** Numbers the flips, so Rust can drop one that overtakes a newer one (review F8). */
  private dirtySeq = 0;
  private viewSeq = 0;

  setDirty(dirty: boolean): void {
    void invoke("session_set_dirty", { dirty, seq: ++this.dirtySeq });
  }

  setView(view: "raw" | "formatted"): void {
    void invoke("session_set_view", { view, seq: ++this.viewSeq });
  }

  /** Changes settings; theme and zoom apply to every window (§11.5, §11.6). */
  settingsSet(patch: Record<string, unknown>): Promise<{ settings: UiSettings }> {
    return invoke("settings_set", { patch });
  }

  /** The clipboard's text and HTML, and whether it holds a bitmap, for Edit > Paste from a menu (§6.7). */
  clipboardRead(): Promise<{ text: string | null; html: string | null; hasImage?: boolean }> {
    return invoke("clipboard_read");
  }

  /** Copy and cut (§6.7): Rust writes the copied blocks as Markdown and puts it on the clipboard with the HTML. */
  clipboardWrite(html: string, delta: Delta): Promise<{ text: string }> {
    return invoke("clipboard_write", { html, delta });
  }

  /** `defs`: the sources of the document's reference definitions (review DC4). */
  async parseFragment(text: string, defs?: string): Promise<object[]> {
    return ((await invoke("parse_fragment", { text, defs: defs ?? null })) as { nodes: object[] }).nodes;
  }

  /** Insert > Image > Browse: a token for the chosen file (the page never names a file). */
  imagePick(): Promise<{ token: string; name: string } | null> {
    return invoke("image_pick");
  }

  /** A chosen or dropped image, linked where it is or copied into the images folder: the source to write. */
  imageImport(token: string, mode: "link" | "copy"): Promise<{ src: string }> {
    return invoke("image_import", { request: { token, mode } });
  }

  /** A pasted image's bytes, saved into the images folder (IMG-2). */
  imageSavePasted(bytes: Uint8Array): Promise<{ src: string }> {
    return invoke("image_save_pasted", bytes);
  }

  /** A picture Word pasted as a file of its temporary folder: copied into the images folder (review F8). */
  imageImportPasted(url: string): Promise<{ src: string }> {
    return invoke("image_import_pasted", { url });
  }

  /** Edit > Paste of a bitmap on the clipboard (IMG-2); null when there is none. */
  imagePasteClipboard(): Promise<{ src: string } | null> {
    return invoke("image_paste_clipboard");
  }

  /** "Load remote images" for this document (IMG-6). */
  imagesAllowRemote(): Promise<void> {
    return invoke("images_allow_remote");
  }

  /** Ctrl+click on a relative link to a Markdown or text file (§9.3). */
  linkOpenFile(href: string): Promise<void> {
    return invoke("link_open_file", { href });
  }

  /** A link's Open: http, https and mailto only (§9.3). */
  openExternal(url: string): Promise<void> {
    return invoke("open_external", { url });
  }

  /** The page's items for the native context menu about to open (§11.3). */
  contextMenuSpec(items: unknown[]): Promise<void> {
    return invoke("context_menu_spec", { items });
  }

  // ---- Windows integration (§12) -------------------------------------------------------

  registrationStatus(): Promise<Registration> {
    return invoke("registration_status");
  }

  /** "Register MDEdit for .md / .txt" (then Windows' Default Apps page opens), or the repair (W-2). */
  register(repair = false): Promise<Registration> {
    return invoke("registration_register", { repair });
  }

  unregister(): Promise<Registration> {
    return invoke("registration_unregister");
  }

  openDefaultApps(): Promise<void> {
    return invoke("default_apps_open");
  }

  /** `listening`: the page answers close requests; `offersTaken`: it shows its recovery offers (review CF7). */
  windowReady(listening = true, offersTaken = listening): Promise<void> {
    return invoke("window_ready", { listening, offersTaken });
  }

  // ---- export and print (§10) ---------------------------------------------------------

  /** The Save dialog of an export; the file stays in Rust, `target` names it. */
  exportDialog(format: "html" | "pdf" | "docx"): Promise<{ target: string; name: string | null } | null> {
    return invoke("export_dialog", { request: { format } });
  }

  /** The document as a save would write it now, ready to export: the fragments the page renders. */
  exportPrepare(snapshot: Snapshot, format: string, target?: string): Promise<{ id: string; jobs: import("./render/jobs.ts").Job[]; raster: boolean; title: string }> {
    return invoke("export_prepare", { request: { snapshot, format, target } });
  }

  /** HTML and DOCX are written; PDF and print get the overlay's body. */
  exportFinish(id: string, results: import("./render/jobs.ts").JobResult[]): Promise<unknown> {
    return invoke("export_finish", { request: { id, results } });
  }

  /** Prints the page with its overlay: to the PDF file chosen (`target`), or through the print dialog. */
  printRun(mode: "pdf" | "dialog", target?: string, browserHeaderFooter = false): Promise<{ status: "printed" | "shown" }> {
    return invoke("print_run", { request: { mode, target, browserHeaderFooter } });
  }
}
