// The menu bar (ARCHITECTURE §11.1, UI-1, UI-7): an HTML component under the native title bar, in the
// WAI-ARIA menubar pattern. Alt or F10 alone (decided on key-up, prototype P4) focuses it and shows
// the access keys; Alt+letter opens that menu; Left / Right move between menus; Esc goes back to the
// editor. Each menu's items come from the command registry when it opens, so enabled and checked
// states are current (UI-5).

import { accessKeys, isAccessKey } from "./keys.ts";
import { label } from "../strings/index.ts";
import { closeMenus, openMenu, renderLabel } from "./menu.ts";
import type { MenuItem } from "./menu.ts";
import type { Menu } from "./menus.ts";

export class MenuBar {
  private readonly buttons: HTMLButtonElement[] = [];
  private readonly keys: (string | null)[] = [];
  /** The menu that is open (index), or -1. */
  private openIndex = -1;
  /** Where the focus goes when the menu bar is left. */
  private returnTo: HTMLElement | null = null;
  /** The menu bar has the keyboard (Alt, F10, Alt+letter). */
  private keyboard = false;
  private altDown = false;
  private altCombo = false;

  constructor(
    private readonly host: HTMLElement,
    private readonly menus: Menu[],
    private readonly items: (menu: Menu) => Promise<MenuItem[]>,
  ) {
    host.setAttribute("role", "menubar");
    host.setAttribute("aria-label", label("menu.bar").text);
    menus.forEach((m, i) => {
      const b = document.createElement("button");
      b.setAttribute("role", "menuitem");
      b.setAttribute("aria-haspopup", "menu");
      b.setAttribute("aria-expanded", "false");
      b.tabIndex = i === 0 ? 0 : -1;
      b.dataset.menu = m.id;
      const l = label(m.label);
      renderLabel(b, l);
      this.keys.push(l.key);
      // A click must not take the focus (and the selection) from the editor.
      b.onmousedown = (e) => e.preventDefault();
      b.onclick = () => (this.openIndex === i ? closeMenus() : void this.open(i, false));
      b.onmouseenter = () => {
        if (this.openIndex >= 0 && this.openIndex !== i) void this.open(i, this.keyboard);
      };
      b.onkeydown = (e) => this.onButtonKey(e, i);
      host.append(b);
      this.buttons.push(b);
    });
    // Alt pressed here and released in another window (Alt+Tab) is not "Alt alone" (review F10).
    window.addEventListener("blur", () => {
      this.altDown = false;
      this.altCombo = false;
    });
  }

  /** The access key of each menu (tests, the shortcuts dialog). */
  menuKeys(): (string | null)[] {
    return [...this.keys];
  }

  get active(): boolean {
    return this.keyboard || this.openIndex >= 0;
  }

  private remember(): void {
    const a = document.activeElement as HTMLElement | null;
    if (a && a !== document.body && !this.host.contains(a) && !a.closest?.(".menu")) this.returnTo = a;
    else if (!a || a === document.body) this.returnTo = null;
  }

  /** Focuses the menu bar (Alt / F10). */
  enter(): void {
    this.remember();
    this.keyboard = true;
    this.host.classList.add("keys");
    this.focusButton(Math.max(0, this.openIndex));
  }

  /** Leaves the menu bar; the focus goes back where it was. */
  leave(): void {
    this.keyboard = false;
    this.host.classList.remove("keys");
    closeMenus();
    const back = this.returnTo;
    this.returnTo = null;
    if (back && document.contains(back)) back.focus({ preventScroll: true });
    else (document.activeElement as HTMLElement | null)?.blur?.();
  }

  private focusButton(i: number): void {
    const n = this.buttons.length;
    const at = ((i % n) + n) % n;
    this.buttons.forEach((b, j) => (b.tabIndex = j === at ? 0 : -1));
    this.buttons[at].focus();
  }

  async open(i: number, keyboard: boolean): Promise<void> {
    const n = this.buttons.length;
    i = ((i % n) + n) % n;
    if (!this.keyboard && !this.host.contains(document.activeElement)) this.remember();
    if (keyboard) {
      this.keyboard = true;
      this.host.classList.add("keys");
      this.focusButton(i);
    }
    const menu = this.menus[i];
    const items = await this.items(menu);
    this.openIndex = i;
    openMenu(this.buttons[i], items, {
      name: label(menu.label).text,
      onSwitch: (dir) => void this.open(i + dir, true),
      onClose: (how) => {
        if (this.openIndex === i) this.openIndex = -1;
        if (how === "cancel" && this.keyboard) this.focusButton(i);
        else if (how !== "other" || !this.keyboard) this.leave();
      },
    });
  }

  private onButtonKey(e: KeyboardEvent, i: number): void {
    const k = e.key;
    if (k === "ArrowRight") this.focusButton(i + 1);
    else if (k === "ArrowLeft") this.focusButton(i - 1);
    else if (k === "ArrowDown" || k === "Enter" || k === " ") void this.open(i, true);
    else if (k === "Escape") this.leave();
    else if (k === "Home") this.focusButton(0);
    else if (k === "End") this.focusButton(this.buttons.length - 1);
    else if (k.length === 1 && !e.ctrlKey) {
      const j = this.keys.findIndex((x) => isAccessKey(e, x));
      if (j < 0) return;
      void this.open(j, true);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }

  /**
   * The window's key handler (capture phase), before the editor: Alt / F10 alone on key-up toggle the
   * menu bar; Alt+letter opens a menu (unless `menus` is false: the key is the find bar's). True when
   * the key was the menu bar's.
   */
  onKey(e: KeyboardEvent, menus = true): boolean {
    if (e.type === "keydown") {
      if (e.key === "Alt") {
        this.altDown = true;
        this.altCombo = false;
        e.preventDefault();
        return true;
      }
      if (this.altDown) this.altCombo = true;
      if (e.key === "F10" && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        return true;
      }
      if (menus && e.altKey && !e.ctrlKey && !e.metaKey && accessKeys(e).length > 0) {
        const j = this.keys.findIndex((x) => isAccessKey(e, x));
        if (j >= 0) {
          e.preventDefault();
          // The menu opens at once (its items are ready in a microtask): this key must not reach it.
          e.stopPropagation();
          this.altCombo = true;
          void this.open(j, true);
          return true;
        }
      }
      return false;
    }
    // keyup
    if (e.key === "Alt") {
      const alone = this.altDown && !this.altCombo;
      this.altDown = false;
      e.preventDefault();
      if (alone) {
        if (this.active) this.leave();
        else this.enter();
      }
      return true;
    }
    if (e.key === "F10" && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      if (this.active) this.leave();
      else this.enter();
      return true;
    }
    return false;
  }
}
