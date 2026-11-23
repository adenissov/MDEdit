// The Rust core as the webview sees it (ARCHITECTURE §7.3). In the application these calls are Tauri
// commands (`doc_to_text`, `text_to_doc`, `doc_save`; `ipc-tauri.ts`); in Node (tests, the contract
// runner) the same interface is served by the CLI emit server (§13.3).

import type { Eol, EolExceptions } from "./cm/eol.ts";
import type { Delta } from "./pm/delta.ts";

/** `stray`: UTF-8 with stray bytes (contract B9a, v1.4), the number of bytes read in the stray code page; 0 otherwise. */
export type Detected = { encoding: string; bom: boolean; eol: Eol; mixed_eol: boolean; lossy: boolean; stray?: number; view: "formatted" | "raw" };

/** `doc_payload`: the parsed document (formatted view) or the text and its line endings (raw view). */
export type Opened = { detected: Detected; doc?: object; text?: string; dominant?: Eol; exceptions?: EolExceptions };

export type FidelityWarning = { block_path: number[]; reason: string };

/** A position in the formatted view (§5.2): child indexes down to a block, then an offset inside it. */
export type DocProbe = { path: number[]; offset: number };
/** A position in the raw view: zero-based line and UTF-16 column. */
export type TextProbe = { line: number; col: number };

/** What the webview sends whenever the document is needed (§3.1). */
export type Snapshot = { kind: "delta"; delta: Delta } | { kind: "text"; text: string; dominant: Eol; exceptions: EolExceptions };

/**
 * `saveAs`: write with this encoding (WHATWG label or `utf-8-bom`); `utf8`, `overwrite`: the answers to
 * `needs-encoding-choice` and `needs-lossy-confirm`; `target`: Save As to the file chosen in the dialog
 * (a token: the page never names a file); `force`: overwrite a file another program changed (the
 * answer to `conflict`); `checkpointSeq`: the last recovery checkpoint the page sent before saving.
 */
export type SaveOptions = { saveAs?: string; utf8?: boolean; overwrite?: boolean; target?: string; force?: boolean; checkpointSeq?: number };

export type SaveResult =
  | { status: "saved"; encoding: string; bom: boolean; eol: Eol; warnings: FidelityWarning[]; rebase: ([number, string] | [number, string, number])[] | null; passes?: number; evicted?: number[]; folderChanged?: boolean; imagesLeftBehind?: number }
  | { status: "needs-encoding-choice"; chars: string[] }
  | { status: "needs-lossy-confirm" }
  | { status: "needs-path" }
  | { status: "conflict" }
  | { status: "error"; code: string; params?: Record<string, unknown> };

export type ToText = { text: string; dominant: Eol; exceptions: EolExceptions; warnings: FidelityWarning[]; probes?: TextProbe[] };
export type ToDoc = { doc: object; probes?: DocProbe[]; evicted?: number[] };

export interface Core {
  /** Formatted → raw: emit and guard; the probes come back as text positions. */
  toText(delta: Delta, probes?: DocProbe[]): Promise<ToText>;
  /** Raw → formatted: a new generation; the probes come back as positions in it. */
  toDoc(text: string, exceptions: EolExceptions, dominant: Eol, probes?: TextProbe[]): Promise<ToDoc>;
  /** Raw → formatted when the raw text did not change: positions only (§5.1 step 1). */
  mapUnchanged?(probes: TextProbe[]): Promise<DocProbe[]>;
  /** Emit, guard, encode, atomic write. */
  save(snapshot: Snapshot, options?: SaveOptions): Promise<SaveResult>;
  /** "Convert to UTF-8" (B9a): the next save writes the whole text as UTF-8; nothing is written now. */
  convertToUtf8?(): Promise<boolean>;
  /** The dirty flag changed (§8.7); the host shows it in the title. */
  setDirty?(dirty: boolean): void;
  /** The view was switched (Ctrl+/): the host keeps it for a reloaded page (review of M12). */
  setView?(view: "raw" | "formatted"): void;
  /** Paste of plain text (§6.7): Markdown parsed into nodes without sids (`parse_fragment`). */
  parseFragment?(text: string, defs?: string): Promise<object[]>;
  /** Copy as Markdown (§6.7): copied blocks written in the document's style, LF line endings. */
  fragmentMarkdown?(delta: Delta): Promise<string>;
}
