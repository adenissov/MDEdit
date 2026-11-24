// Node views of the formatted view (ARCHITECTURE §6.4): formulas (KaTeX), diagrams (Mermaid), HTML
// blocks (sanitized), front matter, link definitions and raw blocks with their source editor; images
// through the image protocol with a placeholder; code blocks with the language picker; tables
// (their column alignment is a decoration, `pm/plugins/view.ts`). Nothing here changes the document by itself: every change is a command run
// through the controller (one undo entry), the same commands the contract driver uses.

import type { Node as PMNode } from "prosemirror-model";
import { NodeSelection } from "prosemirror-state";
import type { Command } from "prosemirror-state";
import type { Decoration, EditorView, NodeView, NodeViewConstructor } from "prosemirror-view";
import { isNetworkImage } from "../../app/images.ts";
import * as cmd from "../../commands.ts";
import { COMMON_LANGUAGES } from "../../render/highlight.ts";
import { renderTex } from "../../render/katex.ts";
import { renderDiagram } from "../../render/mermaid.ts";
import { sanitize } from "../../render/sanitize.ts";
import { detailsTags, TOGGLE_DETAILS } from "../details.ts";
import { plain, t } from "../../strings/index.ts";
import { SourceEditor } from "./source.ts";
import type { SourceKind } from "./source.ts";

export interface ViewsHost {
  /** Runs a model command as one undo entry. */
  run(c: Command): boolean;
  /** The protocol URL that shows an image source (null: the placeholder). */
  imageUrl(src: string): string | null;
  dark(): boolean;
  /** Image properties (IMG-5) for the image at `pos`. */
  imageProperties(pos: number): void;
  /** The formatted view takes the focus back (a source editor closed with Esc). */
  focus(): void;
  /** Opens or folds the `<details>` section whose opening block is at `pos` (BUG-008; not an edit). */
  toggleSection(pos: number): void;
}

/** The node views that can open their source editor, by their DOM (Enter on a selected block). */
const editable = new WeakMap<Node, { open(selectAll?: boolean): void }>();

/** The diagram blocks on screen, redrawn when the theme changes (review CF2). */
const diagrams = new Set<{ redraw(): void }>();

/** The theme changed: every diagram is drawn again in it (from the cache when it was drawn before). */
export function redrawDiagrams(): void {
  for (const d of diagrams) d.redraw();
}

/** The fold state a section's decorations give its opening block (undefined: not an opening block), and whether it closes one. */
function sectionRole(decorations: readonly Decoration[]): { fold: boolean | undefined; end: boolean } {
  let fold: boolean | undefined;
  let end = false;
  for (const d of decorations) {
    const spec = d.spec as { mdFold?: boolean; mdEnd?: boolean };
    if (spec.mdFold !== undefined) fold = spec.mdFold;
    if (spec.mdEnd) end = true;
  }
  return { fold, end };
}

/** Opens the source editor of the block or formula whose DOM is `dom`; false when it has none. */
export function openSourceEditor(dom: Node | null | undefined, selectAll = false): boolean {
  const v = dom ? editable.get(dom) : undefined;
  if (!v) return false;
  v.open(selectAll);
  return true;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

// ---- source blocks ----------------------------------------------------------

const KIND: Record<string, SourceKind> = { math_block: "math", diagram: "diagram", html_block: "html", front_matter: "yaml", link_defs: "markdown", raw_block: "text" };

class SourceBlockView implements NodeView {
  dom: HTMLElement;
  private preview: HTMLElement;
  private note: HTMLElement;
  private editor?: SourceEditor;
  private expanded = false;
  private rendered = "";
  /** A `<details>` section's opening block: whether it is open (BUG-008); undefined for other blocks. */
  private fold: boolean | undefined;
  /** The closing block of a section: shown as a faint line, not as a chip. */
  private isEnd = false;
  /** The open state of `<details>` elements wholly inside this block, by their place in it. */
  private localOpen = new Map<number, boolean>();
  /** The text of the open source editor (its live preview). */
  private editorText: string | null = null;

  constructor(
    private node: PMNode,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    private readonly host: ViewsHost,
    decorations: readonly Decoration[] = [],
  ) {
    ({ fold: this.fold, end: this.isEnd } = sectionRole(decorations));
    this.dom = el("div", `md-block md-${node.type.name.replace(/_/g, "-")}`);
    this.dom.contentEditable = "false";
    this.dom.spellcheck = false;
    this.preview = el("div", "md-block-preview");
    this.note = el("div", "md-block-note");
    this.note.hidden = true;
    this.dom.append(this.preview, this.note);
    this.dom.addEventListener("mousedown", (e) => this.onMouseDown(e));
    editable.set(this.dom, { open: (all) => this.open(all) });
    // Enter or Space on the selected block (`pm/details.ts`): its <details> opens or folds (BUG-008).
    this.dom.addEventListener(TOGGLE_DETAILS, (e) => {
      if (this.toggleDetails(null)) e.preventDefault();
    });
    if (node.type.name === "diagram") diagrams.add(this);
    this.render(cmd.sourceOf(node));
  }

  /** Draws the block again if the theme changed (review CF2); an open editor keeps its live preview. */
  redraw(): void {
    if (!this.editor) this.render(this.source);
  }

  private get source(): string {
    return cmd.sourceOf(this.node);
  }

  private onMouseDown(e: MouseEvent): void {
    if (this.editor?.dom.contains(e.target as Node)) return;
    const toggle = (e.target as HTMLElement).closest(".md-fm-toggle");
    e.preventDefault();
    // A click on a summary opens or folds its <details> (BUG-008); it neither selects nor edits the block.
    const details = e.button === 0 ? this.detailsClicked(e.target as Element) : null;
    if (details) {
      this.toggleDetails(details);
      return;
    }
    if (toggle) {
      this.expanded = !this.expanded;
      this.render(this.source);
      return;
    }
    // A click selects the block; a click on a selected block (or a double click) edits it.
    const pos = this.getPos();
    if (pos === undefined) return;
    const selected = this.dom.classList.contains("ProseMirror-selectednode");
    if (selected || e.detail >= 2) this.open();
    else {
      this.view.dispatch(this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, pos)));
      this.view.focus();
    }
  }

  /** Opens the source editor under the preview. */
  open(selectAll = false): void {
    if (this.editor) return;
    if (this.node.type.name === "front_matter") this.expanded = true;
    const kind = KIND[this.node.type.name] ?? "text";
    this.editor = new SourceEditor({
      kind,
      text: this.source,
      selectAll,
      label: plain(`source.label.${this.node.type.name}`),
      onInput: (text) => this.livePreview(text),
      onCommit: (text) => {
        const pos = this.getPos();
        if (pos !== undefined) this.host.run(cmd.setSource(pos, text));
      },
      onClose: (toEditor) => {
        this.editor = undefined;
        this.editorText = null;
        this.dom.classList.remove("md-editing");
        this.render(this.source);
        if (toEditor) {
          const pos = this.getPos();
          if (pos !== undefined && this.view.state.doc.nodeAt(pos)) this.view.dispatch(this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, pos)));
          this.host.focus();
        }
      },
    });
    this.dom.classList.add("md-editing");
    this.render(this.source);
    this.dom.append(this.editor.dom);
  }

  /** While editing: formulas, diagrams and HTML show what is being typed. */
  private livePreview(text: string): void {
    this.editorText = text;
    if (["math_block", "diagram", "html_block"].includes(this.node.type.name)) this.render(text);
  }

  private render(src: string): void {
    const type = this.node.type.name;
    const key = `${src}\u0000${this.expanded}\u0000${!!this.editor}\u0000${this.host.dark()}\u0000${this.fold}\u0000${this.isEnd}\u0000${[...this.localOpen].join(";")}`;
    if (key === this.rendered) return;
    this.rendered = key;
    this.note.hidden = true;
    const p = this.preview;
    if (type === "math_block") {
      const box = el("div", "md-math-display");
      p.replaceChildren(box);
      if (!src.trim()) box.textContent = plain("source.emptyMath");
      else void renderTex(box, src, true).then((err) => this.showNote(err));
    } else if (type === "diagram") {
      void renderDiagram(src, this.host.dark()).then((r) => {
        // A later render (another theme, newer text) already replaced this one.
        if (this.rendered !== key) return;
        if ("svg" in r) {
          const box = el("div", "md-diagram-svg");
          box.innerHTML = r.svg;
          p.replaceChildren(box);
          this.showNote(null);
        } else {
          // A parse error keeps the last good picture (§6.4).
          if (!p.firstChild) p.replaceChildren(el("pre", "md-source", src));
          this.showNote(t("source.diagramError", { detail: r.error.split("\n")[0] }));
        }
      });
    } else if (type === "html_block") {
      const box = el("div", "md-html-rendered");
      box.innerHTML = sanitize(src);
      this.showDetails(box, src);
      if (!box.textContent?.trim() && !box.querySelector("img, hr, br, table")) {
        // The closing block of a section renders to nothing: a faint line marks the section's end and
        // can still be clicked to edit it (BUG-008). A truly empty block keeps its chip (milestone 7).
        if (this.isEnd) {
          const line = el("div", "md-details-end-line");
          line.title = plain("source.detailsEnd");
          box.replaceChildren(line);
        } else box.replaceChildren(el("code", "md-html-chip", src.trim().slice(0, 80) || "HTML"));
      }
      // Links in the document never navigate the window (§9.3).
      for (const a of box.querySelectorAll("a")) a.addEventListener("click", (e) => e.preventDefault());
      this.imagesIn(box);
      p.replaceChildren(box);
    } else if (type === "front_matter") {
      const head = el("button", "md-fm-toggle", `${this.expanded ? "▾" : "▸"} ${plain("source.metadata")}`);
      head.type = "button";
      head.tabIndex = -1;
      head.setAttribute("aria-expanded", String(this.expanded));
      const parts: HTMLElement[] = [head];
      if (this.expanded && !this.editor) parts.push(el("pre", "md-source md-fm-source", src || " "));
      p.replaceChildren(...parts);
    } else if (type === "link_defs") {
      const n = src.split("\n").filter((l) => /^\s{0,3}\[[^\]]+\]:/.test(l)).length;
      p.replaceChildren(el("span", "md-chip", t("source.linkDefs", { count: n })));
    } else {
      p.replaceChildren(el("pre", "md-source md-raw-source", src));
    }
  }

  /** The `<details>` elements of the rendered block, in order. */
  private detailsIn(box: Element | null): HTMLDetailsElement[] {
    return box ? [...box.querySelectorAll("details")] : [];
  }

  /**
   * The `<details>` of a section's opening block (the one its tag leaves open) shows the section's
   * state; those wholly inside the block show their own (folded unless `open`). Only the `open`
   * property of the sanitized elements is set; no attribute of the file becomes live.
   */
  private showDetails(box: HTMLElement, src: string): void {
    const all = this.detailsIn(box);
    if (all.length === 0) return;
    const own = this.sectionDetails(all, src);
    all.forEach((d, i) => {
      if (d === own) d.open = !!this.fold;
      else if (this.localOpen.has(i)) d.open = this.localOpen.get(i)!;
      // The summary is no Tab stop inside the editor: the block is reached with the arrow keys.
      const summary = d.querySelector(":scope > summary");
      if (summary instanceof HTMLElement) summary.tabIndex = -1;
    });
    // A click on a summary does not toggle it by itself: the state is the view's (above).
    box.addEventListener("click", (e) => {
      const t = e.target as Element;
      if (t.closest?.("summary") || t instanceof HTMLDetailsElement) e.preventDefault();
    });
  }

  /** The `<details>` element of a section's opening block, by its tag's place in the block. */
  private sectionDetails(all: HTMLDetailsElement[], src: string): HTMLDetailsElement | null {
    if (this.fold === undefined) return null;
    const tags = detailsTags(src);
    const i = tags.opens[0]?.ordinal;
    if (i === undefined) return null;
    return tags.total === all.length ? all[i] : (all[all.length - 1] ?? null);
  }

  /** The `<details>` whose summary (or default summary) the click is on. */
  private detailsClicked(target: Element): HTMLDetailsElement | null {
    if (this.node.type.name !== "html_block" || !this.preview.contains(target)) return null;
    const summary = target.closest("summary");
    if (summary && this.preview.contains(summary) && summary.parentElement instanceof HTMLDetailsElement) return summary.parentElement;
    // No <summary>: the browser draws its "Details" label as part of the details element itself.
    if (target instanceof HTMLDetailsElement && !target.querySelector(":scope > summary") && !target.open) return target;
    return null;
  }

  /** Opens or folds `details` (null: the section's, else the block's first); false when there is none. */
  private toggleDetails(details: HTMLDetailsElement | null): boolean {
    if (this.node.type.name !== "html_block") return false;
    const all = this.detailsIn(this.preview.querySelector(".md-html-rendered"));
    const own = this.sectionDetails(all, this.editorText ?? this.source);
    const target = details ?? own ?? all[0] ?? null;
    if (!target) return false;
    if (target === own) {
      const pos = this.getPos();
      if (pos !== undefined) this.host.toggleSection(pos);
      return true;
    }
    // A <details> wholly inside the block: its state is this view's own.
    const i = all.indexOf(target);
    this.localOpen.set(i, !target.open);
    target.open = !target.open;
    this.rendered = "";
    this.render(this.editorText ?? this.source);
    return true;
  }

  private showNote(text: string | null): void {
    this.note.hidden = !text;
    this.note.textContent = text ?? "";
  }

  /** Images in sanitized HTML already point at the protocol; a failed one shows its alt text. */
  private imagesIn(box: HTMLElement): void {
    for (const img of box.querySelectorAll("img")) {
      img.addEventListener("error", () => img.replaceWith(placeholder(img.getAttribute("alt") ?? "", img.getAttribute("src") ?? "")), { once: true });
      if (!img.getAttribute("src")) img.replaceWith(placeholder(img.getAttribute("alt") ?? "", ""));
    }
  }

  update(node: PMNode, decorations: readonly Decoration[] = []): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    ({ fold: this.fold, end: this.isEnd } = sectionRole(decorations));
    // While its source is edited, the preview shows what is typed, in the section's state.
    this.render(this.editorText ?? this.source);
    return true;
  }

  selectNode(): void {
    this.dom.classList.add("ProseMirror-selectednode");
  }

  deselectNode(): void {
    this.dom.classList.remove("ProseMirror-selectednode");
  }

  stopEvent(e: Event): boolean {
    return !!this.editor?.dom.contains(e.target as Node) || e.type === "mousedown";
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    diagrams.delete(this);
    this.editor?.close(false);
  }
}

// ---- inline formulas ---------------------------------------------------------

class MathInlineView implements NodeView {
  dom: HTMLElement;
  private box: HTMLElement;
  private editor?: SourceEditor;
  private shown = "";

  constructor(
    private node: PMNode,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    private readonly host: ViewsHost,
  ) {
    this.dom = el("span", "md-math-inline");
    this.dom.contentEditable = "false";
    this.dom.spellcheck = false;
    this.box = el("span", "md-math-render");
    this.dom.append(this.box);
    this.dom.addEventListener("mousedown", (e) => {
      if (this.editor?.dom.contains(e.target as Node)) return;
      e.preventDefault();
      this.open();
    });
    editable.set(this.dom, { open: (all) => this.open(all) });
    this.render(node.attrs.tex);
  }

  private render(tex: string): void {
    const key = `${tex}\u0000${this.node.attrs.display}`;
    if (key === this.shown) return;
    this.shown = key;
    if (!tex.trim()) this.box.textContent = "$ $";
    else void renderTex(this.box, tex, !!this.node.attrs.display);
  }

  open(selectAll = false): void {
    if (this.editor) return;
    this.editor = new SourceEditor({
      kind: "math",
      text: this.node.attrs.tex,
      singleLine: true,
      selectAll,
      label: plain("source.label.math_inline"),
      onInput: (tex) => this.render(tex),
      onCommit: (tex) => {
        const pos = this.getPos();
        if (pos !== undefined) this.host.run(cmd.setNodeAttrs(pos, { tex }));
      },
      onClose: (toEditor) => {
        this.editor = undefined;
        this.dom.classList.remove("md-editing");
        this.shown = "";
        this.render(this.node.attrs.tex);
        if (toEditor) {
          const pos = this.getPos();
          if (pos !== undefined && this.view.state.doc.nodeAt(pos)) this.view.dispatch(this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, pos)));
          this.host.focus();
        }
      },
    });
    this.editor.dom.classList.add("md-popover");
    this.dom.classList.add("md-editing");
    this.dom.append(this.editor.dom);
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    if (!this.editor) this.render(node.attrs.tex);
    return true;
  }

  selectNode(): void {
    this.dom.classList.add("ProseMirror-selectednode");
  }

  deselectNode(): void {
    this.dom.classList.remove("ProseMirror-selectednode");
  }

  stopEvent(e: Event): boolean {
    return !!this.editor?.dom.contains(e.target as Node) || e.type === "mousedown";
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.editor?.close(false);
  }
}

// ---- images -------------------------------------------------------------------

/** The placeholder of an image that is not shown; a network image of another computer says why (SP-2). */
function placeholder(alt: string, src: string): HTMLElement {
  const p = el("span", "md-image-missing", alt || src.split(/[\\/]/).pop() || plain("image.missing"));
  p.title = isNetworkImage(src) ? `${src}\n${plain("image.networkBlocked")}` : src;
  p.setAttribute("role", "img");
  p.setAttribute("aria-label", alt || plain("image.missing"));
  return p;
}

class ImageView implements NodeView {
  dom: HTMLElement;
  private shown = "";

  constructor(
    private node: PMNode,
    private readonly getPos: () => number | undefined,
    private readonly host: ViewsHost,
  ) {
    this.dom = el("span", "md-image");
    this.dom.contentEditable = "false";
    this.dom.addEventListener("dblclick", (e) => {
      e.preventDefault();
      const pos = this.getPos();
      if (pos !== undefined) this.host.imageProperties(pos);
    });
    this.render();
  }

  private render(): void {
    const a = this.node.attrs;
    const key = JSON.stringify([a.src, a.alt, a.title, a.width]);
    if (key === this.shown) return;
    this.shown = key;
    const url = this.host.imageUrl(a.src);
    if (!url) {
      this.dom.replaceChildren(placeholder(a.alt, a.src));
      return;
    }
    const img = el("img");
    img.src = url;
    img.alt = a.alt;
    if (a.title) img.title = a.title;
    if (a.width) img.setAttribute("width", String(a.width));
    img.draggable = false;
    img.addEventListener("error", () => img.isConnected && img.replaceWith(placeholder(a.alt, a.src)), { once: true });
    if (/^https?:/i.test(a.src)) img.dataset.remote = "";
    this.dom.replaceChildren(img);
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.render();
    return true;
  }

  stopEvent(e: Event): boolean {
    return e.type === "dblclick";
  }

  ignoreMutation(): boolean {
    return true;
  }
}

// ---- code blocks ------------------------------------------------------------

let datalist: HTMLDataListElement | null = null;
function languageList(): string {
  if (!datalist) {
    datalist = el("datalist");
    datalist.id = "md-languages";
    for (const l of COMMON_LANGUAGES) datalist.append(Object.assign(el("option"), { value: l }));
    document.body.append(datalist);
  }
  return datalist.id;
}

class CodeBlockView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private input: HTMLInputElement;
  private head: HTMLElement;

  constructor(
    private node: PMNode,
    private readonly getPos: () => number | undefined,
    private readonly host: ViewsHost,
  ) {
    this.dom = el("div", "md-code-block");
    const head = (this.head = el("div", "md-code-head"));
    head.contentEditable = "false";
    this.input = el("input", "md-code-lang");
    this.input.setAttribute("list", languageList());
    this.input.placeholder = plain("code.language");
    this.input.setAttribute("aria-label", plain("code.languageLabel"));
    this.input.spellcheck = false;
    this.input.value = node.attrs.info;
    const commit = () => {
      const pos = this.getPos();
      const value = this.input.value.trim();
      if (pos !== undefined && value !== this.node.attrs.info) this.host.run(cmd.setCodeLanguage(pos, value));
    };
    this.input.addEventListener("change", commit);
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === "Escape") {
        e.preventDefault();
        if (e.key === "Enter") commit();
        else this.input.value = this.node.attrs.info;
        this.host.focus();
      }
    });
    head.append(this.input);
    const pre = el("pre");
    pre.spellcheck = false;
    // The pre itself holds the text: WebView2 types into an empty block next to a code element inside
    // it, outside what ProseMirror would read (milestone 7 e2e: typing into a new code block was lost).
    this.contentDOM = pre;
    this.dom.append(head, pre);
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    if (document.activeElement !== this.input) this.input.value = node.attrs.info;
    return true;
  }

  stopEvent(e: Event): boolean {
    return e.target === this.input;
  }

  ignoreMutation(m: { target: Node; type: string }): boolean {
    // Only the language picker is the view's own; everything else (also text the browser puts next to
    // the code element of an empty block) is ProseMirror's to read.
    return m.type !== "selection" && this.head.contains(m.target);
  }
}

/** The node views of the formatted view. */
export function nodeViews(host: ViewsHost): Record<string, NodeViewConstructor> {
  const source: NodeViewConstructor = (node, view, getPos, decorations) => new SourceBlockView(node, view, getPos, host, decorations);
  return {
    math_block: source,
    diagram: source,
    html_block: source,
    front_matter: source,
    link_defs: source,
    raw_block: source,
    math_inline: (node, view, getPos) => new MathInlineView(node, view, getPos, host),
    image: (node, _view, getPos) => new ImageView(node, getPos, host),
    code_block: (node, _view, getPos) => new CodeBlockView(node, getPos, host),
  };
}
