import { EditorState as RawState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { emphasisStyle, rawCodeBlock, rawEmphasis, rawIndent, rawInsertLines, rawLinePrefix, rawLink, rawWrap } from "./cm/format";
import { Text } from "@codemirror/state";
import { createRawState, findReplace as rawFindReplace, rawMatches, rawSnapshot } from "./cm/raw";
import type { RawCommand } from "./cm/raw";
import en from "./strings/en.json";
import { label } from "./strings/index";
import { MENUS, menuCommands } from "./shell/menus";
import type { MenuEntry } from "./shell/menus";
import { isAccessKey } from "./shell/keys";
import { changedSettings } from "./shell/registry";
import { COMMANDS, commandForKey, keyMatches, shortcutText } from "./shell/registry";

const strings = en as Record<string, string>;

/** The label keys of a menu's entries (commands and sub-menus). */
function labels(items: MenuEntry[]): string[] {
  return items.filter((e) => e !== "-").map((e) => (typeof e === "string" ? COMMANDS.get(e)!.label : e.label));
}

describe("menus (UI-1, UI-7)", () => {
  it("hold exactly the items UI-1 lists, each a known command", () => {
    const names = (id: string) => labels(MENUS.find((m) => m.id === id)!.items).map((k) => label(k).text.replace(/…$/, ""));
    expect(MENUS.map((m) => label(m.label).text)).toEqual(["File", "Edit", "Format", "Insert", "View", "Help"]);
    expect(names("file")).toEqual(expect.arrayContaining(["New", "Open", "Open Recent", "Save", "Save As", "Export", "Page Setup", "Print", "Settings", "Exit"]));
    expect(names("edit")).toEqual(expect.arrayContaining(["Undo", "Redo", "Cut", "Copy", "Paste", "Paste as Plain Text", "Select All", "Find", "Replace"]));
    expect(names("format")).toEqual(expect.arrayContaining(["Normal", "Heading 1", "Heading 6", "Bold", "Italic", "Strikethrough", "Underline", "Subscript", "Superscript", "Inline Code", "Quote", "Bullet List", "Numbered List", "Task List", "Indent", "Outdent", "Table", "Clear Formatting"]));
    expect(names("insert")).toEqual(["Link", "Image", "Table", "Code Block", "Math", "Diagram", "Alert", "Footnote", "Horizontal Rule", "Front Matter"]);
    expect(names("view")).toEqual(expect.arrayContaining(["Formatted", "Raw", "Zoom In", "Zoom Out", "Reset Zoom", "Theme", "Line Numbers", "Word Wrap", "Toolbar", "Status Bar"]));
    expect(names("help")).toEqual(["Keyboard Shortcuts", "About MDEdit"]);
    for (const id of menuCommands()) expect(COMMANDS.has(id), id).toBe(true);
  });

  it("give every item an access key, unique within its menu", () => {
    const check = (name: string, items: MenuEntry[]) => {
      const keys = labels(items).map((k) => label(k).key);
      expect(keys.every((k) => k !== null), `${name}: ${labels(items).filter((k) => !label(k).key)}`).toBe(true);
      expect(new Set(keys).size, `${name}: ${keys}`).toBe(keys.length);
      for (const e of items) if (typeof e === "object" && "submenu" in e) check(e.submenu, e.items);
    };
    check("menu bar", MENUS.map((m) => m.label as MenuEntry).map((l) => ({ dynamic: "recent", label: l as string }) as MenuEntry));
    for (const m of MENUS) check(m.id, m.items);
  });

  it("have every label, and every string has a value", () => {
    for (const c of COMMANDS.values()) expect(strings[c.label], c.label).toBeTruthy();
    for (const [k, v] of Object.entries(strings)) expect(typeof v === "string" && v.length > 0, k).toBe(true);
  });

  it("give the context menu's items access keys that clash neither with each other nor with WebView2's Cut, Copy, Paste", () => {
    const ids = ["edit.pastePlain", "link.edit", "link.open", "link.remove", "image.properties", "table.rowAbove", "table.rowBelow", "table.colLeft", "table.colRight", "table.deleteRow", "table.deleteCol", "table.delete"];
    const keys = [...ids.map((id) => label(COMMANDS.get(id)!.label).key), label("menu.table.align").key, label("menu.alert.type").key];
    expect(keys.every((k) => k !== null)).toBe(true);
    expect(new Set([...keys, "t", "c", "p"]).size, String(keys)).toBe(keys.length + 3);
  });

  it("show shortcuts that do not collide", () => {
    const seen = new Map<string, string>();
    for (const c of COMMANDS.values()) {
      if (c.native || c.id === "view.formatted" || c.id === "view.raw") continue;
      for (const k of c.keys ?? []) {
        expect(seen.get(k), `${k}: ${c.id} and ${seen.get(k)}`).toBeUndefined();
        seen.set(k, c.id);
      }
    }
    expect(shortcutText(COMMANDS.get("view.zoomIn")!)).toBe("Ctrl+Plus");
  });
});

describe("keys (§5.5)", () => {
  const ev = (key: string, code: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) => ({ key, code, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, altKey: !!mods.alt, metaKey: false });
  it("match letters by key and digits and punctuation by the physical key", () => {
    expect(keyMatches("Ctrl+B", ev("b", "KeyB", { ctrl: true }))).toBe(true);
    expect(keyMatches("Ctrl+B", ev("b", "KeyB", { ctrl: true, shift: true }))).toBe(false);
    expect(keyMatches("Ctrl+Shift+7", ev("&", "Digit7", { ctrl: true, shift: true }))).toBe(true);
    expect(keyMatches("Ctrl+Shift+.", ev(">", "Period", { ctrl: true, shift: true }))).toBe(true);
    expect(keyMatches("Ctrl+/", ev("/", "Slash", { ctrl: true }))).toBe(true);
    expect(keyMatches("Ctrl+=", ev("=", "Equal", { ctrl: true }))).toBe(true);
    expect(keyMatches("Ctrl+0", ev("0", "Digit0", { ctrl: true }))).toBe(true);
  });
  it("find the command of GitHub's and Typora's shortcuts", () => {
    const of = (key: string, code: string, mods: { ctrl?: boolean; shift?: boolean }) => commandForKey(ev(key, code, mods) as KeyboardEvent)?.id;
    expect(of("e", "KeyE", { ctrl: true })).toBe("format.code");
    expect(of("k", "KeyK", { ctrl: true })).toBe("insert.link");
    expect(of("*", "Digit8", { ctrl: true, shift: true })).toBe("format.bulletList");
    expect(of("3", "Digit3", { ctrl: true })).toBe("format.h3");
    expect(of("0", "Digit0", { ctrl: true })).toBe("format.paragraph");
    expect(of("/", "Slash", { ctrl: true })).toBe("view.toggle");
    expect(of("+", "Equal", { ctrl: true, shift: true })).toBe("view.zoomIn");
    expect(of("-", "Minus", { ctrl: true })).toBe("view.zoomOut");
    // The editors' own: never intercepted.
    expect(of("c", "KeyC", { ctrl: true })).toBeUndefined();
    expect(of("v", "KeyV", { ctrl: true, shift: true })).toBeUndefined();
  });
});

describe("keys on other keyboard layouts (review F1)", () => {
  // key / code pairs as Chromium reports them with Ctrl (and Shift) held.
  const ev = (key: string, code: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) =>
    ({ key, code, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, altKey: !!mods.alt, metaKey: false }) as KeyboardEvent;
  const of = (key: string, code: string, mods: { ctrl?: boolean; shift?: boolean } = { ctrl: true }) => commandForKey(ev(key, code, mods))?.id;

  it("Russian: Ctrl+letter is the physical key (Ctrl+S, Ctrl+Z, Ctrl+B, Ctrl+F, Ctrl+K …)", () => {
    expect(of("ы", "KeyS")).toBe("file.save");
    expect(of("я", "KeyZ")).toBe("edit.undo");
    expect(of("н", "KeyY")).toBe("edit.redo");
    expect(of("и", "KeyB")).toBe("format.bold");
    expect(of("а", "KeyF")).toBe("edit.find");
    expect(of("л", "KeyK")).toBe("insert.link");
    expect(of("Ч", "KeyX", { ctrl: true, shift: true })).toBe("format.strike");
    expect(of(".", "Slash")).toBe("view.toggle");
    expect(of("=", "Equal")).toBe("view.zoomIn");
    expect(of("-", "Minus")).toBe("view.zoomOut");
    // The editors' own keys stay theirs.
    expect(of("с", "KeyC")).toBeUndefined();
    expect(of("м", "KeyV")).toBeUndefined();
  });

  it("Spanish and German: Ctrl+Minus zooms out, Ctrl+Plus zooms in, wherever - and + are", () => {
    // Spanish: "-" is where "/" is on a US keyboard, "+" where "]" is.
    expect(of("-", "Slash")).toBe("view.zoomOut");
    expect(of("+", "BracketRight")).toBe("view.zoomIn");
    // German: the same positions; "/" is Shift+7, so Ctrl+Shift+7 stays Numbered List.
    expect(of("/", "Digit7", { ctrl: true, shift: true })).toBe("format.orderedList");
    expect(of("/", "NumpadDivide")).toBe("view.toggle");
    expect(of("+", "NumpadAdd")).toBe("view.zoomIn");
    // German Z and Y swap places: the letters follow the layout, as in ProseMirror and CodeMirror.
    expect(of("z", "KeyY")).toBe("edit.undo");
    expect(of("y", "KeyZ")).toBe("edit.redo");
  });

  it("French: digits are the physical keys (Ctrl+1 types &)", () => {
    expect(of("&", "Digit1")).toBe("format.h1");
    expect(of("à", "Digit0")).toBe("format.paragraph");
  });

  it("access keys: the letter typed, else the physical key", () => {
    expect(isAccessKey(ev("а", "KeyF", { alt: true }), "f")).toBe(true);
    expect(isAccessKey(ev("f", "KeyF"), "f")).toBe(true);
    expect(isAccessKey(ev("ф", "KeyA"), "ф")).toBe(true);
    expect(isAccessKey(ev("e", "KeyF"), "f")).toBe(false);
  });
});

function run(text: string, from: number, to: number, c: RawCommand): { text: string; sel: [number, number] } {
  let state: RawState = createRawState(text, "LF", []);
  state = state.update({ selection: { anchor: from, head: to } }).state;
  c({ state, dispatch: (tr) => (state = tr.state) });
  return { text: state.doc.toString(), sel: [state.selection.main.from, state.selection.main.to] };
}

describe("raw-view formatting (§6.6)", () => {
  it("wraps and unwraps the selection", () => {
    expect(run("a word b", 2, 6, rawWrap("**"))).toEqual({ text: "a **word** b", sel: [4, 8] });
    expect(run("a **word** b", 4, 8, rawWrap("**"))).toEqual({ text: "a word b", sel: [2, 6] });
    expect(run("a **word** b", 2, 10, rawWrap("**"))).toEqual({ text: "a word b", sel: [2, 6] });
    expect(run("ab", 1, 1, rawWrap("<ins>", "</ins>")).text).toBe("a<ins></ins>b");
  });
  it("sets and toggles line prefixes", () => {
    expect(run("one\ntwo", 0, 7, rawLinePrefix("heading", 2)).text).toBe("## one\n## two");
    expect(run("## one", 0, 0, rawLinePrefix("heading", 2)).text).toBe("one");
    expect(run("# one", 0, 0, rawLinePrefix("heading", 3)).text).toBe("### one");
    expect(run("# one", 0, 0, rawLinePrefix("paragraph")).text).toBe("one");
    expect(run("a\nb", 0, 3, rawLinePrefix("ordered")).text).toBe("1. a\n2. b");
    expect(run("- a\n- b", 0, 7, rawLinePrefix("bullet")).text).toBe("a\nb");
    expect(run("- a", 0, 0, rawLinePrefix("task")).text).toBe("- [ ] a");
    expect(run("a", 0, 0, rawLinePrefix("quote")).text).toBe("> a");
    expect(run("> a", 0, 0, rawLinePrefix("quote")).text).toBe("a");
  });
  it("inserts links, fences and lines", () => {
    expect(run("see here", 4, 8, rawLink("here", "https://x.y")).text).toBe("see [here](https://x.y)");
    expect(run("a\nb", 0, 3, rawCodeBlock).text).toBe("```\na\nb\n```");
    expect(run("text", 2, 2, rawInsertLines("---")).text).toBe("text\n\n---");
  });
  it("inserts a block so that it stands alone and its neighbours keep their meaning (review F2)", () => {
    // On the blank line under a paragraph: not a setext underline.
    expect(run("Para one.\n\nPara two.\n", 10, 10, rawInsertLines("---")).text).toBe("Para one.\n\n---\n\nPara two.\n");
    // On a paragraph line with a paragraph right below it.
    expect(run("one\ntwo", 1, 1, rawInsertLines("---")).text).toBe("one\n\n---\n\ntwo");
    // On the first line, which is blank; at the end.
    expect(run("\nnext", 0, 0, rawInsertLines("---")).text).toBe("---\n\nnext");
    expect(run("last", 4, 4, rawInsertLines("> [!NOTE]\n> ")).text).toBe("last\n\n> [!NOTE]\n> ");
    // An alert right above a paragraph line would take it in (lazy continuation): a blank line between.
    expect(run("a\n\nb", 2, 2, rawInsertLines("> [!NOTE]\n> ")).text).toBe("a\n\n> [!NOTE]\n> \n\nb");
  });
  it("turns lines into quotes and lists without pulling in or leaking into their neighbours (review F2)", () => {
    expect(run("a\nb\nc", 2, 3, rawLinePrefix("quote")).text).toBe("a\n\n> b\n\nc");
    expect(run("a\nb\nc", 2, 3, rawLinePrefix("bullet")).text).toBe("a\n\n- b\n\nc");
    expect(run("- a\nb", 4, 5, rawLinePrefix("bullet")).text).toBe("- a\n- b");
    expect(run("> a\n> b\n> c", 6, 7, rawLinePrefix("quote")).text).toBe("> a\n\nb\n> c");
    expect(run("# T\n---", 0, 0, rawLinePrefix("paragraph")).text).toBe("T\n\n---");
  });
  it("writes what the button says on edge cases (review F6)", () => {
    // Italic next to bold is not "already italic".
    expect(run("__x__", 2, 3, rawWrap("_")).text).toBe("___x___");
    // The selection is trimmed.
    expect(run("one two", 0, 4, rawWrap("**")).text).toBe("**one** two");
    expect(run("Para.\n", 0, 6, rawWrap("**")).text).toBe("**Para.**\n");
    // Link text and address escaped.
    expect(run("x", 0, 1, rawLink("a]b", "u v)")).text).toBe("[a\\]b](<u v)>)");
    // A fence longer than the fences inside.
    expect(run("```\ncode\n```", 0, 12, rawCodeBlock).text).toBe("````\n```\ncode\n```\n````");
    // A heading inside a list item goes after the marker.
    expect(run("  - item", 4, 4, rawLinePrefix("heading", 2)).text).toBe("  - ## item");
    // Indent: only list items, by their parent's marker width; a paragraph is left alone.
    expect(run("para", 0, 0, rawIndent(1)).text).toBe("para");
    expect(run("1. a\n2. b", 6, 6, rawIndent(1)).text).toBe("1. a\n   2. b");
    expect(run("- a\n  - b", 6, 6, rawIndent(-1)).text).toBe("- a\n- b");
  });
  it("writes emphasis in the document's style: * and ** (CMD-1) unless it uses _ and __", () => {
    expect(emphasisStyle(Text.of(["plain"]))).toEqual({ italic: "*", bold: "**" });
    expect(emphasisStyle(Text.of(["an _em_ and _more_ and __strong__"]))).toEqual({ italic: "_", bold: "__" });
    expect(run("a word", 2, 6, rawEmphasis("italic")).text).toBe("a *word*");
    expect(run("_x_ word", 4, 8, rawEmphasis("italic")).text).toBe("_x_ _word_");
  });
  it("is one undo entry per command", async () => {
    const { undo } = await import("@codemirror/commands");
    let state: RawState = createRawState("a word", "LF", []);
    state = state.update({ selection: { anchor: 2, head: 6 } }).state;
    rawWrap("**")({ state, dispatch: (tr) => (state = tr.state) });
    undo({ state, dispatch: (tr) => (state = tr.state) });
    expect(state.doc.toString()).toBe("a word");
  });
});

describe("find (CMD-9)", () => {
  it("replaces the match at or after the caret, wrapping round", () => {
    const text = "cat, cat, cat";
    expect(run(text, 0, 0, rawFindReplace({ find: "cat", with: "dog", all: false, from: 3 })).text).toBe("cat, dog, cat");
    expect(run(text, 0, 0, rawFindReplace({ find: "cat", with: "dog", all: false, from: 12 })).text).toBe("dog, cat, cat");
    expect(run(text, 0, 0, rawFindReplace({ find: "cat", with: "dog", all: false })).text).toBe("dog, cat, cat");
    expect(rawMatches("a(b", { find: "(", with: "", regex: true })).toBeNull();
    expect(rawMatches("Cat cat", { find: "cat", with: "", matchCase: true })?.map((m) => m[0])).toEqual([4]);
  });
  it("raw-view regular expressions: lookarounds, ^ and $ per line, groups, line endings kept (review F5)", () => {
    expect(run("foobar foobaz", 0, 0, rawFindReplace({ find: "foo(?=bar)", with: "X", regex: true })).text).toBe("Xbar foobaz");
    expect(run("# a\n# b", 0, 0, rawFindReplace({ find: "^# ", with: "## ", regex: true })).text).toBe("## a\n## b");
    expect(run("one two", 0, 0, rawFindReplace({ find: "(?<w>\\w+) (\\w+)", with: "$2 $<w> [$&] $$", regex: true })).text).toBe("two one [one two] $");
    // A line break the replacement puts back keeps its own ending: line 0 ends in LF in a CRLF file.
    let state: RawState = createRawState("a\nb\nc\nd", "CRLF", [[0, "LF"]]);
    rawFindReplace({ find: "(a\\n)b", with: "$1B", regex: true })({ state, dispatch: (tr) => (state = tr.state) });
    expect(rawSnapshot(state)).toEqual({ text: "a\nB\nc\nd", dominant: "CRLF", exceptions: [[0, "LF"]] });
  });
});

describe("the Settings dialog writes back only what it changed (review CF4)", () => {
  const before = {
    theme: "system", zoom: 1, showToolbar: true, showStatusBar: true, raw: { lineNumbers: true, wordWrap: true },
    convertTyping: true, imagesFolder: "images", alwaysLoadRemote: false,
    pageSetup: { size: "a4", landscape: false, margins: [20, 20, 20, 20], header: false, footer: false },
  } as const;
  const { pageSetup: _, ...unchanged } = structuredClone(before) as unknown as typeof before & { raw: { lineNumbers: boolean; wordWrap: boolean } };
  it("nothing changed: nothing is written, so a zoom or theme changed meanwhile stays", () => {
    expect(changedSettings(structuredClone(before) as never, unchanged as never)).toEqual({});
  });
  it("one field and one raw-view field changed: only those", () => {
    expect(changedSettings(structuredClone(before) as never, { ...unchanged, showToolbar: false, raw: { lineNumbers: false, wordWrap: true } } as never)).toEqual({ showToolbar: false, raw: { lineNumbers: false } });
  });
});
