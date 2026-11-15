import { describe, expect, it } from "vitest";
import en from "./strings/en.json";
import { errorText, label, t } from "./strings/index";

describe("strings (TC-7)", () => {
  it("fill placeholders and split access keys", () => {
    expect(t("prompt.save.text", { name: "a.md" })).toBe("Do you want to save changes to a.md?");
    expect(label("button.dontSave")).toEqual({ text: "Don't Save", key: "n" });
    expect(errorText({ code: "in-use", params: { path: "C:\\a.md", detail: "x" } })).toContain("another program is using it");
  });

  it("have a message for every error code the Rust side reports", () => {
    const codes = ["internal", "bad-request", "open-failed", "read-only", "access-denied", "in-use", "disk-full", "folder-missing", "write-failed", "no-file", "dialog-failed", "unknown-encoding", "registry", "open-external"];
    for (const c of codes) expect(Object.keys(en)).toContain(`error.${c}`);
  });
});
