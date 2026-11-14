// CodeMirror for the nested source editors (loaded with the first one opened).

import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { EditorState } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import type { SourceKind } from "./source.ts";

export { EditorState, EditorView };

const LANGUAGE: Record<SourceKind, string | null> = { math: "latex", diagram: null, html: "html", yaml: "yaml", markdown: "markdown", text: null };

type Hooks = { onChange(text: string): void; onDone(toEditor: boolean): void; onBlur(): void };

/** The editor's extensions; the language (YAML, HTML, LaTeX) is loaded first. */
export async function extensions(kind: SourceKind, label: string, singleLine: boolean, hooks: Hooks): Promise<Extension[]> {
  const name = LANGUAGE[kind];
  const desc = name ? LanguageDescription.matchLanguageName(languages, name, true) : null;
  const support = desc ? await desc.load().catch(() => null) : null;
  return [
    history(),
    keymap.of([
      { key: "Escape", run: () => (hooks.onDone(true), true) },
      { key: "Mod-Enter", run: () => (hooks.onDone(true), true) },
      ...(singleLine ? [{ key: "Enter", run: () => (hooks.onDone(true), true) }] : []),
      indentWithTab,
      ...defaultKeymap,
      ...historyKeymap,
    ]),
    EditorView.lineWrapping,
    syntaxHighlighting(classHighlighter),
    support ?? [],
    EditorView.contentAttributes.of({ spellcheck: "false", "aria-label": label, "data-nested-editor": "", autocorrect: "off", autocapitalize: "off" }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) hooks.onChange(u.state.doc.toString());
      if (u.focusChanged && !u.view.hasFocus) hooks.onBlur();
    }),
  ];
}
