// The command registry (ARCHITECTURE §6.6): every command of the menus, the toolbar, the context
// menus and the keymap is one entry here — its label (a key of the strings file), its shortcut, what
// it does in each view, and whether it is enabled and active right now. The menu bar, the toolbar,
// the context menus and the keyboard all dispatch command ids, so they cannot disagree (UI-2, UI-5,
// UI-7), and the shortcuts the menus show are this data.
//
// What a command does is the editor model's own command: `commands.ts` in formatted view and
// `cm/raw.ts` / `cm/format.ts` in raw view, run through the `DocController` — the same functions the
// contract runner drives (BRIEF §4).
//
// Commands that a later milestone builds are listed with `later` and stay disabled.

import { selectAll as rawSelectAll } from "@codemirror/commands";
import { selectAll } from "prosemirror-commands";
import type { Mark, MarkType, Node as PMNode, NodeType } from "prosemirror-model";
import type { EditorState } from "prosemirror-state";
import * as cmd from "../commands.ts";
import { rawCodeBlock, rawEmphasis, rawIndent, rawInsertLines, rawLinePrefix, rawWrap } from "../cm/format.ts";
import type { RawCommand } from "../cm/raw.ts";
import type { Eol } from "../cm/eol.ts";
import { schema } from "../pm/schema.ts";
import { keyText, shortcutLetter } from "./keys.ts";

const { nodes, marks } = schema;

/** What a command needs from the window (implemented by `Shell`). */
export interface ShellApi {
  readonly view: "pm" | "cm";
  /** The formatted view's state (when it is the active view). */
  readonly pm?: EditorState;
  /** Runs a formatted-view command through the controller (one undo entry). */
  runPm(c: import("prosemirror-state").Command): boolean;
  /** Runs a raw-view command through the controller (one undo entry). */
  runCm(c: RawCommand): boolean;
  undo(): void;
  redo(): void;
  clipboard(action: "cut" | "copy"): void;
  paste(plain: boolean): Promise<void>;
  toggleView(to?: "pm" | "cm"): Promise<void>;
  find(replace: boolean): void;
  insertLink(): Promise<void>;
  /** Insert > Image (IMG-4) and Image Properties (IMG-5, the image at `pos`). */
  insertImage(): Promise<void>;
  imageProperties(pos?: number): Promise<void>;
  /** Insert > Table: the grid picker (CMD-14). */
  insertTable(): Promise<void>;
  /** Insert > Code Block: the language picker (CMD-16). */
  insertCodeBlock(): Promise<void>;
  /** Insert > Math, Diagram, Front Matter: the block (or formula), then its source editor. */
  insertSource(kind: "mathInline" | "mathBlock" | "diagram" | "frontMatter"): void;
  editLink(): Promise<void>;
  openLink(): Promise<void>;
  settingsDialog(): Promise<void>;
  /** File > Export > HTML / PDF / DOCX, File > Print, File > Page Setup (§10). */
  exportAs(format: "html" | "pdf" | "docx"): Promise<void>;
  print(): Promise<void>;
  pageSetupDialog(): Promise<void>;
  shortcutsDialog(): Promise<void>;
  aboutDialog(): Promise<void>;
  readonly settings: UiSettings;
  setSettings(patch: SettingsPatch): Promise<void>;
  zoomStep(dir: 1 | -1): void;
  convertEol(to: Eol): void;
  /** The context menu's target (a table, an alert), set when the menu was built. */
  readonly target: Target;
  readonly hasFile: boolean;
  /** The document has unsaved changes (§8.7). */
  readonly dirty: boolean;
  files: {
    newWindow(): void;
    open(): void;
    save(): void;
    saveAs(): void;
    close(): void;
    exit(): void;
  };
}

export type SettingsPatch = Partial<Omit<UiSettings, "raw">> & { raw?: Partial<UiSettings["raw"]> };

export type UiSettings = {
  theme: "system" | "light" | "dark";
  zoom: number;
  showToolbar: boolean;
  showStatusBar: boolean;
  raw: { lineNumbers: boolean; wordWrap: boolean };
  /** Convert Markdown as I type (§5.3). */
  convertTyping: boolean;
  /** The folder pasted and copied images go to, inside the document's folder (IMG-2). */
  imagesFolder: string;
  /** Always load remote images (IMG-6). */
  alwaysLoadRemote: boolean;
  /** Page Setup (EX-2, EX-4): paper, orientation, margins in mm (top, right, bottom, left), the title
   *  at the top and the page number at the bottom of each page. */
  pageSetup: { size: "a4" | "letter"; landscape: boolean; margins: [number, number, number, number]; header: boolean; footer: boolean };
};

/** What a right-click was on (formatted view). */
export type Target = { table?: { pos: number; row: number; col: number }; alert?: number; link?: { from: number; to: number; href: string }; image?: number; task?: number };

export type Command = {
  id: string;
  /** A key of the strings file; `&` marks the access key. */
  label: string;
  /** Shortcuts, as shown in menus and matched on key presses ("Ctrl+Shift+7"). The first is shown. */
  keys?: string[];
  /** The keys are the editor's or the browser's own (Ctrl+C, Tab): shown, never intercepted. */
  native?: boolean;
  /** A check box or a radio item in a menu. */
  kind?: "check" | "radio";
  run(s: ShellApi): void | Promise<void>;
  enabled?(s: ShellApi): boolean;
  /** Checked (menu) or pressed (toolbar), UI-5. */
  active?(s: ShellApi): boolean;
  /** Built by a later milestone: shown, disabled. */
  later?: 7 | 8 | 9;
};

// ---- formatting state (UI-5) ------------------------------------------------

function markActive(state: EditorState, type: MarkType): boolean {
  const { from, to, empty, $from } = state.selection;
  if (empty) return !!type.isInSet(state.storedMarks ?? $from.marks());
  return state.doc.rangeHasMark(from, to, type);
}

/** The text block at the start of the selection. */
function block(state: EditorState): PMNode {
  return state.selection.$from.parent;
}

/** The nearest ancestor of the selection's start with one of these types. */
function ancestor(state: EditorState, ...types: NodeType[]): { node: PMNode; pos: number } | null {
  const $from = state.selection.$from;
  for (let d = $from.depth; d > 0; d--) {
    if (types.includes($from.node(d).type)) return { node: $from.node(d), pos: $from.before(d) };
  }
  return null;
}

function listKind(state: EditorState): "bullet" | "ordered" | "task" | null {
  const item = ancestor(state, nodes.list_item);
  const list = ancestor(state, nodes.bullet_list, nodes.ordered_list);
  if (!list) return null;
  if (item?.node.attrs.checked !== null && item?.node.attrs.checked !== undefined) return "task";
  return list.node.type === nodes.ordered_list ? "ordered" : "bullet";
}

/** A formatted-view command is enabled when it would apply (a dry run). */
const can = (s: ShellApi, c: import("prosemirror-state").Command) => (s.view === "pm" && s.pm ? c(s.pm) : false);

// ---- the commands -----------------------------------------------------------

type Spec = Omit<Command, "id">;

const fmt = (name: string, label: string, keys: string[] | undefined, raw: RawCommand | null, type: MarkType): Spec => ({
  label,
  keys,
  run: (s) => void (s.view === "pm" ? s.runPm(cmd.toggleFormat(name)) : raw && s.runCm(raw)),
  enabled: (s) => (s.view === "pm" ? can(s, cmd.toggleFormat(name)) : raw !== null),
  active: (s) => s.view === "pm" && !!s.pm && markActive(s.pm, type),
});

const heading = (level: number): Spec => ({
  label: `cmd.format.h${level}`,
  keys: [`Ctrl+${level}`],
  kind: "radio",
  run: (s) => void (s.view === "pm" ? s.runPm(cmd.setTextBlock("heading", level)) : s.runCm(rawLinePrefix("heading", level))),
  enabled: (s) => s.view === "cm" || can(s, cmd.setTextBlock("heading", level)) || (!!s.pm && block(s.pm).type === nodes.heading && block(s.pm).attrs.level === level),
  active: (s) => s.view === "pm" && !!s.pm && block(s.pm).type === nodes.heading && block(s.pm).attrs.level === level,
});

const list = (kind: "bullet" | "ordered" | "task", label: string, keys?: string[]): Spec => ({
  label,
  keys,
  run: (s) => void (s.view === "pm" ? s.runPm(listKind(s.pm!) === kind ? cmd.liftOut : cmd.wrap(kind === "bullet" ? "bullet_list" : kind === "ordered" ? "ordered_list" : "task_list")) : s.runCm(rawLinePrefix(kind))),
  enabled: (s) => s.view === "cm" || listKind(s.pm!) === kind || can(s, cmd.wrap(kind === "bullet" ? "bullet_list" : kind === "ordered" ? "ordered_list" : "task_list")),
  active: (s) => s.view === "pm" && !!s.pm && listKind(s.pm) === kind,
});

const inTable = (s: ShellApi) => s.view === "pm" && !!s.target.table;
const tableCmd = (label: string, make: (t: NonNullable<Target["table"]>) => import("prosemirror-state").Command): Spec => ({
  label,
  run: (s) => void (s.target.table && s.runPm(make(s.target.table))),
  enabled: (s) => inTable(s) && can(s, make(s.target.table!)),
});

const later = (label: string, m: 7 | 8 | 9, keys?: string[]): Spec => ({ label, keys, later: m, run: () => undefined, enabled: () => false });

const ALERTS = ["note", "tip", "important", "warning", "caution"] as const;

const SPECS: Record<string, Spec> = {
  // File
  "file.new": { label: "menu.file.new", keys: ["Ctrl+N"], run: (s) => s.files.newWindow() },
  "file.open": { label: "menu.file.open", keys: ["Ctrl+O"], run: (s) => s.files.open() },
  "file.save": { label: "menu.file.save", keys: ["Ctrl+S"], run: (s) => s.files.save() },
  "file.saveAs": { label: "menu.file.saveAs", keys: ["Ctrl+Shift+S"], run: (s) => s.files.saveAs() },
  "file.exportHtml": { label: "cmd.export.html", run: (s) => s.exportAs("html") },
  "file.exportPdf": { label: "cmd.export.pdf", run: (s) => s.exportAs("pdf") },
  "file.exportDocx": { label: "cmd.export.docx", run: (s) => s.exportAs("docx") },
  "file.pageSetup": { label: "cmd.file.pageSetup", run: (s) => s.pageSetupDialog() },
  "file.print": { label: "cmd.file.print", keys: ["Ctrl+P"], run: (s) => s.print() },
  "file.settings": { label: "cmd.file.settings", run: (s) => s.settingsDialog() },
  "file.close": { label: "menu.file.close", keys: ["Alt+F4"], native: true, run: (s) => s.files.close() },
  "file.exit": { label: "menu.file.exit", run: (s) => s.files.exit() },

  // Edit
  "edit.undo": { label: "cmd.edit.undo", keys: ["Ctrl+Z"], run: (s) => s.undo() },
  "edit.redo": { label: "cmd.edit.redo", keys: ["Ctrl+Y", "Ctrl+Shift+Z"], run: (s) => s.redo() },
  "edit.cut": { label: "cmd.edit.cut", keys: ["Ctrl+X"], native: true, run: (s) => s.clipboard("cut") },
  "edit.copy": { label: "cmd.edit.copy", keys: ["Ctrl+C"], native: true, run: (s) => s.clipboard("copy") },
  "edit.paste": { label: "cmd.edit.paste", keys: ["Ctrl+V"], native: true, run: (s) => s.paste(false) },
  "edit.pastePlain": { label: "cmd.edit.pastePlain", keys: ["Ctrl+Shift+V"], native: true, run: (s) => s.paste(true) },
  "edit.selectAll": { label: "cmd.edit.selectAll", keys: ["Ctrl+A"], native: true, run: (s) => void (s.view === "pm" ? s.runPm(selectAll) : s.runCm(rawSelectAll)) },
  "edit.find": { label: "cmd.edit.find", keys: ["Ctrl+F"], run: (s) => s.find(false) },
  "edit.replace": { label: "cmd.edit.replace", keys: ["Ctrl+H"], run: (s) => s.find(true) },
  "edit.eolCrlf": { label: "cmd.edit.eolCrlf", kind: "radio", run: (s) => s.convertEol("CRLF") },
  "edit.eolLf": { label: "cmd.edit.eolLf", kind: "radio", run: (s) => s.convertEol("LF") },

  // Format
  "format.paragraph": {
    label: "cmd.format.paragraph",
    keys: ["Ctrl+0"],
    kind: "radio",
    run: (s) => void (s.view === "pm" ? s.runPm(cmd.setTextBlock("paragraph")) : s.runCm(rawLinePrefix("paragraph"))),
    enabled: (s) => s.view === "cm" || can(s, cmd.setTextBlock("paragraph")) || (!!s.pm && block(s.pm).type === nodes.paragraph),
    active: (s) => s.view === "pm" && !!s.pm && block(s.pm).type === nodes.paragraph && !ancestor(s.pm, nodes.blockquote, nodes.alert),
  },
  "format.h1": heading(1),
  "format.h2": heading(2),
  "format.h3": heading(3),
  "format.h4": heading(4),
  "format.h5": heading(5),
  "format.h6": heading(6),
  "format.codeBlock": {
    label: "cmd.format.codeBlock",
    kind: "radio",
    run: (s) => void (s.view === "pm" ? s.runPm(cmd.setCodeBlock) : s.runCm(rawCodeBlock)),
    enabled: (s) => s.view === "cm" || can(s, cmd.setCodeBlock),
    active: (s) => s.view === "pm" && !!s.pm && block(s.pm).type === nodes.code_block,
  },
  "format.bold": fmt("bold", "cmd.format.bold", ["Ctrl+B"], rawEmphasis("bold"), marks.strong),
  "format.italic": fmt("italic", "cmd.format.italic", ["Ctrl+I"], rawEmphasis("italic"), marks.em),
  "format.strike": fmt("strike", "cmd.format.strike", ["Ctrl+Shift+X"], rawWrap("~~"), marks.strike),
  "format.underline": fmt("underline", "cmd.format.underline", ["Ctrl+U"], rawWrap("<ins>", "</ins>"), marks.underline),
  "format.sub": fmt("sub", "cmd.format.sub", undefined, rawWrap("<sub>", "</sub>"), marks.sub),
  "format.sup": fmt("sup", "cmd.format.sup", undefined, rawWrap("<sup>", "</sup>"), marks.sup),
  "format.code": fmt("code", "cmd.format.code", ["Ctrl+E"], rawWrap("`"), marks.code),
  "format.quote": {
    label: "cmd.format.quote",
    keys: ["Ctrl+Shift+."],
    run: (s) => void (s.view === "pm" ? s.runPm(ancestor(s.pm!, nodes.blockquote) ? cmd.liftOut : cmd.wrap("quote")) : s.runCm(rawLinePrefix("quote"))),
    enabled: (s) => s.view === "cm" || !!ancestor(s.pm!, nodes.blockquote) || can(s, cmd.wrap("quote")),
    active: (s) => s.view === "pm" && !!s.pm && !!ancestor(s.pm, nodes.blockquote),
  },
  "format.bulletList": list("bullet", "cmd.format.bulletList", ["Ctrl+Shift+8"]),
  "format.orderedList": list("ordered", "cmd.format.orderedList", ["Ctrl+Shift+7"]),
  "format.taskList": list("task", "cmd.format.taskList"),
  "format.indent": {
    label: "cmd.format.indent",
    keys: ["Tab"],
    native: true,
    run: (s) => void (s.view === "pm" ? s.runPm(cmd.indent) : s.runCm(rawIndent(1))),
    enabled: (s) => s.view === "cm" || can(s, cmd.indent),
  },
  "format.outdent": {
    label: "cmd.format.outdent",
    keys: ["Shift+Tab"],
    native: true,
    run: (s) => void (s.view === "pm" ? s.runPm(cmd.outdent) : s.runCm(rawIndent(-1))),
    enabled: (s) => s.view === "cm" || can(s, cmd.outdent),
  },
  "table.rowAbove": tableCmd("cmd.table.rowAbove", (t) => cmd.tableInsertRow(t.pos, t.row, "above")),
  "table.rowBelow": tableCmd("cmd.table.rowBelow", (t) => cmd.tableInsertRow(t.pos, t.row, "below")),
  "table.colLeft": tableCmd("cmd.table.colLeft", (t) => cmd.tableInsertColumn(t.pos, t.col, "left")),
  "table.colRight": tableCmd("cmd.table.colRight", (t) => cmd.tableInsertColumn(t.pos, t.col, "right")),
  "table.deleteRow": tableCmd("cmd.table.deleteRow", (t) => cmd.tableDeleteRow(t.pos, t.row)),
  "table.deleteCol": tableCmd("cmd.table.deleteCol", (t) => cmd.tableDeleteColumn(t.pos, t.col)),
  "table.alignLeft": tableCmd("cmd.table.alignLeft", (t) => cmd.tableSetAlign(t.pos, t.col, "left")),
  "table.alignCenter": tableCmd("cmd.table.alignCenter", (t) => cmd.tableSetAlign(t.pos, t.col, "center")),
  "table.alignRight": tableCmd("cmd.table.alignRight", (t) => cmd.tableSetAlign(t.pos, t.col, "right")),
  "table.alignNone": tableCmd("cmd.table.alignNone", (t) => cmd.tableSetAlign(t.pos, t.col, "none")),
  "table.delete": tableCmd("cmd.table.delete", (t) => cmd.deleteBlock(t.pos)),
  "format.clear": {
    label: "cmd.format.clear",
    run: (s) => void s.runPm(cmd.clearFormatting),
    enabled: (s) => can(s, cmd.clearFormatting),
  },

  // Insert
  "insert.link": {
    label: "cmd.insert.link",
    keys: ["Ctrl+K"],
    run: (s) => s.insertLink(),
    active: (s) => s.view === "pm" && !!s.pm && markActive(s.pm, marks.link),
  },
  "insert.image": { label: "cmd.insert.image", run: (s) => s.insertImage(), enabled: (s) => s.view === "pm" && can(s, cmd.insertInline({ kind: "image", src: "x", alt: "" })) },
  "insert.table": { label: "cmd.insert.table", run: (s) => s.insertTable(), enabled: (s) => s.view === "pm" && !inTable(s) && can(s, cmd.insertBlockHere(cmd.emptyTable(2, 2))) },
  "insert.codeBlock": { label: "cmd.insert.codeBlock", run: (s) => s.insertCodeBlock(), enabled: (s) => s.view === "cm" || can(s, cmd.insertBlockHere(cmd.buildBlock({ kind: "code", code: "" }))) },
  "insert.mathInline": { label: "cmd.insert.mathInline", run: (s) => s.insertSource("mathInline"), enabled: (s) => s.view === "cm" || can(s, cmd.insertInline({ kind: "math", tex: "x" })) },
  "insert.mathBlock": { label: "cmd.insert.mathBlock", run: (s) => s.insertSource("mathBlock"), enabled: (s) => s.view === "cm" || can(s, cmd.insertBlockHere(cmd.buildBlock({ kind: "math", tex: "x" }))) },
  "insert.diagram": { label: "cmd.insert.diagram", run: (s) => s.insertSource("diagram"), enabled: (s) => s.view === "cm" || can(s, cmd.insertBlockHere(cmd.buildBlock({ kind: "diagram", source: "x" }))) },
  "insert.alert": {
    label: "cmd.insert.alert",
    run: (s) => void (s.view === "pm" ? s.runPm(cmd.insertBlockHere(cmd.buildBlock({ kind: "alert", type: "note", text: "" }))) : s.runCm(rawInsertLines("> [!NOTE]\n> "))),
    enabled: (s) => s.view === "cm" || can(s, cmd.insertBlockHere(cmd.buildBlock({ kind: "alert", type: "note", text: "" }))),
  },
  "insert.footnote": {
    label: "cmd.insert.footnote",
    run: (s) => void s.runPm(cmd.insertInline({ kind: "footnote", text: "" })),
    enabled: (s) => can(s, cmd.insertInline({ kind: "footnote", text: "" })),
  },
  "insert.hr": {
    label: "cmd.insert.hr",
    run: (s) => void (s.view === "pm" ? s.runPm(cmd.insertBlockHere(cmd.buildBlock({ kind: "hr" }))) : s.runCm(rawInsertLines("---"))),
    enabled: (s) => s.view === "cm" || can(s, cmd.insertBlockHere(cmd.buildBlock({ kind: "hr" }))),
  },
  "insert.frontMatter": { label: "cmd.insert.frontMatter", run: (s) => s.insertSource("frontMatter"), enabled: (s) => s.view === "pm" || s.view === "cm" },

  // View
  "view.formatted": { label: "cmd.view.formatted", keys: ["Ctrl+/"], kind: "radio", run: (s) => s.toggleView("pm"), active: (s) => s.view === "pm" },
  "view.raw": { label: "cmd.view.raw", keys: ["Ctrl+/"], kind: "radio", run: (s) => s.toggleView("cm"), active: (s) => s.view === "cm" },
  "view.toggle": { label: "cmd.view.toggle", keys: ["Ctrl+/"], run: (s) => s.toggleView() },
  "view.zoomIn": { label: "cmd.view.zoomIn", keys: ["Ctrl+=", "Ctrl+Shift+=", "Ctrl+NumpadAdd"], run: (s) => s.zoomStep(1), enabled: (s) => s.settings.zoom < 4 },
  "view.zoomOut": { label: "cmd.view.zoomOut", keys: ["Ctrl+-", "Ctrl+NumpadSubtract"], run: (s) => s.zoomStep(-1), enabled: (s) => s.settings.zoom > 0.5 },
  "view.zoomReset": { label: "cmd.view.zoomReset", run: (s) => s.setSettings({ zoom: 1 }), enabled: (s) => s.settings.zoom !== 1 },
  "theme.system": { label: "cmd.theme.system", kind: "radio", run: (s) => s.setSettings({ theme: "system" }), active: (s) => s.settings.theme === "system" },
  "theme.light": { label: "cmd.theme.light", kind: "radio", run: (s) => s.setSettings({ theme: "light" }), active: (s) => s.settings.theme === "light" },
  "theme.dark": { label: "cmd.theme.dark", kind: "radio", run: (s) => s.setSettings({ theme: "dark" }), active: (s) => s.settings.theme === "dark" },
  "view.lineNumbers": { label: "cmd.view.lineNumbers", kind: "check", run: (s) => s.setSettings({ raw: { lineNumbers: !s.settings.raw.lineNumbers } }), active: (s) => s.settings.raw.lineNumbers },
  "view.wordWrap": { label: "cmd.view.wordWrap", kind: "check", run: (s) => s.setSettings({ raw: { wordWrap: !s.settings.raw.wordWrap } }), active: (s) => s.settings.raw.wordWrap },
  "view.toolbar": { label: "cmd.view.toolbar", kind: "check", run: (s) => s.setSettings({ showToolbar: !s.settings.showToolbar }), active: (s) => s.settings.showToolbar },
  "view.statusBar": { label: "cmd.view.statusBar", kind: "check", run: (s) => s.setSettings({ showStatusBar: !s.settings.showStatusBar }), active: (s) => s.settings.showStatusBar },

  // Help
  "help.shortcuts": { label: "cmd.help.shortcuts", run: (s) => s.shortcutsDialog() },
  "help.about": { label: "cmd.help.about", run: (s) => s.aboutDialog() },

  // Context menus only (UI-4)
  "link.edit": { label: "cmd.link.edit", run: (s) => s.editLink(), enabled: (s) => !!s.target.link },
  "link.open": { label: "cmd.link.open", run: (s) => s.openLink(), enabled: (s) => !!s.target.link && /^(https?:|mailto:)/i.test(s.target.link.href) },
  "link.remove": {
    label: "cmd.link.remove",
    run: (s) => void (s.target.link && s.runPm(removeLinkAt(s.target.link.from, s.target.link.to))),
    enabled: (s) => !!s.target.link,
  },
  "image.properties": { label: "cmd.image.properties", run: (s) => s.imageProperties(s.target.image), enabled: (s) => s.view === "pm" && s.target.image !== undefined },
  "task.toggle": {
    label: "cmd.task.toggle",
    kind: "check",
    run: (s) => void (s.target.task !== undefined && s.runPm(cmd.toggleTask(s.target.task))),
    enabled: (s) => s.view === "pm" && s.target.task !== undefined,
    active: (s) => s.target.task !== undefined && s.pm?.doc.nodeAt(s.target.task)?.attrs.checked === true,
  },
  ...Object.fromEntries(
    ALERTS.map((k) => [
      `alert.${k}`,
      {
        label: `cmd.alert.${k}`,
        kind: "radio",
        run: (s: ShellApi) => void (s.target.alert !== undefined && s.runPm(cmd.setNodeAttrs(s.target.alert, { kind: k }))),
        enabled: (s: ShellApi) => s.view === "pm" && s.target.alert !== undefined,
        active: (s: ShellApi) => s.target.alert !== undefined && s.pm?.doc.nodeAt(s.target.alert)?.attrs.kind === k,
      } satisfies Spec,
    ]),
  ),
};

/** Removes the link mark over a range (the link under the pointer, not the selection). */
function removeLinkAt(from: number, to: number): import("prosemirror-state").Command {
  return (state, dispatch) => {
    if (!state.doc.rangeHasMark(from, to, marks.link)) return false;
    dispatch?.(state.tr.removeMark(from, to, marks.link));
    return true;
  };
}

/** The link mark at `pos` and the range it covers in its text block. */
export function linkAt(doc: PMNode, pos: number): { from: number; to: number; mark: Mark } | null {
  const $pos = doc.resolve(pos);
  const parent = $pos.parent;
  if (!parent.inlineContent) return null;
  const start = $pos.start();
  const runs: { from: number; to: number; mark: Mark }[] = [];
  parent.forEach((child, offset) => {
    const m = child.marks.find((x) => x.type === marks.link);
    const [a, b] = [start + offset, start + offset + child.nodeSize];
    const last = runs[runs.length - 1];
    if (m && last && last.mark.eq(m) && last.to === a) last.to = b;
    else if (m) runs.push({ from: a, to: b, mark: m });
  });
  return runs.find((r) => r.from <= pos && pos <= r.to) ?? null;
}

export const COMMANDS: Map<string, Command> = new Map(Object.entries(SPECS).map(([id, s]) => [id, { id, ...s }]));

export function command(id: string): Command {
  const c = COMMANDS.get(id);
  if (!c) throw new Error(`unknown command ${id}`);
  return c;
}

export function isEnabled(c: Command, s: ShellApi): boolean {
  if (c.later) return false;
  try {
    return c.enabled ? c.enabled(s) : true;
  } catch {
    return false;
  }
}

export function isActive(c: Command, s: ShellApi): boolean {
  try {
    return c.active ? c.active(s) : false;
  } catch {
    return false;
  }
}

// ---- keys -------------------------------------------------------------------

type KeySpec = { ctrl: boolean; shift: boolean; alt: boolean; key: string };

/** Where the punctuation of the shortcuts sits on a US keyboard, and its keypad twin. */
const CODES: Record<string, { code: string; pad?: string }> = { "/": { code: "Slash", pad: "NumpadDivide" }, ".": { code: "Period" }, "=": { code: "Equal", pad: "NumpadAdd" }, "-": { code: "Minus", pad: "NumpadSubtract" }, ",": { code: "Comma" } };

/** The punctuation characters unshifted shortcuts use: a key that types one of them means that one. */
const BOUND = new Set(["/", "=", "+", "-"]);

export function parseKey(spec: string): KeySpec {
  const parts = spec.split("+");
  // "Ctrl+Shift+=" splits into [..., "="]; "Ctrl++" is not used.
  const key = parts.pop()!;
  return { ctrl: parts.includes("Ctrl"), shift: parts.includes("Shift"), alt: parts.includes("Alt"), key };
}

/**
 * Whether a key press is `spec` (review F1: on every keyboard layout).
 * - Letters: the layout's Latin letter, else the physical key (Russian: Ctrl+S is the key where S is).
 * - Digits and Shift+punctuation (Ctrl+Shift+7, Ctrl+Shift+.): the physical key, whatever Shift or the
 *   layout makes of it (GitHub's and Typora's shortcuts name those keys).
 * - Ctrl+/, Ctrl+=, Ctrl+-: the character the layout types (Chrome's rule: Ctrl+Plus is wherever + is;
 *   "+" counts as "=", with or without Shift), the keypad's / + -, and the US key position only when
 *   the key there does not type one of these characters itself (so on a Spanish keyboard the "-" key,
 *   where "/" sits on a US one, is Zoom Out, not the view switch).
 */
export function keyMatches(spec: string, e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">): boolean {
  const k = parseKey(spec);
  const ctrl = e.ctrlKey || e.metaKey;
  if (k.ctrl !== ctrl || k.alt !== e.altKey) return false;
  const p = CODES[k.key];
  if (p && (k.key === "=" || !k.shift) && !/^[0-9]$/.test(k.key)) {
    // Zoom In: "=" or "+" by character, Shift or not (Ctrl+Shift+= is the same key).
    if (k.key === "=") return e.key === "=" || e.key === "+" || e.code === p.pad || (e.code === p.code && !BOUND.has(e.key) && !/^[a-z0-9]$/i.test(e.key));
    if (k.shift !== e.shiftKey) return false;
    if (e.key === k.key || (p.pad && e.code === p.pad)) return true;
    return e.code === p.code && !BOUND.has(e.key) && !/^[a-z0-9]$/i.test(e.key);
  }
  if (k.shift !== e.shiftKey) return false;
  if (/^[0-9]$/.test(k.key)) return e.code === `Digit${k.key}` || e.code === `Numpad${k.key}`;
  if (p) return e.code === p.code;
  if (/^[a-zA-Z]$/.test(k.key)) return shortcutLetter(e) === k.key.toLowerCase();
  if (k.key === "NumpadAdd" || k.key === "NumpadSubtract") return e.code === k.key;
  return e.key === k.key;
}

/** The command a key press runs (none for the editor's and browser's own keys). */
export function commandForKey(e: KeyboardEvent): Command | null {
  for (const c of COMMANDS.values()) {
    if (c.native || !c.keys || c.id === "view.formatted" || c.id === "view.raw") continue;
    if (c.keys.some((k) => keyMatches(k, e))) return c;
  }
  return null;
}

/** The first shortcut as menus show it ("Ctrl+=" is "Ctrl+Plus", as Windows programs do). */
export function shortcutText(c: Command): string | undefined {
  const k = c.keys?.[0];
  return k ? keyText(k) : undefined;
}

/**
 * The settings the dialog changed: only those are written back (review CF4: a theme or zoom changed
 * elsewhere while the dialog was open, by a key or in another window, stays as it is now).
 */
export function changedSettings(before: UiSettings, after: Omit<UiSettings, "pageSetup">): SettingsPatch {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(after) as [keyof typeof after, unknown][]) {
    if (k === "raw") continue;
    if (before[k] !== v) out[k] = v;
  }
  const raw = Object.fromEntries(Object.entries(after.raw).filter(([k, v]) => before.raw[k as keyof UiSettings["raw"]] !== v));
  if (Object.keys(raw).length > 0) out.raw = raw;
  return out as SettingsPatch;
}
