// The raw view's language (V-10, v0.12, CR-009): from the file's extension, case-insensitive, or,
// for a file with no extension or another one, from a clear sign in its first line (a `#!` line
// naming python or node, an `<?xml` declaration). Anything else, and an untitled document, is
// Markdown. Nothing else of the content is looked at.
//
// Security: the content only selects one name from this fixed list; only the first line is read,
// and only its first FIRST_LINE_LIMIT characters. No CodeMirror here, so it is cheap to load and test.

export type FileLanguage = "markdown" | "json" | "yaml" | "sql" | "javascript" | "xml" | "python" | "rust";

const BY_EXTENSION: Record<string, FileLanguage> = {
  md: "markdown",
  markdown: "markdown",
  json: "json",
  yaml: "yaml",
  yml: "yaml",
  sql: "sql",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  xml: "xml",
  xsd: "xml",
  xsl: "xml",
  xslt: "xml",
  svg: "xml",
  py: "python",
  pyw: "python",
  rs: "rust",
};

/** How much of the document the first-line check reads, in characters. */
export const FIRST_LINE_LIMIT = 256;

/** The first line of `head` (at most FIRST_LINE_LIMIT characters), without a byte order mark. */
export function firstLine(head: string): string {
  const s = head.slice(0, FIRST_LINE_LIMIT + 1).replace(/^﻿/, "");
  const end = s.search(/[\r\n]/);
  return (end < 0 ? s : s.slice(0, end)).slice(0, FIRST_LINE_LIMIT);
}

/** The extension of the file name (after the last dot of the last path part), lower case. */
function extensionOf(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** The program a `#!` line runs: the first word's base name, or for `env` the first word after its options. */
function interpreter(line: string): string | null {
  if (!line.startsWith("#!")) return null;
  const words = line.slice(2).trim().split(/\s+/).filter(Boolean);
  const base = (w: string) => (w.split(/[\\/]/).pop() ?? "").replace(/\.exe$/i, "");
  let prog = words.length ? base(words[0]) : "";
  if (prog === "env") prog = base(words.slice(1).find((w) => !w.startsWith("-") && !w.includes("=")) ?? "");
  return prog || null;
}

function bySign(line: string): FileLanguage | null {
  const prog = interpreter(line);
  if (prog !== null) {
    if (/^python[0-9.]*$/.test(prog)) return "python";
    if (prog === "node" || prog === "nodejs") return "javascript";
    return null;
  }
  // The XML declaration: `<?xml` then white space or the end of the declaration (not `<?xml-stylesheet`).
  if (/^<\?xml(\s|\?>|$)/.test(line)) return "xml";
  return null;
}

/**
 * The language of a document: `name` is its file name or path (null for an untitled document), `head`
 * the start of its text (only the first line, up to FIRST_LINE_LIMIT characters, is used).
 */
export function languageOfFile(name: string | null | undefined, head: string): FileLanguage {
  if (!name) return "markdown";
  const byExt = BY_EXTENSION[extensionOf(name)];
  if (byExt) return byExt;
  return bySign(firstLine(head)) ?? "markdown";
}

/** The name CodeMirror's language list (`@codemirror/language-data`) knows the language by, as a code block's info string. */
export const CODE_NAME: Record<Exclude<FileLanguage, "markdown">, string> = { json: "json", yaml: "yaml", sql: "sql", javascript: "javascript", xml: "xml", python: "python", rust: "rust" };
