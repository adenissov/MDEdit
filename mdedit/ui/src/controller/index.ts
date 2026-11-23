// DocController (ARCHITECTURE §3.1, §5, §8.7): owns the two editor states, knows which one is
// canonical, hands the document over between the views (with the caret, the selection and any
// other positions the host asks for), routes undo/redo, keeps the dirty flag, and saves.
//
// It works on editor *states* and applies transactions itself, so the same code drives the
// `EditorView`s of the application (through `ViewHost`) and runs without a DOM in tests and in the
// contract runner. Every command it runs is one history event (§5.4).

import { redo as cmRedo, undo as cmUndo } from "@codemirror/commands";
import { EditorSelection, Text, Transaction as RawTransaction } from "@codemirror/state";
import type { Extension, EditorState as RawState, TransactionSpec } from "@codemirror/state";
import { closeHistory, isHistoryTransaction, redo, undo, undoDepth } from "prosemirror-history";
import { Fragment, Mark, Node as PMNode, Slice } from "prosemirror-model";
import { EditorState, Selection } from "prosemirror-state";
import type { Command, Transaction } from "prosemirror-state";
import { eolField, exceptionsOf, marksFor, sameEol } from "../cm/eol.ts";
import type { Eol, EolState } from "../cm/eol.ts";
import { convertEol as rawConvertEol, createRawState, rawSnapshot, syncTo } from "../cm/raw.ts";
import type { RawCommand } from "../cm/raw.ts";
import type { Core, DocProbe, FidelityWarning, Opened, SaveOptions, SaveResult, Snapshot, TextProbe } from "../ipc.ts";
import { Baseline } from "../pm/baseline.ts";
import { toDelta } from "../pm/delta.ts";
import { editorPlugins } from "../pm/plugins/index.ts";
import { schema } from "../pm/schema.ts";
import { BatchAttrStep, sidNodes } from "../pm/steps.ts";
import type { SidEntry } from "../pm/steps.ts";
import { cmPos, cmProbe, pmPos, pmProbe, pmSelection, pmSelectionProbes } from "./probes.ts";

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

/** The editor views of the application: told about every new state of the model. */
export interface ViewHost {
  /** The formatted view's state changed. */
  pm?(state: EditorState): void;
  /** The raw view's state changed: by this transaction, or replaced (the first state). */
  cm?(change: RawTransaction | RawState): void;
}

/** The result of a view toggle: warnings of the emit, and the extra positions mapped into the new view. */
export type Toggled = { warnings: FidelityWarning[]; anchors: number[] };

type RawSaved = { doc: Text; eol: EolState };

export class DocController {
  /** The canonical side (§3.1). */
  active: "pm" | "cm";
  private _pm?: EditorState;
  private _cm?: RawState;
  readonly baseline = new Baseline();
  /** The file's dominant line ending, as detected at load and after each save. */
  fileEol: Eol;
  /** A save that waits for an answer (`needs-encoding-choice`, `needs-lossy-confirm`). */
  pending?: SaveOptions;
  /** The application's views; none in tests and in the contract runner. */
  host?: ViewHost;
  /** Called when the dirty flag flips (§8.7). */
  onDirty?: (dirty: boolean) => void;
  /** Called after every change of the active view's document (the recovery checkpointer, §8.5). */
  onChange?: () => void;
  /** Called before the document is read for Rust (save, view switch, checkpoint): an open source
   *  editor writes its text into the document first (§6.4). */
  flush?: () => void;
  /** Whether an open source editor holds text the document does not have yet: the document counts as
   *  dirty meanwhile (title, close prompt, recovery; milestone 7 review F1). */
  pendingEdits?: () => boolean;
  /** Extensions of the raw view's `EditorView`, for a document (none without a DOM). */
  private readonly rawConfig?: (doc: Text) => Extension;
  /** The raw view as it stood right after the last handover (stale-cache test, §5.1). */
  private cmAtSync?: RawSaved;
  /** What was loaded: the view that is created later starts from it, so that its history sees
   *  the other view's edits since then as one step (B20). */
  private readonly loaded: Opened;
  /** The raw view as loaded, when the document opened in raw view. */
  private loadedCm?: RawSaved;
  private readonly core: Core;
  /** The last change of the formatted view was a command (not an undo, a redo or a handover). */
  private afterCommand = false;
  /** Clean references of the dirty flag (§8.7): the document of each view that equals the file. */
  private savedPm?: PMNode;
  private savedCm?: RawSaved;
  private wasDirty = false;
  /** The file is gone from disk (deleted or renamed outside, §8.4): dirty until the next save. */
  private forcedDirty = false;
  /** The active view's document as last seen by `checkDirty`. */
  private lastSeen?: unknown;
  /** A view handover is under way (review CF8): no command, edit, undo or redo is applied until it
   *  ends, so nothing lands in the view being left. */
  private switching = false;

  constructor(core: Core, opened: Opened, options: { rawConfig?: (doc: Text) => Extension } = {}) {
    this.core = core;
    this.rawConfig = options.rawConfig;
    this.loaded = opened;
    this.fileEol = opened.detected.eol;
    if (opened.doc) {
      this._pm = this.createPm(PMNode.fromJSON(schema, opened.doc));
      this.active = "pm";
      this.savedPm = this._pm.doc;
    } else {
      this._cm = createRawState(opened.text ?? "", opened.dominant ?? this.fileEol, opened.exceptions ?? [], this.rawConfig);
      this.active = "cm";
      this.loadedCm = this.savedCm = this.rawNow(this._cm);
    }
  }

  get pm(): EditorState | undefined {
    return this._pm;
  }

  /** Sets the formatted view's state (the contract driver sets selections this way). */
  set pm(state: EditorState | undefined) {
    this._pm = state;
    if (state) this.host?.pm?.(state);
  }

  get cm(): RawState | undefined {
    return this._cm;
  }

  set cm(state: RawState | undefined) {
    this._cm = state;
    if (state) this.host?.cm?.(state);
  }

  private applyCm(tr: RawTransaction): void {
    this._cm = tr.state;
    this.host?.cm?.(tr);
  }

  /** A rebase is being applied (§4.4 step 4): only sids change, the text and every position stay. */
  rebasing = false;

  private applyPm(tr: Transaction): void {
    this.pm = this._pm!.apply(tr);
  }

  private createPm(doc: PMNode): EditorState {
    this.baseline.register(doc);
    return EditorState.create({ doc, plugins: editorPlugins() });
  }

  private rawNow(state: RawState): RawSaved {
    return { doc: state.doc, eol: state.field(eolField) };
  }

  // ---- the dirty flag (§8.7) ----------------------------------------------------

  /** The active view's document differs from the file (or the view has no clean reference). */
  get dirty(): boolean {
    if (this.forcedDirty || this.pendingEdits?.()) return true;
    if (this.active === "pm") return !this.savedPm || !this._pm!.doc.eq(this.savedPm);
    const saved = this.savedCm;
    return !saved || !this._cm!.doc.eq(saved.doc) || !sameEol(this._cm!.field(eolField), saved.eol);
  }

  /** An open source editor changed: the dirty flag and the recovery checkpoint follow (review F1). */
  editsChanged(): void {
    this.checkDirty();
    this.onChange?.();
  }

  /** The document counts as unsaved until the next save (the file was deleted or renamed, §8.4). */
  markDirty(): void {
    this.forcedDirty = true;
    this.checkDirty();
  }

  /** The document is bound to a file again (it was renamed outside and the window follows it). */
  unmarkDirty(): void {
    this.forcedDirty = false;
    this.checkDirty();
  }

  private checkDirty(): void {
    const doc = this.active === "pm" ? this._pm?.doc : this._cm?.doc;
    const changed = doc !== this.lastSeen;
    this.lastSeen = doc;
    const dirty = this.dirty;
    if (changed || dirty !== this.wasDirty) this.onChange?.();
    if (dirty === this.wasDirty) return;
    this.wasDirty = dirty;
    this.onDirty?.(dirty);
    this.core.setDirty?.(dirty);
  }

  // ---- commands ---------------------------------------------------------------

  /**
   * Runs a formatted-view command as one undo entry. `continued`: the command continues the
   * previous one (a repeated key press), so the history may group the two as it groups typing.
   */
  run(command: Command, continued = false): boolean {
    if (this.switching || this.active !== "pm" || !this._pm) return false;
    const done = command(this._pm, (tr) => {
      this.applyPm(continued ? tr : closeHistory(tr));
      this.afterCommand ||= tr.docChanged;
    });
    this.checkDirty();
    return done;
  }

  /** Runs a raw-view command (each one isolates its own history event). */
  runRaw(command: RawCommand): boolean {
    if (this.switching || this.active !== "cm" || !this._cm) return false;
    const done = command({ state: this._cm, dispatch: (tr) => this.applyCm(tr) });
    this.checkDirty();
    return done;
  }

  /**
   * A transaction of the formatted view's own input handling (typing, the keymap's editing
   * commands): applied as it is, so ordinary typing keeps the history's grouping (§5.4).
   */
  dispatchPm(tr: Transaction): void {
    if (this.switching || this.active !== "pm" || !this._pm) return;
    this.applyPm(tr);
    if (tr.docChanged) this.afterCommand = !isHistoryTransaction(tr);
    this.checkDirty();
  }

  /** A transaction of the raw view's own input handling. */
  dispatchCm(tr: RawTransaction): void {
    if (this.switching || this.active !== "cm" || !this._cm) return;
    this.applyCm(tr);
    this.checkDirty();
  }

  /** A change of the raw view's configuration (language, theme): no edit, not in the history. */
  updateRaw(spec: TransactionSpec): void {
    if (!this._cm) return;
    this.applyCm(this._cm.update({ ...spec, annotations: RawTransaction.addToHistory.of(false) }));
  }

  /** Undo in the active view (B20). False when its history is empty. */
  undo(): boolean {
    if (this.switching) return false;
    this.afterCommand &&= this.active !== "pm";
    const done = this.active === "pm" ? undo(this._pm!, (tr) => this.applyPm(tr)) : cmUndo({ state: this._cm!, dispatch: (tr) => this.applyCm(tr) });
    this.checkDirty();
    return done;
  }

  redo(): boolean {
    if (this.switching) return false;
    this.afterCommand &&= this.active !== "pm";
    const done = this.active === "pm" ? redo(this._pm!, (tr) => this.applyPm(tr)) : cmRedo({ state: this._cm!, dispatch: (tr) => this.applyCm(tr) });
    this.checkDirty();
    return done;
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
    this.flush?.();
    if (this.active === "pm") return { kind: "delta", delta: toDelta(this._pm!.doc, this.baseline) };
    return { kind: "text", ...rawSnapshot(this._cm!) };
  }

  // ---- view switching (§5.1) --------------------------------------------------

  /** Ctrl+/. All-or-nothing: if Rust fails, the active view stays active. */
  async toggle(): Promise<FidelityWarning[]> {
    return (await this.toggleWith([])).warnings;
  }

  /**
   * Ctrl+/, carrying the selection across (§5.2) and any other positions of the active view
   * (`anchors`, e.g. the scroll anchor of §5.3): they come back as positions in the new view.
   */
  async toggleWith(anchors: number[]): Promise<Toggled> {
    this.flush?.();
    const clean = !this.dirty;
    if (this.switching) throw new Error("a view handover is already under way");
    this.switching = true;
    let r: Toggled;
    try {
      r = this.active === "pm" ? await this.toRaw(anchors) : await this.toFormatted(anchors);
    } finally {
      this.switching = false;
    }
    // The host keeps the view for a page that is reloaded (a renderer crash; review of M12).
    this.core.setView?.(this.active === "cm" ? "raw" : "formatted");
    // §8.7: after a clean handover the newly active view's document is the clean reference; after a
    // dirty one its reference stays as it was (unset, or still naming the file's content).
    if (clean && this.active === "pm") this.savedPm = this._pm!.doc;
    if (clean && this.active === "cm") this.savedCm = this.rawNow(this._cm!);
    this.checkDirty();
    return r;
  }

  private async toRaw(anchors: number[]): Promise<Toggled> {
    const pm = this._pm!;
    const probes: DocProbe[] = [...pmSelectionProbes(pm.doc, pm.selection), ...anchors.map((a) => pmProbe(pm.doc, a))];
    if (!this._cm) {
      // The raw view starts from the loaded text (the root sid names it, §4.3).
      const o = await this.core.toText({ type: "$keep", sid: (this.loaded.doc as { attrs: { sid: number } }).attrs.sid });
      this.cm = createRawState(o.text, o.dominant, o.exceptions, this.rawConfig);
    }
    const r = await this.core.toText(toDelta(pm.doc, this.baseline), probes);
    {
      // The other view's edits arrive as one undoable step; equal text changes nothing.
      const eol: EolState = { dominant: r.dominant, marks: marksFor(Text.of(r.text.split("\n")), r.exceptions) };
      if (this._cm!.doc.toString() !== r.text || !sameEol(this._cm!.field(eolField), eol)) this.applyCm(syncTo(this._cm!, r.text, eol));
    }
    const mapped = (r.probes ?? []).map((p) => cmPos(this._cm!.doc, p));
    if (mapped.length >= 2) {
      this.applyCm(this._cm!.update({ selection: EditorSelection.single(mapped[0], mapped[1]), annotations: RawTransaction.addToHistory.of(false) }));
    }
    this.cmAtSync = this.rawNow(this._cm!);
    this.active = "cm";
    return { warnings: r.warnings, anchors: mapped.slice(2) };
  }

  private async toFormatted(anchors: number[]): Promise<Toggled> {
    const cm = this._cm!;
    const probes: TextProbe[] = [cmProbe(cm.doc, cm.selection.main.anchor), cmProbe(cm.doc, cm.selection.main.head), ...anchors.map((a) => cmProbe(cm.doc, a))];
    const unchanged = this._pm && this.cmAtSync && cm.doc.eq(this.cmAtSync.doc) && sameEol(cm.field(eolField), this.cmAtSync.eol);
    let mapped: DocProbe[] = [];
    if (unchanged) {
      mapped = this.core.mapUnchanged ? await this.core.mapUnchanged(probes).catch(() => []) : [];
    } else {
      const snap = rawSnapshot(cm);
      const r = await this.core.toDoc(snap.text, snap.exceptions, snap.dominant, probes);
      if (r.evicted?.length) this.baseline.dropGenerations(r.evicted);
      mapped = r.probes ?? [];
      // A raw view converted to another ending keeps that ending for new lines.
      const eol = snap.dominant !== this.fileEol && exceptionsOf(cm).length === 0 ? snap.dominant : null;
      const next = PMNode.fromJSON(schema, r.doc);
      if (!this._pm) {
        const asLoaded = this.loadedCm && cm.doc.eq(this.loadedCm.doc) && sameEol(cm.field(eolField), this.loadedCm.eol);
        if (asLoaded) {
          // No raw edits since the load: the parse of the raw text is the loaded document.
          this.pm = this.createPm(next);
        } else {
          // The formatted view starts from the loaded text, then takes the raw edits as one step.
          const o = await this.core.toDoc(this.loaded.text ?? "", this.loaded.exceptions ?? [], this.loaded.dominant ?? this.fileEol);
          if (o.evicted?.length) this.baseline.dropGenerations(o.evicted);
          this.pm = this.createPm(PMNode.fromJSON(schema, o.doc));
        }
      }
      if (this._pm!.doc !== next) this.applyParsed(next, eol);
    }
    if (mapped.length >= 2) {
      const doc = this._pm!.doc;
      this.applyPm(this._pm!.tr.setSelection(pmSelection(doc, mapped[0], mapped[1])).setMeta("addToHistory", false));
    }
    this.cmAtSync = this.rawNow(cm);
    this.active = "pm";
    return { warnings: [], anchors: mapped.slice(2).map((p) => pmPos(this._pm!.doc, p).pos) };
  }

  /**
   * One history event that turns the document into `next`: blocks equal but for their sid get the
   * new sid (`BatchAttrStep`), the changed middle is replaced (§5.1 steps 3–4). Undoing it restores
   * the old nodes with their old sids, and so their source.
   */
  private applyParsed(next: PMNode, eol: Eol | null): void {
    const old = this._pm!.doc;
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
    const changes = from !== to || middle.length > 0;
    if (changes) {
      // The history event remembers the selection before it: put the caret where the change starts,
      // so undoing the visit leaves it at the undone change (review F7). Not an undo entry itself.
      const caret = Selection.near(old.resolve(Math.min(from + 1, old.content.size)));
      this.applyPm(this._pm!.tr.setSelection(caret).setMeta("addToHistory", false));
    }
    const tr = this._pm!.tr.step(new BatchAttrStep(entries));
    if (changes) tr.replace(from, to, new Slice(Fragment.from(middle), 0, 0));
    if (old.attrs.eol !== eol) tr.setDocAttribute("eol", eol);
    this.applyPm(closeHistory(tr));
    this.afterCommand = false;
    this.baseline.register(this._pm!.doc);
  }

  // ---- text from outside: reload and recovery (§8.4, §8.5) --------------------

  /**
   * Makes the document `text` (with its line endings) as one undoable change in the active view, the
   * way a raw → formatted handover does (§5.1 steps 3–5). With `clean` (a reload) the result is the
   * file's content, so the document is clean and Ctrl+Z brings back what the reload replaced; without
   * it (a recovered copy) the change is unsaved and Ctrl+Z shows the file's content.
   */
  async applyIncoming(text: string, dominant: Eol, exceptions: [number, Eol][], { clean }: { clean: boolean }): Promise<void> {
    if (this.active === "pm") {
      const r = await this.core.toDoc(text, exceptions, dominant);
      if (r.evicted?.length) this.baseline.dropGenerations(r.evicted);
      const next = PMNode.fromJSON(schema, r.doc);
      if (!this._pm!.doc.eq(next)) this.applyParsed(next, null);
      if (clean) {
        this.savedPm = this._pm!.doc;
        this.savedCm = undefined;
      }
    } else {
      const eol: EolState = { dominant, marks: marksFor(Text.of(text.split("\n")), exceptions) };
      if (this._cm!.doc.toString() !== text || !sameEol(this._cm!.field(eolField), eol)) this.applyCm(syncTo(this._cm!, text, eol));
      if (clean) {
        this.savedCm = this.rawNow(this._cm!);
        this.savedPm = undefined;
      }
    }
    if (clean) {
      this.fileEol = dominant;
      this.forcedDirty = false;
    }
    this.checkDirty();
  }

  /** The line endings of the document as it stands (status bar, F-4). */
  eolStatus(fileMixed: boolean): { eol: Eol; mixed: boolean } {
    if (this.active === "cm" && this._cm) {
      const f = this._cm.field(eolField);
      return { eol: f.dominant, mixed: exceptionsOf(this._cm).length > 0 };
    }
    const converted = this._pm?.doc.attrs.eol as Eol | null | undefined;
    return converted ? { eol: converted, mixed: false } : { eol: this.fileEol, mixed: fileMixed };
  }

  // ---- saving -----------------------------------------------------------------

  /** Ctrl+S, Save As, and the answers to its questions. */
  async save(options: SaveOptions = {}): Promise<SaveResult> {
    this.flush?.();
    const fromPm = this.active === "pm" ? this._pm!.doc : null;
    const fromCm = this.active === "cm" ? this.rawNow(this._cm!) : null;
    const result = await this.core.save(this.snapshot(), options);
    this.pending = result.status === "saved" || result.status === "error" ? undefined : options;
    if (result.status === "saved") {
      this.fileEol = result.eol;
      this.forcedDirty = false;
      if (result.evicted?.length) this.baseline.dropGenerations(result.evicted);
      // §8.7: the saved document is the clean reference of its view (after the rebase, which
      // changes only sids); the other view has none.
      const untouched = fromPm !== null && this._pm!.doc === fromPm;
      if (untouched && result.rebase) this.rebase(result.rebase);
      this.savedPm = fromPm ? (untouched ? this._pm!.doc : fromPm) : undefined;
      this.savedCm = fromCm ?? undefined;
      this.checkDirty();
    }
    return result;
  }

  /**
   * "Convert to UTF-8" of a file that is UTF-8 with stray bytes (B9a): the core writes the whole text
   * as UTF-8 at the next save; the document counts as changed until then, even when its text is not.
   */
  async convertToUtf8(): Promise<boolean> {
    const done = (await this.core.convertToUtf8?.()) ?? false;
    if (done) this.markDirty();
    return done;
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
  private rebase(blocks: ([number, string] | [number, string, number])[]): void {
    // An empty paragraph has no Markdown form, so the file has no block for it: it keeps its sid and
    // the other blocks still pair up (milestone 7 review F13).
    const mine = sidNodes(this._pm!.doc).filter((m) => !(m.node.type === schema.nodes.paragraph && m.node.childCount === 0));
    if (mine.length !== blocks.length || mine.some((m, i) => m.node.type.name !== blocks[i][1])) return;
    // An ordered list starts where the file says (a split list's second part, review F11).
    const starts = mine.flatMap((m, i) => (blocks[i][2] !== undefined && m.node.attrs.start !== blocks[i][2] ? [{ pos: m.pos, start: blocks[i][2]! }] : []));
    if (starts.length === 0 && mine.every((m, i) => m.node.attrs.sid === blocks[i][0])) return;
    const tr = this._pm!.tr.step(new BatchAttrStep(mine.map((m, i) => ({ pos: m.pos, sid: blocks[i][0] }))));
    for (const { pos, start } of starts) tr.setNodeAttribute(pos, "start", start);
    if (this.afterCommand && undoDepth(this._pm!) > 0) tr.setMeta("appendedTransaction", tr);
    else tr.setMeta("addToHistory", false);
    // The view redraws every block whose sid changed: it keeps what is on screen where it was (BUG-003).
    this.rebasing = true;
    try {
      this.applyPm(tr);
    } finally {
      this.rebasing = false;
    }
    this.baseline.register(this._pm!.doc);
  }
}
