import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView, type NodeView } from "prosemirror-view";
import { Node as PMNode } from "prosemirror-model";
import { history, undo, redo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { baseKeymap } from "prosemirror-commands";
import { splitListItem, liftListItem, sinkListItem } from "prosemirror-schema-list";
import { tableEditing, goToNextCell } from "prosemirror-tables";
import { invoke } from "@tauri-apps/api/core";
import { schema } from "./schema";
import { nextPaint, watchLongTasks } from "./util";

export let pmView: EditorView | null = null;

export function protoUrl(src: string): string {
  return /^https?:/i.test(src)
    ? "http://mdimg.localhost/remote?u=" + encodeURIComponent(src)
    : "http://mdimg.localhost/local?src=" + encodeURIComponent(src);
}

export const imageLog: { src: string; url: string; state: string; t: number }[] = [];

// Image node view: always through the image protocol; placeholder with alt text on error.
class ImageView implements NodeView {
  dom: HTMLElement;
  img: HTMLImageElement;
  constructor(node: PMNode) {
    this.dom = document.createElement("span");
    this.dom.className = "img";
    this.img = document.createElement("img");
    this.img.alt = node.attrs.alt;
    const url = protoUrl(node.attrs.src);
    const rec = { src: node.attrs.src, url, state: "loading", t: performance.now() };
    imageLog.push(rec);
    this.img.onload = () => { rec.state = "loaded"; this.dom.dataset.state = "loaded"; };
    this.img.onerror = () => { rec.state = "error"; this.dom.dataset.state = "blocked"; this.dom.title = "Image not loaded: " + node.attrs.src; };
    this.img.src = url;
    this.dom.appendChild(this.img);
    const ph = document.createElement("span");
    ph.className = "ph";
    ph.textContent = "\u{1F5BC} " + (node.attrs.alt || node.attrs.src);
    this.dom.appendChild(ph);
  }
  reload() { this.img.src = this.img.src.split("#")[0] + "#r" + Date.now(); }
  stopEvent() { return false; }
  ignoreMutation() { return true; }
}
const imageViews: ImageView[] = [];

export function reloadImages() { for (const v of imageViews) v.reload(); }

function plugins() {
  return [
    history(),
    keymap({
      "Mod-z": undo, "Mod-y": redo, "Mod-Shift-z": redo,
      Enter: splitListItem(schema.nodes.list_item),
      Tab: (s, d) => goToNextCell(1)(s, d) || sinkListItem(schema.nodes.list_item)(s, d),
      "Shift-Tab": (s, d) => goToNextCell(-1)(s, d) || liftListItem(schema.nodes.list_item)(s, d),
    }),
    keymap(baseKeymap),
    tableEditing(),
  ];
}

export function destroyPM() {
  pmView?.destroy();
  pmView = null;
  imageViews.length = 0;
}

export function createEmptyPM(mount: HTMLElement) {
  destroyPM();
  const doc = schema.node("doc", null, [schema.node("paragraph")]);
  pmView = new EditorView(mount, { state: EditorState.create({ doc, plugins: plugins() }), attributes: { spellcheck: "true" } });
  return pmView;
}

export interface OpenOpts { spellcheck?: boolean; cv?: boolean; settleMs?: number }

export async function openPM(mount: HTMLElement, path: string, opts: OpenOpts = {}) {
  const spell = opts.spellcheck ?? true;
  destroyPM();
  mount.classList.toggle("cv", !!opts.cv);
  const t0 = performance.now();
  const buf = await invoke<ArrayBuffer>("open_doc", { path });
  const t1 = performance.now();
  const env = JSON.parse(new TextDecoder().decode(buf));
  const t2 = performance.now();
  const doc = schema.nodeFromJSON(env.doc);
  const t3 = performance.now();
  const state = EditorState.create({ doc, plugins: plugins() });
  const t4 = performance.now();
  pmView = new EditorView(mount, {
    state,
    attributes: { spellcheck: String(spell) },
    nodeViews: { image: (n) => { const v = new ImageView(n); imageViews.push(v); return v; } },
  });
  const t5 = performance.now();
  void mount.getBoundingClientRect(); void document.body.offsetHeight; // style + layout now
  const t6 = performance.now();
  await nextPaint();
  const t7 = performance.now();
  // settle window: long tasks right after open (idle spell checking, lazy layout)
  const lt = await watchLongTasks(opts.settleMs ?? 2000);
  let textblocks = 0, nodes = 0;
  doc.descendants((n) => { nodes++; if (n.isTextblock) textblocks++; return !n.isTextblock; });
  return {
    rust: env.t, bytes: env.bytes, jsonBytes: buf.byteLength, topBlocks: doc.childCount, textblocks, nodes,
    eqAfterInit: pmView.state.doc.eq(doc),
    ipc: t1 - t0, jsonParse: t2 - t1, fromJSON: t3 - t2, stateCreate: t4 - t3, viewCreate: t5 - t4,
    layout: t6 - t5, paint: t7 - t6, total: t7 - t0, settle: lt, domNodes: mount.getElementsByTagName("*").length,
  };
}

export function setCursorPM(where: "start" | "middle" | "end"): { pos: number } {
  const v = pmView!;
  const doc = v.state.doc;
  let pos: number;
  if (where === "start") pos = 1;
  else if (where === "end") pos = doc.content.size - 1;
  else pos = Math.floor(doc.content.size / 2);
  const sel = TextSelection.near(doc.resolve(pos), where === "end" ? -1 : 1);
  v.dispatch(v.state.tr.setSelection(sel).scrollIntoView());
  v.focus();
  return { pos: sel.from };
}

export function setSpellcheckPM(on: boolean) {
  pmView?.setProps({ attributes: { spellcheck: String(on) } });
}

/** Selection + scroll without focusing (a programmatic focus() stops Chromium's whole-document spell check, P4).
 *  Returns viewport coordinates where the driver then clicks, like a user would. */
export function placeCaretPM(where: "start" | "middle" | "end") {
  const v = pmView!;
  const doc = v.state.doc;
  const pos = where === "start" ? 1 : where === "end" ? doc.content.size - 1 : Math.floor(doc.content.size / 2);
  const sel = TextSelection.near(doc.resolve(pos), where === "end" ? -1 : 1);
  v.dispatch(v.state.tr.setSelection(sel).scrollIntoView());
  const c = v.coordsAtPos(sel.from);
  return { pos: sel.from, x: c.left, y: (c.top + c.bottom) / 2 };
}
