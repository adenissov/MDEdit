import { describe, expect, it } from "vitest";
import { appTitle } from "./commands";

describe("appTitle", () => {
  it("names an untitled document", () => {
    expect(appTitle(null)).toBe("Untitled - MDEdit");
  });
  it("marks a dirty document", () => {
    expect(appTitle("notes.md", true)).toBe("*notes.md - MDEdit");
  });
});
