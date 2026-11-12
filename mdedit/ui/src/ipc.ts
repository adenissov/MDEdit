// The Rust core as the webview sees it (ARCHITECTURE §7.3). In the application these calls are Tauri
// commands (`doc_to_text`, `text_to_doc`, `doc_save`); in Node (tests, the contract runner) the same
// interface is served by the CLI emit server (§13.3).

import type { Eol, EolExceptions } from "./cm/eol.ts";
import type { Delta } from "./pm/delta.ts";

export type Detected = { encoding: string; bom: boolean; eol: Eol; mixed_eol: boolean; lossy: boolean; view: "formatted" | "raw" };

/** `doc_payload`: the parsed document (formatted view) or the text and its line endings (raw view). */
export type Opened = { detected: Detected; doc?: object; text?: string; dominant?: Eol; exceptions?: EolExceptions };

export type FidelityWarning = { block_path: number[]; reason: string };

/** What the webview sends whenever the document is needed (§3.1). */
export type Snapshot = { kind: "delta"; delta: Delta } | { kind: "text"; text: string; dominant: Eol; exceptions: EolExceptions };

export type SaveOptions = { saveAs?: string; utf8?: boolean; overwrite?: boolean };

export type SaveResult =
  | { status: "saved"; encoding: string; bom: boolean; eol: Eol; warnings: FidelityWarning[]; rebase: [number, string][] | null; passes?: number }
  | { status: "needs-encoding-choice"; chars: string[] }
  | { status: "needs-lossy-confirm" };

export interface Core {
  /** Formatted → raw: emit and guard. */
  toText(delta: Delta): Promise<{ text: string; dominant: Eol; exceptions: EolExceptions; warnings: FidelityWarning[] }>;
  /** Raw → formatted: a new generation. */
  toDoc(text: string, exceptions: EolExceptions, dominant: Eol): Promise<{ doc: object }>;
  /** Emit, guard, encode, atomic write. */
  save(snapshot: Snapshot, options?: SaveOptions): Promise<SaveResult>;
}
