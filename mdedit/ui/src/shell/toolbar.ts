// The toolbar (ARCHITECTURE §11.2, UI-2): one compact row in GitHub's order — the heading list ·
// Bold, Italic, Strikethrough, Underline · Quote, Inline Code, Link · Bullet, Numbered and Task List ·
// Table, Image · and the Formatted / Raw switch at the right end. `role="toolbar"` with a roving
// tab stop; every button is a registry command, pressed and disabled as the registry says (UI-5).

import { label, plain } from "../strings/index.ts";
import { openMenu } from "./menu.ts";
import type { MenuItem } from "./menu.ts";
import { command, isActive, isEnabled, shortcutText } from "./registry.ts";
import type { ShellApi } from "./registry.ts";

/** Icons drawn on a 16-pixel grid with `currentColor` (high contrast keeps them visible). */
const ICONS: Record<string, string> = {
  "format.bold": '<path d="M4 2h4.5a3 3 0 0 1 2.1 5.15A3.25 3.25 0 0 1 9 14H4zm2 2v3h2.5a1.5 1.5 0 0 0 0-3zm0 5v3h3a1.5 1.5 0 0 0 0-3z"/>',
  "format.italic": '<path d="M6 2h6v2H9.9l-2 8H10v2H4v-2h2.1l2-8H6z"/>',
  "format.strike": '<path d="M2 7.25h12v1.5H2z"/><path d="M8 2c2 0 3.4.9 3.9 2.4l-1.8.6C9.8 4.3 9.1 3.8 8 3.8c-1.3 0-2.1.6-2.1 1.4 0 .4.2.8.6 1H4.3A2.8 2.8 0 0 1 4 5.2C4 3.3 5.7 2 8 2zm3.8 8c.1.3.2.6.2 1 0 1.9-1.7 3-4 3-2.1 0-3.6-.9-4.1-2.6l1.8-.6c.3 1 1.1 1.4 2.3 1.4 1.3 0 2.1-.5 2.1-1.2 0-.4-.2-.7-.5-1z"/>',
  "format.underline": '<path d="M4 2h2v5a2 2 0 0 0 4 0V2h2v5a4 4 0 0 1-8 0zM3 13h10v1.5H3z"/>',
  "format.quote": '<path d="M2 3h1.5v10H2zM5 4h9v1.5H5zm0 3.25h9v1.5H5zm0 3.25h6V12H5z"/>',
  "format.code": '<path d="M5.3 4.3 1.6 8l3.7 3.7 1-1.1L3.8 8l2.5-2.6zm5.4 0-1 1.1L12.2 8l-2.5 2.6 1 1.1L14.4 8z"/>',
  "insert.link": '<path d="M7.8 5.2 9.2 3.8a3 3 0 0 1 4.2 4.2l-2 2a3 3 0 0 1-4.2 0l1-1a1.5 1.5 0 0 0 2.1 0l2-2a1.5 1.5 0 0 0-2.1-2.1L8.8 6.2zM8.2 10.8l-1.4 1.4a3 3 0 0 1-4.2-4.2l2-2a3 3 0 0 1 4.2 0l-1 1a1.5 1.5 0 0 0-2.1 0l-2 2a1.5 1.5 0 0 0 2.1 2.1l1.4-1.3z"/>',
  "format.bulletList": '<circle cx="2.5" cy="4" r="1.25"/><circle cx="2.5" cy="8" r="1.25"/><circle cx="2.5" cy="12" r="1.25"/><path d="M5.5 3.25H14v1.5H5.5zm0 4H14v1.5H5.5zm0 4H14v1.5H5.5z"/>',
  "format.orderedList": '<path d="M2 2.5h1.5V6H2.5V3.5H2zM1.8 8.2c.3-.5.8-.7 1.3-.7.8 0 1.3.5 1.3 1.1 0 .5-.3.8-.7 1.1l-.6.4h1.3V11H1.7v-.8l1.3-1c.3-.2.4-.4.4-.6s-.1-.3-.3-.3-.4.1-.5.4zM5.5 3.25H14v1.5H5.5zm0 4H14v1.5H5.5zm0 4H14v1.5H5.5z"/>',
  "format.taskList": '<path d="M1.5 2.5h3.5V6H1.5zm1 1v1.5H4V3.5zM1.5 9.5h3.5V13H1.5zm1 1V12H4v-1.5zM6.5 3.5H14V5H6.5zm0 7H14V12H6.5z"/>',
  "insert.table": '<path d="M1.5 2h13v12h-13zm1.5 1.5v2.5h4.25V3.5zm5.75 0v2.5H13V3.5zM3 7.5v2.5h4.25V7.5zm5.75 0v2.5H13V7.5zM3 11.5v1h4.25v-1zm5.75 0v1H13v-1z"/>',
  "insert.image": '<path d="M1.5 2.5h13v11h-13zM3 4v6.4l2.8-2.8 2.5 2.5 1.7-1.7 3 3V4zm7.5 1a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5z"/>',
};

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
  ) {
    host.setAttribute("role", "toolbar");
    host.setAttribute("aria-label", plain("toolbar.name"));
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
    if (icon) b.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor">${icon}</svg>`;
    // The editor keeps the focus and the selection.
    b.onmousedown = (e) => e.preventDefault();
    return b;
  }

  private all(): HTMLButtonElement[] {
    return [...this.host.querySelectorAll<HTMLButtonElement>("button")];
  }

  private roving(to: HTMLButtonElement): void {
    for (const b of this.all()) b.tabIndex = b === to ? 0 : -1;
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
    for (const [id, b] of this.buttons) {
      const c = command(id);
      b.disabled = !isEnabled(c, this.shell);
      b.setAttribute("aria-pressed", String(isActive(c, this.shell)));
    }
    const current = STYLES.find((id) => isActive(command(id), this.shell));
    this.heading.textContent = current ? label(command(current).label).text : plain("toolbar.heading");
    // The accessible name contains the visible text (WCAG 2.5.3), then what the list is.
    this.heading.setAttribute("aria-label", current ? `${this.heading.textContent}, ${plain("toolbar.heading")}` : plain("toolbar.heading"));
    this.heading.disabled = this.shell.view === "pm" && !STYLES.some((id) => isEnabled(command(id), this.shell));
  }
}
