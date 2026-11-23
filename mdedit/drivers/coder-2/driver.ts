// Driver for mdedit-test-runner (PROTOCOL.md, `mdedit-driver/1`).
//
// It runs the real code without a DOM: the input bytes are written to a real file, opened through
// the core (decode → parse), loaded into the ProseMirror state with the real schema and plugins;
// every step runs the editor command a user would trigger (`ui/src/commands.ts`, `ui/src/cm/raw.ts`,
// `ui/src/controller`); a save goes delta → emit → guard → encode → file, and the reported bytes are
// read back from that file. The driver knows nothing of a case's expectations.
//
// Run: node drivers/coder-2/driver.ts        (Node 24: TypeScript is run directly)

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as readline from "node:readline";
import { DocController } from "../../ui/src/controller/index.ts";
import { schema } from "../../ui/src/pm/schema.ts";
import type { Opened, SaveResult } from "../../ui/src/ipc.ts";
import { CliCore } from "./cli-core.ts";
import { runStep, outline } from "./steps.ts";
import type { StepOutcome } from "./steps.ts";

type Json = Record<string, any>;

const core = new CliCore();
const root = fs.mkdtempSync(path.join(os.tmpdir(), "mdedit-driver-"));
let caseNumber = 0;

/** The document of the current case. */
export type Session = { controller: DocController; file: string; ansi: string };
let session: Session | null = null;

function send(message: Json): void {
  process.stdout.write(JSON.stringify(message) + "\n");
}

async function open(m: Json): Promise<Json> {
  const dir = path.join(root, String(++caseNumber));
  fs.mkdirSync(dir, { recursive: true });
  const ansi = m.system_ansi ?? "windows-1252";
  let opened: Opened;
  let file: string;
  if (m.input.kind === "new") {
    file = path.join(dir, "untitled.md");
    opened = await core.create(file);
  } else {
    file = path.join(dir, path.basename(m.input.file_name ?? "doc.md"));
    fs.writeFileSync(file, Buffer.from(m.input.base64, "base64"));
    opened = await core.open(file, ansi);
  }
  session = { controller: new DocController(core, opened), file, ansi };
  // The blocks MDEdit sees (contract §6): in the raw view (B19 v1.6), those of the core's parse of
  // the text, the document the formatted view would show.
  const parsed = (opened as Opened & { parsed?: object }).parsed;
  const blocks = session.controller.pm ? outline(session.controller.pm.doc) : parsed ? outline(schema.nodeFromJSON(parsed)) : [];
  return { type: "opened", ok: true, detected: opened.detected, blocks };
}

/** The save part of a step result: what was written is read back from the file. */
function saveReport(result: SaveResult | null, file: string): Json | null {
  if (!result) return null;
  if (result.status !== "saved") return { status: result.status, chars: "chars" in result ? result.chars : undefined, written: null };
  return { status: "saved", written: fs.readFileSync(file).toString("base64"), encoding: result.encoding, bom: result.bom };
}

async function step(m: Json): Promise<Json> {
  if (!session) throw new Error("no document is open");
  const s = session;
  let outcome: StepOutcome;
  if (m.step.op === "reopen_with_encoding") {
    // A fresh state with an empty history (§8.1), in the view the document is in now (B19 v1.6).
    const opened = await core.open(s.file, s.ansi, m.step.encoding, s.controller.active === "cm" ? "raw" : "formatted");
    session = { ...s, controller: new DocController(core, opened) };
    outcome = {};
  } else {
    outcome = await runStep(s.controller, m.step);
  }
  const warnings = [...(outcome.warnings ?? []), ...(outcome.save?.status === "saved" ? outcome.save.warnings : [])];
  return { type: "step_result", index: m.index, ok: true, save: saveReport(outcome.save ?? null, s.file), fidelity_warnings: warnings.map((w) => w.reason) };
}

async function handle(m: Json): Promise<Json | null> {
  switch (m.type) {
    case "hello":
      return { type: "hello", protocol: "mdedit-driver/1", name: "coder-2", version: "0.1" };
    case "reset":
      session = null;
      return { type: "reset_ok" };
    case "open":
      return open(m).catch((e) => ({ type: "opened", ok: false, error: String(e?.message ?? e) }));
    case "step":
      return step(m).catch((e) => ({ type: "step_result", index: m.index, ok: false, error: String(e?.message ?? e) }));
    case "read_disk": {
      const exists = session !== null && fs.existsSync(session.file);
      return exists ? { type: "disk", exists, base64: fs.readFileSync(session!.file).toString("base64") } : { type: "disk", exists: false };
    }
    case "shutdown":
      core.close();
      fs.rmSync(root, { recursive: true, force: true });
      process.exit(0);
  }
  return null;
}

// One request at a time, in order.
let queue: Promise<void> = Promise.resolve();
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  queue = queue.then(async () => {
    const reply = await handle(JSON.parse(line));
    if (reply) send(reply);
  });
});
