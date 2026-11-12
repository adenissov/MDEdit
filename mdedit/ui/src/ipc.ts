// The core's session commands as the editor model uses them (ARCHITECTURE §7.3:
// doc_payload, doc_to_text, text_to_doc, doc_save, doc_reload). The application
// implements `Core` with Tauri commands; tests and the contest driver with the CLI
// emit server (`mdedit-cli emit-server`), which answers the same requests.
import type { Delta } from "./pm/delta.ts";
import type { Eol, Exceptions } from "./cm/eol.ts";

export interface OpenRequest {
  cmd: "open" | "reopen";
  path?: string;
  new?: boolean;
  ansi: string;
  encoding?: string | null;
}

export interface OpenResult {
  detected: { encoding: string; bom: boolean; eol: Eol; mixed_eol: boolean; lossy: boolean; view: "formatted" | "raw" };
  blocks: string[];
  doc: unknown;
  text: string;
  exceptions: Exceptions;
  dominant: Eol;
}

export type Snapshot =
  | { kind: "delta"; delta: Delta; force_eol: Eol | null }
  | { kind: "text"; text: string; exceptions: Exceptions; dominant: Eol };

export interface SaveOptions {
  save_as?: string | null;
  utf8?: boolean;
  confirm_lossy?: boolean;
}

export interface SaveResponse {
  status: "saved" | "needs-encoding-choice" | "needs-lossy-confirm";
  chars?: string[];
  encoding?: string;
  bom?: boolean;
  warnings: string[];
}

export interface RawText {
  text: string;
  exceptions: Exceptions;
  dominant: Eol;
  warnings: string[];
}

export interface Core {
  open(req: OpenRequest): Promise<OpenResult>;
  toText(delta: Delta, forceEol: Eol | null): Promise<RawText>;
  toDoc(text: string, exceptions: Exceptions, dominant: Eol): Promise<{ doc: unknown }>;
  save(snapshot: Snapshot, opts: SaveOptions): Promise<SaveResponse>;
}
