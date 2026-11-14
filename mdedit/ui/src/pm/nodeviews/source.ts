// The source editor of formulas, diagrams, HTML blocks, front matter, link definitions and raw
// blocks (ARCHITECTURE §6.4): a small CodeMirror nested in the formatted view. It is marked
// `data-nested-editor`, so the window's key handler leaves its keys alone (milestone 6 review F12):
// Ctrl+Z, Ctrl+B or Ctrl+2 typed there act in it, not on the document.
//
// One editing session is one undo entry of the document: the text is written into the node when the
// editor closes (Esc, Ctrl+Enter, Tab out, or the focus leaves it) or when the document is needed
// (save, view switch, recovery checkpoint: `flushSourceEditors`). Changes are shown in the live
// preview as they are typed (150 ms debounce, MD-1, MD-2).

import type { Extension } from "@codemirror/state";

type CM = typeof import("./source-cm.ts");
let cm: Promise<CM> | null = null;
const load = () => (cm ??= import("./source-cm.ts"));

/** Editors open now; the document asks them for their text before it is saved or handed over. */
const open = new Set<SourceEditor>();

export function flushSourceEditors(): void {
  for (const e of [...open]) e.commit(false);
}

export function sourceEditorOpen(): boolean {
  return open.size > 0;
}

/** Whether an open editor holds text not yet written into the document (the document is dirty, F-7). */
export function sourceEditorsPending(): boolean {
  for (const e of open) if (e.pending) return true;
  return false;
}

let onInput: (() => void) | null = null;
/** Called on every change in an open editor (the window: dirty flag, title, recovery checkpoints). */
export function onSourceInput(f: () => void): void {
  onInput = f;
}

export type SourceKind = "math" | "diagram" | "html" | "yaml" | "markdown" | "text";

export type SourceEditorOptions = {
  kind: SourceKind;
  text: string;
  /** The text changed (live preview). */
  onInput?(text: string): void;
  /** Write the text into the document (once per session; only when it changed). */
  onCommit(text: string): void;
  /** The editor closed (`toEditor`: give the focus back to the formatted view). */
  onClose?(toEditor: boolean): void;
  /** Select all of the text at the start (a new formula's template). */
  selectAll?: boolean;
  /** One line: Enter commits (inline formulas). */
  singleLine?: boolean;
  label: string;
};

export class SourceEditor {
  readonly dom: HTMLElement;
  private view?: import("@codemirror/view").EditorView;
  private committed: string;
  private timer?: ReturnType<typeof setTimeout>;
  private closed = false;

  constructor(private readonly o: SourceEditorOptions) {
    this.committed = o.text;
    this.dom = document.createElement("div");
    this.dom.className = "md-source-editor";
    this.dom.setAttribute("data-nested-editor", "");
    open.add(this);
    void this.start();
  }

  private async start(): Promise<void> {
    const m = await load();
    const extensions: Extension[] = await m.extensions(this.o.kind, this.o.label, this.o.singleLine ?? false, {
      onChange: (text) => {
        onInput?.();
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.o.onInput?.(text), 150);
      },
      onDone: (toEditor) => this.close(toEditor),
      onBlur: () => setTimeout(() => !this.closed && !this.dom.contains(document.activeElement) && this.close(false), 0),
    });
    if (this.closed) return;
    this.view = new m.EditorView({ parent: this.dom, state: m.EditorState.create({ doc: this.o.text, extensions }) });
    if (this.o.selectAll) this.view.dispatch({ selection: { anchor: 0, head: this.o.text.length } });
    this.view.focus();
  }

  /** The editor holds text the document does not have yet. */
  get pending(): boolean {
    return this.text !== this.committed;
  }

  get text(): string {
    return this.view?.state.doc.toString() ?? this.committed;
  }

  /** Writes the text into the document when it changed; `close`: and closes the editor. */
  commit(close: boolean): void {
    const text = this.text;
    if (text !== this.committed) {
      this.committed = text;
      this.o.onCommit(text);
    }
    if (close) this.close(false);
  }

  close(toEditor: boolean): void {
    if (this.closed) return;
    this.commit(false);
    this.closed = true;
    clearTimeout(this.timer);
    open.delete(this);
    this.view?.destroy();
    onInput?.();
    this.dom.remove();
    this.o.onClose?.(toEditor);
  }

  /** Tests: the editor is ready. */
  async ready(): Promise<void> {
    while (!this.view && !this.closed) await new Promise((r) => setTimeout(r, 10));
  }
}
