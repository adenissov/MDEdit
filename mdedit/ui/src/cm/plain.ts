// When the raw view shows plain text (ARCHITECTURE §6.9; 4-prototype/RESULTS.md P1): a document with
// a paragraph (a run of non-blank lines) above ~10 KB. In WebView2 the Markdown parser makes typing
// in such a paragraph take seconds per key; as plain text it stays under 50 ms.

import type { Text } from "@codemirror/state";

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
