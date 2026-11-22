// The release build's path check (requirement UI-9, BUG-005): `scripts/check-exe.mjs` finds a folder,
// account or computer name in an executable's bytes in ASCII and UTF-16, in any case and with either
// path separator, and counts by kind only. Made-up names here; the real ones come from the
// environment when the check runs.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain JavaScript module of the build scripts
import { buildTimeFound, needles, peReport, peTimes, scan, shortName, skipped } from "../scripts/check-exe.mjs";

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

describe("the path check, after the review of M11", () => {
  it("folds case beyond ASCII (an account name with Ä in UTF-8 and UTF-16, at either alignment)", () => {
    const list: [string, string][] = [["account name", "Änne.Ölz"]];
    expect(scan(bytes(Buffer.from("c:/users/änne.ölz/x", "utf8")), list)).toEqual({ "account name": 1 });
    expect(scan(bytes(Buffer.from("ÄNNE.ÖLZ", "utf16le")), list)).toEqual({ "account name": 1 });
    expect(scan(bytes(Buffer.from([0]), Buffer.from("änne.ölz", "utf16le")), list)).toEqual({ "account name": 1 });
  });

  it("reports a value too short to search instead of leaving it out silently; searches the profile's 8.3 short name", () => {
    const list = needles({ USERPROFILE: "C:\\Users\\Long Example Name", USERNAME: "ab", COMPUTERNAME: "PC-1" }, { short: () => "C:\\Users\\LONGEX~1" });
    expect(skipped(list)).toEqual(["account name"]);
    const kinds = Object.fromEntries(list);
    expect(kinds["user profile folder (8.3 short name)"]).toBe("C:\\Users\\LONGEX~1");
    expect(scan(bytes(Buffer.from("C:/USERS/longex~1/.cargo/registry")), list)["user profile folder (8.3 short name)"]).toBe(1);
  });

  it("finds the link time in the PE header unless the image was linked reproducibly (/Brepro)", () => {
    // A minimal PE32+ header: COFF time stamp, one section holding the debug directory.
    const pe = (coff: number, debug: [number, number][]) => {
      const b = Buffer.alloc(0x400);
      b.write("MZ", 0, "latin1");
      b.writeUInt32LE(0x80, 0x3c);
      b.writeUInt32LE(0x4550, 0x80);
      const c = 0x84;
      b.writeUInt16LE(1, c + 2);
      b.writeUInt32LE(coff, c + 4);
      b.writeUInt16LE(240, c + 16);
      const opt = c + 20;
      b.writeUInt16LE(0x20b, opt);
      b.writeUInt32LE(0x1000, opt + 112 + 6 * 8);
      b.writeUInt32LE(28 * debug.length, opt + 112 + 6 * 8 + 4);
      const s = opt + 240;
      b.writeUInt32LE(0x200, s + 8);
      b.writeUInt32LE(0x1000, s + 12);
      b.writeUInt32LE(0x200, s + 16);
      b.writeUInt32LE(0x200, s + 20);
      debug.forEach(([type, time], i) => {
        b.writeUInt32LE(time, 0x200 + 28 * i + 4);
        b.writeUInt32LE(type, 0x200 + 28 * i + 12);
      });
      return b;
    };
    const now = Date.UTC(2026, 10, 22);
    const linked = peTimes(pe(Date.UTC(2026, 10, 22) / 1000 - 3600, [[2, Date.UTC(2026, 10, 22) / 1000 - 3600]]));
    expect(linked.debug).toEqual([{ type: 2, time: Date.UTC(2026, 10, 22) / 1000 - 3600 }]);
    expect(buildTimeFound(linked, now)).toBe(true);
    expect(buildTimeFound(peTimes(pe(0xa1b2c3d4, [[2, 0xa1b2c3d4], [16, 0]])), now)).toBe(false);
    expect(buildTimeFound(peTimes(pe(0, [[2, 0]])), now)).toBe(false);
    expect(peTimes(Buffer.from("not an image"))).toBeNull();
  });
});

describe("the 8.3 short name, for real (re-review of M11, A)", () => {
  it.runIf(process.platform === "win32")("gives the short form of a folder with a long name, or nothing; never the long path in quotes", () => {
    const dir = mkdtempSync(join(tmpdir(), "mdedit-check Long Folder Name "));
    try {
      const got = shortName(dir);
      // Whether the volume makes 8.3 names: `dir /x` lists them.
      const listing = execFileSync("cmd", ["/d", "/c", "dir", "/x", "/ad", dirname(dir)], { encoding: "utf8" });
      const made = listing.split(/\r?\n/).some((l) => l.includes(basename(dir)) && /\S+~\d/.test(l));
      if (made) {
        expect(got).toMatch(/~/);
        expect(got).not.toMatch(/"/);
        expect(got!.toLowerCase()).not.toBe(dir.toLowerCase());
      } else {
        // 8.3 names are off on this volume: no short-name needle (noted, nothing to check).
        expect(got).toBeNull();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("what the path check prints about the PE header (re-review of M11, B)", () => {
  const t = (coff: number, repro: boolean) => ({ coff, debug: [{ type: 2, time: coff }, ...(repro ? [{ type: 16, time: 0 }] : [])], repro });
  it("never prints a time stamp it found (a failure names no value)", () => {
    const stamp = Math.floor(Date.UTC(2026, 0, 2) / 1000);
    const r = peReport(t(stamp, false), Date.UTC(2026, 0, 3));
    expect(r.failed).toBe(true);
    expect(r.text).not.toContain(stamp.toString(16));
    expect(r.text).not.toContain(String(stamp));
    expect(r.text).not.toMatch(/0x[0-9a-f]{8}/i);
  });
  it("prints the values when they are hashes (a REPRO entry)", () => {
    const r = peReport(t(0xa1b2c3d4, true), Date.UTC(2026, 0, 3));
    expect(r.failed).toBe(false);
    expect(r.text).toContain("0xa1b2c3d4");
  });
});
