// The toolbar (ARCHITECTURE §11.2, UI-2): one compact row in GitHub's order — Save (CR-003: a
// diskette, disabled while the document has no unsaved changes) · the heading list ·
// Bold, Italic, Strikethrough, Underline · Quote, Inline Code, Link · Bullet, Numbered and Task List ·
// Table, Image · and the Formatted / Raw switch at the right end. `role="toolbar"` with a roving
// tab stop; every button is a registry command, pressed and disabled as the registry says (UI-5).

import { label, plain } from "../strings/index.ts";
import { openMenu } from "./menu.ts";
import type { MenuItem } from "./menu.ts";
import { command, isActive, isEnabled, shortcutText } from "./registry.ts";
import type { ShellApi } from "./registry.ts";
import { ICONS, iconSvg } from "./icons.ts";

const GROUPS: string[][] = [
  ["format.bold", "format.italic", "format.strike", "format.underline"],
  ["format.quote", "format.code", "insert.link"],
  ["format.bulletList", "format.orderedList", "format.taskList"],
  ["insert.table", "insert.image"],
];

const STYLES = ["format.paragraph", "format.h1", "format.h2", "format.h3", "format.h4", "format.h5", "format.h6"];

export class Toolbar {
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private readonly heading: HTMLButtonElement;
  private readonly views: HTMLButtonElement[] = [];

  constructor(
    private readonly host: HTMLElement,
    private readonly shell: ShellApi,
    private readonly run: (id: string) => void,
    /** A toolbar button that had the keyboard focus became disabled (Save after saving): where the focus goes. */
    private readonly focusLost: () => void = () => undefined,
  ) {
    host.setAttribute("role", "toolbar");
    host.setAttribute("aria-label", plain("toolbar.name"));
    // Save at the left end, before the heading list (UI-2, CR-003).
    const save = this.button("file.save", plain(command("file.save").label), ICONS["file.save"]);
    save.onclick = () => this.run("file.save");
    host.append(save);
    this.buttons.set("file.save", save);
    const first = document.createElement("span");
    first.className = "tb-separator";
    first.setAttribute("role", "separator");
    host.append(first);
    this.heading = this.button("toolbar.heading", plain("toolbar.heading"));
    this.heading.classList.add("heading-list");
    this.heading.setAttribute("aria-haspopup", "menu");
    this.heading.onclick = () => this.headingMenu();
    host.append(this.heading);
    for (const group of GROUPS) {
      const sep = document.createElement("span");
      sep.className = "tb-separator";
      sep.setAttribute("role", "separator");
      host.append(sep);
      for (const id of group) {
        const c = command(id);
        const b = this.button(id, plain(c.label), ICONS[id]);
        b.onclick = () => this.run(id);
        host.append(b);
        this.buttons.set(id, b);
      }
    }
    const spacer = document.createElement("span");
    spacer.className = "tb-spacer";
    host.append(spacer);
    const group = document.createElement("span");
    group.className = "tb-views";
    for (const id of ["view.formatted", "view.raw"]) {
      const b = this.button(id, plain(command(id).label));
      b.textContent = plain(command(id).label);
      b.classList.add("text");
      b.onclick = () => this.run(id);
      group.append(b);
      this.views.push(b);
      this.buttons.set(id, b);
    }
    host.append(group);
    // One tab stop; the arrow keys move inside the toolbar.
    host.addEventListener("keydown", (e) => this.onKey(e));
    this.roving(this.heading);
  }

  private button(id: string, name: string, icon?: string): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.command = id;
    b.tabIndex = -1;
    const c = id.startsWith("toolbar.") ? null : command(id);
    const keys = c ? shortcutText(c) : undefined;
    b.title = keys ? `${name} (${keys})` : name;
    b.setAttribute("aria-label", name);
    if (icon) b.innerHTML = iconSvg(id) ?? "";
    // The editor keeps the focus and the selection.
    b.onmousedown = (e) => e.preventDefault();
    return b;
  }

  /** The buttons the arrow keys move between: a disabled one (Save on a clean document) cannot take the focus. */
  private all(): HTMLButtonElement[] {
    return [...this.host.querySelectorAll<HTMLButtonElement>("button")].filter((b) => !b.disabled || b === document.activeElement);
  }

  private roving(to: HTMLButtonElement): void {
    for (const b of this.host.querySelectorAll<HTMLButtonElement>("button")) b.tabIndex = b === to ? 0 : -1;
  }

  private onKey(e: KeyboardEvent): void {
    const list = this.all();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    let j = -1;
    if (e.key === "ArrowRight") j = (i + 1) % list.length;
    else if (e.key === "ArrowLeft") j = (i - 1 + list.length) % list.length;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = list.length - 1;
    else return;
    e.preventDefault();
    this.roving(list[j]);
    list[j].focus();
  }

  private headingMenu(): void {
    const items: MenuItem[] = STYLES.map((id) => {
      const c = command(id);
      return { key: c.label, id, role: "radio", checked: isActive(c, this.shell), disabled: !isEnabled(c, this.shell), shortcut: shortcutText(c), run: () => this.run(id) };
    });
    openMenu(this.heading, items, { name: plain("toolbar.heading") });
  }

  /** Pressed and disabled states (UI-5), and the heading list's current style. */
  refresh(): void {
    const focused = document.activeElement;
    for (const [id, b] of this.buttons) {
      const c = command(id);
      // Save is offered only while there is something to save (CR-003); File > Save and Ctrl+S stay.
      b.disabled = !isEnabled(c, this.shell) || (id === "file.save" && !this.shell.dirty);
      b.setAttribute("aria-pressed", String(isActive(c, this.shell)));
    }
    const current = STYLES.find((id) => isActive(command(id), this.shell));
    this.heading.textContent = current ? label(command(current).label).text : plain("toolbar.heading");
    // The accessible name contains the visible text (WCAG 2.5.3), then what the list is.
    this.heading.setAttribute("aria-label", current ? `${this.heading.textContent}, ${plain("toolbar.heading")}` : plain("toolbar.heading"));
    this.heading.disabled = this.shell.view === "pm" && !STYLES.some((id) => isEnabled(command(id), this.shell));
    // The roving tab stop is never on a disabled button (F6 and Tab look for it); a disabled button
    // loses the keyboard focus, which then goes back to the document, as after Ctrl+S (review of M11, 4).
    const all = [...this.host.querySelectorAll<HTMLButtonElement>("button")];
    const stop = all.find((b) => b.tabIndex === 0);
    if (!stop || stop.disabled) {
      const next = all.find((b) => !b.disabled);
      if (next) this.roving(next);
    }
    if (focused instanceof HTMLButtonElement && focused.disabled && this.host.contains(focused)) this.focusLost();
  }
}
