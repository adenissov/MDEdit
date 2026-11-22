// The shell's own dialogs (ARCHITECTURE §11.4): Settings, Insert / Edit Link, Keyboard Shortcuts,
// About. Modal HTML dialogs through `ask` (focus kept inside, Esc cancels, access keys).

import { isAccessKey, keyText } from "./keys.ts";
import { errorText, label, plain, t } from "../strings/index.ts";
import type { Registration } from "../ipc-tauri.ts";
import { ask, withAccessKey } from "./dialog.ts";
import { renderLabel } from "./menu.ts";
import { MENUS, menuCommands } from "./menus.ts";
import { COMMANDS, changedSettings, command } from "./registry.ts";
import type { SettingsPatch } from "./registry.ts";
import type { UiSettings } from "./registry.ts";

let fieldSeq = 0;

/** A labelled field: the label's access key moves the focus to it (Alt+letter in the dialog). */
export function field(form: HTMLElement, key: string, control: HTMLElement): HTMLElement {
  const row = document.createElement("label");
  row.className = "field";
  const id = `fld-${++fieldSeq}`;
  control.id = id;
  row.htmlFor = id;
  const text = document.createElement("span");
  renderLabel(text, label(key));
  row.append(text, control);
  form.append(row);
  return row;
}

export function check(form: HTMLElement, key: string, on: boolean): HTMLInputElement {
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = on;
  const row = field(form, key, box);
  row.classList.add("check");
  row.prepend(box);
  return box;
}

/** Access keys of fields (Alt+letter focuses the field), as the buttons have. */
export function fieldKeys(form: HTMLElement): void {
  form.addEventListener("keydown", (e) => {
    if (!e.altKey || e.ctrlKey) return;
    for (const row of form.querySelectorAll<HTMLLabelElement>("label.field")) {
      const u = row.querySelector("span u");
      if (isAccessKey(e, u?.textContent)) {
        e.preventDefault();
        e.stopPropagation();
        const c = row.control as HTMLInputElement | null;
        if (c?.type === "checkbox") c.click();
        else c?.focus();
        return;
      }
    }
  });
}

/** What the Settings dialog's File types group needs (W-1): the registration commands. */
export type FileTypes = {
  registrationStatus(): Promise<Registration>;
  register(repair?: boolean): Promise<Registration>;
  unregister(): Promise<Registration>;
  openDefaultApps(): Promise<void>;
};

/**
 * Settings > File types (W-1, W-2): the registration's status, "Register MDEdit for .md / .txt"
 * (which then opens Windows' Default Apps page), "Unregister" and "Default Apps…". The buttons act
 * at once (they change Windows, not MDEdit's settings), so OK and Cancel do not undo them.
 */
export function fileTypesGroup(form: HTMLElement, api: FileTypes): void {
  const group = document.createElement("fieldset");
  group.className = "file-types";
  const legend = document.createElement("legend");
  legend.textContent = plain("settings.fileTypes");
  const status = document.createElement("p");
  status.className = "reg-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const row = document.createElement("div");
  row.className = "reg-buttons";
  const button = (id: string, key: string) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.reg = id;
    b.dataset.key = withAccessKey(b, key) ?? "";
    row.append(b);
    return b;
  };
  const reg = button("register", "button.register");
  const unreg = button("unregister", "button.unregister");
  const apps = button("defaultApps", "button.defaultApps");
  group.append(legend, status, row);
  form.append(group);
  const show = (r: Registration, note?: string) => {
    status.textContent = note ?? t(r.status === "stale" && r.reason === "incomplete" ? "settings.fileTypes.incomplete" : `settings.fileTypes.${r.status}`, { path: r.registeredExe ?? "" });
    status.dataset.status = r.status;
    unreg.disabled = r.status === "none";
  };
  const run = async (f: () => Promise<void>) => {
    for (const b of [reg, unreg, apps]) b.disabled = true;
    try {
      await f();
    } catch (e) {
      status.textContent = errorText(e);
      status.dataset.status = "error";
    } finally {
      reg.disabled = apps.disabled = false;
      unreg.disabled = status.dataset.status === "none";
    }
  };
  reg.onclick = () => void run(async () => {
    const r = await api.register();
    show(r, r.status === "ok" ? plain(r.settingsOpened ? "settings.fileTypes.registered" : "settings.fileTypes.registeredNoSettings") : undefined);
  });
  unreg.onclick = () => void run(async () => {
    const r = await api.unregister();
    show(r, r.status === "none" ? plain("settings.fileTypes.unregistered") : undefined);
  });
  apps.onclick = () => void run(() => api.openDefaultApps());
  // Alt + the access key presses a button (as the fields' labels do).
  form.addEventListener("keydown", (e) => {
    if (!e.altKey || e.ctrlKey) return;
    const hit = [reg, unreg, apps].find((b) => !b.disabled && isAccessKey(e, b.dataset.key));
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    hit.click();
  });
  status.textContent = plain("settings.fileTypes.checking");
  unreg.disabled = true;
  void run(async () => show(await api.registrationStatus()));
}

/** File > Settings (§11.5): theme, zoom, toolbar, status bar, the raw view's line numbers and word wrap, typing conversion (§5.3), remote images (IMG-6), the images folder (IMG-2), and the file types (W-1). */
export async function settingsDialog(current: UiSettings, fileTypes?: FileTypes): Promise<SettingsPatch | null> {
  // The values the dialog starts from, as they are now (the settings may change while it is open).
  current = structuredClone(current);
  const form = document.createElement("div");
  form.className = "form";
  const theme = document.createElement("select");
  for (const v of ["system", "light", "dark"] as const) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = plain(`cmd.theme.${v}`);
    theme.append(o);
  }
  theme.value = current.theme;
  field(form, "settings.theme", theme);
  const zoom = document.createElement("select");
  for (const z of ZOOM_STEPS) {
    const o = document.createElement("option");
    o.value = String(z);
    o.textContent = t("zoom.percent", { percent: Math.round(z * 100) });
    zoom.append(o);
  }
  // A zoom between the steps (set by hand in the file) stays what it is (review F7).
  if (!ZOOM_STEPS.includes(current.zoom)) {
    const o = document.createElement("option");
    o.value = String(current.zoom);
    o.textContent = t("zoom.percent", { percent: Math.round(current.zoom * 100) });
    zoom.prepend(o);
  }
  zoom.value = String(current.zoom);
  field(form, "settings.zoom", zoom);
  const toolbar = check(form, "settings.toolbar", current.showToolbar);
  const status = check(form, "settings.statusBar", current.showStatusBar);
  const numbers = check(form, "settings.lineNumbers", current.raw.lineNumbers);
  const wrap = check(form, "settings.wordWrap", current.raw.wordWrap);
  const typing = check(form, "settings.convertTyping", current.convertTyping);
  const remote = check(form, "settings.alwaysLoadRemote", current.alwaysLoadRemote);
  const folder = document.createElement("input");
  folder.type = "text";
  folder.spellcheck = false;
  folder.value = current.imagesFolder;
  field(form, "settings.imagesFolder", folder);
  fieldKeys(form);
  if (fileTypes) fileTypesGroup(form, fileTypes);
  const a = await ask({
    title: plain("settings.title"),
    text: "",
    body: form,
    focus: theme,
    buttons: [{ id: "ok", key: "button.ok", primary: true }, { id: "cancel", key: "button.cancel" }],
    cancel: "cancel",
    // The images folder is a folder inside the document's folder (IMG-2).
    check: () => {
      const ok = validImagesFolder(folder.value) !== null;
      folder.setCustomValidity(ok ? "" : plain("settings.imagesFolderBad"));
      folder.reportValidity();
      if (!ok) folder.focus();
      return ok;
    },
  });
  if (a !== "ok") return null;
  return changedSettings(current, {
    convertTyping: typing.checked,
    alwaysLoadRemote: remote.checked,
    imagesFolder: validImagesFolder(folder.value)!,
    theme: theme.value as UiSettings["theme"],
    zoom: Number(zoom.value),
    showToolbar: toolbar.checked,
    showStatusBar: status.checked,
    raw: { lineNumbers: numbers.checked, wordWrap: wrap.checked },
  });
}

/** The images folder as Rust checks it (`images::valid_images_folder`): relative, inside the document's folder. */
export function validImagesFolder(v: string): string | null {
  const s = v.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!s || s.length > 120) return null;
  // eslint-disable-next-line no-control-regex
  const bad = (p: string) => !p || p === "." || p === ".." || /[. ]$/.test(p) || /[<>:"|?*\x00-\x1f]/.test(p);
  return s.split("/").some(bad) ? null : s;
}

/** File > Page Setup (EX-2, EX-4): paper size, orientation, margins in millimetres, and the title
 *  (header) and page number (footer) on every page. Used by PDF, print and DOCX. */
export async function pageSetupDialog(current: UiSettings["pageSetup"]): Promise<UiSettings["pageSetup"] | null> {
  const form = document.createElement("div");
  form.className = "form page-setup";
  const size = document.createElement("select");
  for (const v of ["a4", "letter"] as const) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = plain(`pageSetup.size.${v}`);
    size.append(o);
  }
  size.value = current.size;
  field(form, "pageSetup.size", size);
  const orientation = document.createElement("select");
  for (const v of ["portrait", "landscape"] as const) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = plain(`pageSetup.${v}`);
    orientation.append(o);
  }
  orientation.value = current.landscape ? "landscape" : "portrait";
  field(form, "pageSetup.orientation", orientation);
  const margins = (["top", "right", "bottom", "left"] as const).map((side, i) => {
    const input = document.createElement("input");
    input.type = "number";
    input.min = "0";
    input.max = "60";
    input.step = "1";
    input.value = String(current.margins[i]);
    input.dataset.side = side;
    field(form, `pageSetup.margin.${side}`, input);
    return input;
  });
  const header = check(form, "pageSetup.header", current.header);
  const footer = check(form, "pageSetup.footer", current.footer);
  fieldKeys(form);
  const value = (i: HTMLInputElement) => Number(i.value);
  const a = await ask({
    title: plain("pageSetup.title"),
    text: "",
    body: form,
    focus: size,
    buttons: [{ id: "ok", key: "button.ok", primary: true }, { id: "cancel", key: "button.cancel" }],
    cancel: "cancel",
    check: (choice) => {
      if (choice !== "ok") return true;
      for (const m of margins) {
        const ok = m.value.trim() !== "" && Number.isFinite(value(m)) && value(m) >= 0 && value(m) <= 60;
        m.setCustomValidity(ok ? "" : plain("pageSetup.marginBad"));
        if (!ok) {
          m.reportValidity();
          m.focus();
          return false;
        }
      }
      return true;
    },
  });
  if (a !== "ok") return null;
  return {
    size: size.value as "a4" | "letter",
    landscape: orientation.value === "landscape",
    margins: margins.map(value) as [number, number, number, number],
    header: header.checked,
    footer: footer.checked,
  };
}

export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

/** Insert > Link (Ctrl+K) and the link's Edit…: the text and the address. */
export async function linkDialog(text: string, href: string, editing: boolean): Promise<{ text: string; href: string } | null> {
  const form = document.createElement("div");
  form.className = "form";
  const textIn = document.createElement("input");
  textIn.type = "text";
  textIn.value = text;
  field(form, "link.text", textIn);
  const hrefIn = document.createElement("input");
  hrefIn.type = "text";
  hrefIn.value = href;
  hrefIn.spellcheck = false;
  field(form, "link.href", hrefIn);
  fieldKeys(form);
  const a = await ask({
    title: plain(editing ? "link.editTitle" : "link.title"),
    text: "",
    body: form,
    focus: text ? hrefIn : textIn,
    buttons: [{ id: "ok", key: "button.ok", primary: true }, { id: "cancel", key: "button.cancel" }],
    cancel: "cancel",
    check: () => hrefIn.value.trim() !== "" && (textIn.value !== "" || hrefIn.value.trim() !== ""),
  });
  if (a !== "ok") return null;
  const h = hrefIn.value.trim();
  return { text: textIn.value || h, href: h };
}

/** Help > Keyboard Shortcuts (UI-7): every command with a shortcut, by menu. */
export async function shortcutsDialog(): Promise<void> {
  const body = document.createElement("div");
  body.className = "shortcuts";
  body.tabIndex = 0;
  for (const m of MENUS) {
    const shown = menuCommands(m.items)
      .map((id) => command(id))
      .filter((c) => c.keys && c.id !== "view.formatted" && c.id !== "view.raw");
    if (m.id === "view") shown.unshift(command("view.toggle"));
    if (shown.length === 0) continue;
    const h = document.createElement("h3");
    h.textContent = label(m.label).text;
    const table = document.createElement("table");
    for (const c of shown) {
      const tr = document.createElement("tr");
      const name = document.createElement("td");
      name.textContent = plain(c.label);
      const keys = document.createElement("td");
      keys.textContent = (c.keys ?? []).map(keyText).join(", ");
      tr.append(name, keys);
      table.append(tr);
    }
    body.append(h, table);
  }
  const alt = document.createElement("p");
  alt.className = "muted";
  alt.textContent = plain("shortcuts.menus");
  body.append(alt);
  await ask({ title: plain("shortcuts.title"), text: "", body, buttons: [{ id: "ok", key: "button.close", primary: true }], cancel: "ok" });
}

/** The text of Help > About (UI-9): the version with the commit the build was made from, "0.1.0-rc.3 (1a2b3c4)". */
export function aboutText(version: string, commit: string, webview: string): string {
  return t("about.text", { version, commit: commit || "unknown", webview });
}

/** Help > About. */
export async function aboutDialog(version: string, commit: string, webview: string): Promise<void> {
  await ask({
    title: plain("about.title"),
    text: aboutText(version, commit, webview),
    buttons: [{ id: "ok", key: "button.ok", primary: true }],
    cancel: "ok",
  });
}

/** For tests: every command id. */
export const allCommandIds = () => [...COMMANDS.keys()];
