// The release build's path check (requirement UI-9, BUG-005): `scripts/check-exe.mjs` finds a folder,
// account or computer name in an executable's bytes in ASCII and UTF-16, in any case and with either
// path separator, and counts by kind only. Made-up names here; the real ones come from the
// environment when the check runs.
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain JavaScript module of the build scripts
import { needles, scan } from "../scripts/check-exe.mjs";

const LIST: [string, string][] = [
  ["user profile folder", "C:\\Users\\Example.Person"],
  ["account name", "Example.Person"],
  ["computer name", "EXAMPLE-PC-42"],
  ["Cargo home folder", "C:\\Users\\Example.Person\\.cargo"],
];

const bytes = (...parts: Buffer[]) => Buffer.concat([Buffer.from("\0MZ binary prefix\0"), ...parts, Buffer.from("\0suffix")]);

describe("the path check of the release build", () => {
  it("finds nothing in an exe without them", () => {
    expect(scan(bytes(Buffer.from("/cargo/registry/src/index.crates.io-0/serde-1.0/src/de.rs\0/rustc/abc/library/std/src/io.rs")), LIST)).toEqual({});
  });

  it("finds a Cargo cache path in a panic message, in another case and with forward slashes", () => {
    const found = scan(bytes(Buffer.from("c:/users/example.person/.CARGO/registry/src/x/lib.rs")), LIST);
    expect(found).toEqual({ "user profile folder": 1, "account name": 1, "Cargo home folder": 1 });
  });

  it("finds UTF-16 strings and doubled backslashes (a Debug-printed path)", () => {
    const found = scan(bytes(Buffer.from("example-pc-42", "utf16le"), Buffer.from("C:\\\\Users\\\\Example.Person\\\\x")), LIST);
    expect(found["computer name"]).toBe(1);
    expect(found["user profile folder"]).toBe(1);
  });

  it("reads what it looks for from the environment, leaving out empty values", () => {
    const list = needles({ USERPROFILE: "D:\\Profiles\\someone", USERNAME: "someone", COMPUTERNAME: "", CARGO_HOME: "" });
    const kinds = Object.fromEntries(list);
    expect(kinds["user profile folder"]).toBe("D:\\Profiles\\someone");
    expect(kinds["Cargo home folder"]).toBe("D:\\Profiles\\someone\\.cargo");
    expect(kinds["account name"]).toBe("someone");
    expect(kinds["repository folder"]).toMatch(/\S/);
  });
});
