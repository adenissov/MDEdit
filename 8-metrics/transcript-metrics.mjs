// Effort and token metrics from Claude Code session transcripts, per process phase.
//
//   node 8-metrics/transcript-metrics.mjs <transcript folder> [--json out.json]
//
// <transcript folder> is the Claude Code project folder that holds the session .jsonl files
// (subfolders with agent transcripts are read too). It is an argument so that no local path is
// written into the repository. The phase boundaries are commit IDs (PHASES below); their times
// are read from git when the script runs, so no clock time is stored here either.
//
// What it measures (estimates are labelled as such in the output):
// - active time: wall-clock time in which any session or agent logged an event, pauses longer
//   than GAP_MIN count as idle; parallel agents count once (this is not agent-hours);
// - human prompt time: the same rule over the owner's typed prompts only, pauses over HUMAN_GAP_MIN
//   idle. A lower bound of the owner's attention: reading, testing and thinking off-prompt are missing;
// - tokens per model (each API response counted once, deduplicated by message ID);
// - API-equivalent cost: an ESTIMATE at list prices (PRICES), not what a subscription costs.

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { execFileSync } from "node:child_process";

const GAP_MIN = 20;
const HUMAN_GAP_MIN = 30;

// Phase ends, in order. The first phase starts at the first transcript event.
const PHASES = [
  ["Requirements v0.4", "c36d5e2"],
  ["Architecture contest", "ff721d0"],
  ["Test contest", "42f0468"],
  ["Build preparation and measurement prototype", "a6c1a34"],
  ["Core contest and merge", "abeae5a"],
  ["M4: first working app", "ae45e66"],
  ["M5-M10: release candidate 1", "e7b52a4"],
  ["Review, fixes, change batches to now", "HEAD"],
];

// USD per million tokens, list prices (claude-api skill, cached 2026-11-03). Cache writes use the
// usual multipliers of the input price: 1.25 x for 5-minute, 2 x for 1-hour entries (assumption).
const PRICES = {
  "claude-opus-5-5": { in: 4, out: 20, read: 0.2 },
  "claude-fable-5-2": { in: 8, out: 40, read: 0.2 },
  "claude-sonnet-5-5": { in: 2, out: 10, read: 0.1 },
};

const args = process.argv.slice(2);
const root = args[0];
if (!root || !fs.existsSync(root)) {
  console.error("usage: node transcript-metrics.mjs <transcript folder> [--json out.json]");
  process.exit(2);
}
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;

const commitTime = (rev) =>
  Number(execFileSync("git", ["log", "-1", "--format=%ct", rev], { encoding: "utf8" }).trim()) * 1000;

const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".jsonl")) files.push(p);
  }
})(root);

const events = [];
const human = [];
const usage = new Map(); // message id -> { t, model, u }
for (const f of files) {
  const isMain = path.resolve(path.dirname(f)) === path.resolve(root);
  const rl = readline.createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity });
  for await (const line of rl) {
    const m = line.match(/"timestamp":"([^"]+)"/);
    if (!m) continue;
    const t = Date.parse(m[1]);
    if (Number.isNaN(t)) continue;
    events.push(t);
    if (!line.includes('"type":"user"') && !line.includes('"usage"')) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (isMain && o.type === "user" && !o.isMeta && !o.isCompactSummary && !o.isSidechain) {
      const c = o.message?.content;
      const typed = o.turnOrigin === "human" || typeof c === "string";
      const toolResult = Array.isArray(c) && c.some((x) => x.type === "tool_result");
      if (typed && !toolResult) human.push(t);
    }
    const u = o.message?.usage;
    const model = o.message?.model;
    if (o.type === "assistant" && u && model && PRICES[model]) {
      const id = o.message.id || o.requestId || `${f}:${t}`;
      if (!usage.has(id)) usage.set(id, { t, model, u });
    }
  }
}
events.sort((a, b) => a - b);
human.sort((a, b) => a - b);

function activeHours(ts, from, to, gapMin) {
  const g = gapMin * 60000;
  let sum = 0, prev = null;
  for (const t of ts) {
    if (t < from || t >= to) continue;
    if (prev !== null && t - prev <= g) sum += t - prev;
    prev = t;
  }
  return sum / 3600000;
}

function tokens(from, to) {
  const by = {};
  for (const { t, model, u } of usage.values()) {
    if (t < from || t >= to) continue;
    const r = (by[model] ??= { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, costUsd: 0 });
    const w1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    const w5m = u.cache_creation?.ephemeral_5m_input_tokens ?? Math.max(0, (u.cache_creation_input_tokens ?? 0) - w1h);
    r.input += u.input_tokens ?? 0;
    r.cacheWrite5m += w5m;
    r.cacheWrite1h += w1h;
    r.cacheRead += u.cache_read_input_tokens ?? 0;
    r.output += u.output_tokens ?? 0;
    const p = PRICES[model];
    r.costUsd += ((u.input_tokens ?? 0) * p.in + w5m * p.in * 1.25 + w1h * p.in * 2 +
      (u.cache_read_input_tokens ?? 0) * p.read + (u.output_tokens ?? 0) * p.out) / 1e6;
  }
  return by;
}

const start = events[0];
const rows = [];
let from = start;
for (const [name, rev] of PHASES) {
  const to = rev === "HEAD" ? events.at(-1) + 1 : commitTime(rev);
  rows.push({
    phase: name,
    endsAt: rev,
    calendarHours: (to - from) / 3600000,
    activeHours: activeHours(events, from, to, GAP_MIN),
    humanPromptHours: activeHours(human, from, to, HUMAN_GAP_MIN),
    humanPrompts: human.filter((t) => t >= from && t < to).length,
    tokens: tokens(from, to),
  });
  from = to;
}

const f1 = (x) => x.toFixed(1);
const mtok = (x) => (x / 1e6).toFixed(1);
console.log(`transcripts: ${files.length}, events: ${events.length}, API responses: ${usage.size}, owner prompts: ${human.length}`);
console.log(`active time: pauses over ${GAP_MIN} min idle; owner prompt time: pauses over ${HUMAN_GAP_MIN} min idle\n`);
console.log("| Phase | Calendar h | Active h | Owner prompts | Owner prompt h | Output Mtok | Cache-read Mtok | Est. API cost USD |");
console.log("|---|---|---|---|---|---|---|---|");
const tot = { cal: 0, act: 0, hp: 0, hph: 0, out: 0, read: 0, cost: 0 };
for (const r of rows) {
  const ms = Object.values(r.tokens);
  const out = ms.reduce((a, m) => a + m.output, 0);
  const read = ms.reduce((a, m) => a + m.cacheRead, 0);
  const cost = ms.reduce((a, m) => a + m.costUsd, 0);
  tot.cal += r.calendarHours; tot.act += r.activeHours; tot.hp += r.humanPrompts;
  tot.hph += r.humanPromptHours; tot.out += out; tot.read += read; tot.cost += cost;
  console.log(`| ${r.phase} | ${f1(r.calendarHours)} | ${f1(r.activeHours)} | ${r.humanPrompts} | ${f1(r.humanPromptHours)} | ${mtok(out)} | ${mtok(read)} | ${Math.round(cost)} |`);
}
console.log(`| **Total** | ${f1(tot.cal)} | ${f1(tot.act)} | ${tot.hp} | ${f1(tot.hph)} | ${mtok(tot.out)} | ${mtok(tot.read)} | ${Math.round(tot.cost)} |`);

const byModel = {};
for (const r of rows) for (const [m, v] of Object.entries(r.tokens)) {
  const b = (byModel[m] ??= { output: 0, costUsd: 0 });
  b.output += v.output; b.costUsd += v.costUsd;
}
console.log("\n| Model | Output Mtok | Est. API cost USD |\n|---|---|---|");
for (const [m, v] of Object.entries(byModel)) console.log(`| ${m} | ${mtok(v.output)} | ${Math.round(v.costUsd)} |`);

if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ gapMin: GAP_MIN, humanGapMin: HUMAN_GAP_MIN, rows, byModel }, null, 2));
