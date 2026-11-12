// Prototype shell. Everything the CDP driver needs is on window.proto.
import { csp } from "./csp";
import "./style.css";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createEmptyPM, openPM, setCursorPM, placeCaretPM, setSpellcheckPM, destroyPM, pmView, imageLog, reloadImages } from "./pm";
import { lat, nextPaint, sleep } from "./util";

const editorHost = document.getElementById("editor")!;
const renderHost = document.getElementById("render")!;
const menubar = document.getElementById("menubar")!;

// ---- HTML menu bar with Alt / F10 ------------------------------------------------------
const MENUS = ["&File", "&Edit", "F&ormat", "&Insert", "&View", "&Help"];
const keylog: any[] = [];
const menulog: any[] = [];
let menuMode = false;
let openMenu: string | null = null;
// "Alt alone": no other key went down since the last Alt release. Decided on keyup, because a lone Alt
// keydown is not always delivered to the page (P4).
let otherKeySinceAltUp = false;

for (const m of MENUS) {
  const b = document.createElement("button");
  const i = m.indexOf("&");
  const key = m[i + 1];
  b.innerHTML = m.slice(0, i) + `<u>${key}</u>` + m.slice(i + 2);
  b.dataset.key = key.toLowerCase();
  b.dataset.name = m.replace("&", "");
  b.setAttribute("role", "menuitem");
  b.tabIndex = -1;
  b.onclick = () => setMenu(true, b.dataset.name!);
  menubar.appendChild(b);
}
let lastFocus: HTMLElement | null = null;
function setMenu(mode: boolean, open: string | null = null, via = "") {
  if (mode && !menuMode) lastFocus = document.activeElement as HTMLElement;
  menuMode = mode;
  openMenu = mode ? open : null;
  menubar.classList.toggle("keys", mode);
  for (const b of menubar.children as any as HTMLElement[]) b.classList.toggle("open", b.dataset.name === openMenu);
  if (mode) (menubar.querySelector(open ? `[data-name="${open}"]` : "button") as HTMLElement).focus();
  else lastFocus?.focus();
  menulog.push({ mode, open, via, t: performance.now() });
}
window.addEventListener("keydown", (e) => {
  keylog.push({ type: "keydown", key: e.key, code: e.code, alt: e.altKey, repeat: e.repeat, trusted: e.isTrusted, t: e.timeStamp });
  if (e.key === "Alt") { e.preventDefault(); return; }
  if (e.altKey) otherKeySinceAltUp = true; // a key pressed while Alt is held makes it a combination
  if (e.key === "F10" && !e.shiftKey) { e.preventDefault(); setMenu(!menuMode, null, "F10"); return; }
  if (e.altKey && /^[a-z]$/i.test(e.key)) {
    const b = menubar.querySelector(`[data-key="${e.key.toLowerCase()}"]`) as HTMLElement | null;
    if (b) { e.preventDefault(); setMenu(true, b.dataset.name!, "Alt+" + e.key); }
    return;
  }
  if (menuMode && e.key === "Escape") { e.preventDefault(); setMenu(false, null, "Esc"); }
}, true);
window.addEventListener("keyup", (e) => {
  keylog.push({ type: "keyup", key: e.key, code: e.code, alt: e.altKey, trusted: e.isTrusted, t: e.timeStamp });
  if (e.key === "Alt") { e.preventDefault(); if (!otherKeySinceAltUp) setMenu(!menuMode, null, "Alt"); otherKeySinceAltUp = false; }
}, true);
listen("menu-key", (e: any) => { keylog.push({ type: "menu-key(native)", vk: e.payload.vk, t: performance.now() }); setMenu(!menuMode, null, "native-" + e.payload.vk); });

// ---- context menu: the page sends its items; the native handler waits on a deferral -----
let ctxSeq = 0;
const ctxlog: any[] = [];
document.addEventListener("contextmenu", (e) => {
  const seq = ++ctxSeq;
  const t = e.target as HTMLElement;
  const items: [string, string][] = [];
  if (t.closest("td,th")) items.push(["table.insertRowBelow", "Insert Row Below"], ["table.deleteRow", "Delete Row"]);
  items.push(["edit.pastePlain", "Paste as Plain Text"], ["proto.custom", "MDEdit custom item"]);
  ctxlog.push({ seq, t: performance.now(), epoch: Date.now(), target: t.tagName });
  invoke("context_menu_spec", { seq, items });
});
const commands: any[] = [];
listen("command", (e) => commands.push({ ...(e.payload as any), t: performance.now() }));

// ---- driver API ------------------------------------------------------------------------
async function withCM() { return import("./cm"); }
let mode: "pm" | "cm" = "pm";

(window as any).proto = {
  csp, keylog, menulog, ctxlog, commands, imageLog, lat,
  menuState: () => ({ menuMode, openMenu, active: document.activeElement?.tagName + "." + ((document.activeElement as HTMLElement)?.dataset?.name ?? (document.activeElement as HTMLElement)?.className) }),
  setMenu,
  async openPM(path: string, opts: any) {
    (await withCM()).destroyCM(); mode = "pm"; renderHost.innerHTML = "";
    return openPM(editorHost, path, opts);
  },
  async openCM(path: string, opts: any) {
    destroyPM(); mode = "cm";
    const t0 = performance.now(); const m = await withCM(); const tImport = performance.now() - t0;
    return { chunkImport: tImport, ...(await m.openCM(editorHost, path, opts)) };
  },
  async setCursor(where: "start" | "middle" | "end") {
    const r = mode === "pm" ? setCursorPM(where) : (await withCM()).setCursorCM(where);
    await nextPaint(); return r;
  },
  async placeCaret(where: "start" | "middle" | "end") {
    if (mode === "pm") { const r = placeCaretPM(where); await nextPaint(); return { ...r, ...(() => { const { x, y } = placeCaretPM(where); return { x, y }; })() }; }
    const m = await withCM(); const r = m.placeCaretCM(where); await nextPaint(); await nextPaint(); return { ...r, ...m.caretCoordsCM(r.pos) };
  },
  setSpellcheck: (on: boolean) => setSpellcheckPM(on),
  focusEditor: () => { (editorHost.querySelector("[contenteditable]") as HTMLElement)?.focus(); return document.activeElement?.className; },
  startTyping() { lat.samples.length = 0; lat.et.length = 0; lat.on = true; },
  async stopTyping() { await sleep(300); lat.on = false; return { samples: lat.samples.slice(), et: lat.et.slice() }; },
  docText: () => mode === "pm" ? pmView?.state.doc.textContent.length : null,
  async katex() { const m = await import("./render"); return m.katexTest(renderHost); },
  async mermaid() { const m = await import("./render"); return m.mermaidTest(renderHost); },
  reloadImages,
  wordRects(words: string[]) {
    // bounding rects (CSS px, viewport) of the first occurrence of each word inside the editor
    const out: Record<string, DOMRect | null> = {};
    const walker = document.createTreeWalker(editorHost, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    while (walker.nextNode()) texts.push(walker.currentNode as Text);
    for (const w of words) {
      out[w] = null;
      for (const tn of texts) {
        const i = tn.data.indexOf(w);
        if (i >= 0) { const r = document.createRange(); r.setStart(tn, i); r.setEnd(tn, i + w.length); out[w] = r.getBoundingClientRect(); break; }
      }
    }
    return JSON.parse(JSON.stringify(out));
  },
  evalProbe() { try { return "eval allowed: " + new Function("return 1")(); } catch (e) { return "eval blocked: " + (e as Error).message; } },
  setZoomChrome(z: number) { document.documentElement.style.setProperty("--chrome-zoom", String(z)); },
};

// ---- start-up: empty editable document, then report to Rust (cold-start measurement) -----
createEmptyPM(editorHost);
(async () => {
  await nextPaint();
  const editorReady = performance.now();
  await sleep(50);
  const paints = performance.getEntriesByType("paint").map((p) => ({ name: p.name, t: p.startTime }));
  invoke("report_startup", { data: { timeOrigin: performance.timeOrigin, editorReady, paints, visibility: document.visibilityState } });
})();
