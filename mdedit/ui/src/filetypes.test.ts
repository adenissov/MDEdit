// @vitest-environment happy-dom
// Settings > File types (W-1, W-2): the group's status and buttons over a fake registration.
import { describe, expect, it } from "vitest";
import type { Registration } from "./ipc-tauri";
import { fileTypesGroup } from "./shell/dialogs";
import type { FileTypes } from "./shell/dialogs";
import en from "./strings/en.json";

const tick = () => new Promise((r) => setTimeout(r, 0));

function fake(start: Registration["status"], registeredExe: string | null = null) {
  const calls: string[] = [];
  let status = start;
  const r = (): Registration => ({ status, registeredExe: status === "stale" ? registeredExe : null, exe: "C:\\x\\mdedit.exe" });
  const api: FileTypes = {
    registrationStatus: async () => r(),
    register: async (repair?: boolean) => {
      calls.push(repair ? "repair" : "register");
      status = "ok";
      return { ...r(), settingsOpened: true };
    },
    unregister: async () => {
      calls.push("unregister");
      status = "none";
      return r();
    },
    openDefaultApps: async () => {
      calls.push("defaultApps");
    },
  };
  return { api, calls };
}

function group(api: FileTypes) {
  const form = document.createElement("div");
  document.body.append(form);
  fileTypesGroup(form, api);
  const q = (id: string) => form.querySelector<HTMLButtonElement>(`button[data-reg="${id}"]`)!;
  return { form, status: () => form.querySelector(".reg-status")!.textContent, reg: q("register"), unreg: q("unregister"), apps: q("defaultApps") };
}

describe("Settings > File types (W-1, W-2)", () => {
  it("shows the status, registers, opens Default Apps, unregisters", async () => {
    const { api, calls } = fake("none");
    const g = group(api);
    await tick();
    expect(g.status()).toBe(en["settings.fileTypes.none"]);
    expect(g.unreg.disabled).toBe(true);
    expect(g.reg.textContent).toBe("Register MDEdit for .md / .txt");
    g.reg.click();
    await tick();
    await tick();
    expect(calls).toEqual(["register"]);
    expect(g.status()).toBe(en["settings.fileTypes.registered"]);
    expect(g.unreg.disabled).toBe(false);
    g.apps.click();
    await tick();
    g.unreg.click();
    await tick();
    await tick();
    expect(calls).toEqual(["register", "defaultApps", "unregister"]);
    expect(g.status()).toBe(en["settings.fileTypes.unregistered"]);
    expect(g.unreg.disabled).toBe(true);
  });

  it("names the other executable of a stale registration; Alt+access key presses a button", async () => {
    const { api, calls } = fake("stale", "D:\\Old\\mdedit.exe");
    const g = group(api);
    await tick();
    expect(g.status()).toContain("D:\\Old\\mdedit.exe");
    g.form.dispatchEvent(new KeyboardEvent("keydown", { key: "u", code: "KeyU", altKey: true, bubbles: true }));
    await tick();
    await tick();
    expect(calls).toEqual(["unregister"]);
  });

  it("an incomplete registration of this very copy does not claim another location (review F2)", async () => {
    const { api } = fake("stale", "C:\\x\\mdedit.exe");
    api.registrationStatus = async () => ({ status: "stale", reason: "incomplete", registeredExe: "C:\\x\\mdedit.exe", exe: "C:\\x\\mdedit.exe" });
    const g = group(api);
    await tick();
    expect(g.status()).toBe(en["settings.fileTypes.incomplete"]);
    expect(g.status()).not.toContain("another location");
    expect(en["bar.registration.incomplete"]).not.toContain("another location");
    // "Repaired" promises nothing about which app opens the files.
    expect(en["bar.registration.repaired"]).not.toMatch(/now open with/);
  });

  it("every text the group and the repair bar use exists", () => {
    const keys = Object.keys(en);
    for (const k of ["settings.fileTypes", "settings.fileTypes.ok", "settings.fileTypes.stale", "settings.fileTypes.registeredNoSettings", "bar.registration.stale", "bar.registration.repaired", "bar.registration.notRepaired", "button.repair", "error.registry", "webview.missing.title", "webview.missing.text"]) {
      expect(keys).toContain(k);
    }
  });
});
