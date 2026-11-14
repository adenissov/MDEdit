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

/** Where a position of the active view stands on screen: its offset from the scroller's top. */
type Anchor = { pos: number; offset: number };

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

  private hasFocus(): boolean {
    const el = document.activeElement;
    return !!el && (this.parts.pmHost.contains(el) || this.parts.cmHost.contains(el));
  }

  // ---- keys -------------------------------------------------------------------

  private onKey(e: KeyboardEvent): void {
    if (e.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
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
      const left = view.dom.getBoundingClientRect().left + parseFloat(getComputedStyle(view.dom).paddingLeft) + 2;
      const hit = view.posAtCoords({ left, top: box.top + 2 }) ?? view.posAtCoords({ left: box.left + box.width / 2, top: box.top + 8 });
      const pos = hit?.pos ?? 0;
      return { pos, offset: view.coordsAtPos(pos).top - box.top };
    }
    const view = this.cmView!;
    const box = view.scrollDOM.getBoundingClientRect();
    const head = view.state.selection.main.head;
    const at = view.coordsAtPos(head);
    if (at && at.top >= box.top && at.bottom <= box.bottom) return { pos: head, offset: at.top - box.top };
    const left = view.contentDOM.getBoundingClientRect().left + 34;
    const pos = view.posAtCoords({ x: left, y: box.top + 2 }) ?? view.lineBlockAtHeight(box.top - view.documentTop).from;
    const top = view.coordsAtPos(pos)?.top ?? view.documentTop + view.lineBlockAt(pos).top;
    return { pos, offset: top - box.top };
  }

  /** Scrolls the active view so that `pos` stands `offset` pixels below the top of the viewport. */
  private async restore(pos: number, offset: number): Promise<void> {
    if (this.controller.active === "pm") {
      const view = this.pmView!;
      const scroller = this.parts.pmHost;
      for (let i = 0; i < 4; i++) {
        const delta = view.coordsAtPos(pos).top - scroller.getBoundingClientRect().top - offset;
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
    for (let i = 0; i < 4; i++) {
      const at = view.coordsAtPos(pos);
      if (!at) {
        view.dispatch({ effects: rawModule!.scrollTo(pos, "start") });
        await frame();
        continue;
      }
      const delta = at.top - view.scrollDOM.getBoundingClientRect().top - offset;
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
    const focused = this.hasFocus();
    const from = this.controller.active;
    const a = this.anchor();
    // The old view takes no input while Rust works, so no keystroke is lost (V-5).
    if (from === "pm") this.pmView!.setProps({});
    else this.setRawEditable(false);
    try {
      const r = await this.controller.toggleWith([a.pos]);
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
      await this.restore(r.anchors[0] ?? 0, a.offset);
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
