// The window's shell (ARCHITECTURE §11): menu bar, toolbar, find bar, status bar, context menus,
// settings, theme and zoom around the two views. It implements what the registry's commands need
// (`ShellApi`) on top of the editor (`AppEditor`), the file operations (`FileOps`) and Rust.
//
// Keys: one handler in the capture phase of the window, before the editors (§6.6): the menu bar's
// Alt / F10 / Alt+letter, the registry's shortcuts, F3, F6, and the browser keys that must do
// nothing (F5, Ctrl+R; §9.4). The editors' own keys (typing, Ctrl+C / X / V / A, Tab) pass through.

import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { NodeSelection, TextSelection } from "prosemirror-state";
import type { Command as PMCommand } from "prosemirror-state";
import type { Eol } from "../cm/eol.ts";
import { rawFrontMatter, rawInsertLines, rawLink, rawWrap } from "../cm/format.ts";
import { findReplace as rawFindReplace, rawMatches } from "../cm/raw.ts";
import type { RawCommand } from "../cm/raw.ts";
import * as cmd from "../commands.ts";
import type { AppEditor } from "../app/editor.ts";
import { encodingName } from "../app/files.ts";
import { hasRemoteImages } from "../app/images.ts";
import { openSourceEditor, redrawDiagrams } from "../pm/nodeviews/index.ts";
import { pasteHTML, pasteMarkdown, pastePlainNext } from "../pm/paste/index.ts";
import type { ClipHost } from "../pm/paste/index.ts";
import { DIAGRAM_TEMPLATE } from "../render/mermaid.ts";
import type { FileOps } from "../app/files.ts";
import type { SessionInfo, TauriCore } from "../ipc-tauri.ts";
import { showMatches } from "../pm/find.ts";
import { schema } from "../pm/schema.ts";
import { linkKind } from "./links.ts";
import { errorText, isCoreError, label, plain, t } from "../strings/index.ts";
import { ask, dialogOpen } from "./dialog.ts";
import { codeBlockDialog, dropDialog, imageDialog, tableDialog } from "./insertdialogs.ts";
import { aboutDialog, linkDialog, pageSetupDialog, settingsDialog, shortcutsDialog, ZOOM_STEPS } from "./dialogs.ts";
import { Exporter } from "../app/export.ts";
import { FindBar } from "./findbar.ts";
import type { FindTarget, Query, Range } from "./findbar.ts";
import { iconSvg } from "./icons.ts";
import { closeMenus, menuOpen, openMenu, setChromeZoom } from "./menu.ts";
import type { MenuItem } from "./menu.ts";
import { MenuBar } from "./menubar.ts";
import { MENUS } from "./menus.ts";
import type { Menu, MenuEntry } from "./menus.ts";
import { COMMANDS, command, commandForKey, isActive, isEnabled, linkAt, shortcutText } from "./registry.ts";
import type { SettingsPatch, ShellApi, Target, UiSettings } from "./registry.ts";
import { countWords, StatusBar } from "./statusbar.ts";
import { Toolbar } from "./toolbar.ts";

/** An end-to-end build (`node e2e/build.mjs` sets VITE_MDEDIT_E2E): the page keeps its test hooks. */
const E2E = import.meta.env.VITE_MDEDIT_E2E === "1";

export type ShellParts = { menubar: HTMLElement; toolbar: HTMLElement; findbar: HTMLElement; status: HTMLElement; views: HTMLElement };

/** A context-menu item as Rust's bridge takes it (§11.3). */
type SpecItem = { id: string; label: string; kind?: "command" | "check" | "radio" | "separator" | "submenu"; enabled?: boolean; checked?: boolean; children?: SpecItem[] };

const nodes = schema.nodes;

/** The templates Insert > Math and Front Matter start from (selected, so typing replaces them). */
const MATH_TEMPLATE = "E = mc^2";
const INLINE_TEMPLATE = "x^2";
const FRONT_MATTER_TEMPLATE = "title: ";

/** Commands that still run while the focus is in a text field of the shell (the find bar). */
const IN_FIELD = /^(file\.|view\.(toggle|zoom)|edit\.(find|replace)$|help\.)/;

export class Shell implements ShellApi {
  settings: UiSettings;
  target: Target = {};
  readonly menubar: MenuBar;
  readonly toolbar: Toolbar;
  readonly status: StatusBar;
  readonly findbar: FindBar;
  /** Export and print (§10). */
  readonly exporter: Exporter;
  /** The commands run, in order: end-to-end builds only (review F12). */
  readonly ran: string[] = [];
  private refreshQueued = false;
  private wordsTimer?: ReturnType<typeof setTimeout>;
  private wordsDoc: unknown = null;
  private wordsText = "";
  private lastDoc: unknown = null;
  private wheel = 0;
  private wheelAt = 0;

  constructor(
    readonly editor: AppEditor,
    readonly fileOps: FileOps,
    readonly core: TauriCore,
    readonly info: SessionInfo,
    private readonly parts: ShellParts,
  ) {
    this.settings = info.settings;
    this.exporter = new Exporter(editor, core, editor.bars, () => this.settings.pageSetup);
    this.menubar = new MenuBar(parts.menubar, MENUS, (m) => this.itemsFor(m));
    this.toolbar = new Toolbar(parts.toolbar, this, (id) => void this.run(id), () => this.editor.focusActive(true));
    this.status = new StatusBar(parts.status);
    this.findbar = new FindBar(parts.findbar, () => this.findTarget(), () => this.refresh());
    const s = this.status.parts;
    s.mode.onclick = () => void this.run("view.toggle");
    s.zoom.onclick = () => void this.run("view.zoomReset");
    s.encoding.onclick = () => fileOps.encodingMenu(s.encoding);
    s.eol.onclick = () => this.eolMenu(s.eol);
    for (const el of [s.mode, s.zoom, s.encoding, s.eol]) el.onmousedown = (e) => e.preventDefault();
    editor.onUpdate = () => this.refresh();
    // The Save button follows the dirty flag (CR-003), also when a save clears it.
    editor.controller.onDirty = () => this.refresh();
    editor.onStatus = () => this.showStatus();
    window.addEventListener("keydown", (e) => this.onKey(e), true);
    window.addEventListener("keyup", (e) => this.onKey(e), true);
    window.addEventListener("wheel", (e) => this.onWheel(e), { capture: true, passive: false });
    document.addEventListener("contextmenu", (e) => this.onContextMenu(e), true);
    const me = getCurrentWebviewWindow();
    // A chosen item of the native context menu: it acts on what was under the pointer.
    void me.listen<{ id: string }>("command", (e) => void this.run(e.payload.id, true));
    void me.listen<{ settings: UiSettings }>("settings-changed", (e) => this.applySettings(e.payload.settings));
    // Image files dropped on the window (§9.2).
    void me.listen<{ items: { token: string; name: string }[]; x: number; y: number }>("files-dropped", (e) => void this.dropped(e.payload));
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => this.applyTheme());
    this.applySettings(this.settings);
  }

  // ---- ShellApi ---------------------------------------------------------------------

  get view(): "pm" | "cm" {
    return this.editor.controller.active;
  }

  get pm() {
    return this.editor.controller.active === "pm" ? this.editor.controller.pm : undefined;
  }

  get dirty(): boolean {
    return this.editor.controller.dirty;
  }

  get hasFile(): boolean {
    return !!this.fileOps.file.path;
  }

  runPm(c: PMCommand): boolean {
    const done = this.editor.controller.run(c);
    this.editor.afterCommand();
    return done;
  }

  runCm(c: RawCommand): boolean {
    const done = this.editor.controller.runRaw(c);
    this.editor.afterCommand();
    return done;
  }

  undo(): void {
    this.editor.controller.undo();
    this.editor.afterCommand();
  }

  redo(): void {
    this.editor.controller.redo();
    this.editor.afterCommand();
  }

  /** Edit > Cut / Copy from a menu: the editor's own clipboard handling, on its selection. */
  clipboard(action: "cut" | "copy"): void {
    this.editor.focusActive();
    document.execCommand(action);
  }

  /** Edit > Paste / Paste as Plain Text from a menu (§6.7): the clipboard from Rust, through the
   *  editor's own paste handling. */
  async paste(plainText: boolean): Promise<void> {
    let clip: { text: string | null; html: string | null; hasImage?: boolean };
    try {
      clip = await this.core.clipboardRead();
    } catch (e) {
      this.editor.message(errorText(e));
      return;
    }
    this.editor.focusActive();
    if (this.view === "pm") {
      const v = this.editor.pmView!;
      if (!plainText && clip.html) pasteHTML(v, clip.html);
      else if (clip.text && plainText) {
        pastePlainNext();
        v.pasteText(clip.text);
      } else if (clip.text && !v.state.selection.$from.parent.type.spec.code) await pasteMarkdown(v, clip.text, this.clipHost());
      else if (clip.text) v.pasteText(clip.text);
      else if (clip.hasImage) {
        // A bitmap (a screenshot) without text: saved as a PNG file, like a pasted image (IMG-2).
        if (!(await this.ensureSaved())) return;
        try {
          const r = await this.core.imagePasteClipboard();
          if (r) this.runPm(cmd.insertInline({ kind: "image", src: r.src, alt: "image" }));
        } catch (e) {
          this.editor.message(errorText(e));
        }
      }
    } else if (clip.text) {
      const v = this.editor.cmView!;
      v.dispatch(v.state.replaceSelection(clip.text), { userEvent: "input.paste", scrollIntoView: true });
    }
  }

  async toggleView(to?: "pm" | "cm"): Promise<void> {
    if (to && to === this.view) return;
    await this.editor.toggle();
    this.findbar.update();
    this.applyRawLook();
    this.refresh();
  }

  find(replace: boolean): void {
    this.findbar.open(replace, this.selectedText());
  }

  private selectedText(): string {
    if (this.view === "pm") {
      const s = this.pm!.selection;
      return this.pm!.doc.textBetween(s.from, s.to, "\n");
    }
    const st = this.editor.controller.cm!;
    return st.sliceDoc(st.selection.main.from, st.selection.main.to);
  }

  /** Insert > Link (Ctrl+K): over the selection, or a new link at the caret. Inside a link: edit it. */
  async insertLink(): Promise<void> {
    if (this.view === "cm") {
      const r = await linkDialog(this.selectedText(), "", false);
      if (r) this.runCm(rawLink(r.text, r.href));
      return;
    }
    const state = this.pm!;
    const here = linkAt(state.doc, state.selection.from);
    if (state.selection.empty && here) {
      this.target = { ...this.target, link: { from: here.from, to: here.to, href: here.mark.attrs.href } };
      return this.editLink();
    }
    const text = this.selectedText();
    const r = await linkDialog(text, here?.mark.attrs.href ?? "", false);
    if (!r) return;
    if (!state.selection.empty && r.text === text) this.runPm(cmd.setLink(r.href));
    else this.runPm(cmd.insertInline({ kind: "link", text: r.text, href: r.href }));
  }

  /** The link's "Edit…" (context menu): its text and address. */
  async editLink(): Promise<void> {
    const l = this.target.link;
    if (!l || this.view !== "pm") return;
    const doc = this.pm!.doc;
    const text = doc.textBetween(l.from, l.to);
    const r = await linkDialog(text, l.href, true);
    if (!r) return;
    this.editor.controller.pm = this.pm!.apply(this.pm!.tr.setSelection(TextSelection.create(doc, l.from, l.to)));
    if (r.text === text) this.runPm(cmd.setLink(r.href));
    else this.runPm(cmd.insertInline({ kind: "link", text: r.text, href: r.href }));
  }

  async openLink(): Promise<void> {
    const href = this.target.link?.href;
    if (!href) return;
    try {
      await this.core.openExternal(href);
    } catch (e) {
      this.editor.message(errorText(e));
    }
  }

  async settingsDialog(): Promise<void> {
    const r = await settingsDialog(this.settings, this.core);
    if (r && Object.keys(r).length > 0) await this.setSettings(r);
  }

  async exportAs(format: "html" | "pdf" | "docx"): Promise<void> {
    await this.exporter.exportAs(format);
  }

  async print(): Promise<void> {
    await this.exporter.print();
  }

  /** File > Page Setup (EX-2, EX-4): stored in the settings, used by PDF, print and DOCX. */
  async pageSetupDialog(): Promise<void> {
    const r = await pageSetupDialog(this.settings.pageSetup);
    if (r) await this.setSettings({ pageSetup: r });
  }

  shortcutsDialog(): Promise<void> {
    return shortcutsDialog();
  }

  aboutDialog(): Promise<void> {
    return aboutDialog(this.info.version ?? "", this.info.commit ?? "", this.info.webview ?? "");
  }

  async setSettings(patch: SettingsPatch): Promise<void> {
    try {
      const r = await this.core.settingsSet(patch);
      this.applySettings(r.settings);
    } catch (e) {
      this.editor.message(errorText(e));
    }
  }

  /** Ctrl+Plus / Ctrl+Minus / Ctrl+wheel: the next step of the zoom range, 50 – 400 % (V-8). */
  zoomStep(dir: 1 | -1): void {
    const z = this.settings.zoom;
    const next = dir > 0 ? ZOOM_STEPS.find((s) => s > z + 0.001) : [...ZOOM_STEPS].reverse().find((s) => s < z - 0.001);
    if (next !== undefined) void this.setSettings({ zoom: next });
  }

  convertEol(to: Eol): void {
    this.editor.controller.convertEol(to);
    this.showStatus();
  }

  files = {
    newWindow: () => void this.core.newWindow(),
    open: () => void this.fileOps.open(),
    save: () => void this.fileOps.save(),
    saveAs: () => void this.fileOps.saveAs(),
    close: () => void this.fileOps.closeRequested(),
    exit: () => void this.core.exit(),
  };

  // ---- Insert commands and images (milestone 7) ---------------------------------------

  /** Insert > Table (CMD-14): the grid picker, then the table after the caret's block. */
  async insertTable(): Promise<void> {
    const r = await tableDialog();
    if (!r) return;
    if (this.view === "cm") {
      const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
      const head = Array.from({ length: r.cols }, (_, i) => t("table.column", { n: i + 1 }));
      const lines = [row(head), row(head.map(() => "---")), ...Array.from({ length: r.rows - 1 }, () => row(head.map(() => "   ")))];
      this.runCm(rawInsertLines(lines.join("\n")));
      return;
    }
    this.runPm(cmd.insertBlockHere(cmd.emptyTable(r.rows, r.cols)));
    this.editor.focusActive(true);
  }

  /** Insert > Code Block (CMD-16): the language picker, then an empty block with the caret in it. */
  async insertCodeBlock(): Promise<void> {
    const language = await codeBlockDialog();
    if (language === null) return;
    if (this.view === "cm") {
      this.runCm(rawInsertLines("```" + language + "\n\n```"));
      return;
    }
    this.runPm(cmd.insertBlockHere(cmd.buildBlock({ kind: "code", language, code: "" })));
    this.editor.focusActive(true);
  }

  /**
   * Insert > Math, Diagram, Front Matter: the formula, diagram or front matter with a template, then
   * its source editor with the template selected, so typing replaces it (CMD-19, CMD-20, CMD-23).
   */
  insertSource(kind: "mathInline" | "mathBlock" | "diagram" | "frontMatter"): void {
    if (this.view === "cm") {
      const raw: Record<typeof kind, () => RawCommand> = {
        mathInline: () => rawWrap("$"),
        mathBlock: () => rawInsertLines(`$$\n${MATH_TEMPLATE}\n$$`),
        diagram: () => rawInsertLines("```mermaid\n" + DIAGRAM_TEMPLATE + "\n```"),
        frontMatter: () => rawFrontMatter,
      };
      this.runCm(raw[kind]());
      return;
    }
    const state = this.pm!;
    // A new block's template is selected, so typing replaces it; an existing block is not (review CF1).
    let template = true;
    if (kind === "frontMatter" && state.doc.firstChild?.type === nodes.front_matter) {
      // Focus the existing one (§6.6), with the caret at its start.
      template = false;
      this.editor.controller.pm = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, 0)).scrollIntoView());
    } else {
      const done =
        kind === "mathInline"
          ? this.runPm(cmd.insertInline({ kind: "math", tex: INLINE_TEMPLATE }))
          : this.runPm(cmd.insertBlockHere(kind === "mathBlock" ? cmd.buildBlock({ kind: "math", tex: MATH_TEMPLATE }) : kind === "diagram" ? cmd.buildBlock({ kind: "diagram", source: DIAGRAM_TEMPLATE }) : cmd.buildBlock({ kind: "front_matter", source: FRONT_MATTER_TEMPLATE })));
      if (!done) return;
      if (kind === "mathInline") {
        // The new formula is just before the caret.
        const s = this.pm!;
        const at = s.selection.from - 1;
        this.editor.controller.pm = s.apply(s.tr.setSelection(NodeSelection.create(s.doc, at)));
      }
    }
    const v = this.editor.pmView!;
    requestAnimationFrame(() => openSourceEditor(v.nodeDOM(v.state.selection.from), template));
  }

  /** IMG-3: an untitled document is saved first, so that its images have a folder. */
  async ensureSaved(): Promise<boolean> {
    if (this.fileOps.file.path) return true;
    const a = await ask({ title: plain("image.saveFirstTitle"), text: plain("image.saveFirst"), buttons: [{ id: "save", key: "button.saveAs", primary: true }, { id: "cancel", key: "button.cancel" }], cancel: "cancel" });
    if (a !== "save") return false;
    await this.fileOps.saveAs();
    return !!this.fileOps.file.path;
  }

  /** The source to write for a chosen or dropped file; an untitled document is saved first for a copy. */
  private async importImage(token: string, mode: "link" | "copy"): Promise<string | null> {
    // An untitled document is saved first also for Link: else the source would be an absolute
    // file:/// path (with the user's profile in it) that stays absolute after the save (review F7).
    if (!this.fileOps.file.path && !(await this.ensureSaved())) return null;
    try {
      return (await this.core.imageImport(token, mode)).src;
    } catch (e) {
      if (isCoreError(e) && e.code === "needs-path" && (await this.ensureSaved())) return this.importImage(token, mode);
      if (!(isCoreError(e) && e.code === "needs-path")) this.editor.message(errorText(e));
      return null;
    }
  }

  /** Insert > Image (IMG-4): a file or an address, alt text, title, width. */
  async insertImage(): Promise<void> {
    const r = await imageDialog({ editing: false, pick: () => this.core.imagePick() });
    if (!r) return;
    const src = r.token ? await this.importImage(r.token, r.copy ? "copy" : "link") : r.src;
    if (src === null) return;
    this.runPm(cmd.insertInline({ kind: "image", src, alt: r.alt, title: r.title, width: r.width }));
    this.editor.focusActive(true);
  }

  /** Image Properties (IMG-5): the image under the pointer, or at the caret. */
  async imageProperties(pos?: number): Promise<void> {
    const at = pos ?? this.target.image;
    const node = at === undefined ? null : this.pm?.doc.nodeAt(at);
    if (at === undefined || node?.type !== nodes.image) return;
    const a = node.attrs;
    const r = await imageDialog({ editing: true, src: a.src, alt: a.alt, title: a.title, width: a.width, pick: () => this.core.imagePick() });
    if (!r) return;
    const src = r.token ? await this.importImage(r.token, r.copy ? "copy" : "link") : r.src;
    if (src === null) return;
    this.runPm(cmd.setImage(at, { src, alt: r.alt, title: r.title, width: r.width }));
    this.editor.focusActive(true);
  }

  /** Image files dropped on the window (§9.2): link or copy, then inserted where they were dropped. */
  private async dropped(d: { items: { token: string; name: string }[]; x: number; y: number }): Promise<void> {
    if (this.view !== "pm" || !this.editor.pmView || d.items.length === 0) return;
    const mode = await dropDialog(d.items.map((i) => i.name));
    if (!mode) return;
    const v = this.editor.pmView;
    const ratio = window.devicePixelRatio || 1;
    const hit = v.posAtCoords({ left: d.x / ratio, top: d.y / ratio });
    const srcs: string[] = [];
    for (const item of d.items) {
      const src = await this.importImage(item.token, mode);
      if (src !== null) srcs.push(src);
    }
    if (srcs.length === 0) return;
    const state = this.pm!;
    const at = hit ? Math.min(hit.pos, state.doc.content.size) : state.selection.from;
    const $at = state.doc.resolve(at);
    if ($at.parent.inlineContent) this.editor.controller.pm = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
    this.runPm((st, dispatch) => {
      if (!st.selection.$from.parent.inlineContent) return false;
      const tr = st.tr;
      for (const src of srcs) tr.replaceSelectionWith(nodes.image.create({ src, alt: src.split("/").pop()!.replace(/\.[^.]+$/, "").replace(/%20/g, " ") }), false);
      dispatch?.(tr.scrollIntoView());
      return true;
    });
  }

  /** The clipboard plugin's host (paste and copy, §6.7). */
  clipHost(): ClipHost {
    return {
      parseFragment: (text, defs) => this.core.parseFragment(text, defs),
      clipboardWrite: (html, delta) => this.core.clipboardWrite(html, delta as never),
      importPastedFile: async (url) => {
        try {
          return (await this.core.imageImportPasted(url)).src;
        } catch (e) {
          if (isCoreError(e) && e.code === "needs-path" && (await this.ensureSaved())) return (await this.core.imageImportPasted(url)).src;
          return null;
        }
      },
      savePastedImage: async (bytes) => {
        try {
          return (await this.core.imageSavePasted(bytes)).src;
        } catch (e) {
          if (isCoreError(e) && e.code === "needs-path" && (await this.ensureSaved())) return (await this.core.imageSavePasted(bytes)).src;
          throw e;
        }
      },
      ensureSaved: () => this.ensureSaved(),
      run: (c) => this.runPm(c),
      message: (text) => this.editor.message(text),
    };
  }

  /** Ctrl+click on a link (§9.3): web and mail links in the browser, a Markdown file in a new window. */
  async followLink(href: string): Promise<void> {
    try {
      const kind = linkKind(href);
      if (kind === "external") await this.core.openExternal(href);
      else if (kind === "file") await this.core.linkOpenFile(href);
    } catch (e) {
      this.editor.message(errorText(e));
    }
  }

  // ---- remote images (IMG-6) -------------------------------------------------------------

  private remoteAllowed = false;
  private remoteTimer?: ReturnType<typeof setTimeout>;

  /** The bar "This document contains remote images", while some are blocked. */
  checkRemoteImages(): void {
    clearTimeout(this.remoteTimer);
    this.remoteTimer = setTimeout(() => {
      if (this.remoteAllowed || this.settings.alwaysLoadRemote) {
        this.editor.bars.hide("remote");
        return;
      }
      const doc = this.editor.controller.pm?.doc;
      if (!doc || !hasRemoteImages(doc)) return;
      this.editor.bars.show("remote", plain("bar.remote"), [{ key: "button.loadRemote", run: () => void this.allowRemote() }]);
    }, 300);
  }

  async allowRemote(): Promise<void> {
    try {
      await this.core.imagesAllowRemote();
    } catch (e) {
      this.editor.message(errorText(e));
      return;
    }
    this.remoteAllowed = true;
    this.editor.bars.hide("remote");
    this.editor.redrawImages();
  }

  // ---- running commands -------------------------------------------------------------

  /** Runs a registry command (menus, toolbar, keys, context menu). Disabled commands do nothing. */
  async run(id: string, fromContextMenu = false): Promise<void> {
    const c = COMMANDS.get(id);
    if (!c || this.editor.busy) return;
    if (!fromContextMenu) this.target = this.caretTarget();
    if (!isEnabled(c, this)) return;
    if (E2E) this.ran.push(id);
    try {
      await c.run(this);
    } catch (e) {
      this.editor.message(errorText(e));
    }
    this.refresh();
  }

  /** UI-5: toolbar states, the status bar and the find bar follow the editor (once per frame). */
  refresh(): void {
    if (this.refreshQueued) return;
    this.refreshQueued = true;
    requestAnimationFrame(() => {
      this.refreshQueued = false;
      this.toolbar.refresh();
      this.showStatus();
      const doc = this.view === "pm" ? this.editor.controller.pm?.doc : this.editor.controller.cm?.doc;
      if (doc !== this.lastDoc) {
        this.lastDoc = doc;
        this.findbar.update();
      } else this.findbar.follow();
    });
  }

  /** The status bar (UI-3). The word count runs at most twice a second (§7.5). */
  showStatus(): void {
    const c = this.editor.controller;
    const s = this.status.parts;
    const raw = c.active === "cm";
    s.mode.textContent = plain(raw ? (this.editor.isPlain ? "status.mode.rawPlain" : "status.mode.raw") : "status.mode.formatted");
    const f = this.fileOps.file;
    s.encoding.textContent = encodingName(f.encoding, f.bom);
    const e = c.eolStatus(f.mixedEol);
    s.eol.textContent = e.mixed ? t("status.eol.mixed", { eol: e.eol }) : e.eol;
    this.status.zoom(this.settings.zoom);
    // V-10: the raw view's language; the formatted view always shows Markdown rendered.
    this.status.language(raw ? plain(`language.${this.editor.rawLanguage}`) : null);
    if (raw && c.cm) {
      const head = c.cm.selection.main.head;
      const line = c.cm.doc.lineAt(head);
      this.status.position(t("status.lineCol", { line: line.number, col: head - line.from + 1 }));
      return;
    }
    if (!c.pm) return;
    // Back in formatted view the field shows the words again at once: the last count while a new one
    // is due (review F8: it kept the raw view's Ln, Col after a toggle without edits).
    this.status.position(this.wordsText);
    if (c.pm.doc !== this.wordsDoc && !this.wordsTimer) {
      this.wordsTimer = setTimeout(() => {
        this.wordsTimer = undefined;
        const doc = this.editor.controller.pm?.doc;
        if (!doc || this.editor.controller.active !== "pm") return;
        this.wordsDoc = doc;
        this.wordsText = t("status.words", { count: countWords(doc.textBetween(0, doc.content.size, " ", " ")) });
        this.status.position(this.wordsText);
      }, this.wordsDoc === null ? 0 : 500);
    }
  }

  // ---- menus ------------------------------------------------------------------------

  private entry(e: MenuEntry): MenuItem | null {
    if (e === "-") return { separator: true };
    if (typeof e === "string") {
      const c = command(e);
      return { key: c.label, id: c.id, icon: iconSvg(c.id) ?? undefined, shortcut: shortcutText(c), disabled: !isEnabled(c, this), role: c.kind, checked: c.kind ? isActive(c, this) : undefined, run: () => void this.run(c.id) };
    }
    if ("submenu" in e) return { key: e.label, id: `menu.${e.submenu}`, submenu: () => this.entries(e.items) };
    const f = this.fileOps;
    if (e.dynamic === "recent") return { key: e.label, id: "menu.recent", submenu: () => f.recentItems() };
    if (e.dynamic === "saveEncoding") return { key: e.label, id: "menu.saveEncoding", submenu: () => f.encodingItems((enc) => void f.saveWithEncoding(enc)) };
    return { key: e.label, id: "menu.reopenEncoding", disabled: !f.file.path || !f.file.onDisk, submenu: () => f.encodingItems((enc) => void f.reopenWithEncoding(enc)) };
  }

  private entries(items: MenuEntry[]): MenuItem[] {
    return items.map((e) => this.entry(e)).filter((x): x is MenuItem => x !== null);
  }

  async itemsFor(menu: Menu): Promise<MenuItem[]> {
    this.target = this.caretTarget();
    return this.entries(menu.items);
  }

  /**
   * Every command of the menus with the access keys that reach it (menu, sub-menu, item) and its
   * shortcuts: the Keyboard Shortcuts dialog's data, and the end-to-end walk of UI-7.
   */
  keyboardMap(): { id: string; path: string[]; keys: string[]; native: boolean; later: number | null }[] {
    const out: { id: string; path: string[]; keys: string[]; native: boolean; later: number | null }[] = [];
    const walk = (items: MenuEntry[], path: string[]) => {
      for (const e of items) {
        if (e === "-") continue;
        if (typeof e === "string") {
          const c = command(e);
          out.push({ id: e, path: [...path, label(c.label).key ?? ""], keys: c.keys ?? [], native: !!c.native, later: c.later ?? null });
        } else if ("submenu" in e) walk(e.items, [...path, label(e.label).key ?? ""]);
      }
    };
    for (const m of MENUS) walk(m.items, [label(m.label).key ?? ""]);
    return out;
  }

  private eolMenu(anchor: HTMLElement): void {
    openMenu(anchor, this.entries(["edit.eolCrlf", "edit.eolLf"]), { up: true, name: plain("menu.edit.eol") });
  }

  // ---- keys -------------------------------------------------------------------------

  private onKey(e: KeyboardEvent): void {
    if (e.isComposing || dialogOpen()) return;
    // In the find bar, Alt+letter is the bar's own access key first (Alt+E is Replace there).
    if (this.menubar.onKey(e, !this.findbar.ownsKey(e))) return;
    if (e.type !== "keydown" || menuOpen()) return;
    const key = e.key;
    const ctrl = e.ctrlKey || e.metaKey;
    // Browser keys that would reload the page (§9.4): Rust turns them off; this is the fallback.
    if (key === "F5" || (ctrl && !e.altKey && key.toLowerCase() === "r")) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (key === "F3") {
      e.preventDefault();
      if (this.findbar.isOpen) this.findbar.step(e.shiftKey ? -1 : 1);
      else this.find(false);
      return;
    }
    if (key === "F6") {
      e.preventDefault();
      e.stopPropagation();
      this.cyclePanes(e.shiftKey ? -1 : 1);
      return;
    }
    if (key === "Escape" && this.findbar.isOpen && this.editor.hasFocus()) {
      this.findbar.close();
      return;
    }
    const c = commandForKey(e);
    if (!c) {
      // A shortcut of a command that is not built yet (Ctrl+P) does nothing, rather than the browser's.
      if (ctrl && key.toLowerCase() === "p") e.preventDefault();
      return;
    }
    // In a text field of the shell, or in an editor nested in the document (milestone 7's code, math,
    // diagram and front-matter editors, marked with `data-nested-editor` or any other editable
    // element than the active view's own), only the window's commands run: the field or the nested
    // editor owns the editing keys (review F12).
    const target = e.target as HTMLElement | null;
    const editable = target?.closest?.('[contenteditable="true"], [contenteditable=""], [data-nested-editor]');
    const field = (target?.matches?.("input, textarea, select") ?? false) || (!!editable && editable !== this.editor.activeDom());
    if (field && !IN_FIELD.test(c.id)) return;
    e.preventDefault();
    e.stopPropagation();
    void this.run(c.id);
  }

  /** F6 / Shift+F6: menu bar, toolbar, editor, status bar (§6.6). */
  private cyclePanes(dir: 1 | -1): void {
    const panes: (HTMLElement | null)[] = [
      this.parts.menubar.querySelector<HTMLElement>("[tabindex='0']"),
      this.parts.toolbar.hidden ? null : this.parts.toolbar.querySelector<HTMLElement>("button[tabindex='0']"),
      this.findbar.isOpen ? this.parts.findbar.querySelector<HTMLElement>("input") : null,
      document.querySelector<HTMLElement>(".bars .bar button.action, .bars .bar button.close"),
      this.editor.activeDom(),
      this.parts.status.hidden ? null : this.parts.status.querySelector<HTMLElement>("button"),
    ];
    const list = panes.filter((p): p is HTMLElement => !!p);
    const at = list.findIndex((p) => p.contains(document.activeElement) || p.parentElement?.contains(document.activeElement));
    const next = list[(at + dir + list.length) % list.length];
    if (next === this.editor.activeDom()) this.editor.focusActive(true);
    else next?.focus();
  }

  private onWheel(e: WheelEvent): void {
    if (!e.ctrlKey) return;
    e.preventDefault();
    // One step per notch; a touchpad's small deltas add up.
    this.wheel += e.deltaY;
    const now = Date.now();
    if (Math.abs(this.wheel) < 50 || now - this.wheelAt < 60) return;
    this.wheelAt = now;
    const dir = this.wheel < 0 ? 1 : -1;
    this.wheel = 0;
    this.zoomStep(dir);
  }

  // ---- context menus (§11.3, UI-4) ---------------------------------------------------

  private item(id: string): SpecItem {
    const c = command(id);
    // With its access key (`&`), as WebView2's own items have theirs.
    return { id, label: t(c.label), kind: c.kind ?? "command", enabled: isEnabled(c, this), checked: isActive(c, this) };
  }

  /** The table cell, the link and the top-level alert at a position of the formatted view. */
  private targetAt(pos: number): Target {
    const doc = this.editor.controller.pm!.doc;
    const target: Target = {};
    const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
    const link = linkAt(doc, $pos.pos);
    if (link) target.link = { from: link.from, to: link.to, href: link.mark.attrs.href };
    for (let d = $pos.depth; d > 0; d--) {
      if ($pos.node(d).type === nodes.table) {
        target.table = { pos: $pos.before(d), row: $pos.index(d) + 1, col: d + 1 <= $pos.depth ? $pos.index(d + 1) + 1 : 1 };
        break;
      }
    }
    if ($pos.depth >= 1 && $pos.node(1).type === nodes.alert) target.alert = $pos.before(1);
    if ($pos.nodeAfter?.type === nodes.image) target.image = $pos.pos;
    else if ($pos.nodeBefore?.type === nodes.image && $pos.pos === this.editor.controller.pm!.selection.to && !this.editor.controller.pm!.selection.empty) target.image = $pos.pos - 1;
    for (let d = $pos.depth; d > 0; d--) {
      if ($pos.node(d).type === nodes.list_item) {
        if ($pos.node(d).attrs.checked !== null) target.task = $pos.before(d);
        break;
      }
    }
    return target;
  }

  /** The target of a command from the menu bar, the toolbar or a key: what is at the caret. */
  private caretTarget(): Target {
    return this.view === "pm" && this.editor.controller.pm ? this.targetAt(this.editor.controller.pm.selection.from) : {};
  }

  /** What the menu offers at this point, after WebView2's spelling items and Cut / Copy / Paste. */
  contextItems(e: { clientX: number; clientY: number; target: EventTarget | null }): SpecItem[] {
    const el = e.target as HTMLElement | null;
    this.target = {};
    if (this.view === "cm" && this.editor.cmView?.dom.contains(el)) return [this.item("edit.pastePlain")];
    const v = this.editor.pmView;
    if (this.view !== "pm" || !v || !v.dom.contains(el)) return [];
    const hit = v.posAtCoords({ left: e.clientX, top: e.clientY });
    const items: SpecItem[] = [this.item("edit.pastePlain")];
    if (!hit) return items;
    const doc = v.state.doc;
    const $pos = doc.resolve(hit.pos);
    const sep = (): SpecItem => ({ id: "", label: "", kind: "separator" });
    this.target = this.targetAt(hit.pos);
    if (this.target.link) items.push(sep(), this.item("link.edit"), this.item("link.open"), this.item("link.remove"));
    const atom = hit.inside >= 0 ? doc.nodeAt(hit.inside) : null;
    if (atom?.type === nodes.image) this.target.image = hit.inside;
    else if ($pos.nodeAfter?.type === nodes.image) this.target.image = $pos.pos;
    if (this.target.image !== undefined) items.push(sep(), this.item("image.properties"));
    if (this.target.task !== undefined) items.push(sep(), this.item("task.toggle"));
    if (this.target.table) {
      items.push(
        sep(),
        this.item("table.rowAbove"),
        this.item("table.rowBelow"),
        this.item("table.colLeft"),
        this.item("table.colRight"),
        sep(),
        this.item("table.deleteRow"),
        this.item("table.deleteCol"),
        { id: "menu.align", label: t("menu.table.align"), kind: "submenu", children: ["table.alignLeft", "table.alignCenter", "table.alignRight", "table.alignNone"].map((x) => this.item(x)) },
        sep(),
        this.item("table.delete"),
      );
    }
    if (this.target.alert !== undefined) {
      items.push(sep(), { id: "menu.alert", label: t("menu.alert.type"), kind: "submenu", children: ["note", "tip", "important", "warning", "caution"].map((k) => this.item(`alert.${k}`)) });
    }
    return items;
  }

  private onContextMenu(e: MouseEvent): void {
    closeMenus();
    // The native menu is not cancelled: WebView2 draws it with the spelling suggestions, and Rust
    // adds these items (§11.3).
    const items = this.contextItems(e);
    void this.core.contextMenuSpec(items).catch(() => undefined);
  }

  // ---- find (§6.8) ---------------------------------------------------------------------

  private findTarget(): FindTarget {
    const ed = this.editor;
    if (this.view === "pm") {
      return {
        regex: false,
        matches: (q) => cmd.findRanges(ed.controller.pm!.doc, q).map(([from, to]) => ({ from, to })),
        selection: () => ({ from: ed.controller.pm!.selection.from, to: ed.controller.pm!.selection.to }),
        length: () => ed.controller.pm!.doc.content.size,
        show: (ranges, current) => ed.pmView?.dispatch(showMatches(ed.pmView.state, { ranges, current })),
        // ProseMirror's scrollIntoView does not scroll while the focus is in the bar: the editor scrolls its own pane (BUG-001).
        select: (r) => {
          ed.pmView?.dispatch(ed.pmView.state.tr.setSelection(TextSelection.create(ed.pmView.state.doc, r.from, r.to)).scrollIntoView());
          ed.revealRange(r.from, r.to);
        },
        replace: (q: Query, at: Range | null) => this.runPm(cmd.findReplace({ find: q.find, with: q.with, matchCase: q.matchCase, wholeWord: q.wholeWord, all: at === null, from: at?.from })),
      };
    }
    return {
      regex: true,
      matches: (q) => rawMatches(ed.controller.cm!.doc.toString(), q)?.map(([from, to]) => ({ from, to })) ?? null,
      selection: () => ({ from: ed.controller.cm!.selection.main.from, to: ed.controller.cm!.selection.main.to }),
      length: () => ed.controller.cm!.doc.length,
      show: (ranges, current) => ed.showRawMatches(ranges, current),
      select: (r) => ed.cmView?.dispatch({ selection: { anchor: r.from, head: r.to }, scrollIntoView: true }),
      replace: (q: Query, at: Range | null) => this.runCm(rawFindReplace({ ...q, all: at === null, from: at?.from })),
    };
  }

  // ---- settings, theme, zoom (§11.5, §11.6) ----------------------------------------------

  applySettings(s: UiSettings): void {
    // "Always load remote images" turned on: the images blocked so far are drawn again (IMG-6).
    const remoteNow = s.alwaysLoadRemote && this.settings && !this.settings.alwaysLoadRemote && !this.remoteAllowed;
    this.settings = s;
    if (remoteNow) this.editor.redrawImages();
    this.applyTheme();
    const z = s.zoom;
    document.documentElement.style.setProperty("--chrome-zoom", String(1 / z));
    setChromeZoom(1 / z);
    this.parts.toolbar.hidden = !s.showToolbar;
    this.parts.status.hidden = !s.showStatusBar;
    this.applyRawLook();
    this.editor.setTyping(s.convertTyping);
    this.checkRemoteImages();
    this.refresh();
  }

  /** `data-theme` names the theme in effect: the setting, or Windows' (through WebView2's
   *  preferred colour scheme, which Rust sets with the window theme). */
  private applyTheme(): void {
    const root = document.documentElement;
    root.dataset.themeSetting = this.settings.theme;
    const dark = this.settings.theme === "dark" || (this.settings.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
    const was = root.dataset.theme;
    root.dataset.theme = dark ? "dark" : "light";
    // Diagrams are pictures in a theme: drawn again in the new one (review CF2).
    if (was !== undefined && was !== root.dataset.theme) redrawDiagrams();
  }

  private applyRawLook(): void {
    this.editor.setRawLook(this.settings.raw.lineNumbers, this.settings.raw.wordWrap);
  }
}
