// The Insert dialogs (ARCHITECTURE §11.4; CMD-14, CMD-16, IMG-4, IMG-5, §9.2): the table's grid
// picker, the code block's language picker, Insert Image and Image Properties, and the question a
// dropped image file asks. Modal HTML dialogs through `ask` (focus kept inside, Esc cancels, access
// keys); every field is reachable by keyboard (UI-7).

import { COMMON_LANGUAGES } from "../render/highlight.ts";
import { plain, t } from "../strings/index.ts";
import { ask } from "./dialog.ts";
import { check, field, fieldKeys } from "./dialogs.ts";

const MAX_ROWS = 12;
const MAX_COLS = 10;

/**
 * Insert > Table (CMD-14): a grid picker (arrow keys or the pointer choose the size, Enter inserts)
 * and the same size as two number fields. Rows count the header row.
 */
export async function tableDialog(): Promise<{ rows: number; cols: number } | null> {
  const form = document.createElement("div");
  form.className = "form";
  let rows = 3;
  let cols = 3;
  const grid = document.createElement("div");
  grid.className = "grid-picker";
  grid.tabIndex = 0;
  grid.setAttribute("role", "grid");
  grid.setAttribute("aria-label", plain("table.grid"));
  const size = document.createElement("div");
  size.className = "grid-size";
  size.setAttribute("aria-live", "polite");
  const cells: HTMLElement[][] = [];
  for (let r = 1; r <= MAX_ROWS; r++) {
    const row: HTMLElement[] = [];
    const tr = document.createElement("div");
    tr.className = "grid-row";
    tr.setAttribute("role", "row");
    for (let c = 1; c <= MAX_COLS; c++) {
      const cell = document.createElement("span");
      cell.className = "grid-cell";
      cell.setAttribute("role", "gridcell");
      cell.onmouseenter = () => set(r, c);
      cell.onmousedown = (e) => {
        e.preventDefault();
        set(r, c);
        (form.closest(".dialog")?.querySelector("button.primary") as HTMLButtonElement | null)?.click();
      };
      row.push(cell);
      tr.append(cell);
    }
    cells.push(row);
    grid.append(tr);
  }
  const rowsIn = Object.assign(document.createElement("input"), { type: "number", min: "1", max: "100" });
  const colsIn = Object.assign(document.createElement("input"), { type: "number", min: "1", max: "30" });
  function set(r: number, c: number) {
    rows = Math.max(1, Math.min(100, r));
    cols = Math.max(1, Math.min(30, c));
    cells.forEach((row, i) => row.forEach((cell, j) => cell.classList.toggle("on", i < rows && j < cols)));
    size.textContent = t("table.size", { rows, cols });
    if (document.activeElement !== rowsIn) rowsIn.value = String(rows);
    if (document.activeElement !== colsIn) colsIn.value = String(cols);
  }
  grid.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      (form.closest(".dialog")?.querySelector("button.primary") as HTMLButtonElement | null)?.click();
      return;
    }
    const move: Record<string, [number, number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] };
    const d = move[e.key];
    if (!d) return;
    e.preventDefault();
    set(Math.min(MAX_ROWS, rows + d[0]), Math.min(MAX_COLS, cols + d[1]));
  });
  rowsIn.oninput = () => set(Number(rowsIn.value) || 1, cols);
  colsIn.oninput = () => set(rows, Number(colsIn.value) || 1);
  form.append(grid, size);
  field(form, "table.rows", rowsIn);
  field(form, "table.cols", colsIn);
  fieldKeys(form);
  set(rows, cols);
  const a = await ask({
    title: plain("table.title"),
    text: plain("table.text"),
    body: form,
    focus: grid,
    buttons: [{ id: "ok", key: "button.insert", primary: true }, { id: "cancel", key: "button.cancel" }],
    cancel: "cancel",
  });
  return a === "ok" ? { rows, cols } : null;
}

/** Insert > Code Block (CMD-16): the language (any name; the list offers common ones). */
export async function codeBlockDialog(language = ""): Promise<string | null> {
  const form = document.createElement("div");
  form.className = "form";
  const input = document.createElement("input");
  input.type = "text";
  input.spellcheck = false;
  input.value = language;
  input.setAttribute("list", "md-dialog-languages");
  const list = document.createElement("datalist");
  list.id = "md-dialog-languages";
  for (const l of COMMON_LANGUAGES) list.append(Object.assign(document.createElement("option"), { value: l }));
  field(form, "code.languageField", input);
  form.append(list);
  fieldKeys(form);
  const a = await ask({
    title: plain("code.title"),
    text: plain("code.text"),
    body: form,
    focus: input,
    buttons: [{ id: "ok", key: "button.insert", primary: true }, { id: "cancel", key: "button.cancel" }],
    cancel: "cancel",
  });
  return a === "ok" ? input.value.trim().split(/\s+/)[0] ?? "" : null;
}

export type ImageChoice = {
  /** A file chosen with Browse (held by Rust); otherwise `src` as typed. */
  token: string | null;
  src: string;
  copy: boolean;
  alt: string;
  title: string | null;
  width: number | null;
};

/**
 * Insert > Image (IMG-4) and Image Properties (IMG-5): a file (Browse… opens the system dialog) or
 * an address, the alt text, the title and an optional width. A chosen file can be copied into the
 * images folder or linked where it is.
 */
export async function imageDialog(o: { editing: boolean; src?: string; alt?: string; title?: string | null; width?: number | null; pick: () => Promise<{ token: string; name: string } | null> }): Promise<ImageChoice | null> {
  const form = document.createElement("div");
  form.className = "form";
  let token: string | null = null;
  const src = Object.assign(document.createElement("input"), { type: "text", value: o.src ?? "", spellcheck: false });
  const srcRow = field(form, "image.src", src);
  const browse = document.createElement("button");
  browse.type = "button";
  browse.textContent = plain("image.browse");
  browse.className = "inline";
  srcRow.append(browse);
  const copy = check(form, "image.copy", true);
  copy.disabled = true;
  src.oninput = () => {
    token = null;
    copy.disabled = true;
  };
  browse.onclick = async () => {
    const r = await o.pick();
    if (!r) return;
    token = r.token;
    src.value = r.name;
    copy.disabled = false;
    alt.focus();
  };
  const alt = Object.assign(document.createElement("input"), { type: "text", value: o.alt ?? "" });
  field(form, "image.alt", alt);
  const title = Object.assign(document.createElement("input"), { type: "text", value: o.title ?? "" });
  field(form, "image.titleField", title);
  const width = Object.assign(document.createElement("input"), { type: "number", min: "1", max: "10000", value: o.width ? String(o.width) : "" });
  field(form, "image.width", width);
  const note = document.createElement("p");
  note.className = "muted";
  note.textContent = plain("image.widthNote");
  form.append(note);
  fieldKeys(form);
  form.addEventListener("keydown", (e) => {
    // Alt+B: Browse…
    if (e.altKey && !e.ctrlKey && (e.key.toLowerCase() === "b" || e.code === "KeyB")) {
      e.preventDefault();
      e.stopPropagation();
      browse.click();
    }
  });
  const a = await ask({
    title: plain(o.editing ? "image.editTitle" : "image.title"),
    text: "",
    body: form,
    focus: src,
    buttons: [{ id: "ok", key: o.editing ? "button.ok" : "button.insert", primary: true }, { id: "cancel", key: "button.cancel" }],
    cancel: "cancel",
    check: () => {
      const w = width.value.trim();
      const ok = (token !== null || src.value.trim() !== "") && (w === "" || (/^\d+$/.test(w) && Number(w) > 0));
      if (!ok) (src.value.trim() === "" ? src : width).focus();
      return ok;
    },
  });
  if (a !== "ok") return null;
  const w = width.value.trim();
  return { token, src: src.value.trim(), copy: !!token && copy.checked, alt: alt.value, title: title.value.trim() || null, width: w ? Number(w) : null };
}

/** Image files dropped on the window (§9.2): link them where they are, or copy them into the images folder. */
export async function dropDialog(names: string[]): Promise<"link" | "copy" | null> {
  const a = await ask({
    title: plain("drop.title"),
    text: t("drop.text", { names: names.join(", ") }),
    buttons: [
      { id: "copy", key: "drop.copy", primary: true },
      { id: "link", key: "drop.link" },
      { id: "cancel", key: "button.cancel" },
    ],
    cancel: "cancel",
  });
  return a === "copy" || a === "link" ? a : null;
}
