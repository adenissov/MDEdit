// Code colours (ARCHITECTURE §6.1, §6.4): the Lezer parsers of the CodeMirror language packages and
// `highlightTree`, mapped to GitHub's `pl-*` token classes, which `github-markdown-css` colours in
// light and dark. One engine for the formatted view, the source editors and (milestone 8) exports.
// A language's parser is loaded the first time a code block names it.

import { LanguageDescription } from "@codemirror/language";
import type { Language } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { classHighlighter, highlightTree } from "@lezer/highlight";

/** `tok-*` classes of the class highlighter → GitHub's `pl-*` classes; the first match wins. */
const PL: [string, string][] = [
  ["tok-comment", "pl-c"],
  ["tok-string2", "pl-s"],
  ["tok-string", "pl-s"],
  ["tok-regexp", "pl-sr"],
  ["tok-number", "pl-c1"],
  ["tok-bool", "pl-c1"],
  ["tok-atom", "pl-c1"],
  ["tok-literal", "pl-c1"],
  ["tok-keyword", "pl-k"],
  ["tok-operator", "pl-k"],
  ["tok-definition", "pl-en"],
  ["tok-function", "pl-en"],
  ["tok-className", "pl-en"],
  ["tok-typeName", "pl-en"],
  ["tok-macroName", "pl-en"],
  ["tok-propertyName", "pl-c1"],
  ["tok-tagName", "pl-ent"],
  ["tok-attributeName", "pl-e"],
  ["tok-meta", "pl-c1"],
  ["tok-heading", "pl-mh"],
  ["tok-emphasis", "pl-mi"],
  ["tok-strong", "pl-mb"],
  ["tok-link", "pl-corl"],
  ["tok-url", "pl-corl"],
  ["tok-inserted", "pl-mi1"],
  ["tok-deleted", "pl-md"],
  ["tok-invalid", "pl-ii"],
  ["tok-variableName", "pl-smi"],
];

export function plClass(tok: string): string | null {
  const parts = tok.split(" ");
  for (const [k, v] of PL) if (parts.includes(k)) return v;
  return null;
}

const loaded = new Map<string, Language | null>();
const loading = new Map<string, Promise<Language | null>>();

/** The language an info string names (its first word), as in GitHub's highlighter. */
export function languageName(info: string): string {
  return (info.trim().split(/\s+/)[0] ?? "").replace(/^\{\.?|\}$/g, "").toLowerCase();
}

function describe(name: string): LanguageDescription | null {
  return name ? LanguageDescription.matchLanguageName(languages, name, true) : null;
}

/** The language's parser if loaded; `undefined` while it loads (`onLoad` is called then), `null` for none. */
export function languageFor(info: string, onLoad?: () => void): Language | null | undefined {
  const name = languageName(info);
  if (!name) return null;
  if (loaded.has(name)) return loaded.get(name)!;
  const desc = describe(name);
  if (!desc) {
    loaded.set(name, null);
    return null;
  }
  if (!loading.has(name)) {
    loading.set(
      name,
      desc.load().then(
        (s) => {
          loaded.set(name, s.language);
          return s.language;
        },
        () => {
          loaded.set(name, null);
          return null;
        },
      ),
    );
  }
  void loading.get(name)!.then(() => onLoad?.());
  return undefined;
}

/** Loads a language (tests and the source editors). */
export async function loadLanguage(info: string): Promise<Language | null> {
  const now = languageFor(info);
  if (now !== undefined) return now;
  return loading.get(languageName(info)) ?? null;
}

export type Token = { from: number; to: number; cls: string };

/** The coloured ranges of `text` in `language`. */
export function highlight(text: string, language: Language): Token[] {
  const out: Token[] = [];
  if (text.length > 200_000) return out;
  const tree = language.parser.parse(text);
  highlightTree(tree, classHighlighter, (from, to, classes) => {
    const cls = plClass(classes);
    if (cls) out.push({ from, to, cls });
  });
  return out;
}

/** Common languages for the code block's language picker (CMD-16); any other name may be typed. */
export const COMMON_LANGUAGES = ["bash", "c", "cpp", "csharp", "css", "diff", "go", "html", "java", "javascript", "json", "kotlin", "markdown", "php", "powershell", "python", "ruby", "rust", "shell", "sql", "swift", "toml", "typescript", "xml", "yaml"];
