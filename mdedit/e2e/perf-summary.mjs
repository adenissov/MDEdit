// Combines several runs of run10's `perf` section (review F1): per document and view, the median and
// the range of the typing p95 (Event Timing) over the runs, and a verdict by the rule of
// `hardening.mjs` `typingVerdict` applied to the median, plus "not robust" when the runs disagree.
//   node e2e/perf-summary.mjs <perf-c7.json> <perf-c7.json> … [--out summary.md]
import { readFileSync, writeFileSync } from "node:fs";
import { typingVerdict } from "./hardening.mjs";

const argv = process.argv.slice(2);
const out = argv.includes("--out") ? argv[argv.indexOf("--out") + 1] : null;
const files = argv.filter((a, i) => a !== "--out" && argv[i - 1] !== "--out");
const runs = files.map((f) => JSON.parse(readFileSync(f, "utf8")));
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const keys = [...new Set(runs.flatMap((r) => r.map((x) => `${x.doc}|${x.view}`)))];
const lines = [`Typing latency, Event Timing p95 per run (ms), ${runs.length} runs; verdict on the median: < 40 pass, 40–49 marginal, >= 50 miss; "not robust" when single runs fall in different classes.`, "", "| Document | View | p95 per run | median | range | p50 median | max of max | verdict |", "|---|---|---|---|---|---|---|---|"];
for (const k of keys) {
  const [doc, view] = k.split("|");
  const rows = runs.map((r) => r.find((x) => x.doc === doc && x.view === view)).filter((x) => x?.typing);
  const p95 = rows.map((x) => x.typing.etP95);
  const m = median(p95);
  const classes = new Set(p95.map(typingVerdict));
  const verdict = typingVerdict(m) + (classes.size > 1 ? " (not robust: " + [...classes].join(" / ") + ")" : "");
  lines.push(`| ${doc} | ${view} | ${p95.join(", ")} | ${m} | ${Math.min(...p95)}–${Math.max(...p95)} | ${median(rows.map((x) => x.typing.etP50))} | ${Math.max(...rows.map((x) => x.typing.etMax))} | ${verdict} |`);
}
const text = lines.join("\n") + "\n";
process.stdout.write(text);
if (out) writeFileSync(out, text);
