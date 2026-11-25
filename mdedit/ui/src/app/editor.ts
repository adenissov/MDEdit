// The document window's editor (ARCHITECTURE §5, §8.7): the two EditorViews over the
// DocController, the view toggle with caret and scroll mapping, undo routing, the window's keys and
// the status bar (mode, encoding, line endings).
//
// The controller owns the states; the views only display them (`ViewHost`) and send their own
// transactions back to it. What happens with files is `FileOps` (`files.ts`); the menu bar, the
// toolbar, the status bar and the keys are the shell's (`shell/shell.ts`).

import { Transaction as RawTransaction } from "@codemirror/state";
import type { EditorState as RawState, Extension, Text } from "@codemirror/state";
import type { EditorView as RawView } from "@codemirror/view";
import { baseKeymap, chainCommands } from "prosemirror-commands";
import { gapCursor } from "prosemirror-gapcursor";
import { closeHistory } from "prosemirror-history";
import { Selection } from "prosemirror-state";
import type { Plugin } from "prosemirror-state";
import { keymap } from "prosemirror-keymap";
import { EditorView } from "prosemirror-view";
import { FIRST_LINE_LIMIT, languageOfFile } from "../cm/filelang.ts";
import type { FileLanguage } from "../cm/filelang.ts";
import { bigChange, plainRecheckNeeded, plainTextFor } from "../cm/plain.ts";
import * as cmd from "../commands.ts";
import { DocController } from "../controller/index.ts";
import type { TauriCore } from "../ipc-tauri.ts";
import { detailsCheckFor, detailsPlugin, setDetailsCheck, toggleSection } from "../pm/details.ts";
import { findHighlight } from "../pm/find.ts";
import { selectedBlocksPlugin } from "../pm/selectedblocks.ts";
import { enterRuleMemory, enterRules, typingRules, undoEnterRule, undoInputRule } from "../pm/inputrules.ts";
import { nodeViews } from "../pm/nodeviews/index.ts";
import type { ViewsHost } from "../pm/nodeviews/index.ts";
import { flushSourceEditors, onSourceInput, sourceEditorsPending } from "../pm/nodeviews/source.ts";
import { clipboardPlugin } from "../pm/paste/index.ts";
import { clicks, codeColours } from "../pm/plugins/view.ts";
import { sanitize, setImageRewrite } from "../render/sanitize.ts";
import { allowRemoteEpoch, folderChangedEpoch, imageUrl } from "./images.ts";
import { Bars } from "../shell/bars.ts";
import { errorText, plain, t } from "../strings/index.ts";
import type { FileOps } from "./files.ts";
import type { Shell } from "../shell/shell.ts";

export type Parts = { pmHost: HTMLElement; cmHost: HTMLElement; bars: HTMLElement };

/**
 * Where a position of the active view stands on screen: its offset from the scroller's top. When the
 * top of the viewport is inside a block without text (a source block, an HTML block, definitions),
 * the anchor is that block, from `pos` to `end`, with the `fraction` of it scrolled out: block heights
 * differ between the views, so the fraction is re-applied to the block's height in the other view.
 */
type Anchor = { pos: number; offset: number; end?: number; fraction?: number };

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** The raw view's code (CodeMirror's view, the Markdown language): loaded when first needed (§7.6). */
type RawModule = typeof import("../cm/view.ts");
let rawModule: RawModule | undefined;
export async function loadRaw(): Promise<RawModule> {
  return (rawModule ??= await import("../cm/view.ts"));
}

export class AppEditor {
  readonly controller: DocController;
  pmView?: EditorView;
  cmView?: RawView;
  readonly bars: Bars;
  /** Set by the window once the editor exists. */
  files?: FileOps;
  /** The window's shell (menus, toolbar, status bar), set by the window. */
  shell?: Shell;
  /** A toggle, save or reload is under way. */
  busy = false;
  private plain = false;
  /** Called after every change of either view's state (the shell's toolbar and status bar). */
  onUpdate?: () => void;
  /** The status bar is to be shown again (file, view, line endings). */
  onStatus?: () => void;

  /**
   * Opens the editor; the raw view's code, and the parser of the file's language (V-10), are loaded
   * first when the document opens in raw view. `path` is the file's (null: untitled).
   */
  static async create(core: TauriCore, opened: ConstructorParameters<typeof DocController>[1], parts: Parts, path: string | null = null): Promise<AppEditor> {
    if (opened.text !== undefined) {
      const m = await loadRaw();
      await m.loadFileLanguage(languageOfFile(path, opened.text.slice(0, FIRST_LINE_LIMIT + 1))).catch((e) => console.error("language load failed", e));
    }
    return new AppEditor(core, opened, parts, path);
  }

  private constructor(
    readonly core: TauriCore,
    opened: ConstructorParameters<typeof DocController>[1],
    private readonly parts: Parts,
    path: string | null,
  ) {
    this.bars = new Bars(parts.bars);
    this.path = path;
    this.rawLang = languageOfFile(path, opened.text?.slice(0, FIRST_LINE_LIMIT + 1) ?? "");
    this.controller = new DocController(core, opened, { rawConfig: (doc) => this.rawConfig(doc) });
    // A source editor that is open writes its text into the document before a save, a view switch
    // or a recovery checkpoint reads it (§6.4).
    this.controller.flush = () => flushSourceEditors();
    this.controller.pendingEdits = () => sourceEditorsPending();
    onSourceInput(() => this.controller.editsChanged());
    setImageRewrite(imageUrl);
    // A block opens a <details> section only when its sanitized HTML has that <details> (review of M15, S2).
    setDetailsCheck(detailsCheckFor(document, sanitize));
    this.controller.host = {
      pm: (state) => {
        if (this.pmView) {
          // A rebase after a save gives every block a new sid, and ProseMirror draws those blocks
          // anew; blocks off screen then have their estimated height (`content-visibility`), and the
          // text on screen moved by a few pixels (BUG-003). What is at the top of the pane stays put.
          const keep = this.controller.rebasing ? this.topOfPane() : null;
          this.pmView.updateState(state);
          if (keep) this.keepTopOfPane(keep);
        } else this.createPmView();
        this.onUpdate?.();
      },
      cm: (change) => {
        if (!this.cmView) this.createCmView();
        else if (change instanceof RawTransaction) this.cmView.update([change]);
        else this.cmView.setState(change);
        if (change instanceof RawTransaction) this.recheckAfter(change);
        this.onUpdate?.();
      },
    };
    if (this.controller.pm) this.createPmView();
    if (this.controller.cm) this.createCmView();
    this.showActive();
    for (const host of [parts.pmHost, parts.cmHost]) {
      host.addEventListener("pointerdown", () => (this.touched = true));
      host.addEventListener("keydown", () => (this.touched = true));
    }
  }

  /** Waits until no toggle, save or reload is under way. */
  async idle(): Promise<void> {
    while (this.busy) await new Promise((r) => setTimeout(r, 20));
  }

  /** Runs `f` while the editor takes no input (a save or reload must not race a toggle). */
  async exclusive<T>(f: () => Promise<T>): Promise<T> {
    await this.idle();
    // The formatted view is not editable while busy, and an element that stops being editable loses
    // the focus: it comes back afterwards, without a scroll (found with BUG-003: after Ctrl+S the
    // keys went nowhere).
    const hadFocus = this.hasFocus();
    this.busy = true;
    this.pmView?.setProps({});
    try {
      return await f();
    } finally {
      this.busy = false;
      this.pmView?.setProps({});
      const lost = !document.activeElement || document.activeElement === document.body;
      if (hadFocus && lost && !this.hasFocus()) this.focusActive(true);
      this.showStatus();
    }
  }

  // ---- views ------------------------------------------------------------------

  private rawConfig(doc: Text): Extension {
    this.plain = plainTextFor(doc);
    if (!rawModule) return [];
    Object.assign(rawModule.rawLook, this.rawLook);
    this.rawPlain = rawModule.rawPlainFor(doc, this.rawLang);
    this.langReady = rawModule.fileLanguageReady(this.rawLang);
    return rawModule.windowRawConfig(doc, this.rawLang);
  }

  /** The raw view is plain text (a very long paragraph, §6.9; a large code file, V-10). */
  get isPlain(): boolean {
    return this.rawPlain || (this.rawLang !== "markdown" && !this.langReady);
  }

  // ---- the raw view's language (V-10, CR-009) ---------------------------------------------------

  /** The file's path (null: untitled); the language follows it. */
  private path: string | null;
  private rawLang: FileLanguage;
  /** The raw view's language's parser was loaded when the language was last set. */
  private langReady = true;
  /** The raw view shows plain text (`isPlain`). */
  private rawPlain = false;
  private langSeq = 0;
  /** A plain-text recheck was asked for by a call that a later one superseded (review of M14, L2). */
  private recheckPending = false;

  /**
   * An edit of a code file that may flip its plain-text rule (a paste, Reload, recovery, a line typed
   * long or short; review of M14, M1, N4, N6) chooses again, as a switch into the raw view does. A large
   * edit (over 1,000 characters) reads the first line again in every file, Markdown too (N5): a pasted
   * or reloaded `#!` line takes effect at once; typing never changes the language.
   */
  private recheckAfter(tr: RawTransaction): void {
    if (!tr.docChanged) return;
    if (this.rawLang === "markdown") {
      if (bigChange(tr.changes)) void this.refreshLanguage(false);
      return;
    }
    if (plainRecheckNeeded(tr.startState.doc, tr.changes, tr.state.doc, this.rawLang, this.rawPlain)) void this.refreshLanguage(true);
  }

  /** The raw view's language (the status bar names it). */
  get rawLanguage(): FileLanguage {
    return this.rawLang;
  }

  /** The file's path changed (Save As, a rename outside, a reload): the language follows it. */
  fileNamed(path: string | null): void {
    if (path === this.path) return;
    this.path = path;
    void this.refreshLanguage(false);
  }

  /**
   * Chooses the raw view's language again from the path and the first line (V-10) and loads its
   * parser. `recheck`: also the plain-text limits (a switch into the raw view, as for Markdown).
   */
  async refreshLanguage(recheck: boolean): Promise<void> {
    const seq = ++this.langSeq;
    // A recheck asked for by a call that this one supersedes is kept (review of M14, L2).
    this.recheckPending ||= recheck;
    const head = () => this.controller.cm?.doc.sliceString(0, FIRST_LINE_LIMIT + 1) ?? "";
    let lang = languageOfFile(this.path, head());
    if (!rawModule) {
      this.rawLang = lang;
      this.showStatus();
      return;
    }
    try {
      await rawModule.loadFileLanguage(lang);
    } catch (e) {
      console.error("language load failed", e);
    }
    if (seq !== this.langSeq) return;
    recheck = this.recheckPending;
    this.recheckPending = false;
    lang = languageOfFile(this.path, head());
    const ready = rawModule.fileLanguageReady(lang);
    const cm = this.controller.cm;
    if (!cm) {
      this.rawLang = lang;
      this.showStatus();
      return;
    }
    if (lang === this.rawLang && ready === this.langReady && !recheck) return;
    // Within the margin of a limit the view keeps what it shows (review of M14, L4).
    const plainNow = lang === this.rawLang && this.rawPlain;
    const rawPlain = rawModule.rawPlainFor(cm.doc, lang, plainNow);
    if (lang === this.rawLang && ready === this.langReady && rawPlain === this.rawPlain) return;
    this.rawLang = lang;
    this.langReady = ready;
    this.rawPlain = rawPlain;
    this.controller.updateRaw({ effects: rawModule.language.reconfigure(rawModule.languageFor(cm.doc, lang, plainNow)) });
    this.showStatus();
  }

  private rawLook = { lineNumbers: false, wordWrap: true };

  /** View > Line Numbers and Word Wrap (settings `raw`). */
  setRawLook(lineNumbers: boolean, wordWrap: boolean): void {
    if (this.rawLook.lineNumbers === lineNumbers && this.rawLook.wordWrap === wordWrap) return;
    this.rawLook = { lineNumbers, wordWrap };
    if (!rawModule) return;
    Object.assign(rawModule.rawLook, this.rawLook);
    if (this.controller.cm) {
      this.controller.updateRaw({ effects: [rawModule.gutter.reconfigure(rawModule.gutterExt(lineNumbers)), rawModule.wrapping.reconfigure(rawModule.wrapExt(wordWrap))] });
    }
  }

  /** The find bar's highlights in the raw view. */
  showRawMatches(ranges: { from: number; to: number }[], current: number): void {
    if (rawModule && this.cmView) this.cmView.dispatch({ effects: rawModule.setFound.of({ ranges, current }) });
  }

  /** "Convert Markdown as I type" (§5.3, §6.5). */
  private typing = true;
  private typingPlugin: Plugin = typingRules();

  /** The node views' window (§6.4). */
  private viewsHost: ViewsHost = {
    run: (c) => {
      const done = this.controller.run(c);
      this.onUpdate?.();
      return done;
    },
    imageUrl: (src) => imageUrl(src),
    dark: () => document.documentElement.dataset.theme === "dark",
    imageProperties: (pos) => void this.shell?.imageProperties(pos),
    focus: () => this.pmView?.focus(),
    // A fold is no edit (BUG-008): the view's own transaction, without steps or history.
    toggleSection: (pos) => {
      const v = this.pmView;
      if (v && !this.busy) toggleSection(pos)(v.state, v.dispatch);
    },
    announce: (text) => this.shell?.status.notice(text, 4000),
  };

  private createPmView(): void {
    const c = this.controller;
    this.pmView = new EditorView(this.parts.pmHost, {
      state: c.pm!,
      // A paste or a cut is an undo entry of its own (not grouped with the typing before it).
      dispatchTransaction: (tr) => c.dispatchPm(tr.getMeta("paste") || tr.getMeta("uiEvent") === "cut" || tr.getMeta("uiEvent") === "drop" ? closeHistory(tr) : tr),
      attributes: { class: "markdown-body", spellcheck: "true", role: "textbox", "aria-multiline": "true", "aria-label": plain("view.formattedLabel") },
      editable: () => !this.busy,
      nodeViews: nodeViews(this.viewsHost),
    });
    // The view's own plugins (keymaps, clipboard, clicks, code colours, typing rules) are added to
    // the model's state; none of them changes the document without a user action (§6.2).
    const typedEnter: import("prosemirror-state").Command = (state, dispatch) => this.typing && enterRules(state, dispatch);
    const keys = [
      keymap({
        Enter: chainCommands(cmd.tableMove("down"), typedEnter, cmd.enter),
        "Shift-Enter": cmd.hardBreak,
        Backspace: chainCommands(undoInputRule, undoEnterRule, cmd.backspace),
        // Out of a code block: into the empty paragraph after it if there is one (review F4), else a new one.
        "Mod-Enter": cmd.exitCodeBlock,
        Delete: cmd.deleteForward,
        Tab: chainCommands(cmd.tableMove(1), cmd.indent),
        "Shift-Tab": chainCommands(cmd.tableMove(-1), cmd.outdent),
        // Ctrl+Home / Ctrl+End also from a selected block (a formula, a diagram), where the browser has no caret to move.
        ArrowDown: cmd.tableArrow(1),
        ArrowUp: cmd.tableArrow(-1),
        "Mod-Home": (s, d) => (d?.(s.tr.setSelection(Selection.atStart(s.doc)).scrollIntoView()), true),
        "Mod-End": (s, d) => (d?.(s.tr.setSelection(Selection.atEnd(s.doc)).scrollIntoView()), true),
      }),
      keymap(baseKeymap),
    ];
    const shell = () => this.shell!;
    const own = [
      // First: Enter and Space open or fold a selected <details> section, and the arrow keys and
      // Backspace go over a folded one (BUG-008).
      detailsPlugin,
      ...keys,
      clipboardPlugin({
        parseFragment: (t, d) => shell().clipHost().parseFragment(t, d),
        clipboardWrite: (h, d) => shell().clipHost().clipboardWrite(h, d),
        savePastedImage: (b) => shell().clipHost().savePastedImage(b),
        importPastedFile: (u) => shell().clipHost().importPastedFile(u),
        ensureSaved: () => shell().clipHost().ensureSaved(),
        run: (x) => shell().runPm(x),
        message: (t) => this.message(t),
      }),
      clicks({ run: (x) => this.viewsHost.run(x), openLink: (href) => void this.shell?.followLink(href) }),
      codeColours(),
      findHighlight,
      selectedBlocksPlugin,
      enterRuleMemory,
      gapCursor(),
    ];
    c.pm = c.pm!.reconfigure({ plugins: [...own, ...(this.typing ? [this.typingPlugin] : []), ...c.pm!.plugins] });
  }

  /** The setting "Convert Markdown as I type" (§5.3): the typing rules are added or removed. */
  setTyping(on: boolean): void {
    if (on === this.typing) return;
    this.typing = on;
    const pm = this.controller.pm;
    if (!pm || !this.pmView) return;
    const others = pm.plugins.filter((p) => p !== this.typingPlugin);
    // Only the typing rules handle typed text, so where they stand among the plugins does not matter.
    this.controller.pm = pm.reconfigure({ plugins: on ? [this.typingPlugin, ...others] : others });
  }

  /** Remote images were allowed: every image is drawn again (IMG-6). */
  redrawImages(): void {
    allowRemoteEpoch();
    this.pmView?.setProps({ nodeViews: nodeViews(this.viewsHost) });
  }

  /** The document is in another folder now (Save As, review CF3): local images are asked for again. */
  redrawLocalImages(): void {
    folderChangedEpoch();
    this.pmView?.setProps({ nodeViews: nodeViews(this.viewsHost) });
  }

  private createCmView(): void {
    this.cmView = rawModule!.createRawView(this.parts.cmHost, this.controller.cm!, (tr) => this.controller.dispatchCm(tr));
  }

  private setRawEditable(on: boolean): void {
    if (rawModule && this.controller.cm) this.controller.updateRaw({ effects: rawModule.editable.reconfigure(rawModule.editableExt(on)) });
  }

  private showActive(): void {
    const raw = this.controller.active === "cm";
    this.parts.pmHost.hidden = raw;
    this.parts.cmHost.hidden = !raw;
    document.documentElement.dataset.view = raw ? "raw" : "formatted";
    this.showStatus();
  }

  /** The status bar is the shell's (UI-3). */
  showStatus(): void {
    this.onStatus?.();
  }

  /** The user has clicked or typed into an editor at least once (prototype P4: before that, no
   *  programmatic focus, or the open document is never spell-checked). */
  private touched = false;

  hasFocus(): boolean {
    const el = document.activeElement;
    return !!el && (this.parts.pmHost.contains(el) || this.parts.cmHost.contains(el));
  }

  /** The editable element of the active view. */
  activeDom(): HTMLElement | null {
    return (this.controller.active === "pm" ? this.pmView?.dom : this.cmView?.contentDOM) ?? null;
  }

  /**
   * Gives the active editor the keyboard focus — after a menu or toolbar command, or F6 — but never
   * before the user has been in the editor (`force`: the user asked for the editor itself; prototype
   * P4: a programmatic focus before the first click stops the whole-document spell check).
   */
  focusActive(force = false): void {
    if (!force && !this.touched) return;
    if (!this.touched && force) this.touched = true;
    (this.controller.active === "pm" ? this.pmView : this.cmView)?.focus();
  }

  /** After a command from a menu, the toolbar or a key: the caret stays in view. */
  afterCommand(): void {
    this.scrollCaretIntoView();
  }

  /**
   * Scrolls the formatted view's pane so that `from`–`to` is on screen (BUG-001): the find bar keeps
   * the focus while it selects a match, and ProseMirror's own scroll (`scrollIntoView` on the
   * transaction) starts from the browser's selection, which is then in the bar, so it does nothing.
   * A range already on screen is left where it is; one off screen comes to a third of the pane's
   * height, as in VS Code. Measured again over a few frames: blocks with `content-visibility` take
   * their real height only when they come near the screen.
   */
  revealRange(from: number, to: number): void {
    const view = this.pmView;
    if (!view || this.controller.active !== "pm") return;
    const host = this.parts.pmHost;
    const margin = 8;
    const once = (): boolean => {
      const box = host.getBoundingClientRect();
      const a = view.coordsAtPos(from);
      const z = view.coordsAtPos(to);
      if (a.top >= box.top + margin && z.bottom <= box.bottom - margin) return true;
      host.scrollTop += a.top - box.top - box.height / 3;
      return false;
    };
    if (once()) return;
    void (async () => {
      for (let i = 0; i < 4; i++) {
        await frame();
        if (this.controller.active !== "pm" || once()) return;
      }
    })();
  }

  /** The top-level block at the top of the formatted view's pane (its index) and its distance from the pane's top. */
  private topOfPane(): { index: number; count: number; offset: number } | null {
    const view = this.pmView;
    if (!view || this.parts.pmHost.hidden) return null;
    const top = this.parts.pmHost.getBoundingClientRect().top;
    const blocks = view.dom.children;
    for (let i = 0; i < blocks.length; i++) {
      const r = blocks[i].getBoundingClientRect();
      if (r.bottom > top) return { index: i, count: blocks.length, offset: r.top - top };
    }
    return null;
  }

  /** After a rebase the blocks are the same, in the same order (only their sids changed). */
  private keepTopOfPane(at: { index: number; count: number; offset: number }): void {
    const blocks = this.pmView!.dom.children;
    if (blocks.length !== at.count) return;
    const host = this.parts.pmHost;
    const block = blocks[at.index];
    const once = (): boolean => {
      if (!block.isConnected) return true;
      const delta = block.getBoundingClientRect().top - host.getBoundingClientRect().top - at.offset;
      if (Math.abs(delta) < 1) return true;
      host.scrollTop += delta;
      return false;
    };
    once();
    // The redrawn blocks near the screen take their real height in the next frames (and the
    // browser's own scroll anchoring may move the page meanwhile): measured again until it is still.
    void (async () => {
      for (let i = 0; i < 6; i++) {
        await frame();
        if (once() && i >= 1) return;
      }
    })();
  }

  private scrollCaretIntoView(): void {
    if (this.controller.active === "pm") this.pmView?.dispatch(this.pmView.state.tr.scrollIntoView());
    else if (this.cmView) this.cmView.dispatch({ effects: rawModule!.scrollTo(this.cmView.state.selection.main.head) });
  }

  // ---- the toggle (§5.1–5.3) --------------------------------------------------

  /** The caret if it is on screen, else the position at the top-left of the viewport (§5.3). */
  private anchor(): Anchor {
    if (this.controller.active === "pm") {
      const view = this.pmView!;
      const box = this.parts.pmHost.getBoundingClientRect();
      const head = view.state.selection.head;
      const at = view.coordsAtPos(head);
      if (at.top >= box.top && at.bottom <= box.bottom) return { pos: head, offset: at.top - box.top };
      // The first character at the top of the viewport: at the left edge of the text, or further right
      // when the left edge is a quote's or alert's border, a list marker or a title (no text there).
      const left = view.dom.getBoundingClientRect().left + parseFloat(getComputedStyle(view.dom).paddingLeft) + 2;
      const xs = [left, left + 48, box.left + box.width / 2];
      const hits = xs.map((x) => view.posAtCoords({ left: x, top: box.top + 2 })).filter((h) => h !== null);
      const inText = hits.find((h) => view.state.doc.resolve(h.pos).parent.inlineContent);
      const pos = (inText ?? hits[0])?.pos ?? 0;
      const block = inText ? null : view.state.doc.resolve(pos).nodeAfter;
      const dom = block?.isAtom ? (view.nodeDOM(pos) as HTMLElement | null) : null;
      if (block && dom?.getBoundingClientRect) {
        const r = dom.getBoundingClientRect();
        const fraction = r.height > 0 ? Math.max(0, Math.min(1, (box.top - r.top) / r.height)) : 0;
        return { pos, offset: 0, end: pos + block.nodeSize, fraction };
      }
      return { pos, offset: view.coordsAtPos(pos).top - box.top };
    }
    const view = this.cmView!;
    const box = view.scrollDOM.getBoundingClientRect();
    const head = view.state.selection.main.head;
    const at = view.coordsAtPos(head);
    if (at && at.top >= box.top && at.bottom <= box.bottom) return { pos: head, offset: at.top - box.top };
    const left = view.contentDOM.getBoundingClientRect().left + 34;
    let pos = view.posAtCoords({ x: left, y: box.top + 2 }) ?? view.lineBlockAtHeight(box.top - view.documentTop).from;
    // A line of syntax only (a fence, a table's delimiter row, a blank line) has no position of its own
    // in the formatted view: anchor at the first letter or digit at or below it instead.
    const doc = view.state.doc;
    for (let i = 0, at = pos; i < 6; i++) {
      const line = doc.lineAt(at);
      const m = /[\p{L}\p{N}]/u.exec(line.text.slice(at - line.from));
      if (m) {
        pos = at + m.index;
        break;
      }
      if (line.number === doc.lines) break;
      at = doc.line(line.number + 1).from;
    }
    const top = view.coordsAtPos(pos)?.top ?? view.documentTop + view.lineBlockAt(pos).top;
    return { pos, offset: top - box.top };
  }

  /**
   * Scrolls the active view so that `pos` stands `offset` pixels below the top of the viewport; with
   * `end` and `fraction`, so that that fraction of the block from `pos` to `end` is above the top.
   */
  private async restore(pos: number, offset: number, end?: number, fraction?: number): Promise<void> {
    if (this.controller.active === "pm") {
      const view = this.pmView!;
      const scroller = this.parts.pmHost;
      const y = () => {
        const top = view.coordsAtPos(pos).top;
        return end === undefined || fraction === undefined ? top : top + fraction * (view.coordsAtPos(end).top - top);
      };
      for (let i = 0; i < 4; i++) {
        const delta = y() - scroller.getBoundingClientRect().top - offset;
        if (Math.abs(delta) < 1) break;
        scroller.scrollTop += delta;
        await frame();
      }
      return;
    }
    const view = this.cmView!;
    view.requestMeasure();
    view.dispatch({ effects: rawModule!.scrollTo(pos, "start") });
    await frame();
    const lineTop = (p: number) => view.documentTop + view.lineBlockAt(p).top;
    for (let i = 0; i < 4; i++) {
      const at = view.coordsAtPos(pos);
      if (!at) {
        view.dispatch({ effects: rawModule!.scrollTo(pos, "start") });
        await frame();
        continue;
      }
      const y = end === undefined || fraction === undefined ? at.top : at.top + fraction * (lineTop(end) - lineTop(pos));
      const delta = y - view.scrollDOM.getBoundingClientRect().top - offset;
      if (Math.abs(delta) < 1) break;
      view.scrollDOM.scrollTop += delta;
      await frame();
    }
  }

  /** Ctrl+/: hand the document over, keep the caret and the scroll position (V-3, V-4). */
  async toggle(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await loadRaw();
    } catch (e) {
      this.busy = false;
      this.message(t("error.rawLoad", { detail: errorText(e) }));
      return;
    }
    // The new view takes the focus if the old one had it, or once the user has been in an editor
    // (a toggle from the status-bar field would otherwise leave the focus on the field).
    const focused = this.hasFocus() || this.touched;
    const from = this.controller.active;
    const a = this.anchor();
    // The old view takes no input while Rust works, so no keystroke is lost (V-5).
    if (from === "pm") this.pmView!.setProps({});
    else this.setRawEditable(false);
    try {
      const r = await this.controller.toggleWith(a.end === undefined ? [a.pos] : [a.pos, a.end]);
      if (this.controller.active === "cm") {
        // The language follows the text: plain text when a paragraph is very long (§6.9), the file's
        // language from its name and first line, and that language's size limit (V-10).
        this.plain = plainTextFor(this.controller.cm!.doc);
        await this.refreshLanguage(true);
      }
      this.busy = false;
      this.setRawEditable(true);
      this.pmView?.setProps({});
      this.showActive();
      if (focused) (this.controller.active === "pm" ? this.pmView : this.cmView)?.focus();
      await this.restore(r.anchors[0] ?? 0, a.offset, r.anchors[1], a.fraction);
      if (from === "cm" && this.plain) this.bars.show("slow", plain("bar.longParagraph"));
      if (r.warnings.length > 0) this.bars.show("fidelity", t("bar.fidelity", { count: r.warnings.length }));
    } catch (e) {
      // All-or-nothing: the old view stays active (§5.1).
      this.busy = false;
      this.setRawEditable(true);
      this.pmView?.setProps({});
      this.message(t("error.toggle", { detail: errorText(e) }));
    }
  }

  /** A message bar (errors without actions). */
  message(text: string): void {
    this.bars.show("message", text, [], "warning");
  }
}
