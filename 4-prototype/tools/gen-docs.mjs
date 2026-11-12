// Generates the C7-style performance documents into 4-prototype/docs/ (git-ignored).
// Deterministic (seeded PRNG), so every run produces the same bytes.
//   prose-500k.md    500 KB of prose: headings, paragraphs with marks and links, short lists, quotes, code blocks
//   tables-500k.md   500 KB dominated by GFM tables and nested / ordered / task lists
//   single-500k.txt  500 KB with no blank line: one paragraph of ~80-char lines joined by single newlines
//   raw-2mib.md      2 MiB (2,097,152 bytes) mixed document for the raw view (CodeMirror)
//   p4-spell.md      spell-check probe document (English, Russian, German, code, misspellings)
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "docs");
mkdirSync(out, { recursive: true });

function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const R = rng(20261112);
const pick = (a) => a[Math.floor(R() * a.length)];
const int = (lo, hi) => lo + Math.floor(R() * (hi - lo + 1));

const WORDS = (
  "the of and to in is that for it as was with be by on not he this are or his from at which but have an they you were " +
  "her she there been one all would their we him has when who will more no if out so said what up its about into than them can " +
  "only other new some could time these two may then do first any my now such like our over man me even most made after also did " +
  "many before must through back years where much your way well down should because each just those people how too little state " +
  "good very make world still own see men work long get here between both life being under never day same another know while last " +
  "might us great old year off come since against go came right used take three states himself few house use during without again " +
  "place around however home small found thought went say part once general high upon school every does got united left number " +
  "course war until always away something fact though water less public put think almost hand enough far took head yet government " +
  "system better set told nothing night end why called didn eyes find going look asked later knew point next program city business " +
  "give group toward young days let room president side social given present several order national possible rather second face per " +
  "among form important often things looked early white case john become large big need four within felt along children saw best " +
  "church ever least power development light thing seemed family interest want members mind country area others done turned although " +
  "open problem editor document markdown paragraph heading table window settings format export render diagram formula preview source"
).split(" ");
const MISSPELT = ["teh", "recieve", "occured", "seperate", "definately", "wierd", "untill", "accomodate", "goverment", "beleive"];

function word() { return R() < 0.006 ? pick(MISSPELT) : pick(WORDS); }
function phrase(n) { const a = []; for (let i = 0; i < n; i++) a.push(word()); return a.join(" "); }
function sentence(withMarks) {
  const n = int(6, 18);
  const parts = [];
  for (let i = 0; i < n; i++) {
    let w = word();
    if (withMarks) {
      const r = R();
      if (r < 0.025) w = `**${w} ${word()}**`;
      else if (r < 0.045) w = `*${w}*`;
      else if (r < 0.055) w = "`" + w + "_" + word() + "()`";
      else if (r < 0.062) w = `[${w} ${word()}](https://example.com/${word()}/${int(1, 999)})`;
      else if (r < 0.066) w = `~~${w}~~`;
    }
    parts.push(w);
  }
  const s = parts.join(" ");
  return s[0].toUpperCase() + s.slice(1) + pick([".", ".", ".", "?", "!"]);
}
function paragraph(k) { const a = []; for (let i = 0; i < k; i++) a.push(sentence(true)); return a.join(" "); }

function prose(target) {
  const blocks = [];
  let size = 0, sec = 0;
  const push = (b) => { blocks.push(b); size += Buffer.byteLength(b) + 2; };
  push("# Performance corpus: prose");
  while (size < target) {
    sec++;
    push(`## ${sec}. ${phrase(int(2, 6)).replace(/^./, (c) => c.toUpperCase())}`);
    const n = int(4, 12);
    for (let i = 0; i < n && size < target; i++) {
      const r = R();
      if (r < 0.08) push(`### ${phrase(int(2, 5)).replace(/^./, (c) => c.toUpperCase())}`);
      else if (r < 0.18) { const items = []; for (let j = int(2, 5); j > 0; j--) items.push(`- ${sentence(true)}`); push(items.join("\n")); }
      else if (r < 0.22) push(`> ${paragraph(int(1, 3))}`);
      else if (r < 0.25) push("```js\n" + Array.from({ length: int(3, 9) }, () => `const ${word()}_${int(1, 99)} = ${word()}(${int(0, 9)}); // ${phrase(3)}`).join("\n") + "\n```");
      else push(paragraph(int(1, 5)));
    }
  }
  return blocks.join("\n\n") + "\n";
}

function tablesAndLists(target) {
  const blocks = [];
  let size = 0, sec = 0;
  const push = (b) => { blocks.push(b); size += Buffer.byteLength(b) + 2; };
  push("# Performance corpus: tables and lists");
  while (size < target) {
    sec++;
    push(`## Section ${sec}`);
    const cols = int(3, 7), rows = int(8, 25);
    const head = "| " + Array.from({ length: cols }, () => phrase(int(1, 2))).join(" | ") + " |";
    const align = "| " + Array.from({ length: cols }, () => pick(["---", ":---", ":---:", "---:"])).join(" | ") + " |";
    const body = Array.from({ length: rows }, () => "| " + Array.from({ length: cols }, () => {
      const r = R();
      if (r < 0.15) return String(int(0, 99999));
      if (r < 0.22) return `**${phrase(int(1, 2))}**`;
      if (r < 0.27) return "`" + word() + "`";
      return phrase(int(1, 5));
    }).join(" | ") + " |");
    push([head, align, ...body].join("\n"));
    // nested bullet list
    const lines = [];
    for (let i = int(4, 10); i > 0; i--) {
      lines.push(`- ${sentence(true)}`);
      for (let j = int(0, 3); j > 0; j--) {
        lines.push(`  - ${sentence(true)}`);
        if (R() < 0.3) lines.push(`    - ${sentence(false)}`);
      }
    }
    push(lines.join("\n"));
    // ordered list
    push(Array.from({ length: int(3, 8) }, (_, i) => `${i + 1}. ${sentence(true)}`).join("\n"));
    // task list
    push(Array.from({ length: int(2, 6) }, () => `- [${R() < 0.5 ? "x" : " "}] ${sentence(false)}`).join("\n"));
  }
  return blocks.join("\n\n") + "\n";
}

function singleParagraph(target) {
  const lines = [];
  let size = 0;
  while (size < target) {
    let line = "";
    while (line.length < 72) line += (line ? " " : "") + word();
    lines.push(line);
    size += line.length + 1;
  }
  return lines.join("\n") + "\n";
}

function exact(text, bytes) {
  let b = Buffer.from(text, "utf8");
  if (b.length > bytes) {
    b = b.subarray(0, bytes);
    // do not cut inside a multi-byte sequence (all ASCII here, but be safe)
    while ((b[b.length - 1] & 0xc0) === 0x80) b = b.subarray(0, b.length - 1);
  }
  return b;
}

const files = {
  "prose-500k.md": exact(prose(500 * 1024), 500 * 1024),
  "tables-500k.md": exact(tablesAndLists(500 * 1024), 500 * 1024),
  "single-500k.txt": exact(singleParagraph(500 * 1024), 500 * 1024),
  "raw-2mib.md": exact(prose(1024 * 1024) + "\n" + tablesAndLists(1100 * 1024), 2 * 1024 * 1024),
};
// Scaling documents (for thresholds)
files["tables-250k.md"] = exact(tablesAndLists(250 * 1024), 250 * 1024);
files["tables-125k.md"] = exact(tablesAndLists(125 * 1024), 125 * 1024);
files["prose-1m.md"] = exact(prose(1024 * 1024), 1024 * 1024);
files["single-100k.txt"] = exact(singleParagraph(100 * 1024), 100 * 1024);
files["single-50k.txt"] = exact(singleParagraph(50 * 1024), 50 * 1024);
files["single-20k.txt"] = exact(singleParagraph(20 * 1024), 20 * 1024);
files["single-10k.txt"] = exact(singleParagraph(10 * 1024), 10 * 1024);
files["single-5k.txt"] = exact(singleParagraph(5 * 1024), 5 * 1024);
files["single-2k.txt"] = exact(singleParagraph(2 * 1024), 2 * 1024);
files["prose-2m.md"] = exact(prose(2048 * 1024), 2048 * 1024);
// Cut points may fall mid-line; end every file with a newline-free cut is fine for measurement.

files["p4-spell.md"] = Buffer.from(
  [
    "# Spell check probe",
    "",
    "EN correct: The quick brown fox jumps over the lazy dog.",
    "",
    "EN wrong: Teh quikc brwon fox jumsp ovver the lazzy dgo.",
    "",
    "RU correct: Привет мир, молоко и хлеб на столе.",
    "",
    "RU wrong: Превет мирр, малако и хлепп на сталле.",
    "",
    "DE correct: Die Straße ist schön und das Mädchen läuft.",
    "",
    "DE wrong: Die Strasze ist schoen und das Maedchn leuft.",
    "",
    "Code: `recieve_teh_valeu()` and a link https://example.com/recieve/teh",
    "",
    "```",
    "let wrnog = recieve(teh);",
    "```",
    "",
  ].join("\n"),
  "utf8"
);

for (const [name, buf] of Object.entries(files)) {
  writeFileSync(join(out, name), buf);
  console.log(`${name}\t${buf.length} bytes`);
}
