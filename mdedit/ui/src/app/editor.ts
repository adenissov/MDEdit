// The document window's editor (ARCHITECTURE §5, §8.7): the two EditorViews over the
// DocController, the view toggle with caret and scroll mapping, undo routing, save, dirty flag.
//
// The controller owns the states; the views only display them (`ViewHost`) and send their own
// transactions back to it. Shell pieces (menu bar, toolbar, full status bar, dialogs) are
// milestone 6; this file has the minimum the view toggle needs: Ctrl+/, a status-bar mode field,
// and an error bar.

import { Transaction as RawTransaction } from "@codemirror/state";
import type { EditorState as RawState, Extension, Text } from "@codemirror/state";
import type { EditorView as RawView } from "@codemirror/view";
import { baseKeymap } from "prosemirror-commands";
import { keymap } from "prosemirror-keymap";
import { EditorView } from "prosemirror-view";
import { plainTextFor } from "../cm/plain.ts";
import * as cmd from "../commands.ts";
import { DocController } from "../controller/index.ts";
import type { TauriCore } from "../ipc-tauri.ts";

export type Parts = { pmHost: HTMLElement; cmHost: HTMLElement; mode: HTMLElement; bar: HTMLElement };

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
  private busy = false;
  private plain = false;

  /** Opens the editor; the raw view's code is loaded first when the document opens in raw view. */
  static async create(core: TauriCore, opened: ConstructorParameters<typeof DocController>[1], parts: Parts): Promise<AppEditor> {
    if (opened.text !== undefined) await loadRaw();
    return new AppEditor(core, opened, parts);
  }

  private constructor(
    readonly core: TauriCore,
    opened: ConstructorParameters<typeof DocController>[1],
    private readonly parts: Parts,
  ) {
    this.controller = new DocController(core, opened, { rawConfig: (doc) => this.rawConfig(doc) });
    this.controller.host = {
      pm: (state) => {
        if (this.pmView) this.pmView.updateState(state);
        else this.createPmView();
      },
      cm: (change) => {
        if (!this.cmView) this.createCmView();
        else if (change instanceof RawTransaction) this.cmView.update([change]);
        else this.cmView.setState(change);
      },
    };
    if (this.controller.pm) this.createPmView();
    if (this.controller.cm) this.createCmView();
    this.showActive();
    window.addEventListener("keydown", (e) => this.onKey(e), true);
    for (const host of [parts.pmHost, parts.cmHost]) host.addEventListener("pointerdown", () => (this.touched = true));
    parts.mode.addEventListener("click", () => void this.toggle());
  }

  // ---- views ------------------------------------------------------------------

  private rawConfig(doc: Text): Extension {
    this.plain = plainTextFor(doc);
    return rawModule?.windowRawConfig(doc) ?? [];
  }

  private createPmView(): void {
    const c = this.controller;
    this.pmView = new EditorView(this.parts.pmHost, {
      state: c.pm!,
      dispatchTransaction: (tr) => c.dispatchPm(tr),
      attributes: { class: "markdown-body", spellcheck: "true", "aria-label": "Document" },
      editable: () => !this.busy,
    });
    // The view's own plugins (keymaps) are added to the model's state.
    const keys = [
      keymap({ Enter: cmd.enter, "Shift-Enter": cmd.hardBreak, Backspace: cmd.backspace, Delete: cmd.deleteForward, Tab: cmd.indent, "Shift-Tab": cmd.outdent }),
      keymap(baseKeymap),
    ];
    c.pm = c.pm!.reconfigure({ plugins: [...keys, ...c.pm!.plugins] });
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
    this.parts.mode.textContent = raw ? (this.plain ? "Raw (plain text)" : "Raw") : "Formatted";
    this.parts.mode.title = "Switch view (Ctrl+/)";
    document.documentElement.dataset.view = raw ? "raw" : "formatted";
  }

  /** The user has clicked or typed into an editor at least once (prototype P4: before that, no
   *  programmatic focus, or the open document is never spell-checked). */
  private touched = false;

  private hasFocus(): boolean {
    const el = document.activeElement;
    return !!el && (this.parts.pmHost.contains(el) || this.parts.cmHost.contains(el));
  }

  // ---- keys -------------------------------------------------------------------

  private onKey(e: KeyboardEvent): void {
    if (e.isComposing) return;
    const key = e.key.toLowerCase();
    // Browser keys that would reload, print or search the page (§9.4): Rust turns WebView2's browser
    // accelerator keys off; this is the fallback (review F1). Find and print come with milestones 6 and 8.
    const ctrl = e.ctrlKey || e.metaKey;
    if (key === "f5" || (ctrl && !e.altKey && (key === "r" || key === "p" || key === "f"))) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (!ctrl || e.altKey) return;
    let action: (() => void) | null = null;
    if (key === "/" || e.code === "Slash") action = () => void this.toggle();
    else if (key === "s" && !e.shiftKey) action = () => void this.save();
    else if (key === "z" && !e.shiftKey) action = () => this.run(() => this.controller.undo());
    else if (key === "y" || (key === "z" && e.shiftKey)) action = () => this.run(() => this.controller.redo());
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    if (!this.busy) action();
  }

  private run(f: () => void): void {
    f();
    this.scrollCaretIntoView();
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
      this.message(`The raw view could not be loaded: ${String((e as Error)?.message ?? e)}`);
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
        // The language follows the text: plain text when a paragraph is very long (§6.9).
        const plain = plainTextFor(this.controller.cm!.doc);
        if (plain !== this.plain) {
          this.plain = plain;
          this.controller.updateRaw({ effects: rawModule!.language.reconfigure(rawModule!.languageFor(this.controller.cm!.doc)) });
        }
      }
      this.busy = false;
      this.setRawEditable(true);
      this.pmView?.setProps({});
      this.showActive();
      if (focused) (this.controller.active === "pm" ? this.pmView : this.cmView)?.focus();
      await this.restore(r.anchors[0] ?? 0, a.offset, r.anchors[1], a.fraction);
      if (from === "cm" && this.plain) this.message("This document has a very long paragraph: typing in the formatted view will be slow. Ctrl+/ returns to the raw view.");
      if (r.warnings.length > 0) this.message(`Some content cannot be written exactly as shown (${r.warnings.length} block${r.warnings.length > 1 ? "s" : ""}).`);
    } catch (e) {
      // All-or-nothing: the old view stays active (§5.1).
      this.busy = false;
      this.setRawEditable(true);
      this.pmView?.setProps({});
      this.message(`The view could not be switched: ${String((e as Error)?.message ?? e)}`);
    }
  }

  // ---- save -------------------------------------------------------------------

  async save(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const r = await this.controller.save();
      if (r.status === "error") this.message(r.message ?? r.code);
      else if (r.status !== "saved") this.message(`The file was not saved (${r.status}); choosing an encoding comes with milestone 5.`);
      else if (r.warnings.length > 0) this.message(`Saved. Some content could not be written exactly (${r.warnings.length} block${r.warnings.length > 1 ? "s" : ""}).`);
    } catch (e) {
      this.message(`The file was not saved: ${String((e as Error)?.message ?? e)}`);
    } finally {
      this.busy = false;
    }
  }

  /** The error bar. */
  message(text: string): void {
    const bar = this.parts.bar;
    bar.textContent = "";
    const span = document.createElement("span");
    span.textContent = text;
    const close = document.createElement("button");
    close.textContent = "×";
    close.title = "Close";
    close.onclick = () => (bar.hidden = true);
    bar.append(span, close);
    bar.hidden = false;
  }
}
