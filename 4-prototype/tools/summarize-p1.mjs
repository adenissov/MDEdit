// Prints the P1 tables (Markdown) from results/p1-<tag>.json.
// Usage: node tools/summarize-p1.mjs [tag ...]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RESULTS, pct } from "./cdp.mjs";

const tags = process.argv.slice(2).length ? process.argv.slice(2) : ["main"];
const med = (a) => pct(a, 50);
const f = (x) => (x == null ? "–" : typeof x === "string" ? x : Math.round(x));

console.log("| Document | View | Spell | c-v | Open total (3 runs) | IPC+Rust | parse+fromJSON | view create | layout | paint | long tasks in 2.5 s after | ET keys ≥16 ms | **ET p50 / p95 / max** | ET p95 start / middle / end | ET split: delay / processing / to-paint (avg) | next-frame p50 / p95 / max |");
console.log("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
for (const tag of tags) {
  const d = JSON.parse(readFileSync(join(RESULTS, `p1-${tag}.json`), "utf8"));
  for (const r of d.runs) {
    const o = r.opens;
    const tot = o.map((x) => Math.round(x.total)).join(" / ");
    const ipc = med(o.map((x) => x.ipc));
    const pj = r.view === "pm" ? med(o.map((x) => x.jsonParse + x.fromJSON)) : med(o.map((x) => x.decode));
    const vc = med(o.map((x) => x.viewCreate));
    const lay = r.view === "pm" ? med(o.map((x) => x.layout)) : null;
    const paint = med(o.map((x) => x.paint));
    const lt = o.map((x) => `${x.settle.count}×/${x.settle.max}`).join(" ");
    const np = []; let reported = 0, n = 0;
    for (const t of Object.values(r.typing)) { n += t.n; reported += t.et_n16; np.push(...t.raw); }
    const etP95 = ["start", "middle", "end"].map((w) => f(r.typing[w].et_p95)).join(" / ");
    const etMax = Math.max(...Object.values(r.typing).map((t) => (typeof t.et_max === "number" ? t.et_max : 0)));
    const etRaw = Object.values(r.typing).flatMap((t) => t.etRaw ?? []);
    const etFull = [...etRaw, ...Array(Math.max(0, n - etRaw.length)).fill(8)];
    const capped = Object.entries(r.typing).filter(([, t]) => t.capped).map(([w, t]) => `${w}: stopped after ${t.capped.afterKeys} keys (one key blocked ${t.capped.dispatchMs} ms)`).join("; ");
    const brk = Object.values(r.typing).map((t) => t.etBreak).filter(Boolean);
    const avg = (k) => Math.round(brk.reduce((a, b) => a + (b[k] ?? 0), 0) / Math.max(1, brk.length));
    console.log(`| ${r.file} | ${r.view} | ${r.opts.spellcheck ? "on" : "off"} | ${r.view === "pm" ? (r.opts.cv ? "on" : "off") : "–"} | ${tot} | ${f(ipc)} | ${f(pj)} | ${f(vc)} | ${f(lay)} | ${f(paint)} | ${lt} | ${reported}/${n} | **${f(pct(etFull, 50))} / ${f(pct(etFull, 95))} / ${f(Math.max(...etFull))}** | ${etP95} | ${avg("inputDelay")} / ${avg("processing")} / ${avg("presentation")} | ${f(pct(np, 50))} / ${f(pct(np, 95))} / ${f(Math.max(...np))} |${capped ? " " + capped : ""}`);
  }
}
