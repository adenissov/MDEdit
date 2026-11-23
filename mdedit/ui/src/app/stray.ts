// The text of the stray-bytes info bar (F-3, contract B9a): how many characters are in another
// encoding and on which lines (the first ten, then "…"). The number of characters decides
// "character" or "characters", the number of lines "line" or "lines" (review of M12).

import type { FileMeta } from "../ipc-tauri.ts";
import { t } from "../strings/index.ts";

export function strayBarText(file: Pick<FileMeta, "stray" | "strayLines" | "strayEncoding">): string {
  const lines = file.strayLines ?? [];
  const shown = lines.join(", ") + (lines.length >= 10 ? ", …" : "");
  const key = file.stray === 1 ? "bar.stray.oneChar" : lines.length === 1 ? "bar.stray.one" : "bar.stray";
  return t(key, { count: file.stray, lines: shown, encoding: file.strayEncoding ?? "windows-1252" });
}
