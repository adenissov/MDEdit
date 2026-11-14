// Keys on any keyboard layout (review F1). Shortcuts and access keys are written with Latin letters
// ("Ctrl+B", "&File"). On a Latin layout the letter the layout produces is used (as ProseMirror's and
// CodeMirror's keymaps do, so Ctrl+Z is the key labelled Z on a German keyboard too); when the layout
// produces no Latin letter (Russian, Greek …) the physical key decides (`code`), as in Chrome, VS Code
// and Windows programs: Ctrl+S is the key where S is on a US keyboard.

import { plain } from "../strings/index.ts";

type KeyLike = Pick<KeyboardEvent, "key" | "code">;

const KEY_NAMES: Record<string, string> = { Ctrl: "key.ctrl", Shift: "key.shift", Alt: "key.alt", "=": "key.plus", "-": "key.minus", NumpadAdd: "key.numpadAdd", NumpadSubtract: "key.numpadSubtract", Tab: "key.tab", F4: "key.f4" };

/** A shortcut as the menus and dialogs show it, with key names from the strings file (review F11):
 *  "Ctrl+=" is "Ctrl+Plus", "Ctrl+NumpadAdd" is "Ctrl+Num +". */
export function keyText(spec: string): string {
  const parts = spec.split("+");
  const key = parts.pop() || "+";
  return [...parts, key].map((p) => (KEY_NAMES[p] ? plain(KEY_NAMES[p]) : p)).join("+");
}

/** The letter or digit of the physical key: "KeyB" → "b", "Digit7" → "7", "Numpad7" → "7". */
export function codeChar(e: Pick<KeyboardEvent, "code">): string | null {
  const m = /^(?:Key([A-Z])|Digit([0-9])|Numpad([0-9]))$/.exec(e.code ?? "");
  return m ? (m[1] ?? m[2] ?? m[3]).toLowerCase() : null;
}

/** The Latin letter a key press stands for in a shortcut: the layout's own letter when it is Latin,
 *  else the physical key's. */
export function shortcutLetter(e: KeyLike): string | null {
  if (/^[a-zA-Z]$/.test(e.key)) return e.key.toLowerCase();
  const c = codeChar(e);
  return c && /[a-z]/.test(c) ? c : null;
}

/** What a key press may mean as an access key: the character typed (a translated menu's own letter)
 *  and, when that is not a Latin letter or digit, the physical key's. */
export function accessKeys(e: KeyLike): string[] {
  const out: string[] = [];
  if (e.key.length === 1) out.push(e.key.toLowerCase());
  if (!/^[a-z0-9]$/i.test(e.key)) {
    const c = codeChar(e);
    if (c) out.push(c);
  }
  return out;
}

/** Whether a key press stands for access key `key`. */
export function isAccessKey(e: KeyLike, key: string | null | undefined): boolean {
  return !!key && accessKeys(e).includes(key.toLowerCase());
}
