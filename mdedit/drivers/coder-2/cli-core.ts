// The Rust core for Node: `ui/src/ipc.ts`'s `Core` served by `mdedit-cli emit-server` (one child
// process, JSON lines). The application reaches the same session code through Tauri commands.

import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import * as path from "node:path";
import * as readline from "node:readline";
import { fileURLToPath } from "node:url";
import type { Eol, EolExceptions } from "../../ui/src/cm/eol.ts";
import type { Core, DocProbe, Opened, SaveOptions, SaveResult, Snapshot, TextProbe, ToDoc, ToText } from "../../ui/src/ipc.ts";
import type { Delta } from "../../ui/src/pm/delta.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const exe = process.platform === "win32" ? "mdedit-cli.exe" : "mdedit-cli";
const CLI = process.env.MDEDIT_CLI ?? path.join(here, "..", "..", "target", "release", exe);

type Reply = { ok: boolean; error?: string } & Record<string, unknown>;

export class CliCore implements Core {
  private child: ChildProcessWithoutNullStreams;
  private waiting: ((reply: Reply) => void)[] = [];

  constructor() {
    this.child = spawn(CLI, ["emit-server"], { stdio: ["pipe", "pipe", "pipe"] });
    this.child.stderr.on("data", (chunk) => process.stderr.write(chunk));
    readline.createInterface({ input: this.child.stdout }).on("line", (line) => this.waiting.shift()?.(JSON.parse(line)));
    this.child.on("exit", () => this.waiting.splice(0).forEach((done) => done({ ok: false, error: "the emit server exited" })));
  }

  private async call<T>(request: object): Promise<T> {
    if (process.env.MDEDIT_DRIVER_TRACE) process.stderr.write(`core <- ${JSON.stringify(request)}\n`);
    const reply = await new Promise<Reply>((resolve) => {
      this.waiting.push(resolve);
      this.child.stdin.write(JSON.stringify(request) + "\n");
    });
    if (!reply.ok) throw new Error(reply.error ?? "the core failed");
    return reply as T;
  }

  /**
   * Opens the file at `path` as the application would: decode, parse, view decision (B19: by the
   * file name and size). `view`: the view to open in instead, for "Reopen with encoding", which
   * keeps the current view (contract v1.6 B19), as the application's page asks for it.
   */
  open(file: string, ansi: string, encoding?: string, view?: "raw" | "formatted"): Promise<Opened> {
    return this.call({ cmd: "open", path: file, ansi, encoding, view });
  }

  /** A new, untitled document; a save writes `file`. */
  create(file: string): Promise<Opened> {
    return this.call({ cmd: "new", path: file });
  }

  toText(delta: Delta, probes: DocProbe[] = []) {
    return this.call<ToText>({ cmd: "to_text", delta, probes });
  }

  toDoc(text: string, exceptions: EolExceptions, dominant: Eol, probes: TextProbe[] = []) {
    return this.call<ToDoc>({ cmd: "to_doc", text, exceptions, dominant, probes });
  }

  async mapUnchanged(probes: TextProbe[]) {
    return (await this.call<{ probes: DocProbe[] }>({ cmd: "map_unchanged", probes })).probes;
  }

  save(snapshot: Snapshot, options: SaveOptions = {}): Promise<SaveResult> {
    return this.call({ cmd: "save", snapshot, save_as: options.saveAs, utf8: options.utf8, overwrite: options.overwrite });
  }

  /** "Convert to UTF-8" (B9a, contract v1.4). */
  async convertToUtf8(): Promise<boolean> {
    return (await this.call<{ converted: boolean }>({ cmd: "convert_to_utf8" })).converted;
  }

  async parseFragment(text: string, defs?: string): Promise<object[]> {
    return (await this.call<{ nodes: object[] }>({ cmd: "parse_fragment", text, defs })).nodes;
  }

  async fragmentMarkdown(delta: Delta): Promise<string> {
    return (await this.call<{ text: string }>({ cmd: "fragment_markdown", delta })).text;
  }

  close(): void {
    this.child.stdin.end();
  }
}
