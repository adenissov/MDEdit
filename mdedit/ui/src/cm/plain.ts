// When the raw view shows plain text (ARCHITECTURE §6.9; 4-prototype/RESULTS.md P1): a document with
// a paragraph (a run of non-blank lines) above ~10 KB. In WebView2 the Markdown parser makes typing
// in such a paragraph take seconds per key; as plain text it stays under 50 ms.

import type { ChangeSet, Text } from "@codemirror/state";
import type { FileLanguage } from "./filelang.ts";

/** Above this many characters in one paragraph the raw view drops the Markdown language. */
export const PLAIN_TEXT_PARAGRAPH = 10_000;

/** The length of the longest run of non-blank lines, in characters (line breaks included). */
export function longestParagraph(doc: Text): number {
  let longest = 0;
  let run = 0;
  for (const it = doc.iterLines(); !it.next().done; ) {
    if (it.value.trim() === "") run = 0;
    else {
      run += it.value.length + 1;
      if (run > longest) longest = run;
    }
  }
  return longest;
}

export const plainTextFor = (doc: Text): boolean => longestParagraph(doc) > PLAIN_TEXT_PARAGRAPH;

// ---- code files (V-10, CR-009) -------------------------------------------------------------------
//
// Measured in M14 (6-milestones/M14-REPORT.md, typing latency, Event Timing p95, F-10's limit 50 ms):
// - One very long line is the worst case: a 500 KB line of JSON or minified JavaScript, coloured,
//   took 0.6 to 4 s per key, because CodeMirror draws a line whole and the colours split it into many
//   thousand pieces. As plain text the same line types like plain Markdown.
// - Many short lines: 500 KB typed at 32 to 48 ms in every language but YAML (48 to 56 ms); at 1 MB
//   JSON stayed at 32 to 40 ms, SQL gave 32 and 56 ms, the others 48 to 56 ms; at 2 MB every language
//   reached 48 to 64 ms.
// So a code file is plain text above one line of PLAIN_CODE_LINE characters, or above its language's
// size, PLAIN_CODE_SIZE. No coloured size under a limit was measured at 56 ms or more; 48 ms occurs
// (JavaScript and Rust at 500 KB). JSON kept 32 to 40 ms at 1 MB; SQL's 56 ms at 1 MB gives it
// 512 KiB; JavaScript, XML and Python measured 48 ms at 1 MB (one run each), so 512 KiB is cautious
// there; YAML, the slowest parser, gets 256 KiB.

/** Above this many characters in one line a code file is shown as plain text. */
export const PLAIN_CODE_LINE = 10_000;

/** Above this many characters a code file of the language is shown as plain text. */
export type CodeLanguage = Exclude<FileLanguage, "markdown">;
export const PLAIN_CODE_SIZE: Record<CodeLanguage, number> = {
  json: 1_048_576,
  sql: 524_288,
  javascript: 524_288,
  xml: 524_288,
  python: 524_288,
  rust: 524_288,
  yaml: 262_144,
};

/** The length of the longest line, in characters. */
export function longestLine(doc: Text): number {
  let longest = 0;
  for (const it = doc.iterLines(); !it.next().done; ) if (it.value.length > longest) longest = it.value.length;
  return longest;
}

/**
 * A file shown as plain text is coloured again only below this share of a limit (review of M14, L4):
 * typing back and forth across a limit then does not colour and un-colour the whole file at each
 * crossing (one slow key each). Between the two, the raw view keeps what it shows.
 */
export const PLAIN_MARGIN = 0.95;

/** The size and line limits that apply now: the limits themselves while coloured, PLAIN_MARGIN of them while plain. */
export function plainLimits(lang: CodeLanguage, plainNow: boolean): { size: number; line: number } {
  const m = plainNow ? PLAIN_MARGIN : 1;
  return { size: Math.floor(PLAIN_CODE_SIZE[lang] * m), line: Math.floor(PLAIN_CODE_LINE * m) };
}

/**
 * A code file (V-10) shown as plain text: over its language's size, or with a line longer than
 * PLAIN_CODE_LINE. `plainNow`: it is plain text now, so the margin applies (L4).
 */
export function plainCodeFor(doc: Text, lang: CodeLanguage, plainNow = false): boolean {
  const limit = plainLimits(lang, plainNow);
  if (doc.length > limit.size) return true;
  return doc.length > limit.line && longestLine(doc) > limit.line;
}

/** A change this large (characters inserted or removed) may flip a code file's plain-text rule. */
export const PLAIN_RECHECK_CHANGE = 1_000;

/** An insert or removal over PLAIN_RECHECK_CHANGE characters (a paste, Reload, recovery). */
export function bigChange(changes: ChangeSet): boolean {
  let big = false;
  changes.iterChanges((fromA, toA, fromB, toB) => {
    if (toA - fromA > PLAIN_RECHECK_CHANGE || toB - fromB > PLAIN_RECHECK_CHANGE) big = true;
  });
  return big;
}

/**
 * After an edit of a code file (review of M14, M1): may the plain-text rule's answer have changed?
 * Cheap: a large insert or removal (a paste, Reload, recovery), the document's length crossing the
 * size limit that applies now (`plainLimits`), or a changed line crossing the line limit that applies
 * now: while coloured, a line where a change starts or ends now longer than PLAIN_CODE_LINE (typed
 * long, or a short paste with a line break; review of M14, N4); while plain, a line that was over the
 * margin and now is under it, in a file under the size margin (shortened key by key; N6). Only then is
 * `plainCodeFor` run again.
 */
export function plainRecheckNeeded(before: Text, changes: ChangeSet, after: Text, lang: CodeLanguage, plainNow: boolean): boolean {
  if (changes.empty) return false;
  const limit = plainLimits(lang, plainNow);
  if (before.length > limit.size !== after.length > limit.size) return true;
  if (bigChange(changes)) return true;
  let line = false;
  changes.iterChanges((fromA, toA, fromB, toB) => {
    if (line) return;
    const longAfter = Math.max(after.lineAt(fromB).length, after.lineAt(toB).length) > limit.line;
    if (!plainNow) line = longAfter;
    else if (after.length <= limit.size && !longAfter) line = Math.max(before.lineAt(fromA).length, before.lineAt(toA).length) > limit.line;
  });
  return line;
}
