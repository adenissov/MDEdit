// @vitest-environment happy-dom
// The toolbar's Save button and the menus' icons (requirement UI-2 v0.6, CR-003).
import { describe, expect, it } from "vitest";
import { ICONS, iconSvg } from "./shell/icons";
import { closeMenus, openMenu } from "./shell/menu";
import { menuCommands } from "./shell/menus";
import { COMMANDS } from "./shell/registry";
import type { ShellApi } from "./shell/registry";
import { Toolbar } from "./shell/toolbar";

function shell(dirty: boolean): ShellApi {
  return { view: "pm", dirty, hasFile: true, target: {}, settings: {} } as unknown as ShellApi;
}

function toolbar(s: { dirty: boolean }, ran: string[] = []): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  const tb = new Toolbar(host, new Proxy({} as ShellApi, { get: (_t, k) => (shell(s.dirty) as unknown as Record<string | symbol, unknown>)[k] }), (id) => ran.push(id));
  tb.refresh();
  return host;
}

describe("toolbar (UI-2, CR-003)", () => {
  it("starts with Save, a diskette, before the heading list; tooltip Save (Ctrl+S)", () => {
    const host = toolbar({ dirty: false });
    const items = [...host.children].map((e) => (e as HTMLElement).dataset.command ?? e.className);
    expect(items.slice(0, 3)).toEqual(["file.save", "tb-separator", "toolbar.heading"]);
    const save = host.querySelector<HTMLButtonElement>('[data-command="file.save"]')!;
    expect(save.title).toBe("Save (Ctrl+S)");
    expect(save.getAttribute("aria-label")).toBe("Save");
    expect(save.querySelector("svg")?.getAttribute("fill")).toBe("currentColor");
    expect(ICONS["file.save"]).toContain(save.querySelector("path")!.getAttribute("d")!);
    // GitHub's order follows, as before.
    expect([...host.querySelectorAll<HTMLElement>("button[data-command]")].map((b) => b.dataset.command).filter((x) => x !== "toolbar.heading")).toEqual(["file.save", "format.bold", "format.italic", "format.strike", "format.underline", "format.quote", "format.code", "insert.link", "format.bulletList", "format.orderedList", "format.taskList", "insert.table", "insert.image", "view.formatted", "view.raw"]);
  });

  it("disables Save while the document has no unsaved changes", () => {
    const s = { dirty: false };
    const ran: string[] = [];
    const host = toolbar(s, ran);
    const save = host.querySelector<HTMLButtonElement>('[data-command="file.save"]')!;
    expect(save.disabled).toBe(true);
    s.dirty = true;
    // a new refresh follows the dirty flag
    const tb2 = toolbar(s, ran);
    const save2 = tb2.querySelector<HTMLButtonElement>('[data-command="file.save"]')!;
    expect(save2.disabled).toBe(false);
    save2.click();
    expect(ran).toEqual(["file.save"]);
  });
});

describe("menu icons (UI-2, CR-003)", () => {
  it("every toolbar icon belongs to a menu command; File > Save has the diskette", () => {
    const inMenus = new Set(menuCommands());
    for (const id of Object.keys(ICONS)) {
      expect(COMMANDS.has(id), id).toBe(true);
      expect(inMenus.has(id), id).toBe(true);
    }
    expect(iconSvg("file.save")).toContain(ICONS["file.save"]);
    expect(iconSvg("file.open")).toBeNull();
  });

  it("an item with an icon shows it, one without keeps the same column, so labels line up", () => {
    const anchor = document.createElement("button");
    document.body.append(anchor);
    openMenu(anchor, [
      { key: "menu.file.save", id: "file.save", icon: iconSvg("file.save")!, run: () => {} },
      { key: "menu.file.saveAs", id: "file.saveAs", run: () => {} },
    ]);
    const rows = [...document.querySelectorAll<HTMLElement>(".menu [role=menuitem]")];
    expect(rows.map((r) => [...r.children].map((c) => c.className))).toEqual([
      ["check", "icon", "text"],
      ["check", "icon", "text"],
    ]);
    expect(rows[0].querySelector(".icon svg")).not.toBeNull();
    expect(rows[1].querySelector(".icon")!.innerHTML).toBe("");
    closeMenus();
  });
});

describe("toolbar keyboard focus on Save (review of M11, 4)", () => {
  it("when Save becomes disabled while it has the focus and the tab stop, the stop moves to an enabled button and the focus goes back", () => {
    const s = { dirty: true };
    const host = document.createElement("div");
    document.body.append(host);
    let lost = 0;
    const tb = new Toolbar(host, new Proxy({} as ShellApi, { get: (_t, k) => (shell(s.dirty) as unknown as Record<string | symbol, unknown>)[k] }), () => undefined, () => lost++);
    tb.refresh();
    const save = host.querySelector<HTMLButtonElement>('[data-command="file.save"]')!;
    // The keyboard user is on Save (Home in the toolbar), and presses it.
    save.focus();
    save.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(document.activeElement, "save focused").toBe(save);
    expect(save.tabIndex).toBe(0);
    s.dirty = false;
    tb.refresh();
    expect(save.disabled).toBe(true);
    expect(save.tabIndex).toBe(-1);
    const stops = [...host.querySelectorAll<HTMLButtonElement>("button[tabindex='0']")];
    expect(stops.length).toBe(1);
    expect(stops[0].disabled).toBe(false);
    expect(lost).toBe(1);
  });
});
