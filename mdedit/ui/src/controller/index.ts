// DocController (ARCHITECTURE §3.1, §5): owns the formatted view (ProseMirror) and the
// raw view (CodeMirror), hands the document over between them, and keeps one undo
// history per view; a visit to the other view arrives as one undo step (B20).
import { EditorState as PMState, type Transaction } from "prosemirror-state";
import { Node as PMNode } from "prosemirror-model";
import { history, undo as pmUndo, redo as pmRedo, closeHistory } from "prosemirror-history";
import { EditorState as CMState, RangeSet, type TransactionSpec } from "@codemirror/state";
import { undo as cmUndo, redo as cmRedo } from "@codemirror/commands";
import { schema } from "../pm/schema.ts";
import { Baseline } from "../pm/baseline.ts";
import { toDelta } from "../pm/delta.ts";
import { createRaw, command, syncTo } from "../cm/raw.ts";
import { eolField, exceptionsOf, setEol, type Eol } from "../cm/eol.ts";
import type { Core, OpenRequest, OpenResult, Snapshot } from "../ipc.ts";

export class DocController {
  core: Core;
  active: "pm" | "cm" = "pm";
  pm: PMState | null = null;
  cm!: CMState;
  baseline = new Baseline();
  private pmAtSync: PMNode | null = null;
  private cmAtSync: { text: string; eol: string } | null = null;

  constructor(core: Core) {
    this.core = core;
  }

  async open(req: OpenRequest): Promise<OpenResult> {
    const r = await this.core.open(req);
    this.baseline = new Baseline();
    this.cm = createRaw(r.text, r.dominant, r.exceptions);
    this.active = r.detected.view === "raw" ? "cm" : "pm";
    this.pm = this.active === "pm" ? this.formatted(r.doc) : null;
    this.pmAtSync = this.pm?.doc ?? null;
    this.cmAtSync = this.cmKey();
    return r;
  }

  private formatted(json: unknown): PMState {
    const doc = PMNode.fromJSON(schema, json);
    this.baseline.register(doc);
    return PMState.create({ doc, plugins: [history()] });
  }

  private cmKey() {
    const f = this.cm.field(eolField);
    return { text: this.cm.doc.toString(), eol: JSON.stringify([f.dominant, f.forced, exceptionsOf(this.cm)]) };
  }

  /** Applies a formatted-view transaction (every command: one history event). */
  applyPM(tr: Transaction | null): boolean {
    if (!tr || !this.pm) return false;
    this.pm = this.pm.apply(tr);
    return true;
  }

  applyCM(spec: TransactionSpec): void {
    this.cm = this.cm.update(spec).state;
  }

  /** Ctrl+/ (§5.1): the active view's document goes to the other view through Rust. */
  async toggle(): Promise<string[]> {
    let warnings: string[] = [];
    if (this.active === "pm" && this.pm) {
      if (!this.pmAtSync || !this.pm.doc.eq(this.pmAtSync)) {
        const force = (this.pm.doc.attrs.eol as Eol | null) ?? null;
        const r = await this.core.toText(toDelta(this.pm.doc, this.baseline), force);
        warnings = r.warnings;
        const before = this.cmKey();
        const same = before.text === r.text && before.eol === JSON.stringify([r.dominant, force != null, r.exceptions]);
        if (!same) this.applyCM(syncTo(this.cm, r.text, r.dominant, r.exceptions, force != null));
      }
      this.cmAtSync = this.cmKey();
      this.active = "cm";
    } else {
      const key = this.cmKey();
      if (!this.pm || !this.cmAtSync || key.text !== this.cmAtSync.text || key.eol !== this.cmAtSync.eol) {
        const f = this.cm.field(eolField);
        const r = await this.core.toDoc(key.text, exceptionsOf(this.cm), f.dominant);
        if (!this.pm) {
          this.pm = this.formatted(r.doc);
        } else {
          const doc = PMNode.fromJSON(schema, r.doc);
          this.baseline.register(doc);
          const tr = this.pm.tr.replaceWith(0, this.pm.doc.content.size, doc.content);
          tr.setDocAttribute("sid", doc.attrs.sid).setDocAttribute("eol", f.forced ? f.dominant : null);
          this.applyPM(closeHistory(tr));
        }
      }
      this.pmAtSync = this.pm.doc;
      this.active = "pm";
    }
    return warnings;
  }

  undo(count = 1, redo = false): void {
    for (let i = 0; i < count; i++) {
      if (this.active === "pm" && this.pm) (redo ? pmRedo : pmUndo)(this.pm, (tr) => this.applyPM(tr));
      else (redo ? cmRedo : cmUndo)({ state: this.cm, dispatch: (tr) => (this.cm = tr.state) });
    }
  }

  /** "Convert line endings" (§4.9): one undoable command in either view. */
  convertEol(to: Eol): void {
    if (this.active === "pm" && this.pm) this.applyPM(closeHistory(this.pm.tr.setDocAttribute("eol", to)));
    else this.applyCM(command({ effects: setEol.of({ dominant: to, forced: true, marks: RangeSet.empty }) }));
  }

  /** The document as the active view holds it (§3.1 `snapshot`). */
  snapshot(): Snapshot {
    if (this.active === "pm" && this.pm) return { kind: "delta", delta: toDelta(this.pm.doc, this.baseline), force_eol: (this.pm.doc.attrs.eol as Eol | null) ?? null };
    const f = this.cm.field(eolField);
    return { kind: "text", text: this.cm.doc.toString(), exceptions: exceptionsOf(this.cm), dominant: f.dominant };
  }
}
