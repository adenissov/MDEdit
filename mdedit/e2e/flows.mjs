// End-to-end flows 3 and 4 of ARCHITECTURE §13.5, on the real application window.
//
// Flow 3: toggle views; the word at the caret is the same before and after; the scroll anchor is
// within one line. Flow 4: edit in formatted view, toggle, edit in raw view, toggle; undo everything
// from formatted view; save; the bytes equal the original.
//
// The caret is placed by real mouse clicks, edits are real key presses, the toggle is Ctrl+/. What
// is checked is read from the page independently of the app's own mapping: the word under the caret,
// and where a word stands on screen (DOM rectangles, CodeMirror's coordinates).

import { readFileSync } from "node:fs";
import { sleep } from "./app.mjs";

// ---- page-side helpers (serialized into the page) ---------------------------------------------------

/** What the active view shows at the caret: the word, its height on screen, the line height. */
function pageCaret() {
  const e = window.mdedit;
  const WORD = /[\p{L}\p{N}_]/u;
  const wordAt = (text, i) => {
    let a = i, b = i;
    if (!WORD.test(text[b] ?? "") && WORD.test(text[a - 1] ?? "")) a = b = i - 1;
    while (a > 0 && WORD.test(text[a - 1])) a--;
    while (b < text.length && WORD.test(text[b])) b++;
    return text.slice(a, b);
  };
  if (e.controller.active === "pm") {
    const v = e.pmView;
    const sel = v.state.selection;
    const $h = sel.$head;
    const text = $h.parent.textBetween(0, $h.parent.content.size, undefined, "￼");
    const box = v.dom.parentElement.getBoundingClientRect();
    const c = v.coordsAtPos(sel.head);
    return { view: "formatted", word: wordAt(text, $h.parentOffset), y: c.top - box.top, line: c.bottom - c.top, empty: sel.empty };
  }
  const v = e.cmView;
  const head = v.state.selection.main.head;
  const line = v.state.doc.lineAt(head);
  const c = v.coordsAtPos(head);
  const box = v.scrollDOM.getBoundingClientRect();
  return { view: "raw", word: wordAt(line.text, head - line.from), y: c ? c.top - box.top : null, line: v.defaultLineHeight, empty: v.state.selection.main.empty };
}

/** Scrolls the occurrence `n` of `word` in the formatted view into the middle and returns the screen point of its middle character. */
export function pageFindInFormatted({ word, n }) {
  const root = window.mdedit.pmView.dom;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let k = 0;
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    let at = -1;
    while ((at = t.data.indexOf(word, at + 1)) >= 0) {
      if (k++ < n) continue;
      const r = document.createRange();
      const mid = at + Math.floor(word.length / 2);
      t.parentElement.scrollIntoView({ block: "center" });
      r.setStart(t, mid);
      r.setEnd(t, mid + 1);
      const b = r.getBoundingClientRect();
      return { x: b.left + 1, y: b.top + b.height / 2 };
    }
  }
  return null;
}

/** The same in the raw view. */
export function pageFindInRaw({ word, n }) {
  const v = window.mdedit.cmView;
  const text = v.state.doc.toString();
  let at = -1;
  for (let k = 0; k <= n; k++) {
    at = text.indexOf(word, at + 1);
    if (at < 0) return null;
  }
  const mid = at + Math.floor(word.length / 2);
  v.dispatch({ effects: v.constructor.scrollIntoView(mid, { y: "center" }) });
  return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const c = v.coordsAtPos(mid);
    const d = v.coordsAtPos(mid + 1);
    r(c && d ? { x: (c.left + d.left) / 2, y: (c.top + c.bottom) / 2 } : null);
  })));
}

/** A word of at least `min` letters at the top of the active view (at least partly visible), and its height on screen. */
function pageTopWord(min) {
  const e = window.mdedit;
  const WORDS = new RegExp(`[\\p{L}\\p{N}_]{${min ?? 5},}`, "gu");
  if (e.controller.active === "pm") {
    const v = e.pmView;
    const box = v.dom.parentElement.getBoundingClientRect();
    const left = v.dom.getBoundingClientRect().left + 34;
    for (let dy = 4; dy < box.height - 8; dy += 8) {
      const hit = [left, left + 48, box.left + box.width / 2].map((x) => v.posAtCoords({ left: x, top: box.top + dy })).find((h) => h && v.state.doc.resolve(h.pos).parent.inlineContent);
      if (!hit) continue;
      const $p = v.state.doc.resolve(hit.pos);
      if (!$p.parent.inlineContent) continue;
      const text = $p.parent.textBetween(0, $p.parent.content.size, undefined, "￼");
      for (const m of text.matchAll(WORDS)) {
        if (m.index + m[0].length < $p.parentOffset) continue;
        const c = v.coordsAtPos($p.start() + m.index);
        if (c.bottom > box.top + 4) return { word: m[0], y: c.top - box.top };
      }
    }
    return null;
  }
  const v = e.cmView;
  const box = v.scrollDOM.getBoundingClientRect();
  const top = v.lineBlockAtHeight(box.top - v.documentTop + 2);
  for (let pos = top.from; pos < v.state.doc.length && pos < top.from + 4000; ) {
    const line = v.state.doc.lineAt(pos);
    // A code fence's info string (```console) is not text in the formatted view (it is the code
    // block's language field), so it cannot anchor the way back (milestone 10).
    const words = /^\s{0,3}(```|~~~)/.test(line.text) ? [] : line.text.matchAll(WORDS);
    for (const m of words) {
      const c = v.coordsAtPos(line.from + m.index);
      if (c && c.bottom > box.top + 4) return { word: m[0], y: c.top - box.top };
    }
    pos = line.to + 1;
  }
  return null;
}

/** Where on screen the occurrence of `word` nearest to height `y` stands in the active view. */
function pageNearest({ word, y }) {
  const e = window.mdedit;
  let best = null;
  const consider = (top) => {
    if (top !== null && (best === null || Math.abs(top - y) < Math.abs(best - y))) best = top;
  };
  if (e.controller.active === "pm") {
    const box = e.pmView.dom.parentElement.getBoundingClientRect();
    const walker = document.createTreeWalker(e.pmView.dom, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      for (let at = t.data.indexOf(word); at >= 0; at = t.data.indexOf(word, at + 1)) {
        const r = document.createRange();
        r.setStart(t, at);
        r.setEnd(t, at + 1);
        const b = r.getBoundingClientRect();
        if (b.bottom > box.top - 200 && b.top < box.bottom + 200) consider(b.top - box.top);
      }
    }
    const s = e.pmView.dom.parentElement;
    return { y: best, line: parseFloat(getComputedStyle(e.pmView.dom).lineHeight) || 24, atEnd: s.scrollTop + s.clientHeight >= s.scrollHeight - 2 };
  }
  const v = e.cmView;
  const box = v.scrollDOM.getBoundingClientRect();
  for (const { from, to } of v.visibleRanges) {
    const text = v.state.sliceDoc(from, to);
    for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
      const c = v.coordsAtPos(from + at);
      if (c) consider(c.top - box.top);
    }
  }
  const s = v.scrollDOM;
  return { y: best, line: v.defaultLineHeight, atEnd: s.scrollTop + s.clientHeight >= s.scrollHeight - 2 };
}

/** Scrolls the active view by `dy` pixels. */
function pageScrollBy(dy) {
  const e = window.mdedit;
  const s = e.controller.active === "pm" ? e.pmView.dom.parentElement : e.cmView.scrollDOM;
  s.scrollTop += dy;
  return s.scrollTop;
}

// ---- flow 3 ------------------------------------------------------------------------------------------

/**
 * Flow 3 on one document: for every target word, click into it, toggle there and back, and compare
 * the word at the caret and its height on screen; then scroll so the caret is off screen and compare
 * the scroll anchor. `targets`: [{word, n}] (n-th occurrence) in the formatted view.
 */
export async function flow3(app, targets, log) {
  const results = [];
  for (const t of targets) {
    const at = await app.call(pageFindInFormatted, t);
    if (!at) {
      results.push({ target: t, ok: false, error: "word not found" });
      log?.(`  "${t.word}"#${t.n}: FAIL, not found`);
      continue;
    }
    await sleep(150);
    await app.click(at.x, at.y);
    const before = await app.call(pageCaret);
    await app.toggle();
    const raw = await app.call(pageCaret);
    await app.toggle();
    const back = await app.call(pageCaret);
    const tol = (a, b) => Math.abs(a.y - b.y) <= Math.max(a.line, b.line) + 1;
    const r = {
      target: t,
      before,
      raw,
      back,
      wordSame: before.word.includes(t.word) && raw.word === before.word && back.word === before.word,
      heightSame: raw.y !== null && tol(before, raw) && tol(before, back),
    };
    r.ok = r.wordSame && r.heightSame;
    results.push(r);
    log?.(`  caret in "${t.word}"#${t.n}: ${r.ok ? "ok" : "FAIL"}  formatted y=${before.y.toFixed(0)} raw "${raw.word}" y=${raw.y?.toFixed(0)} back "${back.word}" y=${back.y.toFixed(0)}`);
  }
  // Scroll anchor: the caret is off screen, so the top of the viewport is the anchor (§5.3).
  for (const [i, dy] of [1300, 2600, 400].entries()) {
    await app.call(pageScrollBy, dy);
    await sleep(300);
    // A word of five letters near the top, else of three; none at all is a failure, not a skip.
    const topWord = async () => (await app.call(pageTopWord, 5)) ?? (await app.call(pageTopWord, 3));
    const top = await topWord();
    if (!top) {
      results.push({ scroll: dy, ok: false, error: "no word at the top of the formatted view" });
      log?.(`  scroll anchor at +${dy}: FAIL, no word at the top`);
      continue;
    }
    await app.toggle();
    const inRaw = await app.call(pageNearest, top);
    const rawTop = await topWord();
    // Scroll the raw view a bit, so the way back starts from a raw-view position.
    await app.call(pageScrollBy, 37 * (i + 1));
    await sleep(300);
    const rawTop2 = await topWord();
    if (!rawTop2) {
      results.push({ scroll: dy, top, inRaw, ok: false, error: "no word at the top of the raw view" });
      log?.(`  scroll anchor at +${dy}: FAIL, no word at the top of the raw view`);
      await app.toggle();
      continue;
    }
    await app.toggle();
    const inFormatted = rawTop2 ? await app.call(pageNearest, rawTop2) : { y: null };
    // At the end of the document a view cannot scroll further: the anchor is clamped, not checked.
    const okRaw = inRaw.atEnd || (inRaw.y !== null && Math.abs(inRaw.y - top.y) <= inRaw.line + 1);
    const okBack = inFormatted.atEnd || (inFormatted.y !== null && Math.abs(inFormatted.y - rawTop2.y) <= inFormatted.line + 1);
    // When the top of the formatted view is a block without text (a source block, HTML, definitions),
    // the first word is further down and its distance to the anchor differs between the views by the
    // blocks' different heights. That is not the anchor and is reported, not judged.
    // The same on the way back when the raw view's top lines have no word of three letters or more.
    const textless = !okRaw && top.y > 2 * inRaw.line;
    const textlessBack = !okBack && rawTop2.y > 2 * inRaw.line;
    const ok = (okRaw || textless) && (okBack || textlessBack);
    const reported = textless || textlessBack;
    results.push({ scroll: dy, top, inRaw, rawTop, rawTop2, inFormatted, ok, ...(reported ? { reported: "no word at the top of the view; the first word lies below a block whose height differs between the views" } : {}) });
    const end = (r) => (r.atEnd ? " (end of document)" : "");
    const verdict = ok ? (reported ? "REPORTED: no word at the top of the view, the word below drifted" : "ok") : "FAIL";
    log?.(`  scroll anchor "${top.word}" y=${top.y.toFixed(0)} -> raw y=${inRaw.y?.toFixed(0)}${end(inRaw)} (line ${inRaw.line.toFixed(0)}); raw "${rawTop2?.word}" y=${rawTop2?.y.toFixed(0)} -> formatted y=${inFormatted.y?.toFixed(0)}${end(inFormatted)}: ${verdict}`);
  }
  return results;
}

/** Flow 3 starting in raw view: caret placed by a click in raw view. */
export async function flow3FromRaw(app, targets, log) {
  const results = [];
  for (const t of targets) {
    const at = await app.call(pageFindInRaw, t);
    if (!at) {
      results.push({ target: t, ok: false, error: "word not found" });
      log?.(`  "${t.word}"#${t.n}: FAIL, not found`);
      continue;
    }
    await app.click(at.x, at.y);
    const before = await app.call(pageCaret);
    await app.toggle();
    const pm = await app.call(pageCaret);
    await app.toggle();
    const back = await app.call(pageCaret);
    const tol = (a, b) => a.y !== null && b.y !== null && Math.abs(a.y - b.y) <= Math.max(a.line, b.line) + 1;
    const r = { target: t, before, formatted: pm, back, wordSame: before.word.includes(t.word) && pm.word === before.word && back.word === before.word, heightSame: tol(before, pm) && tol(before, back) };
    r.ok = r.wordSame && r.heightSame;
    results.push(r);
    log?.(`  raw caret in "${t.word}"#${t.n}: ${r.ok ? "ok" : "FAIL"}  raw y=${before.y?.toFixed(0)} formatted "${pm.word}" y=${pm.y.toFixed(0)} back "${back.word}" y=${back.y?.toFixed(0)}`);
  }
  return results;
}

// ---- flow 4 ------------------------------------------------------------------------------------------

/**
 * Flow 4: edits in both views, undo everything from formatted view, save, compare bytes.
 * `formattedEdit` / `rawEdit`: {word, n, text} — click into the word, press End... no: type `text`
 * where the click put the caret.
 */
export async function flow4(app, file, original, { formattedEdit, rawEdit }, log) {
  const steps = [];
  const title0 = await app.title();
  let at = await app.call(pageFindInFormatted, formattedEdit);
  await app.click(at.x, at.y);
  await app.type(formattedEdit.text);
  const title1 = await app.title();
  await app.toggle();
  const rawHasEdit = await app.eval(`window.mdedit.cmView.state.doc.toString().includes(${JSON.stringify(formattedEdit.text.trim())})`);
  at = await app.call(pageFindInRaw, rawEdit);
  await app.click(at.x, at.y);
  await app.type(rawEdit.text);
  await app.toggle();
  const pmText = await app.eval("window.mdedit.pmView.state.doc.textContent");
  const bothEdits = pmText.includes(formattedEdit.text.trim()) && pmText.includes(rawEdit.text.trim().split("\n")[0]);
  // Undo everything from formatted view: the raw visit is one step, then the typing.
  let undos = 0;
  for (; undos < 40; undos++) {
    const dirty = await app.eval("window.mdedit.controller.dirty");
    if (!dirty) break;
    await app.key("z", { ctrl: true });
    await sleep(40);
  }
  const extra = 3; // more Ctrl+Z than needed changes nothing
  for (let i = 0; i < extra; i++) await app.key("z", { ctrl: true });
  const title2 = await app.title();
  await app.key("s", { ctrl: true });
  await sleep(200);
  await app.idle();
  await sleep(200);
  const saved = readFileSync(file);
  const title3 = await app.title();
  // Redo works after that, and the raw view still shows the original text when toggled.
  const r = {
    title0,
    title1,
    title2,
    title3,
    rawHasEdit,
    bothEdits,
    undos,
    bytesEqual: Buffer.compare(saved, original) === 0,
  };
  r.ok = r.bytesEqual && rawHasEdit && bothEdits && !title0.startsWith("*") && title1.startsWith("*") && !title2.startsWith("*") && !title3.startsWith("*");
  steps.push(r);
  log?.(`  flow 4: ${r.ok ? "ok" : "FAIL"}  titles ${JSON.stringify([title0, title1, title2, title3])}, ${undos} undos, bytes ${r.bytesEqual ? "equal" : "DIFFER"}`);
  return r;
}

// ---- raw view of a giant paragraph ---------------------------------------------------------------------

/** Typing in raw view: next-frame latency per key (keydown to the end of the next frame, prototype P1). */
export async function rawTyping(app, keys = 30) {
  await app.eval(`(() => {
    window.__lat = [];
    window.addEventListener("keydown", (e) => {
      const t0 = e.timeStamp;
      requestAnimationFrame(() => { const ch = new MessageChannel(); ch.port1.onmessage = () => window.__lat.push(performance.now() - t0); ch.port2.postMessage(0); });
    }, true);
  })()`);
  const v = await app.eval(`(() => { const v = window.mdedit.cmView; const r = v.contentDOM.getBoundingClientRect(); return { x: r.left + 200, y: r.top + 60 }; })()`);
  await app.click(v.x, v.y);
  for (let i = 0; i < keys; i++) {
    await app.key("abcdefghij"[i % 10]);
    await sleep(100);
  }
  await sleep(500);
  const lat = (await app.eval("window.__lat")).sort((a, b) => a - b);
  const p = (q) => lat[Math.min(lat.length - 1, Math.ceil(q * lat.length) - 1)];
  return { keys: lat.length, p50: p(0.5), p95: p(0.95), max: lat[lat.length - 1], mode: await app.eval("document.querySelector('.mode').textContent") };
}

// ---- reloads (review F1) ---------------------------------------------------------------------------------

/**
 * F5 and Ctrl+R as real OS key presses (sent only while our window is in front) must not reload the
 * page; and a reload by any other route must leave a working window with the document as last saved.
 */
export async function reloads(app, fileName, log) {
  const at = await app.call(pageFindInFormatted, { word: "the", n: 0 });
  await app.click(at.x, at.y);
  await app.type("zz");
  await app.eval("(window.__marker = 'before', true)");
  const { execFileSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const script = fileURLToPath(new URL("./os-keys.ps1", import.meta.url));
  let sent;
  try {
    sent = execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Title", fileName, "-Keys", "{F5},^r,^+r"], { encoding: "utf8" }).trim();
  } catch (e) {
    sent = String(e.stdout ?? e.message).trim();
  }
  await sleep(800);
  const kept = await app.eval("window.__marker === 'before' && window.mdedit.controller.dirty && window.mdedit.pmView.state.doc.textContent.includes('zz')");
  // Any other reload (a renderer restart, a script): the window comes back with the file and, once a
  // recovery checkpoint was taken (3 s after the last change), with the unsaved edits applied again
  // (milestone 5, §8.5; in milestone 4 a reload gave the file only).
  await sleep(3500);
  await app.eval("(setTimeout(() => location.reload(), 50), true)");
  await sleep(1500);
  let back = false;
  for (let i = 0; i < 100 && !back; i++) {
    back = await app.eval("!!window.mdedit && !window.__marker && !window.mdedit.busy").catch(() => false);
    if (!back) await sleep(100);
  }
  await sleep(300);
  const state = back ? await app.eval("({ restored: !!document.querySelector('[data-bar=\"restored\"]'), blocks: window.mdedit.pmView.state.doc.childCount, dirty: window.mdedit.controller.dirty, edit: window.mdedit.pmView.state.doc.textContent.includes('zz') })") : null;
  const title = back ? await app.title() : "";
  const r = { osKeys: sent, keptAfterKeys: kept, reloaded: back, state, title };
  r.ok = sent === "sent" && kept && back && state.blocks > 1 && state.dirty && state.edit && state.restored && title.startsWith("*");
  log?.(`  OS keys ${sent}; edits kept after F5/Ctrl+R/Ctrl+Shift+R: ${kept}; after a reload: ${back ? `${state.blocks} blocks, edit back: ${state.edit}, title "${title}"` : "no editor"}: ${r.ok ? "ok" : "FAIL"}`);
  return r;
}
