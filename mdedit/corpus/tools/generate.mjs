// Generates the C6 (encoding and line-ending matrix) and C7 (performance)
// corpus sets of ARCHITECTURE §13.1. Deterministic; run from anywhere:
//   node mdedit/corpus/tools/generate.mjs        (writes corpus/c6 and corpus/c7)
// C6 is committed; C7 (about 3.5 MB) is git-ignored and regenerated on demand.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ---- C6 -----------------------------------------------------------------------
// Single-byte tables for the characters the texts use (WHATWG windows-1252 / -1251).
const CP1252 = { "é": 0xe9, "ü": 0xfc, "€": 0x80, "£": 0xa3 };
const CP1251 = { "П": 0xcf, "р": 0xf0, "и": 0xe8, "в": 0xe2, "е": 0xe5, "т": 0xf2, "м": 0xec, "№": 0xb9 };
function single(text, table) {
  const out = [];
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (c < 0x80) out.push(c);
    else if (table[ch] !== undefined) out.push(table[ch]);
    else throw new Error(`not in table: ${ch}`);
  }
  return Buffer.from(out);
}
const utf16 = (text, be) => {
  const b = Buffer.alloc(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    const u = text.charCodeAt(i);
    if (be) b.writeUInt16BE(u, 2 * i); else b.writeUInt16LE(u, 2 * i);
  }
  return b;
};
const lines = (extra) => ["# Encoding matrix", "", `Text with ${extra} and *emphasis*.`, "", "- item one", "- item two", "", "| a | b |", "|---|---|", "| 1 | 2 |"];
const encodings = {
  "utf8": [(t) => Buffer.from(t, "utf8"), "é ü € Привет 😀"],
  "utf8-bom": [(t) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(t, "utf8")]), "é ü € Привет 😀"],
  "utf16le": [(t) => utf16(t, false), "é ü € Привет 😀"],
  "utf16le-bom": [(t) => Buffer.concat([Buffer.from([0xff, 0xfe]), utf16(t, false)]), "é ü € Привет 😀"],
  "utf16be": [(t) => utf16(t, true), "é ü € Привет 😀"],
  "utf16be-bom": [(t) => Buffer.concat([Buffer.from([0xfe, 0xff]), utf16(t, true)]), "é ü € Привет 😀"],
  "cp1252": [(t) => single(t, CP1252), "é ü € £"],
  "cp1251": [(t) => single(t, CP1251), "Привет мир №1"],
};
const eols = { lf: () => "\n", crlf: () => "\r\n", cr: () => "\r", mixed: (i) => ["\n", "\r\n", "\r"][i % 3] };
const c6 = path.join(root, "c6");
fs.mkdirSync(c6, { recursive: true });
const manifest = [];
const write = (name, buf, desc) => { fs.writeFileSync(path.join(c6, name), buf); manifest.push({ file: name, bytes: buf.length, ...desc }); };
for (const [enc, [encode, extra]] of Object.entries(encodings)) {
  for (const [eol, f] of Object.entries(eols)) {
    for (const final of [true, false]) {
      const ls = lines(extra);
      let t = "";
      ls.forEach((l, i) => { t += l; if (i < ls.length - 1 || final) t += f(i); });
      write(`${enc}-${eol}-${final ? "final" : "nofinal"}.md`, encode(t), { encoding: enc, eol, final_eol: final });
    }
  }
}
for (const n of [1, 2, 3]) {
  write(`utf8-lf-trailing${n}.md`, Buffer.from(lines("text").join("\n") + "\n".repeat(n + 1)), { encoding: "utf8", eol: "lf", trailing_blank_lines: n });
  write(`utf8-crlf-trailing${n}.md`, Buffer.from(lines("text").join("\r\n") + "\r\n".repeat(n + 1)), { encoding: "utf8", eol: "crlf", trailing_blank_lines: n });
}
write("empty.md", Buffer.alloc(0), { encoding: "utf8", note: "empty file" });
write("empty-utf8-bom.md", Buffer.from([0xef, 0xbb, 0xbf]), { encoding: "utf8-bom", note: "BOM only" });
write("empty-utf16le-bom.md", Buffer.from([0xff, 0xfe]), { encoding: "utf16le-bom", note: "BOM only" });
write("space.md", Buffer.from(" "), { note: "one space, no line ending" });
write("blank-lines-lf.md", Buffer.from("\n\n\n"), { note: "only line endings" });
write("whitespace-mixed.md", Buffer.from(" \t\r\n\r\n  \n\t"), { note: "whitespace and mixed endings" });
write("empty.txt", Buffer.alloc(0), { note: ".txt file (B21)" });
fs.writeFileSync(path.join(c6, "MANIFEST.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`C6: ${manifest.length} files`);

// ---- C7 -----------------------------------------------------------------------
let seed = 20261112;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
const vocab = "the of and a to in is was for on that with as by it at from his an were are which this be or has had not but also first one their its new after who they have her she two been other when there all during into school time may years more most only over city some world would where later up such used many can state about national out known university united then made".split(" ");
const sentence = () => { const n = 6 + rnd(14); const w = []; for (let i = 0; i < n; i++) w.push(vocab[rnd(vocab.length)]); w[0] = w[0][0].toUpperCase() + w[0].slice(1); if (rnd(5) === 0) w[2] = `*${w[2]}*`; if (rnd(7) === 0) w[4] = `**${w[4]}**`; if (rnd(9) === 0) w[1] = `\`${w[1]}\``; return w.join(" ") + "."; };
const wrap = (t) => { const out = []; let line = ""; for (const w of t.split(" ")) { if (line.length + w.length + 1 > 78) { out.push(line); line = w; } else line = line ? line + " " + w : w; } if (line) out.push(line); return out.join("\n"); };
const c7 = path.join(root, "c7");
fs.mkdirSync(c7, { recursive: true });
const build = (target, block) => { let s = ""; let i = 0; while (s.length < target) s += block(i++); return s; };
const prose = build(500_000, (i) => (i % 12 === 0 ? `## Section ${i / 12 + 1}\n\n` : "") + wrap(Array.from({ length: 3 + rnd(5) }, sentence).join(" ")) + "\n\n");
const tables = build(500_000, (i) => i % 2 === 0
  ? `| id | name | value | note |\n|---:|:-----|:-----:|------|\n` + Array.from({ length: 12 }, (_, r) => `| ${i * 12 + r} | ${vocab[rnd(vocab.length)]} | ${rnd(1000)} | ${sentence()} |`).join("\n") + "\n\n"
  : Array.from({ length: 10 }, (_, r) => `${r % 3 === 0 ? "" : "  "}- ${rnd(3) === 0 ? "[ ] " : ""}${sentence()}`).join("\n") + "\n\n");
const onePara = build(500_000, () => sentence() + " ");
const big = build(2_000_000, (i) => (i % 12 === 0 ? `## Part ${i / 12 + 1}\n\n` : "") + wrap(Array.from({ length: 4 }, sentence).join(" ")) + "\n\n");
fs.writeFileSync(path.join(c7, "prose-500k.md"), prose);
fs.writeFileSync(path.join(c7, "tables-lists-500k.md"), tables);
fs.writeFileSync(path.join(c7, "one-paragraph-500k.md"), onePara.trim() + "\n");
fs.writeFileSync(path.join(c7, "prose-2m.md"), big);
console.log("C7: 4 files");
