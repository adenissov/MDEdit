// `Core` over the CLI emit server (`mdedit-cli emit-server`, ARCHITECTURE §13.3), for
// Node: tests, benchmarks and the contest driver. One JSON line per request and reply.
// Not part of the webview bundle (it needs node:child_process).
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { Core, OpenRequest, SaveOptions, Snapshot } from "./ipc.ts";

const exe = process.platform === "win32" ? "mdedit-cli.exe" : "mdedit-cli";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** The CLI binary: $MDEDIT_CLI, else the release build, else the debug build. */
export function cliPath(): string {
  const found = [path.join(root, "target/release", exe), path.join(root, "target/debug", exe)].find((p) => fs.existsSync(p));
  const p = process.env.MDEDIT_CLI ?? found;
  if (!p) throw new Error("mdedit-cli is not built (cargo build --release -p mdedit-cli)");
  return p;
}

export class CliCore implements Core {
  private proc: ChildProcessWithoutNullStreams;
  private waiting: ((v: any) => void)[] = [];
  private parts: string[] = [];

  constructor() {
    this.proc = spawn(cliPath(), ["emit-server"]);
    this.proc.stdout.setEncoding("utf8");
    this.proc.stderr.on("data", (d) => process.stderr.write(d));
    // replies can be megabytes: only the new chunk is searched for the end of a line
    this.proc.stdout.on("data", (chunk: string) => {
      for (let i = chunk.indexOf("\n"); i >= 0; i = chunk.indexOf("\n")) {
        this.parts.push(chunk.slice(0, i));
        chunk = chunk.slice(i + 1);
        const line = this.parts.join("");
        this.parts = [];
        this.waiting.shift()?.(JSON.parse(line));
      }
      this.parts.push(chunk);
    });
  }

  private call(req: object): Promise<any> {
    return new Promise((ok, fail) => {
      this.waiting.push((v) => (v.ok ? ok(v) : fail(new Error(v.error))));
      this.proc.stdin.write(JSON.stringify(req) + "\n");
    });
  }

  open = (req: OpenRequest) => this.call(req);
  toText = (delta: unknown, force_eol: string | null) => this.call({ cmd: "to_text", delta, force_eol });
  toDoc = (text: string, exceptions: unknown, dominant: string) => this.call({ cmd: "to_doc", text, exceptions, dominant });
  save = (snapshot: Snapshot, opts: SaveOptions) => this.call({ cmd: "save", snapshot, ...opts });

  close(): void {
    this.proc.stdin.end();
  }
}
