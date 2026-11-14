// A pop-up menu (WAI-ARIA menu pattern): arrow keys, Home / End, Enter / Space, Esc, access keys.
// Used by the File menu and by the status-bar fields until the menu bar of milestone 6 exists.

import { label } from "../strings/index.ts";

export type MenuItem =
  | { key: string; params?: Record<string, unknown>; text?: string; shortcut?: string; disabled?: boolean; run: () => void | Promise<void> }
  | { separator: true }
  | { heading: string };

let current: ((restore?: boolean) => void) | null = null;

export function closeMenus(): void {
  current?.();
}

export function menuOpen(): boolean {
  return current !== null;
}

/** Opens `items` next to `anchor` (below it, or above when `up`). */
export function openMenu(anchor: HTMLElement, items: MenuItem[], { up = false, name = "" } = {}): void {
  closeMenus();
  const menu = document.createElement("div");
  menu.className = "menu";
  menu.setAttribute("role", "menu");
  if (name) menu.setAttribute("aria-label", name);
  const entries: { el: HTMLElement; key: string | null; run: () => void }[] = [];
  for (const item of items) {
    if ("separator" in item) {
      const s = document.createElement("div");
      s.className = "separator";
      s.setAttribute("role", "separator");
      menu.append(s);
      continue;
    }
    if ("heading" in item) {
      const h = document.createElement("div");
      h.className = "heading";
      h.textContent = item.heading;
      menu.append(h);
      continue;
    }
    const el = document.createElement("div");
    el.setAttribute("role", "menuitem");
    el.tabIndex = -1;
    const l = item.text !== undefined ? { text: item.text, key: null } : label(item.key, item.params);
    const text = document.createElement("span");
    if (l.key) {
      const i = l.text.toLowerCase().indexOf(l.key);
      const u = document.createElement("u");
      u.textContent = l.text[i];
      text.append(l.text.slice(0, i), u, l.text.slice(i + 1));
    } else text.textContent = l.text;
    el.append(text);
    if (item.shortcut) {
      const k = document.createElement("span");
      k.className = "shortcut";
      k.textContent = item.shortcut;
      el.append(k);
    }
    if (item.disabled) el.setAttribute("aria-disabled", "true");
    const run = () => {
      if (item.disabled) return;
      close();
      void item.run();
    };
    el.onclick = run;
    el.onmouseenter = () => el.focus();
    menu.append(el);
    entries.push({ el, key: l.key, run });
  }
  const before = document.activeElement as HTMLElement | null;
  const r = anchor.getBoundingClientRect();
  menu.style.left = `${Math.max(0, Math.min(r.left, window.innerWidth - 260))}px`;
  if (up) menu.style.bottom = `${window.innerHeight - r.top}px`;
  else menu.style.top = `${r.bottom}px`;
  document.body.append(menu);
  anchor.setAttribute("aria-expanded", "true");
  const focusAt = (i: number) => entries[(i + entries.length) % entries.length]?.el.focus();
  const index = () => entries.findIndex((e) => e.el === document.activeElement);
  function onKey(e: KeyboardEvent) {
    const k = e.key;
    if (k === "Escape") close(true);
    else if (k === "ArrowDown") focusAt(index() + 1);
    else if (k === "ArrowUp") focusAt(index() - 1);
    else if (k === "Home") focusAt(0);
    else if (k === "End") focusAt(entries.length - 1);
    else if (k === "Enter" || k === " ") entries[index()]?.run();
    else if (k === "Tab" || k === "Alt") close(true);
    else if (k.length === 1 && !e.ctrlKey) entries.find((x) => x.key === k.toLowerCase())?.run();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
  function onDown(e: PointerEvent) {
    if (!menu.contains(e.target as Node) && !anchor.contains(e.target as Node)) close();
  }
  function close(restore = false) {
    if (current !== close) return;
    current = null;
    menu.remove();
    anchor.setAttribute("aria-expanded", "false");
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("pointerdown", onDown, true);
    if (restore) before?.focus?.();
  }
  current = close;
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("pointerdown", onDown, true);
  focusAt(0);
}
