// Writes THIRD-PARTY-NOTICES.txt: the licences of the open-source code inside mdedit.exe.
//
//   node scripts/notices.mjs [output]     (in mdedit/ui; default ../THIRD-PARTY-NOTICES.txt)
//
// - Rust: the crates linked into the `mdedit` package for x86_64-pc-windows-msvc, following normal
//   dependencies only. Build scripts, proc macros and dev dependencies run at build time and are not
//   in the exe, so they are left out.
// - UI: the production dependencies in package-lock.json (dev dependencies are build tools); Vite
//   bundles at most these into ui/dist, which the exe embeds.
// - The licence texts come from each package's own LICENSE / COPYING / NOTICE files. Identical texts
//   are printed once, with the packages that use them. A package that ships no licence file is listed
//   with its SPDX expression; the standard text of that licence is in the last section.
// - Nothing about the build computer goes into the file: no paths, no dates.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ui = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = resolve(ui, "..");
const out = resolve(process.argv[2] ?? join(root, "THIRD-PARTY-NOTICES.txt"));

const LICENSE_FILE = /^(licen[cs]e|copying|notice|unlicense)([-._].*)?$/i;

function licenseFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => LICENSE_FILE.test(f) && statSync(join(dir, f)).isFile())
    .sort()
    .map((f) => ({ file: f, text: readFileSync(join(dir, f), "utf8").replace(/\r\n/g, "\n").trim() }));
}

// ---- Rust ----
const meta = JSON.parse(
  execFileSync("cargo", ["metadata", "--format-version", "1", "--locked", "--offline", "--filter-platform", "x86_64-pc-windows-msvc"], {
    cwd: root,
    maxBuffer: 1 << 28,
  }).toString(),
);
const pkgs = new Map(meta.packages.map((p) => [p.id, p]));
const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
const app = meta.packages.find((p) => p.name === "mdedit" && meta.workspace_members.includes(p.id));
if (!app) throw new Error("the mdedit package is not in the workspace");
const isProcMacro = (p) => p.targets.some((t) => t.kind.includes("proc-macro"));
const seen = new Set([app.id]);
const queue = [app.id];
while (queue.length) {
  const n = nodes.get(queue.shift());
  for (const d of n.deps) {
    if (!d.dep_kinds.some((k) => k.kind === null)) continue; // build or dev only
    const p = pkgs.get(d.pkg);
    if (isProcMacro(p) || seen.has(d.pkg)) continue;
    seen.add(d.pkg);
    queue.push(d.pkg);
  }
}
const crates = [...seen]
  .map((id) => pkgs.get(id))
  .filter((p) => !meta.workspace_members.includes(p.id))
  .map((p) => ({
    kind: "crate",
    name: p.name,
    version: p.version,
    license: p.license ?? (p.license_file ? "see its licence file" : "not stated"),
    url: p.repository ?? p.homepage ?? `https://crates.io/crates/${p.name}`,
    files: licenseFiles(dirname(p.manifest_path)),
  }));

// ---- UI ----
const lock = JSON.parse(readFileSync(join(ui, "package-lock.json"), "utf8"));
const npm = Object.entries(lock.packages)
  .filter(([path, p]) => path && !p.dev && existsSync(join(ui, path)))
  .map(([path, p]) => {
    const pj = JSON.parse(readFileSync(join(ui, path, "package.json"), "utf8"));
    const repo = typeof pj.repository === "string" ? pj.repository : pj.repository?.url;
    return {
      kind: "npm",
      name: pj.name,
      version: pj.version,
      license: (typeof pj.license === "string" ? pj.license : pj.license?.type) ?? p.license ?? "not stated",
      url: (repo ?? pj.homepage ?? `https://www.npmjs.com/package/${pj.name}`).replace(/^git\+/, "").replace(/\.git$/, ""),
      files: licenseFiles(join(ui, path)),
    };
  });

// ---- Output ----
const byName = (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true });
const all = [...crates.sort(byName), ...dedupe(npm).sort(byName)];

function dedupe(list) {
  const m = new Map();
  for (const p of list) m.set(`${p.name}@${p.version}`, p);
  return [...m.values()];
}

const texts = new Map(); // hash -> { text, users[] }
for (const p of all) {
  for (const f of p.files) {
    const h = createHash("sha256").update(f.text).digest("hex");
    if (!texts.has(h)) texts.set(h, { text: f.text, users: [] });
    texts.get(h).users.push(`${p.name} ${p.version} (${f.file})`);
  }
}
const without = all.filter((p) => p.files.length === 0);
const spdx = new Set(without.flatMap((p) => p.license.split(/\s+(?:OR|AND|WITH)\s+|[()/]/).map((s) => s.trim()).filter(Boolean)));

// Standard texts for licences that a package names but does not ship, taken from a package that does.
const standard = { MIT: /^LICEN[CS]E-MIT/i, "Apache-2.0": /^LICEN[CS]E-APACHE/i };
const standardText = {};
for (const [id, re] of Object.entries(standard)) {
  const hit = all.flatMap((p) => p.files).find((f) => re.test(f.file) && (id !== "Apache-2.0" || f.text.includes("TERMS AND CONDITIONS")));
  if (hit) standardText[id] = hit.text;
}

const line = "=".repeat(78);
const parts = [];
parts.push(`THIRD-PARTY NOTICES FOR MDEDIT

mdedit.exe contains open-source software from the projects listed below. Each is used under its own
licence, given here. MDEdit itself is under the MIT licence (LICENSE in the repository).

Generated by mdedit/ui/scripts/notices.mjs from Cargo.lock and ui/package-lock.json.
Rust crates in the exe: ${crates.length}. UI packages bundled: ${dedupe(npm).length}.

The Microsoft Edge WebView2 runtime is part of Windows and is not included in mdedit.exe.

Source code. Every package is included unmodified. The packages under a licence that asks for the
source code to be available (MPL-2.0, EPL-2.0) are:
${all
  .filter((p) => /MPL-2\.0|EPL-2\.0/.test(p.license) && !/MPL-2\.0 OR Apache-2\.0/.test(p.license))
  .map((p) => `  ${p.name} ${p.version} (${p.license}${/EPL-2\.0 OR GPL/.test(p.license) ? "; used under EPL-2.0" : ""}): ${p.url}`)
  .join("\n")}
Their source code is available at those addresses, and from crates.io and npmjs.com under the same
name and version.
`);
parts.push(`${line}\nPART 1. PACKAGES\n${line}\n\nName, version, licence (SPDX), source.\n`);
parts.push("Rust crates:\n");
for (const p of all.filter((p) => p.kind === "crate")) parts.push(`  ${p.name} ${p.version}  ${p.license}  ${p.url}`);
parts.push("\nUI packages (npm):\n");
for (const p of all.filter((p) => p.kind === "npm")) parts.push(`  ${p.name} ${p.version}  ${p.license}  ${p.url}`);
parts.push(`\n${line}\nPART 2. LICENCE TEXTS SHIPPED WITH THE PACKAGES\n${line}\n`);
const sorted = [...texts.values()].sort((a, b) => a.users[0].localeCompare(b.users[0]));
for (const t of sorted) {
  parts.push(`${"-".repeat(78)}\nUsed by: ${t.users.join(", ")}\n${"-".repeat(78)}\n\n${t.text}\n`);
}
parts.push(`${line}\nPART 3. PACKAGES THAT SHIP NO LICENCE FILE\n${line}\n
These packages state their licence in their package metadata only. The standard text of each
licence named applies; MIT and Apache-2.0 are reproduced below, the others are at
https://spdx.org/licenses/<identifier>.html.
`);
for (const p of without) parts.push(`  ${p.name} ${p.version}  ${p.license}`);
for (const id of [...spdx].filter((id) => standardText[id])) {
  parts.push(`\n${"-".repeat(78)}\n${id} (standard text)\n${"-".repeat(78)}\n\n${standardText[id]}\n`);
}
const missing = [...spdx].filter((id) => !standardText[id]);
if (missing.length) parts.push(`\nOther identifiers named above: ${missing.join(", ")}.\n`);

writeFileSync(out, parts.join("\n").replace(/\n/g, "\r\n"));
console.log(`notices: ${crates.length} crates, ${dedupe(npm).length} npm packages, ${texts.size} distinct licence texts, ${without.length} packages without a licence file -> ${out}`);
