// End-to-end checks of the change batch M15 (7-changes/BUG-008; MD-4 v0.13): in the formatted view a
// `<details>` HTML block, the Markdown blocks after it and the matching `</details>` block are one
// section that folds like GitHub's. Made-up files in the run's temporary folder only. Input is
// WebDriver actions (trusted key and pointer events).
//   - fold: the example of BUG-008: no `</details>` text or chip; hidden until the summary is clicked
//     or toggled by keyboard; editable when open; the bytes, the dirty flag and Ctrl+Z are untouched
//     by folding; the raw view is unchanged.
//   - keys: the arrow keys and Backspace go over a folded section; deleting one of its tags leaves a
//     consistent document; Ctrl+A and copy include the hidden content.
//   - find: Find opens a folded section, forwards, backwards and across the wrap; Replace too.
//   - nested: nested sections, `<details open>`, one block holding both tags.
//   - export: HTML export and PDF (the print overlay) show the section folded, as a browser does.
//   - typing: typing latency inside an open section of a 500 KB document (F-10).

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { App, ROOT, sleep } from "./app.mjs";
import { Cdp } from "./cdp.mjs";
import { freshEnv } from "./files.mjs";
import { installLatency, latencies, typingVerdict } from "./hardening.mjs";

const KEY = { Control: "", Shift: "", Alt: "", Escape: "", Enter: "", F3: "", ArrowUp: "", ArrowDown: "", ArrowLeft: "", ArrowRight: "", Backspace: "", Delete: "", End: "", Home: "" };

let live = null;

function check(results, name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail: ok ? "" : String(detail).slice(0, 900) });
  if (live) live(`  ${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${String(detail).slice(0, 900)}`}`);
  return ok;
}

async function keys(app, seq, pause = 200) {
  const actions = seq.flatMap((k) => (k.startsWith("+") && k.length > 1 ? [{ type: "keyDown", value: KEY[k.slice(1)] ?? k.slice(1) }] : k.startsWith("-") && k.length > 1 ? [{ type: "keyUp", value: KEY[k.slice(1)] ?? k.slice(1) }] : [{ type: "keyDown", value: KEY[k] ?? k }, { type: "keyUp", value: KEY[k] ?? k }]));
  await app.browser.performActions([{ type: "key", id: "kb", actions }]);
  await app.browser.releaseActions();
  await sleep(pause);
}

async function waitFor(f, ms = 5000, step = 50) {
  for (let t = 0; t < ms; t += step) {
    const v = await f();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

async function start(work, name, content) {
  const path = join(work, name);
  writeFileSync(path, content);
  const app = await App.launch(path, { env: freshEnv(work, name.replace(/\W/g, "-")) });
  await app.ready();
  await sleep(500);
  return { app, path };
}

// ---- the made-up files -------------------------------------------------------------------------------

/** The example of BUG-008 (made-up text), with a paragraph before and after. */
export const EXAMPLE = ["# Made-up notes", "", "Intro paragraph.", "", "<details>", "<summary>▸ Why this</summary>", "", "- A list item with *emphasis*.", "", "A paragraph of two", "lines.", "</details>", "", "After the section.", ""].join("\n");

const NESTED = [
  "# Made-up nesting",
  "",
  "<details open>",
  "<summary>Open one</summary>",
  "",
  "Shown at first.",
  "",
  "</details>",
  "",
  "<details>",
  "<summary>Outer</summary>",
  "",
  "Outer text.",
  "",
  "<details>",
  "<summary>Inner</summary>",
  "",
  "Inner text.",
  "",
  "</details>",
  "",
  "</details>",
  "",
  "<details><summary>Both tags</summary>",
  "Inside one block.",
  "</details>",
  "",
  "<details>",
  "<summary>First of two</summary>",
  "",
  "First body.",
  "",
  "</details>",
  "<details>",
  "<summary>Second of two</summary>",
  "",
  "Second body.",
  "",
  "</details>",
  "",
  "<details>",
  "<summary>Closed later</summary>",
  "",
  "Later body.",
  "",
  "</details>",
  "",
  "Stray end:",
  "",
  "</details>",
  "",
  "The end.",
  "",
  "<details>",
  "<summary>Never closed</summary>",
  "",
  "Unclosed body.",
  "",
].join("\n");

// ---- page helpers --------------------------------------------------------------------------------

/** In the page: is the formatted view's element holding `text` shown? null when no such text. */
function shown(text) {
  const root = document.querySelector(".ProseMirror");
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    if (!t.data.includes(text)) continue;
    // Text in a closed <details> but not in its summary is not drawn (WebView2 still reports its boxes).
    const closed = t.parentElement.closest("details:not([open])");
    if (closed && !t.parentElement.closest("summary")?.parentElement?.isSameNode(closed)) return false;
    const r = document.createRange();
    r.selectNodeContents(t);
    return t.parentElement.checkVisibility() && r.getClientRects().length > 0 && r.getBoundingClientRect().height > 0;
  }
  return null;
}

const isShown = (app, text) => app.call(shown, text);

/** In the page: what of the formatted view a user sees: visible text, visible chips, the summaries' state. */
function looks() {
  const root = document.querySelector(".ProseMirror");
  const chips = [...root.querySelectorAll(".md-html-chip")].filter((c) => c.checkVisibility()).map((c) => c.textContent);
  const summaries = [...root.querySelectorAll("summary")].filter((s) => s.checkVisibility()).map((s) => ({ text: s.textContent.trim(), open: !!s.parentElement?.open }));
  return { text: root.innerText, chips, summaries };
}

/** In the page: the centre of the summary whose text includes `label`. */
function summaryPoint(label) {
  const s = [...document.querySelectorAll(".ProseMirror summary")].find((x) => x.textContent.includes(label) && x.checkVisibility());
  if (!s) return null;
  s.scrollIntoView({ block: "center" });
  const r = s.getBoundingClientRect();
  // Left part of the summary (on the text, past the marker).
  return { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2 };
}

/** In the page: a point in the text `text` (`at`: characters into it; -1: at its end). */
function textPoint({ text, at }) {
  const root = document.querySelector(".ProseMirror");
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    const i = t.data.indexOf(text);
    if (i < 0) continue;
    t.parentElement.scrollIntoView({ block: "center" });
    const off = at < 0 ? i + text.length : i + at;
    const r = document.createRange();
    r.setStart(t, off);
    r.setEnd(t, off);
    const b = r.getBoundingClientRect();
    return { x: at < 0 ? b.left - 1 : b.left + 1, y: b.top + b.height / 2 };
  }
  return null;
}

/** In the page: the formatted view's selection, described. */
function selection() {
  const s = window.mdedit.pmView.state.selection;
  return { node: s.node ? s.node.type.name : null, src: s.node?.attrs?.src ?? null, parent: s.$from.parent.textContent, empty: s.empty, from: s.from, to: s.to };
}

const sel = (app) => app.call(selection);
const dirty = (app) => app.eval("window.mdedit.controller.dirty");

async function clickSummary(app, label) {
  const p = await app.call(summaryPoint, label);
  if (!p) return false;
  await sleep(100);
  const q = await app.call(summaryPoint, label);
  await app.click(q.x, q.y);
  await sleep(250);
  return true;
}

async function clickText(app, text, at = -1) {
  const p = await app.call(textPoint, { text, at });
  if (!p) return false;
  await sleep(100);
  const q = await app.call(textPoint, { text, at });
  await app.click(q.x, q.y);
  await sleep(200);
  return true;
}

/** A copy event of the selection; what the page put into it. */
function pageCopy() {
  const v = window.mdedit.pmView;
  const dt = new DataTransfer();
  v.dom.dispatchEvent(new ClipboardEvent("copy", { clipboardData: dt, bubbles: true, cancelable: true }));
  return { html: dt.getData("text/html"), text: dt.getData("text/plain") };
}

function findCount() {
  return document.querySelector(".find-count")?.textContent ?? "";
}

async function save(app) {
  await keys(app, ["+Control", "s", "-Control"], 300);
  await app.idle();
  await sleep(300);
}

// ---- fold: the example of BUG-008 ------------------------------------------------------------------

export async function fold(work, log, evidence) {
  live = log;
  const results = [];
  const { app, path } = await start(work, "details.md", EXAMPLE);
  try {
    const bytes = readFileSync(path);
    let l = await app.call(looks);
    check(results, "the closing </details> shows neither as text nor as a chip", !l.text.includes("</details>") && l.chips.length === 0, JSON.stringify(l));
    check(results, "the summary shows, folded", l.summaries.length === 1 && l.summaries[0].text.includes("Why this") && l.summaries[0].open === false, JSON.stringify(l.summaries));
    check(results, "the content is hidden until the summary is clicked (folded by default)", (await isShown(app, "A list item")) === false && (await isShown(app, "A paragraph of two")) === false, JSON.stringify(await app.call(looks)));
    check(results, "the blocks around the section show", (await isShown(app, "Intro paragraph.")) && (await isShown(app, "After the section.")));
    if (evidence) writeFileSync(join(evidence, "bug008-folded.png"), await app.screenshot());
    // A click on the summary opens it; the document is not changed.
    await clickSummary(app, "Why this");
    l = await app.call(looks);
    check(results, "a click on the summary opens the section: the list and the paragraph show", (await isShown(app, "A list item")) && (await isShown(app, "A paragraph of two")) && l.summaries[0]?.open === true, JSON.stringify(l));
    check(results, "open, still no </details> text or chip", !l.text.includes("</details>") && l.chips.length === 0, JSON.stringify(l));
    check(results, "opening is not an edit: the document is not dirty", (await dirty(app)) === false);
    if (evidence) writeFileSync(join(evidence, "bug008-open.png"), await app.screenshot());
    // Open, the content is ordinary text: a click and a key type into it.
    await clickText(app, "A paragraph of two", 2);
    await app.type("Q");
    await sleep(300);
    const typed = await app.eval("window.mdedit.pmView.state.doc.textContent");
    check(results, "open, the content is editable: a letter typed into the paragraph lands there", typed.includes("A Qparagraph of two"), typed.slice(0, 200));
    await keys(app, ["+Control", "z", "-Control"], 300);
    check(results, "Ctrl+Z takes the letter back and leaves the section open (a fold is not undone)", !(await app.eval("window.mdedit.pmView.state.doc.textContent")).includes("Qparagraph") && (await isShown(app, "A list item")));
    // A click on the summary folds it again.
    await clickSummary(app, "Why this");
    check(results, "a second click on the summary folds it again", (await isShown(app, "A list item")) === false && (await app.call(looks)).summaries[0]?.open === false);
    // Ctrl+Z after a fold does not open it again, nor undo anything but edits.
    await clickText(app, "After the section.", -1);
    await app.type("Z");
    await sleep(200);
    await clickSummary(app, "Why this");
    await keys(app, ["+Control", "z", "-Control"], 300);
    check(results, "type, open, Ctrl+Z: the letter goes, the section stays open", !(await app.eval("window.mdedit.pmView.state.doc.textContent")).includes("section.Z") && (await isShown(app, "A list item")) === true);
    await clickSummary(app, "Why this");
    // The keyboard: the summary's block is reached with the arrow keys; Enter and Space toggle it.
    await clickText(app, "Intro paragraph.", -1);
    await keys(app, ["ArrowDown"], 250);
    let s = await sel(app);
    check(results, "keyboard: Down from the paragraph above selects the section's summary block", s.node === "html_block" && /^<details/.test(s.src ?? ""), JSON.stringify(s));
    await keys(app, ["Enter"], 300);
    const enterOpen = (await isShown(app, "A list item")) === true;
    const sumOpen = (await app.call(looks)).summaries[0]?.open === true;
    s = await sel(app);
    check(results, "keyboard: Enter on the selected summary block opens the section (the summary says open)", enterOpen && sumOpen && s.node === "html_block", JSON.stringify({ s, enterOpen, sumOpen }));
    await keys(app, [" "], 300);
    check(results, "keyboard: Space folds it again; the block is still there and selected", (await isShown(app, "A list item")) === false && (await sel(app)).node === "html_block" && (await app.eval("window.mdedit.pmView.state.doc.childCount")) >= 5);
    // Screen readers: the open or closed state is the summary's (a native <summary> in <details>).
    const ax = await app.call(() => {
      const d = document.querySelector(".ProseMirror details");
      const sm = d?.querySelector(":scope > summary");
      return { details: !!d, summary: !!sm, open: d?.open ?? null, expanded: sm?.getAttribute("aria-expanded") ?? null };
    });
    check(results, "the summary is a <summary> of a <details> whose open state follows the fold (exposed as expanded or collapsed)", ax.details && ax.summary && ax.open === false && (ax.expanded === null || ax.expanded === "false"), JSON.stringify(ax));
    check(results, "after folding and unfolding (and an undone edit) the bytes are unchanged and the document is not dirty", (await dirty(app)) === false, String(await dirty(app)));
    await save(app);
    check(results, "saved after folding and unfolding: the file's bytes equal the opened bytes", Buffer.compare(readFileSync(path), bytes) === 0, readFileSync(path, "utf8").slice(0, 300));
    // The raw view is unchanged.
    await app.toggle();
    const raw = await app.eval("window.mdedit.controller.cm.doc.toString()");
    check(results, "the raw view shows the file's text, tags included", raw.replace(/\r\n/g, "\n") === EXAMPLE, raw.slice(0, 300));
    await app.toggle();
    check(results, "back in the formatted view the section is folded as it was left", (await isShown(app, "A list item")) === false);
    check(results, "fold: no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}

// ---- keys: arrows, Backspace and Delete at the edges, select all and copy ---------------------------

export async function edges(work, log) {
  live = log;
  const results = [];
  const { app, path } = await start(work, "edges.md", EXAMPLE);
  try {
    // Down from the summary block goes over the folded content to the paragraph after it.
    await clickText(app, "Intro paragraph.", -1);
    await keys(app, ["ArrowDown"], 250);
    await keys(app, ["ArrowDown"], 250);
    let s = await sel(app);
    check(results, "Down from the folded summary goes over the hidden content to the paragraph after it", s.parent === "After the section." && (await isShown(app, "A list item")) === false, JSON.stringify(s));
    await keys(app, ["Home"], 150);
    await keys(app, ["ArrowUp"], 250);
    s = await sel(app);
    check(results, "Up from the paragraph after goes back over the hidden content to the summary block", s.node === "html_block" && /^<details/.test(s.src ?? "") && (await isShown(app, "A list item")) === false, JSON.stringify(s));
    await keys(app, ["ArrowUp"], 250);
    s = await sel(app);
    check(results, "Up again: the paragraph above", s.parent === "Intro paragraph.", JSON.stringify(s));
    // Right and Left do the same.
    await keys(app, ["End", "ArrowRight"], 250);
    await keys(app, ["ArrowRight"], 250);
    s = await sel(app);
    check(results, "Right from the summary block goes over the hidden content", s.parent === "After the section." && (await isShown(app, "A list item")) === false, JSON.stringify(s));
    await keys(app, ["Home", "ArrowLeft"], 250);
    s = await sel(app);
    check(results, "Left from the paragraph after goes to the summary block", s.node === "html_block" && /^<details/.test(s.src ?? ""), JSON.stringify(s));
    // Backspace at the start of the paragraph after a folded section selects the summary block, as it
    // selects any block before it; nothing hidden is selected or deleted.
    await clickText(app, "After the section.", 0);
    await keys(app, ["Home", "Backspace"], 250);
    s = await sel(app);
    check(results, "Backspace at the start of the paragraph after a folded section selects the summary block; nothing is deleted", s.node === "html_block" && /^<details/.test(s.src ?? "") && (await isShown(app, "A list item")) === false && (await dirty(app)) === false, JSON.stringify(s));
    // Delete on it removes that tag only: the content shows, and the closing tag shows as today (a chip).
    await keys(app, ["Delete"], 400);
    let l = await app.call(looks);
    check(results, "deleting the opening block: the content shows and the lone </details> is a chip again", (await isShown(app, "A list item")) === true && l.chips.some((c) => c.includes("</details>")), JSON.stringify(l));
    await keys(app, ["+Control", "z", "-Control"], 400);
    l = await app.call(looks);
    check(results, "Ctrl+Z brings the opening block back: one folded section again, no chip", (await isShown(app, "A list item")) === false && l.chips.length === 0 && (await dirty(app)) === false, JSON.stringify(l));
    // Open: Backspace at the start of the first content block and Delete at the end of the last one
    // select the tag blocks, as for other blocks; Enter at the end of the last paragraph adds one inside.
    await clickSummary(app, "Why this");
    await clickText(app, "lines.", -1);
    await keys(app, ["End", "Enter"], 200);
    await app.type("New line inside.");
    await sleep(200);
    const inside = await app.eval("(() => { const d = window.mdedit.pmView.state.doc; const out = []; d.forEach((c) => out.push(c.type.name + ':' + (c.attrs.src ?? c.textContent).slice(0, 30))); return out; })()");
    const at = inside.findIndex((x) => x.includes("New line inside."));
    check(results, "open: Enter at the end of the last paragraph adds a paragraph inside the section, before </details>", at > 0 && inside[at + 1]?.startsWith("html_block:</details>"), JSON.stringify(inside));
    await clickSummary(app, "Why this");
    check(results, "the new paragraph folds with the section", (await isShown(app, "New line inside.")) === false);
    await keys(app, ["+Control", "z", "-Control"], 300);
    await keys(app, ["+Control", "z", "-Control"], 300);
    // Select all and copy: the hidden content is part of the document.
    await clickText(app, "Intro paragraph.", -1);
    if (await isShown(app, "A list item")) await clickSummary(app, "Why this");
    await keys(app, ["+Control", "a", "-Control"], 300);
    check(results, "Ctrl+A over a folded section leaves it folded", (await isShown(app, "A list item")) === false);
    await app.call(pageCopy);
    await sleep(500);
    // The Markdown of the copy, from the e2e build's own clipboard (the system clipboard is not used).
    const c = await app.invoke("e2e_clipboard", {});
    check(results, "copy after Ctrl+A puts the hidden content and both tags on the clipboard (as Markdown)", c.text.includes("A list item with *emphasis*") && c.text.includes("</details>") && c.text.includes("<summary>"), JSON.stringify(c.text));
    // Cut over the whole section from the paragraph above to the one below, then undo.
    await keys(app, ["Escape"], 100);
    check(results, "edges: no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
    void path;
  } finally {
    await app.close();
  }
  return results;
}

// ---- find opens a folded section -----------------------------------------------------------------------

export async function find(work, log) {
  live = log;
  const results = [];
  const { app } = await start(work, "find.md", EXAMPLE + "\nSome emphasis outside.\n");
  try {
    await clickText(app, "Intro paragraph.", 0);
    await keys(app, ["+Control", "Home", "-Control"], 150);
    await app.eval(`(window.mdedit.shell.run("edit.find"), true)`);
    await sleep(300);
    await keys(app, ["+Control", "a", "-Control"], 100);
    await app.type("emphasis");
    await sleep(400);
    check(results, "the count includes the match in the folded section (1 of 2 or 0 of 2 before Enter)", /of 2/.test(await app.call(findCount)), await app.call(findCount));
    await keys(app, ["Enter"], 400);
    let s = await sel(app);
    check(results, `Find Next from the top opens the folded section and selects the match in it (${await app.call(findCount)})`, (await isShown(app, "A list item")) === true && s.parent.includes("A list item") && s.to - s.from === 8, JSON.stringify(s));
    // The match is on screen.
    const onScreen = await app.call(() => {
      const v = window.mdedit.pmView;
      const c = v.coordsAtPos(v.state.selection.from);
      const box = v.dom.parentElement.getBoundingClientRect();
      return c.top >= box.top && c.bottom <= box.bottom;
    });
    check(results, "the match is scrolled into view", onScreen);
    // Fold again, then Find Previous from the end: backwards into the section.
    await keys(app, ["Escape"], 200);
    await clickSummary(app, "Why this");
    await clickText(app, "Some emphasis outside.", -1);
    await app.eval(`(window.mdedit.shell.run("edit.find"), true)`);
    await sleep(300);
    await keys(app, ["+Shift", "F3", "-Shift"], 400);
    s = await sel(app);
    const first = s.parent;
    if (first.includes("Some emphasis")) {
      await keys(app, ["+Shift", "F3", "-Shift"], 400);
      s = await sel(app);
    }
    check(results, `Find Previous goes backwards into the folded section and opens it (${await app.call(findCount)})`, (await isShown(app, "A list item")) === true && s.parent.includes("A list item"), JSON.stringify(s));
    // Fold again; from the last match, Find Next wraps round to the match in the folded section.
    await keys(app, ["Escape"], 200);
    await clickSummary(app, "Why this");
    await clickText(app, "Some emphasis outside.", -1);
    await app.eval(`(window.mdedit.shell.run("edit.find"), true)`);
    await sleep(300);
    await keys(app, ["F3"], 400);
    s = await sel(app);
    if (!s.parent.includes("A list item")) {
      await keys(app, ["F3"], 400);
      s = await sel(app);
    }
    check(results, `Find Next across the wrap opens the folded section (${await app.call(findCount)})`, (await isShown(app, "A list item")) === true && s.parent.includes("A list item"), JSON.stringify(s));
    // Replace: the match in a folded section is replaced and shown.
    await keys(app, ["Escape"], 200);
    await clickSummary(app, "Why this");
    await keys(app, ["+Control", "Home", "-Control"], 150);
    await keys(app, ["+Control", "h", "-Control"], 300);
    await app.eval("(() => { const i = document.querySelector('.findbar input'); i.value = 'emphasis'; i.dispatchEvent(new Event('input')); const r = document.querySelectorAll('.findbar input')[1]; r.value = 'stress'; r.dispatchEvent(new Event('input')); document.querySelector('.findbar input').focus(); return true; })()");
    await sleep(300);
    // The first Replace selects the first match (in the folded section), the second replaces it.
    await app.eval("(() => { document.querySelector('.findbar button[data-action=\"find.replace\"]').click(); return true; })()");
    await sleep(400);
    const shownAtReplace = await isShown(app, "A list item");
    let textNow = await app.eval("window.mdedit.pmView.state.doc.textContent");
    if (!textNow.includes("A list item with stress")) {
      await app.eval("(() => { document.querySelector('.findbar button[data-action=\"find.replace\"]').click(); return true; })()");
      await sleep(400);
      textNow = await app.eval("window.mdedit.pmView.state.doc.textContent");
    }
    check(results, "Replace on the match in a folded section opens it and replaces the match", shownAtReplace === true && (await isShown(app, "A list item with")) === true && textNow.includes("A list item with stress"), JSON.stringify({ shownAtReplace, textNow: textNow.slice(0, 200) }));
    await keys(app, ["Escape"], 200);
    await keys(app, ["+Control", "z", "-Control"], 400);
    check(results, "find: Ctrl+Z undoes the replacement; the tags are still there; no page errors", (await app.eval("window.mdedit.pmView.state.doc.textContent")).includes("A list item with emphasis") && (await app.eval("window.mdedit.pmView.state.doc.child(2).attrs.src ?? ''")).startsWith("<details") && (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}

// ---- nested, open, one block, two in a row, unclosed, stray ---------------------------------------------

export async function nested(work, log, evidence) {
  live = log;
  const results = [];
  const { app, path } = await start(work, "nested.md", NESTED);
  try {
    const bytes = readFileSync(path);
    check(results, "<details open> starts open, as on GitHub", (await isShown(app, "Shown at first.")) === true);
    check(results, "the outer section is folded: its text and the inner summary are hidden", (await isShown(app, "Outer text.")) === false && (await isShown(app, "Inner")) === false);
    await clickSummary(app, "Outer");
    check(results, "opening the outer section shows its text and the inner summary, the inner content stays folded", (await isShown(app, "Outer text.")) === true && (await isShown(app, "Inner")) === true && (await isShown(app, "Inner text.")) === false);
    await clickSummary(app, "Inner");
    check(results, "opening the inner section shows its text", (await isShown(app, "Inner text.")) === true);
    await clickSummary(app, "Outer");
    check(results, "folding the outer section hides the open inner one too", (await isShown(app, "Inner text.")) === false && (await isShown(app, "Outer text.")) === false);
    await clickSummary(app, "Outer");
    check(results, "opening the outer again: the inner one is as it was left (open)", (await isShown(app, "Inner text.")) === true);
    // One block holding both tags folds too.
    check(results, "one HTML block holding both tags is folded", (await isShown(app, "Inside one block.")) === false);
    await clickSummary(app, "Both tags");
    check(results, "a click on its summary opens it", (await isShown(app, "Inside one block.")) === true);
    await clickSummary(app, "Both tags");
    check(results, "and a second click folds it", (await isShown(app, "Inside one block.")) === false);
    // Two sections in a row, the first's </details> and the second's <details> in one block.
    check(results, "two sections in a row (one block closes the first and opens the second): both folded", (await isShown(app, "First body.")) === false && (await isShown(app, "Second body.")) === false && (await isShown(app, "Second of two")) === true);
    await clickSummary(app, "Second of two");
    check(results, "opening the second leaves the first folded", (await isShown(app, "Second body.")) === true && (await isShown(app, "First body.")) === false);
    // The stray </details> keeps its chip (it closes nothing).
    check(results, "a <details> never closed is no section: its summary shows and the blocks after it show (as before; GitHub would fold them)", (await isShown(app, "Never closed")) === true && (await isShown(app, "Unclosed body.")) === true);
    const l = await app.call(looks);
    check(results, "a stray </details> (it closes nothing) keeps today's chip; matched ones show none", l.chips.length === 1 && l.chips[0].includes("</details>"), JSON.stringify(l.chips));
    if (evidence) writeFileSync(join(evidence, "bug008-nested.png"), await app.screenshot());
    check(results, "nested: not dirty after the folds", (await dirty(app)) === false);
    await save(app);
    check(results, "nested: the saved bytes equal the opened bytes", Buffer.compare(readFileSync(path), bytes) === 0);
    check(results, "nested: no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}

// ---- export and print -------------------------------------------------------------------------------------

async function exportVia(app, format, path) {
  await app.invoke("e2e_dialog_answer", { answer: { path } });
  return app.eval(`window.mdedit.shell.exporter.exportAs(${JSON.stringify(format)}).then((ok) => ({ ok, last: window.mdedit.shell.exporter.last }))`);
}

export async function exported(work, log) {
  live = log;
  const results = [];
  const { app } = await start(work, "export.md", EXAMPLE);
  try {
    const html = join(work, "export.html");
    const r = await exportVia(app, "html", html);
    const text = existsSync(html) ? readFileSync(html, "utf8") : "";
    const facts = await app.call((h) => {
      const d = new DOMParser().parseFromString(h, "text/html");
      const det = d.querySelector("details");
      return { details: d.querySelectorAll("details").length, open: det?.hasAttribute("open") ?? null, summary: det?.querySelector(":scope > summary")?.textContent ?? null, listInside: !!det?.querySelector("li em"), paraInside: !!det && det.textContent.includes("A paragraph of two"), afterOutside: !!det && !det.textContent.includes("After the section.") };
    }, text);
    check(results, "HTML export: one <details>, closed, holding its summary, the list and the paragraph, as GitHub renders it", r.ok && facts.details === 1 && facts.open === false && facts.summary?.includes("Why this") && facts.listInside && facts.paraInside && facts.afterOutside, JSON.stringify({ r, facts }));
    // PDF and print show each section as the view shows it (the user's decision, 2026-11-25).
    const pdfText = async (name) => {
      const pdf = join(work, name);
      const p = await exportVia(app, "pdf", pdf);
      await waitFor(() => existsSync(pdf), 20000, 200);
      let info = null;
      try {
        info = JSON.parse(execFileSync("py", ["-I", join(ROOT, "e2e", "pdfinfo.py"), pdf], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
      } catch (e) {
        info = { error: String(e.message ?? e) };
      }
      return { p, all: info?.pages?.map((x) => x.text).join("\n") ?? "", err: info?.error };
    };
    const folded = await pdfText("export-folded.pdf");
    check(results, "PDF with the section folded on screen: the summary is printed, the folded content is not", folded.p.ok && folded.all.includes("Why this") && !folded.all.includes("A list item") && folded.all.includes("After the section."), JSON.stringify({ ...folded, all: folded.all.slice(0, 300) }));
    await clickSummary(app, "Why this");
    const opened = await pdfText("export-open.pdf");
    check(results, "PDF with the section open on screen: its summary and its content are printed", opened.p.ok && opened.all.includes("Why this") && opened.all.includes("A list item") && opened.all.includes("A paragraph of two") && opened.all.includes("After the section."), JSON.stringify({ ...opened, all: opened.all.slice(0, 300) }));
    check(results, "the HTML export still starts folded after the view opened the section (the file's own state)", await (async () => { const h2 = join(work, "export2.html"); await exportVia(app, "html", h2); return existsSync(h2) && !/<details[^>]*\sopen/i.test(readFileSync(h2, "utf8")); })());
    check(results, "export: no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}

// ---- typing latency inside an open section ---------------------------------------------------------------

const pct = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null);

/** A made-up document of about `size` bytes: prose, with folded and open sections every few paragraphs. */
export function sectionsDoc(size) {
  const words = "garden water tomato basil morning summer rain soil seed leaf root stone path fence bench light".split(" ");
  const para = (i) => Array.from({ length: 60 }, (_, k) => words[(i * 7 + k * 3) % words.length]).join(" ") + ".";
  const out = ["# Made-up garden notes", ""];
  let i = 0;
  let n = 0;
  while (out.join("\n").length < size) {
    const open = n % 2 === 1;
    out.push(open ? "<details open>" : "<details>", `<summary>Section ${n}</summary>`, "");
    for (let k = 0; k < 8; k++) out.push(`S${n} ${para(i++)}`, "");
    out.push("</details>", "");
    for (let k = 0; k < 8; k++) out.push(para(i++), "");
    n++;
  }
  return out.join("\n");
}

export async function typing(work, log, evidence) {
  live = log;
  const results = [];
  const text = sectionsDoc(500_000);
  const { app } = await start(work, "sections-500k.md", text);
  try {
    await app.call(installLatency);
    const spots = [];
    const count = (text.match(/<details open>/g) ?? []).length;
    for (const frac of [0.05, 0.5, 0.95]) {
      const n = 2 * Math.max(0, Math.min(Math.floor((count * frac)), count - 1)) + 1;
      const label = `S${n} `;
      await clickText(app, label, 3);
      await sleep(300);
      const where = await sel(app);
      const from = await app.eval("window.__lat.keys.length");
      for (let i = 0; i < 20; i++) {
        await app.key("abcdefghij"[i % 10]);
        await sleep(100);
      }
      await sleep(1500);
      spots.push({ frac, inside: where.parent.startsWith(label), lat: latencies(await app.eval("window.__lat"), from) });
    }
    const et = spots.flatMap((s) => s.lat.map((x) => x.et)).sort((a, b) => a - b);
    const p95 = pct(et, 0.95);
    const row = { file: "sections-500k.md", bytes: text.length, sections: (text.match(/<details/g) ?? []).length, keys: et.length, etP50: pct(et, 0.5), etP95: p95, etMax: et[et.length - 1], verdict: typingVerdict(p95), perSpot: spots.map((s) => ({ frac: s.frac, inside: s.inside, etP95: pct(s.lat.map((x) => x.et).sort((a, b) => a - b), 0.95) })) };
    log(`    typing inside open sections: ET p50 ${row.etP50} / p95 ${row.etP95} / max ${row.etMax} ms over ${row.keys} keys [${row.verdict}]`);
    if (evidence) writeFileSync(join(evidence, "bug008-typing.json"), JSON.stringify(row, null, 2));
    check(results, "typing went into open sections at 5, 50 and 95 % of the document", spots.every((s) => s.inside), JSON.stringify(row.perSpot));
    check(results, `typing inside an open section of a 500 KB document stays under F-10's 50 ms (Event Timing p95 ${p95} ms)`, p95 !== null && p95 < 50, JSON.stringify(row));
    check(results, "typing: no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}

// ---- security: the file's attributes stay dead ------------------------------------------------------------

export async function security(work, log) {
  live = log;
  const results = [];
  const text = ["# Made-up handlers", "", '<details ontoggle="window.__hit = 1" open>', '<summary onclick="window.__hit = 2" tabindex="0">Handlers</summary>', "", "Inside.", "", '</details onclick="window.__hit = 3">', "", "After.", ""].join("\n");
  const { app } = await start(work, "handlers.md", text);
  try {
    check(results, "<details open> with handlers: open, as written", (await isShown(app, "Inside.")) === true);
    await clickSummary(app, "Handlers");
    await clickSummary(app, "Handlers");
    await clickSummary(app, "Handlers");
    const facts = await app.eval(`({ hit: window.__hit ?? null, attrs: [...document.querySelectorAll(".ProseMirror *")].flatMap((e) => [...e.attributes].map((a) => a.name)).filter((n) => /^on/i.test(n)), shown: null })`);
    check(results, "toggling runs none of the file's handlers, and no on* attribute is in the formatted view", facts.hit === null && facts.attrs.length === 0, JSON.stringify(facts));
    check(results, "the section still folds and opens (three clicks: folded)", (await isShown(app, "Inside.")) === false);
    check(results, "security: no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}

// ---- review of M15 ----------------------------------------------------------------------------------------

/** S2: blocks whose sanitized HTML has no such <details> with its summary (made-up text). */
const NOT_OPENERS = [
  "<div>Looks normal<svg><details></svg></div>",
  "<div>Looks normal<template><details></template></div>",
  "<div>Looks normal<select><details></select></div>",
  "<div><!x <details> ></div>",
  '<a title="x"y="<details>">t</a>',
  "<p>x</p><![CDATA[<details>]]>",
  "<details>\n<p>no summary</p>",
];

/** The nodes of Chromium's accessibility tree (what UI Automation reads) named with `name` that have an expanded state. */
async function axExpanded(cdp, name) {
  const { nodes } = await cdp.send("Accessibility.getFullAXTree", {});
  return nodes
    .filter((n) => !n.ignored && (n.name?.value ?? "").includes(name))
    .map((n) => ({ role: n.role?.value, name: n.name?.value, expanded: (n.properties ?? []).find((p) => p.name === "expanded")?.value?.value }))
    .filter((n) => n.expanded !== undefined);
}

export async function review(work, log) {
  live = log;
  const results = [];
  // S2: nothing is hidden that cannot be opened.
  {
    const text = ["# Made-up blocks", "", ...NOT_OPENERS.flatMap((o, i) => [o, "", `Body ${i} stays shown.`, "", "</details>", ""]), "The end.", ""].join("\n");
    const { app } = await start(work, "not-openers.md", text);
    try {
      const shownAll = [];
      for (let i = 0; i < NOT_OPENERS.length; i++) shownAll.push(await isShown(app, `Body ${i} stays shown.`));
      check(results, "S2: after a block whose sanitized HTML has no <details> with its summary (svg, template, select, a bogus comment, an attribute, CDATA, no summary), the blocks stay shown", shownAll.every((x) => x === true), JSON.stringify(shownAll));
      check(results, "S2: no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
    } finally {
      await app.close();
    }
  }
  const { app } = await start(work, "review.md", EXAMPLE + "\n<details>\n<summary>Never closed</summary>\n\nTail text.\n\n<details>\nNo summary here.\n</details>\n\nLast line.\n");
  let cdp;
  try {
    // L4: the summary's expanded state in the accessibility tree, and the status bar's notice.
    cdp = await Cdp.attach(app);
    await cdp.send("Accessibility.enable");
    const ax0 = await axExpanded(cdp, "Why this");
    await clickText(app, "Intro paragraph.", -1);
    await keys(app, ["ArrowDown"], 250);
    await keys(app, ["Enter"], 400);
    const ax1 = await axExpanded(cdp, "Why this");
    const notice = await app.eval(`document.querySelector(".status .notice")?.textContent ?? ""`);
    const role = await app.eval(`document.querySelector(".status .notice")?.getAttribute("role")`);
    check(results, `L4: the summary is collapsed in the accessibility tree, and expanded after Enter (${JSON.stringify(ax0)} then ${JSON.stringify(ax1)})`, ax0.some((n) => n.expanded === false) && ax1.some((n) => n.expanded === true), JSON.stringify({ ax0, ax1 }));
    check(results, `L4: Enter on the selected block is announced in the status bar's live region ("${notice}")`, role === "status" && /opened/i.test(notice) && notice.includes("Why this"), JSON.stringify({ notice, role }));
    await keys(app, [" "], 400);
    const notice2 = await app.eval(`document.querySelector(".status .notice")?.textContent ?? ""`);
    check(results, `L4: Space folds it, announced too ("${notice2}")`, /folded/i.test(notice2) && (await isShown(app, "A list item")) === false);
    // L1: open, delete the opening block, Ctrl+Z: back open.
    await keys(app, ["Enter"], 300);
    await keys(app, ["Delete"], 400);
    const deleted = (await app.call(looks)).chips.some((c) => c.includes("</details>"));
    await keys(app, ["+Control", "z", "-Control"], 500);
    check(results, "L1: an open section whose opening block is deleted comes back open with Ctrl+Z", deleted && (await isShown(app, "A list item")) === true && (await dirty(app)) === false, JSON.stringify({ deleted }));
    // L2: Enter on a selected opening block that is never closed adds a paragraph after it, as before.
    await clickText(app, "After the section.", -1);
    await keys(app, ["ArrowDown"], 250);
    const s0 = await sel(app);
    const n0 = await app.eval("window.mdedit.pmView.state.doc.childCount");
    await keys(app, ["Enter"], 400);
    const n1 = await app.eval("window.mdedit.pmView.state.doc.childCount");
    check(results, "L2: Enter on a selected <details> block that is never closed adds a paragraph after it (it toggles nothing)", s0.node === "html_block" && /Never closed/.test(s0.src ?? "") && n1 === n0 + 1, JSON.stringify({ s0, n0, n1 }));
    await keys(app, ["+Control", "z", "-Control"], 400);
    // L5: a <details> without a summary (one block): a click on its "Details" line opens and closes it.
    check(results, "L5: a one-block <details> without a summary starts folded", (await isShown(app, "No summary here.")) === false);
    const line = async () => {
      const p = await app.call(() => {
        const d = [...document.querySelectorAll(".ProseMirror details")].find((x) => x.textContent.includes("No summary here."));
        d.scrollIntoView({ block: "center" });
        const r = d.getBoundingClientRect();
        return { x: r.left + 40, y: r.top + 8 };
      });
      await app.click(p.x, p.y);
      await sleep(300);
    };
    await line();
    const opened = await isShown(app, "No summary here.");
    await line();
    const closed = await isShown(app, "No summary here.");
    check(results, "L5: a click on its Details line opens it, a second one closes it", opened === true && closed === false, JSON.stringify({ opened, closed }));
    check(results, "review: not dirty; no page errors", (await dirty(app)) === false && (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    cdp?.close();
    await app.close();
  }
  return results;
}

/** A made-up document of `n` short sections, every other one open, with a paragraph after each. */
export function manySections(n) {
  const out = ["# Made-up many sections", ""];
  for (let i = 0; i < n; i++) out.push(i % 2 ? "<details open>" : "<details>", `<summary>Part ${i}</summary>`, "", `M${i} inside the part, made-up text.`, "", "</details>", "", `After part ${i}.`, "");
  return out.join("\n");
}

/** The same document with `<div>` in place of `<details>` (and `<b>` for `<summary>`): no section, the same blocks. */
const withoutSections = (text) => text.replace(/<details( open)?>/g, "<div>").replace(/<\/details>/g, "</div>").replace(/<summary>/g, "<b>").replace(/<\/summary>/g, "</b>");

/** In the page: the time from a mousedown on the element `selector` whose text is `text` to the next frame. */
function mousedownToFrame({ selector, text }) {
  return new Promise((resolve) => {
    const s = [...document.querySelectorAll(selector)].find((x) => x.textContent === text);
    s.scrollIntoView({ block: "center" });
    requestAnimationFrame(() => {
      const t0 = performance.now();
      s.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
      requestAnimationFrame(() => setTimeout(() => resolve(Math.round(performance.now() - t0)), 0));
    });
  });
}

/** Event Timing of 20 keys typed at each of the paragraphs `M<n> inside` (a real click there first). */
async function typeAtParts(app, parts) {
  await app.call(installLatency);
  const spots = [];
  for (const n of parts) {
    await clickText(app, `M${n} inside`, 4);
    await sleep(300);
    const where = await sel(app);
    const from = await app.eval("window.__lat.keys.length");
    for (let i = 0; i < 20; i++) {
      await app.key("abcdefghij"[i % 10]);
      await sleep(100);
    }
    await sleep(1500);
    spots.push({ n, inside: where.parent.startsWith(`M${n} `), lat: latencies(await app.eval("window.__lat"), from) });
  }
  const et = spots.flatMap((s) => s.lat.map((x) => x.et)).sort((a, b) => a - b);
  return { spots, keys: et.length, etP50: pct(et, 0.5), etP95: pct(et, 0.95), etMax: et[et.length - 1] };
}

/**
 * M1: typing inside open sections of a document with 2,000 sections, against the same document
 * without sections (its blocks alone cost ProseMirror and WebView2 about 50 ms a key on this PC), and
 * the time of a fold.
 */
export async function many(work, log, evidence) {
  live = log;
  const results = [];
  const text = manySections(2000);
  const parts = [101, 1001, 1901];
  let base;
  {
    const { app } = await start(work, "many-2000-divs.md", withoutSections(text));
    try {
      base = await typeAtParts(app, parts);
      // The same kind of click there: it selects the block (one transaction, as a fold is).
      base.clickMs = await app.call(mousedownToFrame, { selector: ".ProseMirror b", text: "Part 1000" });
    } finally {
      await app.close();
    }
  }
  const { app } = await start(work, "many-2000.md", text);
  try {
    check(results, "M1: 2,000 sections are paired", (await app.eval("document.querySelectorAll('.ProseMirror .md-details-head').length")) === 2000);
    const typed = await typeAtParts(app, parts);
    // A fold: the time from the mousedown on a summary to the next frame.
    const foldMs = await app.call(mousedownToFrame, { selector: ".ProseMirror summary", text: "Part 1000" });
    const row = { file: "many-2000.md", bytes: text.length, sections: 2000, keys: typed.keys, etP50: typed.etP50, etP95: typed.etP95, etMax: typed.etMax, verdict: typingVerdict(typed.etP95), withoutSections: { etP50: base.etP50, etP95: base.etP95, etMax: base.etMax, clickMs: base.clickMs }, foldMs };
    log(`    2,000 sections: typing ET p50 ${typed.etP50} / p95 ${typed.etP95} / max ${typed.etMax} ms; the same blocks without sections p50 ${base.etP50} / p95 ${base.etP95} / max ${base.etMax} ms; a fold to the next frame ${foldMs} ms (a click that selects a block without sections: ${base.clickMs} ms)`);
    if (evidence) writeFileSync(join(evidence, "review-many-2000.json"), JSON.stringify(row, null, 2));
    check(results, "M1: typing went into open sections at the start, middle and end", typed.spots.every((s) => s.inside) && base.spots.every((s) => s.inside), JSON.stringify(typed.spots.map((s) => ({ n: s.n, inside: s.inside }))));
    check(results, `M1: with 2,000 sections a key costs at most 48 ms more than in the same blocks without sections (Event Timing p95 ${typed.etP95} against ${base.etP95} ms)`, typed.etP95 !== null && base.etP95 !== null && typed.etP95 <= base.etP95 + 48, JSON.stringify(row));
    check(results, `M1: a fold takes at most 100 ms more than a click that selects a block in the same blocks without sections (${foldMs} against ${base.clickMs} ms, to the next frame)`, foldMs <= base.clickMs + 100, JSON.stringify(row));
    check(results, "M1: no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}


// ---- re-review of M15, H1: typing above a folded section, then Find and the arrow keys --------------------

export async function shifted(work, log) {
  live = log;
  const results = [];
  const { app } = await start(work, "shifted.md", EXAMPLE);
  try {
    check(results, "H1: the section starts folded", (await isShown(app, "A paragraph of two")) === false);
    // Thirty characters typed above the folded section.
    await clickText(app, "Intro paragraph.", -1);
    await app.type(" and thirty more made-up chars");
    await sleep(300);
    // Find a word near the end of the hidden body: the section opens and the match shows.
    await app.eval(`(window.mdedit.shell.run("edit.find"), true)`);
    await sleep(300);
    await keys(app, ["+Control", "a", "-Control"], 100);
    await app.type("lines");
    await sleep(300);
    await keys(app, ["Enter"], 400);
    const s = await sel(app);
    check(results, "H1: after typing above it, Find Next opens the folded section and selects the match near its end", (await isShown(app, "A paragraph of two")) === true && s.parent.includes("lines") && s.to - s.from === 5, JSON.stringify(s));
    await keys(app, ["Escape"], 200);
    // Fold again, type above once more, then the arrow keys and Backspace from below.
    await clickSummary(app, "Why this");
    await clickText(app, "Intro paragraph.", -1);
    await app.type(" more");
    await sleep(200);
    await keys(app, ["ArrowDown"], 250);
    await keys(app, ["ArrowDown"], 250);
    const down = await sel(app);
    check(results, "H1: after typing above it, Down from the summary block goes over the folded section", down.parent === "After the section." && (await isShown(app, "A list item")) === false, JSON.stringify(down));
    await keys(app, ["Home", "ArrowUp"], 250);
    const up = await sel(app);
    check(results, "H1: Up from the paragraph after selects the section's own summary block", up.node === "html_block" && /^<details/.test(up.src ?? ""), JSON.stringify(up));
    await keys(app, ["ArrowDown", "Home", "Backspace"], 300);
    const back = await sel(app);
    check(results, "H1: Backspace there selects the same block; nothing is deleted", back.node === "html_block" && /^<details/.test(back.src ?? "") && (await isShown(app, "A list item")) === false, JSON.stringify(back));
    check(results, "H1: no page errors", (await app.errors()).length === 0, JSON.stringify(await app.errors()));
  } finally {
    await app.close();
  }
  return results;
}
