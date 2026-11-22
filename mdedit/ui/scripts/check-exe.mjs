// The path check of the release build (requirement UI-9, BUG-005): an executable must hold nothing of
// the computer it was built on. Searches the file for the user profile folder, the account name, the
// computer name, the repository's folder and Cargo's home folder, each read from this computer's
// environment when the check runs (none of them is written anywhere), in ASCII / UTF-8 and UTF-16,
// ignoring case, with both kinds of path separator. Prints only how many were found and of which kind,
// never the strings themselves (this output may end up in a log or a report).
//   node ui/scripts/check-exe.mjs <file.exe> [<more files>]
// Exit code 0 when nothing was found, 1 when something was, 2 when a file cannot be read.
// The release build (`npm run tauri:build`, scripts/tauri.mjs) runs it on the exe it made.

import { readFileSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The repository's folder: the parent of `mdedit/`. */
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** What to look for, by kind: [kind, value]. Empty and very short values are left out. */
export function needles(env = process.env) {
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
  if (env.RUSTUP_HOME) out.push(["rustup home folder", env.RUSTUP_HOME]);
  return out.filter(([, v]) => typeof v === "string" && v.length >= 3);
}

function safe(f) {
  try {
    return f();
  } catch {
    return "";
  }
}

/** ASCII letters to lower case (UTF-16 code units of ASCII letters follow, their high byte is 0). */
function lowerAscii(buf) {
  const out = Buffer.from(buf);
  for (let i = 0; i < out.length; i++) if (out[i] >= 0x41 && out[i] <= 0x5a) out[i] += 0x20;
  return out;
}

function count(hay, needle) {
  let n = 0;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) n++;
  return n;
}

/** The forms a value is searched in: as given, with `/` for `\` (and the reverse), lower case; UTF-8 and UTF-16LE. */
function forms(value) {
  const v = value.toLowerCase();
  const texts = [...new Set([v, v.replaceAll("\\", "/"), v.replaceAll("/", "\\"), v.replaceAll("\\", "\\\\")])];
  return texts.flatMap((t) => [Buffer.from(t, "utf8"), Buffer.from(t, "utf16le")]);
}

/** Counts per kind in one file's bytes. A path counted under a longer kind is also found under the shorter ones; each kind is counted on its own. */
export function scan(bytes, list = needles()) {
  const hay = lowerAscii(bytes);
  const found = {};
  for (const [kind, value] of list) {
    let n = 0;
    for (const f of forms(value)) n += count(hay, f);
    if (n) found[kind] = (found[kind] ?? 0) + n;
  }
  return found;
}

function main(files) {
  if (!files.length) {
    console.error("usage: node check-exe.mjs <file.exe> [<more files>]");
    return 2;
  }
  const list = needles();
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
    console.log(n === 0 ? `path check: ${basename(file)}: nothing of this computer found (${list.length} kinds searched)` : `path check: ${basename(file)}: FAILED, ${n} found (${detail})`);
  }
  return total === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
