// The core over Tauri commands (ARCHITECTURE §7.3): the application's implementation of `Core`.
// Large replies are raw JSON bytes (`tauri::ipc::Response`).

import { invoke } from "@tauri-apps/api/core";
import type { Eol, EolExceptions } from "./cm/eol.ts";
import type { Core, DocProbe, Opened, SaveOptions, SaveResult, Snapshot, TextProbe, ToDoc, ToText } from "./ipc.ts";
import type { Delta } from "./pm/delta.ts";

export type FileMeta = { path: string; name: string; encoding: string; bom: boolean; eol: Eol; mixedEol: boolean; readOnly: boolean; lossy: boolean };
export type SessionInfo = { file: FileMeta | null; mode: "formatted" | "raw"; rawReason: "large" | "cli" | null; error: string | null };

const decoder = new TextDecoder();

async function raw<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const reply = await invoke<ArrayBuffer | string | object>(cmd, args);
  if (reply instanceof ArrayBuffer) return JSON.parse(decoder.decode(reply)) as T;
  return (typeof reply === "string" ? JSON.parse(reply) : reply) as T;
}

export class TauriCore implements Core {
  sessionInit(): Promise<SessionInfo> {
    return invoke<SessionInfo>("session_init");
  }

  payload(): Promise<Opened> {
    return raw<Opened>("doc_payload");
  }

  toText(delta: Delta, probes: DocProbe[] = []): Promise<ToText> {
    return raw<ToText>("doc_to_text", { request: { delta, probes } });
  }

  toDoc(text: string, exceptions: EolExceptions, dominant: Eol, probes: TextProbe[] = []): Promise<ToDoc> {
    return raw<ToDoc>("text_to_doc", { request: { text, exceptions, dominant, probes } });
  }

  async mapUnchanged(probes: TextProbe[]): Promise<DocProbe[]> {
    return (await raw<{ probes: DocProbe[] }>("text_to_doc", { request: { unchanged: true, probes } })).probes;
  }

  save(snapshot: Snapshot, options: SaveOptions = {}): Promise<SaveResult> {
    return invoke<SaveResult>("doc_save", { request: { snapshot, saveAs: options.saveAs, utf8: options.utf8, overwrite: options.overwrite } });
  }

  /** Numbers the flips, so Rust can drop one that overtakes a newer one (review F8). */
  private dirtySeq = 0;

  setDirty(dirty: boolean): void {
    void invoke("session_set_dirty", { dirty, seq: ++this.dirtySeq });
  }

  windowReady(): Promise<void> {
    return invoke("window_ready");
  }
}
