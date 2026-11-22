// Pop-up menus (WAI-ARIA menu pattern, ARCHITECTURE §11.1): the drop-downs of the menu bar, their
// sub-menus, and the menus of the status-bar fields and the toolbar's heading list. Arrow keys,
// Home / End, Enter / Space, Esc, access keys (the underlined letter), check and radio items, and
// Left / Right to move between the menus of the menu bar or into and out of a sub-menu.
//
// The chrome does not scale with the document's zoom (§11.6): menus carry the inverse CSS `zoom`, so
// a position measured on the page is divided by that factor before it is applied.

import { isAccessKey } from "./keys.ts";
import { label } from "../strings/index.ts";

export type MenuItem =
  | {
      key: string;
      params?: Record<string, unknown>;
      text?: string;
      shortcut?: string;
      disabled?: boolean;
      /** A check box or radio item, and whether it is checked. */
      role?: "check" | "radio";
      checked?: boolean;
      /** The command id (for tests and diagnosis). */
      id?: string;
      /** The icon of the command's toolbar button, as SVG markup (CR-003); items without one keep the space. */
      icon?: string;
      run: () => void | Promise<void>;
    }
  | { key: string; params?: Record<string, unknown>; text?: string; disabled?: boolean; id?: string; submenu: () => MenuItem[] | Promise<MenuItem[]> }
  | { separator: true }
  | { heading: string };

export type MenuOptions = {
  /** Above the anchor (status bar). */
  up?: boolean;
  /** To the right of the anchor (a sub-menu). */
  side?: boolean;
  name?: string;
  /** Left / Right in a top-level menu: the menu bar moves to the neighbouring menu. */
  onSwitch?: (dir: -1 | 1) => void;
  /** The menu closed: by Esc (`cancel`), by choosing an item (`chosen`), or otherwise. */
  onClose?: (how: "cancel" | "chosen" | "other") => void;
};

type Popup = { el: HTMLElement; close: (how: "cancel" | "chosen" | "other", restore?: boolean) => void; anchor: HTMLElement };

const stack: Popup[] = [];

/** Where the pointer last was (screen pixels). A menu that opens under a pointer that has not moved
 *  must not select the item under it (Chromium sends the page a mouse event when content appears
 *  under the pointer). */
const pointer = { x: NaN, y: NaN };
document.addEventListener("pointermove", (e) => ((pointer.x = e.screenX), (pointer.y = e.screenY)), true);

/** The CSS zoom of the chrome (1 / the document's zoom factor); set by the shell. */
let chromeZoom = 1;
export function setChromeZoom(z: number): void {
  chromeZoom = z;
}

export function closeMenus(): void {
  while (stack.length) stack[stack.length - 1].close("other");
}

export function menuOpen(): boolean {
  return stack.length > 0;
}

/** The text of a label with its access key underlined; the access key. */
export function renderLabel(el: HTMLElement, l: { text: string; key: string | null }): void {
  if (!l.key) {
    el.textContent = l.text;
    return;
  }
  const i = l.text.toLowerCase().indexOf(l.key);
  if (i < 0) {
    el.textContent = l.text;
    return;
  }
  const u = document.createElement("u");
  u.textContent = l.text[i];
  el.replaceChildren(l.text.slice(0, i), u, l.text.slice(i + 1));
}

/** Opens `items` next to `anchor` (below it, above with `up`, to its right with `side`). */
export function openMenu(anchor: HTMLElement, items: MenuItem[], o: MenuOptions = {}): void {
  if (!o.side) closeMenus();
  const level = stack.length;
  const menu = document.createElement("div");
  menu.className = "menu chrome";
  menu.setAttribute("role", "menu");
  if (o.name) menu.setAttribute("aria-label", o.name);
  type Entry = { el: HTMLElement; key: string | null; text: string; activate: () => void; sub: boolean };
  const entries: Entry[] = [];
  const openedAt = { ...pointer };
  const moved = (e: MouseEvent) => e.screenX !== openedAt.x || e.screenY !== openedAt.y;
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
    const sub = "submenu" in item;
    const role = !sub && item.role ? (item.role === "check" ? "menuitemcheckbox" : "menuitemradio") : "menuitem";
    el.setAttribute("role", role);
    el.tabIndex = -1;
    if (item.id) el.dataset.command = item.id;
    if (!sub && item.role) el.setAttribute("aria-checked", String(!!item.checked));
    const l = item.text !== undefined ? { text: item.text, key: null } : label(item.key, item.params);
    const mark = document.createElement("span");
    mark.className = "check";
    mark.textContent = !sub && item.checked ? (item.role === "radio" ? "•" : "✓") : "";
    // The icon column (CR-003): the toolbar button's icon, or empty, so every label starts at the same place.
    const icon = document.createElement("span");
    icon.className = "icon";
    if (!sub && item.icon) icon.innerHTML = item.icon;
    const text = document.createElement("span");
    text.className = "text";
    renderLabel(text, l);
    el.append(mark, icon, text);
    if (!sub && item.shortcut) {
      const k = document.createElement("span");
      k.className = "shortcut";
      k.textContent = item.shortcut;
      el.append(k);
    }
    if (sub) {
      el.setAttribute("aria-haspopup", "menu");
      el.setAttribute("aria-expanded", "false");
      const arrow = document.createElement("span");
      arrow.className = "shortcut";
      arrow.textContent = "›";
      el.append(arrow);
    }
    if (item.disabled) el.setAttribute("aria-disabled", "true");
    const activate = () => {
      if (item.disabled) return;
      if ("submenu" in item) {
        void Promise.resolve(item.submenu()).then((children) => {
          while (stack.length > level + 1) stack[stack.length - 1].close("other");
          openMenu(el, children, { side: true, name: l.text });
        });
        return;
      }
      closeAll("chosen");
      void item.run();
    };
    el.onclick = activate;
    // Keep the editor's selection: a click in the menu must not move it.
    el.onmousedown = (e) => e.preventDefault();
    el.onmouseenter = (e) => {
      if (!moved(e)) return;
      el.focus();
      while (stack.length > level + 1) stack[stack.length - 1].close("other");
      if (sub && !item.disabled) activate();
    };
    menu.append(el);
    entries.push({ el, key: l.key, text: l.text.toLowerCase(), activate, sub });
  }
  const before = document.activeElement as HTMLElement | null;
  const r = anchor.getBoundingClientRect();
  document.body.append(menu);
  const width = menu.getBoundingClientRect().width;
  const height = menu.getBoundingClientRect().height;
  const z = chromeZoom;
  let left = o.side ? r.right : r.left;
  if (left + width > window.innerWidth) left = o.side ? Math.max(0, r.left - width) : Math.max(0, window.innerWidth - width);
  menu.style.left = `${left / z}px`;
  if (o.up) menu.style.bottom = `${(window.innerHeight - r.top) / z}px`;
  else {
    let top = o.side ? r.top - 4 : r.bottom;
    if (top + height > window.innerHeight) top = Math.max(0, window.innerHeight - height);
    menu.style.top = `${top / z}px`;
  }
  anchor.setAttribute("aria-expanded", "true");
  const focusAt = (i: number) => entries[(i + entries.length) % entries.length]?.el.focus();
  const index = () => entries.findIndex((e) => e.el === document.activeElement);
  function closeAll(how: "cancel" | "chosen" | "other") {
    // The top-level menu restores the focus (and reports how it closed); the others just go.
    while (stack.length > level + 1) stack[stack.length - 1].close("other");
    for (let i = stack.length - 1; i >= 0; i--) stack[i].close(how, i === 0);
  }
  function onKey(e: KeyboardEvent) {
    if (stack[stack.length - 1]?.el !== menu) return;
    const k = e.key;
    const i = index();
    if (k === "Escape") {
      close("cancel", true);
    } else if (k === "ArrowDown") focusAt(i + 1);
    else if (k === "ArrowUp") focusAt(i < 0 ? -1 : i - 1);
    else if (k === "Home") focusAt(0);
    else if (k === "End") focusAt(entries.length - 1);
    else if (k === "Enter" || k === " ") entries[i]?.activate();
    else if (k === "ArrowRight" && entries[i]?.sub) entries[i].activate();
    else if (k === "ArrowLeft" && level > 0) close("cancel", true);
    else if ((k === "ArrowRight" || k === "ArrowLeft") && o.onSwitch) {
      const dir = k === "ArrowRight" ? 1 : -1;
      closeAll("other");
      o.onSwitch(dir);
    } else if (k === "Tab") closeAll("other");
    else if (k === "Alt" || k === "F10") closeAll("cancel");
    else if (k.length === 1 && !e.ctrlKey) {
      const c = k.toLowerCase();
      const keyed = entries.filter((x) => isAccessKey(e, x.key));
      if (keyed.length === 1) keyed[0].activate();
      else {
        // Type-ahead: the next item whose text starts with the letter.
        const order = [...entries.slice(i + 1), ...entries.slice(0, i + 1)];
        order.find((x) => x.text.startsWith(c))?.el.focus();
      }
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }
  function onDown(e: PointerEvent) {
    const t = e.target as Node;
    if (stack.some((p) => p.el.contains(t) || p.anchor.contains(t))) return;
    closeAll("other");
  }
  function close(how: "cancel" | "chosen" | "other", restore = false) {
    const at = stack.findIndex((p) => p.el === menu);
    if (at < 0) return;
    while (stack.length > at + 1) stack[stack.length - 1].close("other");
    stack.pop();
    menu.remove();
    anchor.setAttribute("aria-expanded", "false");
    document.removeEventListener("keydown", onKey, true);
    if (level === 0) document.removeEventListener("pointerdown", onDown, true);
    if (level > 0) {
      if (restore) anchor.focus({ preventScroll: true });
      return;
    }
    // The focus goes back before a chosen command runs (Cut and Copy act on the editor's selection).
    if (o.onClose) o.onClose(how);
    else if (restore) before?.focus?.({ preventScroll: true });
  }
  stack.push({ el: menu, close, anchor });
  document.addEventListener("keydown", onKey, true);
  if (level === 0) document.addEventListener("pointerdown", onDown, true);
  focusAt(0);
}
