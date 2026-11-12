// Raw view (lazy chunk): CodeMirror 6 with Markdown highlighting, own history, spell check via contentAttributes.
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, drawSelection, highlightActiveLine } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { markdown } from "@codemirror/lang-markdown";
import { invoke } from "@tauri-apps/api/core";
import { nextPaint, watchLongTasks } from "./util";

export let cmView: EditorView | null = null;

export function destroyCM() { cmView?.destroy(); cmView = null; }

export async function openCM(mount: HTMLElement, path: string, opts: { spellcheck?: boolean; settleMs?: number; plain?: boolean } = {}) {
  destroyCM();
  const t0 = performance.now();
  const buf = await invoke<ArrayBuffer>("read_text", { path });
  const t1 = performance.now();
  const text = new TextDecoder().decode(buf);
  const t2 = performance.now();
  const state = EditorState.create({
    doc: text,
    extensions: [
      history(), drawSelection(), highlightActiveLine(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      // plain: no Markdown language (lever for a giant paragraph, where Lezer re-parses the whole block per keystroke)
      ...(opts.plain ? [] : [markdown(), syntaxHighlighting(defaultHighlightStyle)]),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ spellcheck: String(opts.spellcheck ?? true) }),
    ],
  });
  const t3 = performance.now();
  cmView = new EditorView({ state, parent: mount });
  const t4 = performance.now();
  void mount.getBoundingClientRect();
  await nextPaint();
  const t5 = performance.now();
  const lt = await watchLongTasks(opts.settleMs ?? 2000);
  return { bytes: buf.byteLength, lines: state.doc.lines, ipc: t1 - t0, decode: t2 - t1, stateCreate: t3 - t2, viewCreate: t4 - t3, paint: t5 - t4, total: t5 - t0, settle: lt };
}

export function setCursorCM(where: "start" | "middle" | "end") {
  const v = cmView!;
  const len = v.state.doc.length;
  const pos = where === "start" ? 0 : where === "end" ? len : v.state.doc.lineAt(Math.floor(len / 2)).from;
  v.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
  v.focus();
  return { pos };
}

export function placeCaretCM(where: "start" | "middle" | "end") {
  const v = cmView!;
  const len = v.state.doc.length;
  const pos = where === "start" ? 0 : where === "end" ? len : v.state.doc.lineAt(Math.floor(len / 2)).from;
  v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
  return { pos };
}
export function caretCoordsCM(pos: number) {
  const c = cmView!.coordsAtPos(pos);
  return c ? { x: c.left, y: (c.top + c.bottom) / 2 } : null;
}
