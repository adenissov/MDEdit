// What the window does with files (ARCHITECTURE §7.6, §8): save and Save As with their questions,
// the close prompt (F-7), open / new / recent, encodings (F-3), external changes and reload (F-8),
// recovery checkpoints and the recovery dialog (F-11).

import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { SaveOptions, SaveResult } from "../ipc.ts";
import type { FileChanged, FileMeta, RecoveryOffer, Registration, SessionInfo, TauriCore } from "../ipc-tauri.ts";
import type { Bars } from "../shell/bars.ts";
import { ask } from "../shell/dialog.ts";
import { closeMenus, openMenu } from "../shell/menu.ts";
import type { MenuItem } from "../shell/menu.ts";
import { errorText, plain, t } from "../strings/index.ts";
import { strayBarText } from "./stray.ts";
import type { AppEditor } from "./editor.ts";

/** Encodings offered by "Save with encoding" and "Reopen with encoding" (§8.1), after the Unicode ones and ANSI. */
const CODE_PAGES = [
  "windows-1250", "windows-1251", "windows-1252", "windows-1253", "windows-1254", "windows-1255", "windows-1256", "windows-1257", "windows-1258",
  "iso-8859-2", "iso-8859-15", "koi8-r", "ibm866", "shift_jis", "euc-jp", "gbk", "big5", "euc-kr",
];

/** The status-bar name of an encoding (UI-3). */
export function encodingName(encoding: string, bom: boolean): string {
  if (encoding === "utf-8") return plain(bom ? "encoding.utf-8-bom" : "encoding.utf-8");
  if (encoding === "utf-16le" || encoding === "utf-16be") return plain(`encoding.${encoding}`);
  return encoding;
}

const CHECKPOINT_IDLE = 3000;
const CHECKPOINT_MAX = 20000;

/**
 * Recovery checkpoints (§8.5): 3 s after the last change, 20 s at the latest after the first unsaved
 * one, and when the window loses the focus. A document that is clean again drops its copy.
 */
class Checkpointer {
  private idle?: ReturnType<typeof setTimeout>;
  private max?: ReturnType<typeof setTimeout>;
  private pending = false;
  private hasCopy = false;
  /** The number of the last checkpoint sent; a save carries it, so Rust drops one still in
   *  flight (review F9). */
  seq = 0;
  /** `seq` at the last save: a checkpoint sent before it does not make a copy. */
  private savedAt = 0;

  constructor(private readonly ops: FileOps) {}

  changed(dirty: boolean): void {
    if (!dirty) {
      this.stop();
      if (this.hasCopy) void this.ops.core.discardCheckpoint().catch(() => undefined);
      this.hasCopy = false;
      return;
    }
    this.pending = true;
    clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.fire(), CHECKPOINT_IDLE);
    this.max ??= setTimeout(() => void this.fire(), CHECKPOINT_MAX);
  }

  /** The window lost the focus. */
  blur(): void {
    if (this.pending) void this.fire();
  }

  /** The session already has a copy (a restored document): a return to the file's content drops it. */
  adopt(): void {
    this.hasCopy = true;
  }

  /** After a save (Rust deleted the copy); `seq` is what the save carried. */
  saved(seq: number): void {
    this.stop();
    this.hasCopy = false;
    this.savedAt = Math.max(this.savedAt, seq);
  }

  private stop(): void {
    clearTimeout(this.idle);
    clearTimeout(this.max);
    this.idle = this.max = undefined;
    this.pending = false;
  }

  async fire(): Promise<void> {
    const editor = this.ops.editor;
    if (editor.busy) {
      // A toggle or save is under way: try again shortly.
      clearTimeout(this.idle);
      this.idle = setTimeout(() => void this.fire(), 500);
      return;
    }
    this.stop();
    const c = editor.controller;
    if (!c.dirty) return;
    const seq = ++this.seq;
    try {
      const r = await this.ops.core.checkpoint(c.snapshot(), c.active, seq);
      if (r.written && seq > this.savedAt) this.hasCopy = true;
    } catch (e) {
      console.error("recovery checkpoint failed", e);
    }
  }
}

export class FileOps {
  file: FileMeta;
  readonly checkpoints = new Checkpointer(this);

  constructor(
    readonly editor: AppEditor,
    readonly core: TauriCore,
    readonly bars: Bars,
    info: SessionInfo,
  ) {
    this.file = info.file;
    const c = editor.controller;
    c.onChange = () => {
      this.checkpoints.changed(c.dirty);
      // A change bar shown while the document was clean becomes the conflict warning once the
      // user types, and back (F-8; review F11).
      if (this.modifiedBarDirty !== null && this.modifiedBarDirty !== c.dirty) {
        if (this.bars.has("disk")) this.fileChanged({ kind: "modified" });
        else this.modifiedBarDirty = null;
      }
    };
    window.addEventListener("blur", () => this.checkpoints.blur());
    const me = getCurrentWebviewWindow();
    void me.listen("close-requested", () => void this.closeRequested());
    void me.listen<FileChanged>("file-changed", (e) => this.fileChanged(e.payload));
    void me.listen("reload-page", () => location.reload());
  }

  private get name(): string {
    return this.file.name;
  }

  setFile(file: FileMeta | undefined): void {
    if (file) this.file = file;
    // The raw view's language follows the file's name (V-10): Save As, a rename outside, a reload.
    if (file) this.editor.fileNamed(file.path);
    this.editor.showStatus();
  }

  // ---- saving (§8.1, §8.3) -----------------------------------------------------

  /** Ctrl+S. False when nothing was saved (cancelled or failed). */
  save(): Promise<boolean> {
    return this.saveWith({});
  }

  /** Ctrl+Shift+S, and Save for an untitled document; `encoding` is selected first in the dialog. */
  async saveAs(encoding?: string): Promise<boolean> {
    let choice;
    try {
      choice = await this.core.saveDialog(encoding);
    } catch (e) {
      this.bars.show("save", errorText(e), [], "warning");
      return false;
    }
    if (!choice) return false;
    return this.saveWith({ target: choice.target, saveAs: choice.changed ? choice.encoding : undefined });
  }

  /** "Save with encoding…" (status bar): saves to the same file in that encoding (VS Code). */
  async saveWithEncoding(encoding: string): Promise<boolean> {
    if (!this.file.path) return this.saveAs(encoding);
    return this.saveWith({ saveAs: encoding });
  }

  /** The save and its questions: unmappable characters, lossy decoding, a file changed outside. */
  private async saveWith(options: SaveOptions): Promise<boolean> {
    for (;;) {
      let r: SaveResult & { file?: FileMeta };
      try {
        options = { ...options, checkpointSeq: this.checkpoints.seq };
        r = await this.editor.exclusive(() => this.editor.controller.save(options));
      } catch (e) {
        this.bars.show("save", t("error.save", { detail: errorText(e) }), [], "warning");
        return false;
      }
      switch (r.status) {
        case "saved":
          this.bars.hide("save");
          this.bars.hide("disk");
          this.checkpoints.saved(options.checkpointSeq ?? 0);
          this.setFile(r.file);
          // The file is plain UTF-8 now (Convert, a Save As, or a save that had to write the whole text,
          // contract v1.5): the stray-bytes bar has nothing left to say.
          if (r.file && !r.file.stray) this.bars.hide("stray");
          // BUG-006: a bar still open follows the bytes just written (an edit can rewrite a line
          // that held stray bytes as UTF-8, and the count and lines change): its text changes in
          // place (review of M12: it keeps its place and the focus, and is not announced again). A
          // bar the user closed (Keep as is, ×) stays closed.
          else if (r.file && this.bars.has("stray")) this.bars.setText("stray", strayBarText(r.file));
          if (r.warnings.length > 0) this.bars.show("fidelity", t("bar.savedFidelity", { count: r.warnings.length }));
          // Save As to another folder (review CF3): images show as they resolve from there.
          if (r.folderChanged) this.editor.redrawLocalImages();
          if (r.imagesLeftBehind) this.bars.show("images", t("bar.imagesLeftBehind", { count: r.imagesLeftBehind }), [], "warning");
          else if (r.folderChanged) this.bars.hide("images");
          return true;
        case "needs-path":
          return this.saveAs();
        case "needs-encoding-choice": {
          const enc = encodingName(options.saveAs ?? this.file.encoding, false);
          const a = await ask({
            title: plain("prompt.unmappable.title"),
            text: t("prompt.unmappable.text", { name: this.name, encoding: enc, chars: r.chars.join(" ") }),
            buttons: [{ id: "utf8", key: "button.saveUtf8", primary: true }, { id: "cancel", key: "button.cancel" }],
            cancel: "cancel",
          });
          if (a !== "utf8") return false;
          options = { ...options, utf8: true };
          continue;
        }
        case "needs-lossy-confirm": {
          const a = await ask({
            title: plain("prompt.lossy.title"),
            text: t("prompt.lossy.text", { name: this.name, encoding: encodingName(this.file.encoding, this.file.bom) }),
            buttons: [{ id: "saveAs", key: "button.saveAs", primary: true }, { id: "overwrite", key: "button.overwrite" }, { id: "cancel", key: "button.cancel" }],
            cancel: "cancel",
          });
          if (a === "saveAs") return this.saveAs();
          if (a !== "overwrite") return false;
          options = { ...options, overwrite: true };
          continue;
        }
        case "conflict": {
          const a = await ask({
            title: plain("prompt.conflict.title"),
            text: t("prompt.conflict.text", { name: this.name }),
            buttons: [{ id: "overwrite", key: "button.overwrite" }, { id: "saveAs", key: "button.saveAs" }, { id: "cancel", key: "button.cancel", primary: true }],
            cancel: "cancel",
          });
          if (a === "saveAs") return this.saveAs();
          if (a !== "overwrite") return false;
          options = { ...options, force: true };
          continue;
        }
        case "error":
          if (r.code === "read-only") this.bars.show("save", t("bar.readOnly", { name: this.name }), [{ key: "button.saveAs", run: () => void this.saveAs() }], "warning");
          else {
            // A failed in-place write keeps the complete new content next to the file (review F7).
            const kept = r.params?.kept;
            this.bars.show("save", errorText(r) + (kept ? " " + t("error.kept", { kept }) : ""), [], "warning");
          }
          return false;
      }
    }
  }

  // ---- closing (§7.6, F-7) -----------------------------------------------------

  /** The user closed the window: Save / Don't Save / Cancel for unsaved changes (Notepad, VS Code). */
  async closeRequested(): Promise<void> {
    void this.core.closeAck().catch(() => undefined);
    closeMenus();
    await this.editor.idle();
    if (!this.editor.controller.dirty) {
      await this.core.close();
      return;
    }
    const a = await ask({
      title: plain("prompt.save.title"),
      text: t("prompt.save.text", { name: this.name }),
      buttons: [{ id: "save", key: "button.save", primary: true }, { id: "dontSave", key: "button.dontSave" }, { id: "cancel", key: "button.cancel" }],
      cancel: "cancel",
    });
    if (a === "save" && (await this.save())) await this.core.close();
    else if (a === "dontSave") await this.core.close();
  }

  // ---- open, new, recent (§12.3, §8.6) -----------------------------------------

  async open(path?: string): Promise<void> {
    try {
      const r = await this.core.open(path);
      if (r.target === "this") location.reload();
      else if (r.target === "missing") this.bars.show("open", t("error.open-failed", { path: r.path, detail: "" }).replace(/:\s*$/, ""), [], "warning");
    } catch (e) {
      this.bars.show("open", errorText(e), [], "warning");
    }
  }

  async recentItems(): Promise<MenuItem[]> {
    const { items } = await this.core.recent().catch(() => ({ items: [] }));
    if (items.length === 0) return [{ key: "menu.file.recent.none", disabled: true, run: () => undefined }];
    const list: MenuItem[] = items.map((it, i) => ({ key: "", text: `${i < 9 ? `${i + 1} ` : ""}${it.path}`, run: () => this.open(it.path) }));
    return [...list, { separator: true }, { key: "menu.file.recent.clear", run: () => this.core.clearRecent() }];
  }

  // ---- encodings (§8.1) ----------------------------------------------------------

  encodingItems(run: (label: string) => void, ansi?: string): MenuItem[] {
    const unicode = ["utf-8", "utf-8-bom", "utf-16le", "utf-16be"].map((k) => ({ key: `encoding.${k}`, run: () => run(k) }));
    const pages = CODE_PAGES.map((k) => ({ key: "", text: k === ansi ? plain("encoding.ansi", { name: k }) : k, run: () => run(k) }));
    return [...unicode, { separator: true }, ...pages];
  }

  /** The status bar's encoding field (§11.2): Save with encoding… / Reopen with encoding…. */
  encodingMenu(anchor: HTMLElement): void {
    openMenu(
      anchor,
      [
        { key: "menu.file.saveWithEncoding", submenu: () => this.encodingItems((e) => void this.saveWithEncoding(e)) },
        { key: "menu.file.reopenWithEncoding", disabled: !this.file.path || !this.file.onDisk, submenu: () => this.encodingItems((e) => void this.reopenWithEncoding(e)) },
      ],
      { up: true },
    );
  }

  /**
   * A file that is UTF-8 with a few bytes in another encoding (F-3, contract B9a): the bar names how
   * many and on which lines, and offers Convert to UTF-8 (the next save writes the whole file as
   * UTF-8; the document counts as changed) or Keep as is (only closes the bar: saves keep those bytes
   * on unchanged lines).
   */
  offerStrayConversion(file: FileMeta): void {
    if (!file.stray) {
      this.bars.hide("stray");
      return;
    }
    this.bars.show("stray", strayBarText(file), [
      { key: "button.convertUtf8", run: () => void this.convertToUtf8() },
      { key: "button.keepAsIs", run: () => undefined },
    ]);
  }

  private async convertToUtf8(): Promise<void> {
    try {
      await this.editor.controller.convertToUtf8();
    } catch (e) {
      this.bars.show("stray", errorText(e), [], "warning");
    }
  }

  /** "Reopen with encoding…": a fresh document read with `encoding`, in the current view; asks first if there are unsaved changes. */
  async reopenWithEncoding(encoding: string): Promise<void> {
    if (this.editor.controller.dirty) {
      const a = await ask({
        title: plain("prompt.reopenDirty.title"),
        text: t("prompt.reopenDirty.text", { name: this.name }),
        buttons: [{ id: "reopen", key: "button.reopen" }, { id: "cancel", key: "button.cancel", primary: true }],
        cancel: "cancel",
      });
      if (a !== "reopen") return;
    }
    try {
      // The current view is kept (contract v1.6 B19): a .txt switched to formatted stays formatted.
      await this.core.reopen(encoding, this.editor.controller.active === "cm" ? "raw" : "formatted");
      location.reload();
    } catch (e) {
      this.bars.show("open", errorText(e), [], "warning");
    }
  }

  // ---- external changes (§8.4, F-8) ----------------------------------------------

  /** The dirty flag the "changed on disk" bar was shown for; `null` when it is not shown. */
  private modifiedBarDirty: boolean | null = null;

  fileChanged(e: FileChanged): void {
    this.modifiedBarDirty = e.kind === "modified" ? this.editor.controller.dirty : null;
    const name = this.name;
    if (e.kind === "unchanged") {
      this.bars.hide("disk");
      return;
    }
    if (e.kind === "modified") {
      if (!this.editor.controller.dirty) {
        this.bars.show("disk", t("bar.disk.modified", { name }), [{ key: "button.reload", run: () => this.reload() }]);
      } else {
        this.bars.show(
          "disk",
          t("bar.disk.conflict", { name }),
          [
            { key: "button.reloadDiscard", run: () => this.reload() },
            { key: "button.keepMine", run: () => undefined },
            { key: "button.saveAs", run: () => void this.saveAs() },
          ],
          "warning",
        );
      }
      return;
    }
    // Deleted or renamed: the document stays open and counts as unsaved.
    this.editor.controller.markDirty();
    if (e.kind === "renamed" && e.newPath) {
      const to = e.newPath;
      this.bars.show(
        "disk",
        t("bar.disk.renamed", { name, newName: e.newName ?? to }),
        [{ key: "button.followName", run: () => this.follow() }, { key: "button.save", run: () => void this.save() }, { key: "button.saveAs", run: () => void this.saveAs() }],
        "warning",
      );
    } else {
      this.bars.show("disk", t("bar.disk.deleted", { name }), [{ key: "button.save", run: () => void this.save() }, { key: "button.saveAs", run: () => void this.saveAs() }], "warning");
    }
  }

  /** Reload: the file's content as one undoable change; Ctrl+Z brings the replaced text back (§8.4). */
  async reload(): Promise<void> {
    try {
      await this.editor.exclusive(async () => {
        const r = await this.core.reload();
        await this.editor.controller.applyIncoming(r.text, r.dominant, r.exceptions, { clean: true });
        this.setFile(r.file);
        // The new text's first line and size choose the language and its plain-text rule again (review of M14, M1, L3).
        await this.editor.refreshLanguage(true);
        this.offerStrayConversion(r.file);
      });
      this.bars.hide("disk");
    } catch (e) {
      this.bars.show("disk", errorText(e), [], "warning");
    }
  }

  private async follow(): Promise<void> {
    try {
      const r = await this.core.follow();
      this.setFile(r.file);
      // Changed there since MDEdit read it: the document stays unsaved and the change bar shows
      // (the next save asks before overwriting; review F3). Otherwise it is as clean as before.
      if (r.changed) this.fileChanged({ kind: "modified" });
      else this.editor.controller.unmarkDirty();
    } catch (e) {
      this.bars.show("disk", errorText(e), [], "warning");
    }
  }

  // ---- recovery (§8.5, F-11) --------------------------------------------------------

  /** Applies a recovered text as an unsaved edit (start after a crash, or a reloaded page). */
  async applyRestored(info: SessionInfo): Promise<void> {
    if (!info.restore) return;
    const r = await this.core.restored();
    if (!r) return;
    await this.editor.exclusive(() => this.editor.controller.applyIncoming(r.text, r.dominant, r.exceptions, { clean: false }));
    // The recovered text chooses the language and its plain-text rule again (review of M14, M1, L3).
    await this.editor.refreshLanguage(true);
    this.bars.show("restored", info.restoredConflict && this.file.path ? t("bar.restoredConflict", { name: this.name }) : t("bar.restored"), [], info.restoredConflict ? "warning" : "info");
    // The session holds that copy; it is written again as this session's checkpoint.
    this.checkpoints.adopt();
    this.checkpoints.changed(this.editor.controller.dirty);
  }

  /** The recovery dialog of the first window (§8.5): Restore / Discard per document; Later keeps the rest. */
  /** The file types are registered for another copy of MDEdit (W-2): a bar offers Repair, which
   *  writes this executable's path and keeps the user's default-app choice. */
  offerRepair(r: Registration): void {
    this.bars.show("registration", t(r.reason === "incomplete" ? "bar.registration.incomplete" : "bar.registration.stale", { path: r.registeredExe ?? "" }), [
      {
        key: "button.repair",
        run: async () => {
          try {
            const after = await this.core.register(true);
            this.bars.show("registration", plain(after.status === "ok" ? "bar.registration.repaired" : "bar.registration.notRepaired"), [], after.status === "ok" ? "info" : "warning");
          } catch (e) {
            this.bars.show("registration", errorText(e), [], "warning");
          }
        },
      },
    ], "warning");
  }

  async recoveryDialog(offers: RecoveryOffer[]): Promise<void> {
    if (offers.length === 0) return;
    const decided = new Map<string, "restore" | "discard">();
    const body = document.createElement("div");
    body.className = "recovery-list";
    for (const o of offers) {
      const row = document.createElement("div");
      row.className = "recovery-row";
      const what = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = o.path ? o.path.split(/[\\/]/).pop()! : plain("prompt.recovery.untitled");
      const where = document.createElement("div");
      where.className = "muted";
      const time = o.updatedAt ? new Date(o.updatedAt).toLocaleString() : "";
      where.textContent = [o.path ? o.path.replace(/[\\/][^\\/]*$/, "") : "", t(o.kind === "interrupted" ? "prompt.recovery.interrupted" : "prompt.recovery.saved", { time })].filter(Boolean).join(" · ");
      what.append(name, where);
      const state = document.createElement("span");
      state.className = "muted";
      const restore = document.createElement("button");
      restore.textContent = plain("button.restore");
      const discard = document.createElement("button");
      discard.textContent = plain("button.discard");
      const set = (v: "restore" | "discard") => {
        decided.set(o.id, v);
        state.textContent = plain(v === "restore" ? "prompt.recovery.willRestore" : "prompt.recovery.willDiscard");
        restore.disabled = discard.disabled = true;
      };
      restore.onclick = () => set("restore");
      discard.onclick = () => set("discard");
      row.dataset.id = o.id;
      row.append(what, state, restore, discard);
      body.append(row);
    }
    const a = await ask({
      title: plain("prompt.recovery.title"),
      text: plain("prompt.recovery.text"),
      body,
      buttons: [{ id: "all", key: "button.restoreAll", primary: true }, { id: "ok", key: "button.ok" }, { id: "later", key: "button.later" }],
      cancel: "later",
    });
    if (a === "all") for (const o of offers) if (!decided.has(o.id)) decided.set(o.id, "restore");
    if (a === "later" && decided.size === 0) return;
    const restore = offers.filter((o) => decided.get(o.id) === "restore").map((o) => o.id);
    const discard = offers.filter((o) => decided.get(o.id) === "discard").map((o) => o.id);
    try {
      const r = await this.core.resolveRecovery(restore, discard);
      if (r.kept.length > 0) this.bars.show("recovery", t("bar.recoveryKept", { names: r.kept.join(", ") }), [], "warning");
      if (r.reload) location.reload();
    } catch (e) {
      this.bars.show("recovery", errorText(e), [], "warning");
    }
  }
}
