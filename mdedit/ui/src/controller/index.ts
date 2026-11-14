// DocController (ARCHITECTURE §3.1, §5): owns the two editor states, knows which one is canonical,
// hands the document over between the views, routes undo/redo, and saves.
//
// It works on editor *states* and applies transactions itself, so the same code drives an
// `EditorView` in the application and runs without a DOM in tests and in the contract runner.
// Every command it runs is one history event (§5.4).

import { redo as cmRedo, undo as cmUndo } from "@codemirror/commands";
import { Text } from "@codemirror/state";
import type { EditorState as RawState } from "@codemirror/state";
import { closeHistory, redo, undo, undoDepth } from "prosemirror-history";
import { Fragment, Mark, Node as PMNode, Slice } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import type { Command } from "prosemirror-state";
import { eolField, exceptionsOf, marksFor, sameEol } from "../cm/eol.ts";
import type { Eol, EolState } from "../cm/eol.ts";
import { convertEol as rawConvertEol, createRawState, rawSnapshot, syncTo } from "../cm/raw.ts";
import type { RawCommand } from "../cm/raw.ts";
import type { Core, FidelityWarning, Opened, SaveOptions, SaveResult, Snapshot } from "../ipc.ts";
import { Baseline } from "../pm/baseline.ts";
import { toDelta } from "../pm/delta.ts";
import { editorPlugins } from "../pm/plugins/index.ts";
import { schema } from "../pm/schema.ts";
import { BatchAttrStep, sidNodes } from "../pm/steps.ts";
import type { SidEntry } from "../pm/steps.ts";

/** Everything but the sid must match, hints included (§5.1 step 3). */
function sameButSid(a: PMNode, b: PMNode): boolean {
  if (a === b) return true;
  if (a.type !== b.type || a.childCount !== b.childCount || !Mark.sameSet(a.marks, b.marks)) return false;
  if (a.isText) return a.text === b.text;
  for (const k in a.attrs) {
    if (k !== "sid" && a.attrs[k] !== b.attrs[k] && JSON.stringify(a.attrs[k]) !== JSON.stringify(b.attrs[k])) return false;
  }
  for (let i = 0; i < a.childCount; i++) if (!sameButSid(a.child(i), b.child(i))) return false;
  return true;
}

/** For two documents equal but for their sids: the positions in `a` with the sids of `b`. */
function sidEntries(a: PMNode, pos: number, b: PMNode, out: SidEntry[]): void {
  if (a.attrs.sid !== undefined && a.attrs.sid !== b.attrs.sid) out.push({ pos, sid: b.attrs.sid });
  if (a.isTextblock || a.isLeaf) return;
  let at = pos + 1;
  for (let i = 0; i < a.childCount; i++) {
    sidEntries(a.child(i), at, b.child(i), out);
    at += a.child(i).nodeSize;
  }
}

export class DocController {
  /** The canonical side (§3.1). */
  active: "pm" | "cm";
  pm?: EditorState;
  cm?: RawState;
  readonly baseline = new Baseline();
  /** The file's dominant line ending, as detected at load and after each save. */
  fileEol: Eol;
  /** A save that waits for an answer (`needs-encoding-choice`, `needs-lossy-confirm`). */
  pending?: SaveOptions;
  /** The raw view as it stood right after the last handover (stale-cache test, §5.1). */
  private cmAtSync?: { doc: Text; eol: EolState };
  /** What was loaded: the view that is created later starts from it, so that its history sees
   *  the other view's edits since then as one step (B20). */
  private readonly loaded: Opened;
  private readonly core: Core;
  /** The last change of the formatted view was a command (not an undo, a redo or a handover). */
  private afterCommand = false;

  constructor(core: Core, opened: Opened) {
    this.core = core;
    this.loaded = opened;
    this.fileEol = opened.detected.eol;
    if (opened.doc) {
      this.pm = this.createPm(PMNode.fromJSON(schema, opened.doc));
      this.active = "pm";
    } else {
      this.cm = createRawState(opened.text ?? "", opened.dominant ?? this.fileEol, opened.exceptions ?? []);
      this.active = "cm";
    }
  }

  private createPm(doc: PMNode): EditorState {
    this.baseline.register(doc);
    return EditorState.create({ doc, plugins: editorPlugins() });
  }

  // ---- commands ---------------------------------------------------------------

  /**
   * Runs a formatted-view command as one undo entry. `continued`: the command continues the
   * previous one (a repeated key press), so the history may group the two as it groups typing.
   */
  run(command: Command, continued = false): boolean {
    if (this.active !== "pm" || !this.pm) return false;
    return command(this.pm, (tr) => {
      this.pm = this.pm!.apply(continued ? tr : closeHistory(tr));
      this.afterCommand ||= tr.docChanged;
    });
  }

  /** Runs a raw-view command (each one isolates its own history event). */
  runRaw(command: RawCommand): boolean {
    if (this.active !== "cm" || !this.cm) return false;
    return command({
      state: this.cm,
      dispatch: (tr) => {
        this.cm = tr.state;
      },
    });
  }

  /** Undo in the active view (B20). False when its history is empty. */
  undo(): boolean {
    this.afterCommand &&= this.active !== "pm";
    if (this.active === "pm") return undo(this.pm!, (tr) => (this.pm = this.pm!.apply(tr)));
    return cmUndo({ state: this.cm!, dispatch: (tr) => (this.cm = tr.state) });
  }

  redo(): boolean {
    this.afterCommand &&= this.active !== "pm";
    if (this.active === "pm") return redo(this.pm!, (tr) => (this.pm = this.pm!.apply(tr)));
    return cmRedo({ state: this.cm!, dispatch: (tr) => (this.cm = tr.state) });
  }

  /** "Convert line endings" in the active view; undoable there. */
  convertEol(to: Eol): boolean {
    if (this.active === "cm") return this.runRaw(rawConvertEol(to));
    return this.run((state, dispatch) => {
      if (state.doc.attrs.eol === to) return false;
      dispatch?.(state.tr.setDocAttribute("eol", to));
      return true;
    });
  }

  // ---- the document for Rust --------------------------------------------------

  snapshot(): Snapshot {
    if (this.active === "pm") return { kind: "delta", delta: toDelta(this.pm!.doc, this.baseline) };
    return { kind: "text", ...rawSnapshot(this.cm!) };
  }

  // ---- view switching (§5.1) --------------------------------------------------

  /** Ctrl+/. All-or-nothing: if Rust fails, the active view stays active. */
  async toggle(): Promise<FidelityWarning[]> {
    return this.active === "pm" ? this.toRaw() : this.toFormatted();
  }

  private async toRaw(): Promise<FidelityWarning[]> {
    if (!this.cm) {
      // The raw view starts from the loaded text (the root sid names it, §4.3).
      const o = await this.core.toText({ type: "$keep", sid: (this.loaded.doc as { attrs: { sid: number } }).attrs.sid });
      this.cm = createRawState(o.text, o.dominant, o.exceptions);
    }
    const r = await this.core.toText(toDelta(this.pm!.doc, this.baseline));
    {
      // The other view's edits arrive as one undoable step; equal text changes nothing.
      const eol: EolState = { dominant: r.dominant, marks: marksFor(Text.of(r.text.split("\n")), r.exceptions) };
      if (this.cm.doc.toString() !== r.text || !sameEol(this.cm.field(eolField), eol)) this.cm = syncTo(this.cm, r.text, eol).state;
    }
    this.cmAtSync = { doc: this.cm.doc, eol: this.cm.field(eolField) };
    this.active = "cm";
    return r.warnings;
  }

  private async toFormatted(): Promise<FidelityWarning[]> {
    const cm = this.cm!;
    const unchanged = this.pm && this.cmAtSync && cm.doc.eq(this.cmAtSync.doc) && sameEol(cm.field(eolField), this.cmAtSync.eol);
    if (!unchanged) {
      const snap = rawSnapshot(cm);
      const r = await this.core.toDoc(snap.text, snap.exceptions, snap.dominant);
      // A raw view converted to another ending keeps that ending for new lines.
      const eol = snap.dominant !== this.fileEol && exceptionsOf(cm).length === 0 ? snap.dominant : null;
      const next = PMNode.fromJSON(schema, r.doc);
      if (!this.pm) {
        // The formatted view starts from the loaded text, then takes the raw edits as one step.
        const o = await this.core.toDoc(this.loaded.text ?? "", this.loaded.exceptions ?? [], this.loaded.dominant ?? this.fileEol);
        this.pm = this.createPm(PMNode.fromJSON(schema, o.doc));
      }
      this.applyParsed(next, eol);
    }
    this.cmAtSync = { doc: cm.doc, eol: cm.field(eolField) };
    this.active = "pm";
    return [];
  }

  /**
   * One history event that turns the document into `next`: blocks equal but for their sid get the
   * new sid (`BatchAttrStep`), the changed middle is replaced (§5.1 steps 3–4). Undoing it restores
   * the old nodes with their old sids, and so their source.
   */
  private applyParsed(next: PMNode, eol: Eol | null): void {
    const old = this.pm!.doc;
    const max = Math.min(old.childCount, next.childCount);
    let prefix = 0;
    while (prefix < max && sameButSid(old.child(prefix), next.child(prefix))) prefix++;
    let suffix = 0;
    while (suffix < max - prefix && sameButSid(old.child(old.childCount - 1 - suffix), next.child(next.childCount - 1 - suffix))) suffix++;
    const entries: SidEntry[] = [{ pos: -1, sid: next.attrs.sid }];
    let pos = 0;
    let [from, to] = [0, old.content.size];
    for (let i = 0; i < old.childCount; i++) {
      const j = i < prefix ? i : i - old.childCount + next.childCount;
      if (i < prefix || i >= old.childCount - suffix) sidEntries(old.child(i), pos, next.child(j), entries);
      if (i === prefix) from = pos;
      pos += old.child(i).nodeSize;
      if (i === old.childCount - suffix - 1) to = pos;
    }
    if (prefix === old.childCount) from = to = old.content.size;
    else if (prefix + suffix === old.childCount) to = from;
    const middle: PMNode[] = [];
    for (let j = prefix; j < next.childCount - suffix; j++) middle.push(next.child(j));
    const tr = this.pm!.tr.step(new BatchAttrStep(entries));
    if (from !== to || middle.length > 0) tr.replace(from, to, new Slice(Fragment.from(middle), 0, 0));
    if (old.attrs.eol !== eol) tr.setDocAttribute("eol", eol);
    this.pm = this.pm!.apply(closeHistory(tr));
    this.afterCommand = false;
    this.baseline.register(this.pm.doc);
  }

  // ---- saving -----------------------------------------------------------------

  /** Ctrl+S, Save As, and the answers to its questions. */
  async save(options: SaveOptions = {}): Promise<SaveResult> {
    const fromPm = this.active === "pm" ? this.pm!.doc : null;
    const result = await this.core.save(this.snapshot(), options);
    this.pending = result.status === "saved" ? undefined : options;
    if (result.status === "saved") {
      this.fileEol = result.eol;
      if (fromPm && result.rebase && this.pm!.doc === fromPm) this.rebase(result.rebase);
    }
    return result;
  }

  /** Answers a pending question; `cancel` leaves the document and the file as they are. */
  async answer(choice: "utf8" | "overwrite" | "cancel"): Promise<SaveResult | null> {
    const pending = this.pending;
    this.pending = undefined;
    if (!pending || choice === "cancel") return null;
    return this.save({ ...pending, utf8: choice === "utf8" || pending.utf8, overwrite: choice === "overwrite" || pending.overwrite });
  }

  /**
   * Rebase (§4.4 step 4): after a save every block takes its sid in the new generation, with a
   * map-neutral transaction. Skipped when the blocks do not pair up; nothing depends on it for
   * correctness.
   *
   * The rebase is never an undo entry of its own. When the save follows an edit, it joins that
   * edit's history event: undoing the edit then also brings the old sids back, so the document is
   * pristine against the generation it was loaded from and "edit, save, undo, save" writes the
   * original bytes (B1). Otherwise it stays outside the history.
   */
  private rebase(blocks: [number, string][]): void {
    const mine = sidNodes(this.pm!.doc);
    if (mine.length !== blocks.length || mine.some((m, i) => m.node.type.name !== blocks[i][1])) return;
    if (mine.every((m, i) => m.node.attrs.sid === blocks[i][0])) return;
    const tr = this.pm!.tr.step(new BatchAttrStep(mine.map((m, i) => ({ pos: m.pos, sid: blocks[i][0] }))));
    if (this.afterCommand && undoDepth(this.pm!) > 0) tr.setMeta("appendedTransaction", tr);
    else tr.setMeta("addToHistory", false);
    this.pm = this.pm!.apply(tr);
    this.baseline.register(this.pm.doc);
  }
}
