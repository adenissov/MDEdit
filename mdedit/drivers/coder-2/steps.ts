// The steps of the contract (TEST-CONTRACT §5.2–§5.4), each mapped to the editor command a user
// would trigger. A formatted-view step puts the selection where the step says and runs the command;
// nothing here edits Markdown text.

import type { Node as PMNode } from "prosemirror-model";
import * as raw from "../../ui/src/cm/raw.ts";
import * as cmd from "../../ui/src/commands.ts";
import type { DocController } from "../../ui/src/controller/index.ts";
import type { FidelityWarning, SaveResult } from "../../ui/src/ipc.ts";
import { findBlock, findCell, findImage, findMath, findPosition, findRange, findSource, findTable, RefError, stepRange } from "./refs.ts";

type Json = Record<string, any>;
export type StepOutcome = { save?: SaveResult | null; warnings?: FidelityWarning[] };

/** The top-level outline in the vocabulary of contract §6 `blocks`. */
export function outline(doc: PMNode): string[] {
  const out: string[] = [];
  doc.forEach((n) => {
    // The empty paragraph of an empty document is not a block of the file.
    if (n.type.name === "paragraph" && n.childCount === 0) return;
    const task = () => {
      let any = false;
      n.forEach((item) => (any ||= item.attrs.checked !== null));
      return any;
    };
    const names: Record<string, () => string> = {
      heading: () => `heading:${n.attrs.level}`,
      blockquote: () => "quote",
      alert: () => `alert:${n.attrs.kind}`,
      bullet_list: () => (task() ? "list:task" : "list:bullet"),
      ordered_list: () => (task() ? "list:task" : "list:ordered"),
      code_block: () => (n.attrs.info ? `code:${n.attrs.info.split(/\s+/)[0]}` : "code"),
      math_block: () => "math",
      html_block: () => "html",
      horizontal_rule: () => "hr",
      link_defs: () => "link_definitions",
      footnote_def: () => "footnote_definition",
      raw_block: () => n.attrs.kind ?? "html",
    };
    out.push(names[n.type.name]?.() ?? n.type.name);
  });
  return out;
}

/** New source of a source block after replacing the n-th occurrence of `find` (the whole source without it). */
function replaceSource(source: string, step: Json): string {
  if (step.find === undefined) return step.with;
  let at = -1;
  for (let n = 0; n < (step.occurrence ?? 1); n++) {
    at = source.indexOf(step.find, at + 1);
    if (at < 0) break;
  }
  if (at >= 0) return source.slice(0, at) + step.with + source.slice(at + step.find.length);
  // A line named with its line break, at the end of the source.
  const line = step.find.endsWith("\n") ? step.find.slice(0, -1) : null;
  if (line !== null && source.endsWith(line)) {
    const cut = source.length - line.length;
    return source.slice(0, cut > 0 && source[cut - 1] === "\n" && step.with === "" ? cut - 1 : cut) + step.with.replace(/\n$/, "");
  }
  throw new RefError(`source text ${JSON.stringify(step.find)} not found`);
}

/** Runs one step. A command that does not apply (Delete at the end of the document) is a no-op, as for a user. */
export async function runStep(c: DocController, step: Json): Promise<StepOutcome> {
  const state = () => {
    if (c.active !== "pm" || !c.pm) throw new Error(`"${step.op}" is a formatted-view step, but the raw view is active`);
    return c.pm;
  };
  const selectAt = (from: number, to = from) => {
    c.pm = state().apply(cmd.select(state(), from, to));
  };
  const inside = (ref: Json | string) => {
    const b = findBlock(state(), ref);
    selectAt(findPosition(state(), { block: ref, edge: "start" }));
    return b;
  };
  /** A position between blocks: just after or just before the referenced block. */
  const edge = (): number => {
    const b = findBlock(state(), step.after ?? step.before);
    return step.after !== undefined ? b.pos + b.node.nodeSize : b.pos;
  };

  switch (step.op) {
    // ---- typing ----
    case "type":
      selectAt(findPosition(state(), step.at));
      c.run(cmd.typeText(step.text));
      return {};
    case "replace": {
      const r = stepRange(state(), step);
      selectAt(r.from, r.to);
      c.run(cmd.typeText(step.with));
      return {};
    }
    case "enter":
    case "shift_enter":
      selectAt(findPosition(state(), step.at));
      c.run(step.op === "enter" ? cmd.enter : cmd.hardBreak);
      return {};
    case "backspace":
    case "delete":
      selectAt(findPosition(state(), step.at));
      // Repeated key presses are one typing run, so one undo entry.
      for (let i = 0; i < (step.count ?? 1); i++) c.run(step.op === "backspace" ? cmd.backspace : cmd.deleteForward, i > 0);
      return {};

    // ---- inline formatting ----
    case "toggle_mark":
    case "set_link":
    case "remove_link":
    case "clear_formatting": {
      const r = stepRange(state(), step);
      selectAt(r.from, r.to);
      if (step.op === "toggle_mark") c.run(cmd.toggleFormat(step.mark));
      else if (step.op === "set_link") c.run(cmd.setLink(step.href, step.title ?? null));
      else c.run(step.op === "remove_link" ? cmd.removeLink : cmd.clearFormatting);
      return {};
    }
    case "insert_inline":
      selectAt(findPosition(state(), step.at));
      c.run(cmd.insertInline(step.inline));
      return {};
    case "set_image": {
      const attrs: Json = {};
      for (const k of ["src", "alt", "title", "width"]) if (k in step) attrs[k] = step[k];
      c.run(cmd.setImage(findImage(state().doc, step.image).pos, attrs));
      return {};
    }
    case "set_math":
      c.run(cmd.setNodeAttrs(findMath(state().doc, step.math, step.occurrence).pos, { tex: step.tex }));
      return {};

    // ---- blocks ----
    case "set_block":
      inside(step.block);
      if (step.to === "code") c.run(cmd.setCodeBlock);
      else c.run(step.to === "paragraph" ? cmd.setTextBlock("paragraph") : cmd.setTextBlock("heading", Number(step.to.replace("heading", ""))));
      return {};
    case "wrap":
      inside(step.block);
      c.run(cmd.wrap(step.in === "quote" ? "quote" : step.in));
      return {};
    case "lift":
      // A list item is lifted out of its list; any other block out of its quote or item.
      c.run(inside(step.block).node.type.name === "list_item" ? cmd.outdent : cmd.liftOut);
      return {};
    case "indent":
    case "outdent":
      inside(step.block);
      c.run(step.op === "indent" ? cmd.indent : cmd.outdent);
      return {};
    case "toggle_task":
      c.run(cmd.toggleTask(findBlock(state(), step.block).pos));
      return {};
    case "set_alert_type":
      c.run(cmd.setNodeAttrs(findBlock(state(), step.block).pos, { kind: step.type }));
      return {};
    case "insert_block":
      c.run(cmd.insertBlockAt(step.block.kind === "front_matter" ? 0 : edge(), cmd.buildBlock(step.block)));
      return {};
    case "delete_block":
      c.run(cmd.deleteBlock(findBlock(state(), step.block).pos));
      return {};
    case "move_block":
      c.run(cmd.moveBlock(findBlock(state(), step.block).pos, edge()));
      return {};

    // ---- source blocks ----
    case "source_replace": {
      const b = findSource(state().doc, step.block);
      c.run(cmd.setSource(b.pos, replaceSource(cmd.sourceOf(b.node), step)));
      return {};
    }
    case "set_code_language":
      c.run(cmd.setCodeLanguage(findSource(state().doc, step.block).pos, step.language));
      return {};

    // ---- tables ----
    case "table_insert_row":
      c.run(cmd.tableInsertRow(findTable(state().doc, step.table).pos, step.row, step.where ?? "below"));
      return {};
    case "table_delete_row":
      c.run(cmd.tableDeleteRow(findTable(state().doc, step.table).pos, step.row));
      return {};
    case "table_insert_column":
      c.run(cmd.tableInsertColumn(findTable(state().doc, step.table).pos, step.col, step.where ?? "right"));
      return {};
    case "table_delete_column":
      c.run(cmd.tableDeleteColumn(findTable(state().doc, step.table).pos, step.col));
      return {};
    case "table_set_align":
      c.run(cmd.tableSetAlign(findTable(state().doc, step.table).pos, step.col, step.align));
      return {};
    case "cell_replace": {
      const cell = findCell(state().doc, step.cell);
      const whole = { from: cell.pos + 1, to: cell.pos + cell.node.nodeSize - 1 };
      const r = step.select === undefined ? whole : findRange(state().doc, step.select, step.occurrence, cell);
      selectAt(r.from, r.to);
      c.run(cmd.typeText(step.with));
      return {};
    }

    // ---- both views and the session ----
    case "find_replace":
      if (c.active === "pm") c.run(cmd.findReplace({ find: step.find, with: step.with, matchCase: step.match_case, wholeWord: step.whole_word, all: step.all }));
      else c.runRaw(raw.findReplace({ find: step.find, with: step.with, matchCase: step.match_case, wholeWord: step.whole_word, all: step.all, regex: step.regex }));
      return {};
    case "raw_replace":
      if (c.active !== "cm") throw new Error("raw_replace needs the raw view");
      if (!c.runRaw(raw.replaceText(step.find, step.with, step.occurrence ?? 1))) throw new RefError(`source text ${JSON.stringify(step.find)} not found`);
      return {};
    case "switch_view":
      return { warnings: await c.toggle() };
    case "undo":
    case "redo":
      for (let i = 0; i < (step.count ?? 1); i++) step.op === "undo" ? c.undo() : c.redo();
      return {};
    case "convert_eol":
      c.convertEol(step.to);
      return {};
    case "convert_to_utf8":
      // The info bar's "Convert to UTF-8" (B9a, contract v1.4).
      await c.convertToUtf8();
      return {};
    case "save":
      return { save: await c.save() };
    case "save_as":
      return { save: await c.save({ saveAs: step.encoding }) };
    case "answer":
      return { save: await c.answer(step.choice) };
  }
  throw new Error(`unknown step "${step.op}"`);
}
