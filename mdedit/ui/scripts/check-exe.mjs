// The path check of the release build (requirement UI-9, BUG-005): an executable must hold nothing of
// the computer it was built on, and not the time it was built.
// - Searches the file for the user profile folder (also its 8.3 short name), the account name, the
//   computer name, the repository's folder and Cargo's home folder, each read from this computer's
//   environment when the check runs (none of them is written anywhere), in UTF-8 and UTF-16 (both
//   byte alignments), ignoring case (Unicode case folding), with either path separator. A value too
//   short to search (under 3 characters) is reported as skipped.
// - Reads the PE header: the COFF TimeDateStamp and the debug directory's time stamps must not be a
//   real time. A reproducible link (/Brepro) writes a hash there and marks it with a REPRO debug entry.
// Prints only how many were found and of which kind, never the strings themselves, and never a time
// stamp it found; the PE stamps are printed only when they are hashes (REPRO entry). This output may
// end up in a log or a report.
//   node ui/scripts/check-exe.mjs <file.exe> [<more files>]
// Exit code 0 when nothing was found, 1 when something was, 2 when a file cannot be read.
// The release build (`npm run tauri:build`, scripts/tauri.mjs) runs it on the exe it made.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The repository's folder: the parent of `mdedit/`. */
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Values shorter than this are not searched (they would match by chance); they are reported. */
export const MIN_LENGTH = 3;

/**
 * The 8.3 short form of a folder (Windows), or null when there is none, it is the same, or it could
 * not be read. The command line goes to cmd verbatim (`/s /c "…"`): Node's own quoting of the inner
 * quotes made cmd return the long path in stray quotes. A result is used only if it holds a `~` and
 * no `"`.
 */
export function shortName(path) {
  if (process.platform !== "win32" || !path || /["%^&|<>!]/.test(path)) return null;
  try {
    const s = execFileSync("cmd", ["/d", "/s", "/c", `"for %I in ("${path}") do @echo %~sI"`], { encoding: "utf8", windowsHide: true, windowsVerbatimArguments: true }).trim();
    return s && s.includes("~") && !s.includes('"') && s.toLowerCase() !== path.toLowerCase() ? s : null;
  } catch {
    return null;
  }
}

/** What to look for, by kind: [kind, value]. Empty values are left out; short ones are kept (and reported as skipped). */
export function needles(env = process.env, { short = shortName } = {}) {
  const profile = env.USERPROFILE || homedir();
  const account = env.USERNAME || safe(() => userInfo().username);
  const computer = env.COMPUTERNAME || safe(() => hostname());
  const cargoHome = env.CARGO_HOME || join(profile, ".cargo");
  const out = [
    ["user profile folder", profile],
    ["account name", account],
    ["computer name", computer],
    ["repository folder", REPO],
    ["Cargo home folder", cargoHome],
  ];
  const profileShort = short(profile);
  if (profileShort) out.push(["user profile folder (8.3 short name)", profileShort]);
  if (env.RUSTUP_HOME) out.push(["rustup home folder", env.RUSTUP_HOME]);
  return out.filter(([, v]) => typeof v === "string" && v.length > 0);
}

function safe(f) {
  try {
    return f();
  } catch {
    return "";
  }
}

function count(hay, needle) {
  let n = 0;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) n++;
  return n;
}

/** The forms a value is searched in: lower case; as given, with `/` for `\` (and the reverse), with doubled `\`. */
function forms(value) {
  const v = value.toLowerCase();
  return [...new Set([v, v.replaceAll("\\", "/"), v.replaceAll("/", "\\"), v.replaceAll("\\", "\\\\")])];
}

/** The file's bytes as text, lower-cased with Unicode case folding: as UTF-8, and as UTF-16LE at both alignments. */
function texts(bytes) {
  return [bytes.toString("utf8"), bytes.toString("utf16le"), bytes.subarray(1).toString("utf16le")].map((t) => t.toLowerCase());
}

/**
 * Counts per kind in one file's bytes. A path counted under a longer kind is also found under the
 * shorter ones; each kind is counted on its own. `skipped`: kinds whose value is too short to search.
 */
export function scan(bytes, list = needles()) {
  const hay = texts(bytes);
  const found = {};
  for (const [kind, value] of list) {
    if (value.length < MIN_LENGTH) continue;
    let n = 0;
    for (const f of forms(value)) for (const h of hay) n += count(h, f);
    if (n) found[kind] = (found[kind] ?? 0) + n;
  }
  return found;
}

export function skipped(list = needles()) {
  return list.filter(([, v]) => v.length < MIN_LENGTH).map(([k]) => k);
}

/** IMAGE_DEBUG_TYPE_REPRO: the linker wrote hashes, not times (/Brepro). */
const DEBUG_REPRO = 16;

/** The PE header's time stamps: the COFF header's and each debug directory entry's; null for a file that is not a PE image. */
export function peTimes(b) {
  if (b.length < 0x40 || b[0] !== 0x4d || b[1] !== 0x5a) return null;
  const pe = b.readUInt32LE(0x3c);
  if (pe + 24 > b.length || b.readUInt32LE(pe) !== 0x4550) return null;
  const coff = pe + 4;
  const sections = b.readUInt16LE(coff + 2);
  const optSize = b.readUInt16LE(coff + 16);
  const opt = coff + 20;
  const dirs = opt + (b.readUInt16LE(opt) === 0x20b ? 112 : 96);
  const debugRva = b.readUInt32LE(dirs + 6 * 8);
  const debugSize = b.readUInt32LE(dirs + 6 * 8 + 4);
  let at = null;
  for (let i = 0; i < sections; i++) {
    const s = opt + optSize + 40 * i;
    const va = b.readUInt32LE(s + 12);
    const size = Math.max(b.readUInt32LE(s + 8), b.readUInt32LE(s + 16));
    if (debugRva >= va && debugRva < va + size) at = debugRva - va + b.readUInt32LE(s + 20);
  }
  const debug = [];
  for (let i = 0; at !== null && debugSize && i < Math.floor(debugSize / 28) && at + 28 * (i + 1) <= b.length; i++) {
    const e = at + 28 * i;
    debug.push({ type: b.readUInt32LE(e + 12), time: b.readUInt32LE(e + 4) });
  }
  return { coff: b.readUInt32LE(coff + 4), debug, repro: debug.some((d) => d.type === DEBUG_REPRO) };
}

/** Whether the header holds what looks like a build time: a stamp between 2000 and tomorrow, in an image not linked reproducibly. */
export function buildTimeFound(t, now = Date.now()) {
  if (!t || t.repro) return false;
  const real = (s) => s >= 946684800 && s * 1000 <= now + 86400000;
  return real(t.coff) || t.debug.some((d) => real(d.time));
}

/**
 * The line about the PE header. The stamp values are printed only when the image was linked
 * reproducibly (they are hashes then); a found time is never printed, nor any value of an image
 * without a REPRO entry.
 */
export function peReport(t, now = Date.now()) {
  if (buildTimeFound(t, now)) return { failed: true, text: "FAILED, the PE header holds what looks like the link time (COFF or debug-directory time stamp, no REPRO entry); link with /Brepro" };
  if (!t.repro) return { failed: false, text: "no build time in the PE header (no REPRO entry; the time stamps are not a time between 2000 and tomorrow)" };
  const hex = (v) => `0x${v.toString(16).padStart(8, "0")}`;
  return { failed: false, text: `no build time in the PE header (linked reproducibly; hashes: COFF ${hex(t.coff)}, debug ${t.debug.map((d) => `${d.type}:${hex(d.time)}`).join(" ")})` };
}

function main(files) {
  if (!files.length) {
    console.error("usage: node check-exe.mjs <file.exe> [<more files>]");
    return 2;
  }
  const list = needles();
  for (const k of skipped(list)) console.log(`path check: the ${k} is shorter than ${MIN_LENGTH} characters and was not searched`);
  let total = 0;
  for (const file of files) {
    let bytes;
    try {
      bytes = readFileSync(file);
    } catch (e) {
      console.error(`path check: cannot read ${basename(file)} (${e.code ?? e.message})`);
      return 2;
    }
    const found = scan(bytes, list);
    const n = Object.values(found).reduce((a, b) => a + b, 0);
    total += n;
    const detail = Object.entries(found).map(([k, c]) => `${k}: ${c}`).join(", ");
    const searched = list.length - skipped(list).length;
    console.log(n === 0 ? `path check: ${basename(file)}: nothing of this computer found (${searched} kinds searched)` : `path check: ${basename(file)}: FAILED, ${n} found (${detail})`);
    const t = peTimes(bytes);
    if (t) {
      const r = peReport(t);
      if (r.failed) total++;
      console.log(`path check: ${basename(file)}: ${r.text}`);
    }
  }
  return total === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
