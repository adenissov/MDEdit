# Milestone 6 report — shell

Date: 2026-11-14. Base: commit 92315c8 (with the coordinator's 63ec232 on top). Brief:
`6-milestones/BRIEF.md`. ARCHITECTURE §16 row 6: menu bar, toolbar, status bar, command registry,
native context menu bridge, find bar, settings, themes, zoom, strings file. **Ends with:** every
command of UI-1 reachable by keyboard; theme switch; zoom range.

## Carried into this milestone (task prompt)

| Item | Done | Where / test |
|---|---|---|
| WebView2's default context menu with Undo / Redo / Paste acting behind the editors (M4 gap) | Replaced by the edited native menu of §11.3: WebView2's spelling suggestions and Cut / Copy / Paste stay (they raise the page's clipboard events, so ProseMirror and CodeMirror handle them); Undo, Redo, Select All, Paste and Match Style, emoji, writing direction and every browser item are removed; the app's own items follow. The prototype's findings are followed: deferral with a 150 ms wait, leftover separators collapsed, suggestion items kept by name. The dark look, which the prototype left untested, is checked. | `crates/mdedit-platform/src/windows/contextmenu.rs`, `ui/src/shell/shell.ts` `contextItems`; e2e `context` (15 checks, real keys into the menu) |
| One-item File menu and status-bar stand-ins of milestone 5 | The full menu bar (UI-1) and status bar (UI-3) replace them, on the same commands: Save, Save As, Open, Open Recent, Save / Reopen with Encoding, Close and Exit call `FileOps` as before; the encoding and line-ending fields are the status bar's. | `ui/src/shell/menus.ts`, `shell/statusbar.ts`; e2e `keyboard`, and milestone 5's `enc` / `review` through the status-bar menus |
| All visible strings through `en.json`, ready for more languages | Every text of the window is in `ui/src/strings/en.json` (148 new keys): menus, commands, toolbar, status bar, find bar, dialogs, aria labels, alert titles, errors. The core's panic message became a code (`core-failed`); the new commands answer `{code, params}` (`clipboard`, `not-external`, `open-external`). The schema takes the alert titles from the window, so the contract driver needs no strings file. | `ui/src/strings/en.json`; Vitest `shell.test.ts` (every command has its label; every string non-empty; access keys unique per menu and in the context menu) |
| The page never names files (M5 review F5); test-only commands not in release (F6) | No new command takes a path. `settings_set` accepts only the six settings the page owns (checked, zoom clamped), never the recent list; `open_external` only http / https / mailto; `context_menu_spec` only labels and ids. `e2e_context_menu` is compiled only with the `e2e` feature. | `src-tauri/src/commands/settings.rs` (unit tests), `commands/shell.rs`; e2e `settings` ("the page's limits"); release `mdedit.exe` checked with `grep -a` (§3) |

## 1. Done

| Architecture | What was built | Where |
|---|---|---|
| §6.6 command registry | One registry for menus, toolbar, keys and context menus: id → label key (with `&` access key), shortcuts, `run`, `enabled`, `active`, `kind` (check / radio), `later` (built by a later milestone: shown disabled). `run` calls the editor model's own command through the `DocController` — `commands.ts` in formatted view, `cm/raw.ts` and the new `cm/format.ts` in raw view — the functions the contract driver uses. 87 commands; 80 are in the menus. | `ui/src/shell/registry.ts`, `ui/src/cm/format.ts` |
| §11.1 menu bar | HTML menu bar in the WAI-ARIA menubar pattern: Alt or F10 alone (decided on key-up, prototype P4) focuses it and underlines the access keys; Alt+letter opens a menu; Left / Right move between menus and in and out of sub-menus; Esc steps back; type-ahead; check and radio items; the items' enabled and checked states are computed when a menu opens (UI-5). Menus and items exactly as UI-1, plus milestone 5's file items and Edit > Line Endings (F-4). | `shell/menubar.ts`, `shell/menu.ts`, `shell/menus.ts` |
| §11.2 toolbar | One row in GitHub's order: Paragraph style list (Normal, Heading 1–6) · Bold, Italic, Strikethrough, Underline · Quote, Inline Code, Link · Bullet, Numbered, Task List · Table, Image (milestone 7, disabled) · Formatted / Raw at the right end. `role="toolbar"`, one tab stop, arrow keys; pressed states follow the caret once per frame (UI-5); the buttons never take the focus from the editor. View > Toolbar hides it. | `shell/toolbar.ts` |
| §11.2 status bar | Notice · Ln, Col (raw view) or the word count (formatted view, at most twice a second) · encoding (Save / Reopen with Encoding) · line endings (convert) · view mode (switch) · zoom (click: 100 %). View > Status Bar hides it. | `shell/statusbar.ts`, `shell.ts` `showStatus` |
| §11.3 context menu bridge | The page's `contextmenu` listener finds the target (table cell, link, image, top-level alert) and sends its items; Rust's `ContextMenuRequested` handler takes a deferral, keeps the spelling items and Cut / Copy / Paste, appends the items (sub-menus, radio items, enabled states, access keys), completes; a chosen item comes back as the `command` event. No menu where neither side has an item (menu bar, status bar). Shift+F10 opens it at the caret. | `mdedit-platform/src/windows/contextmenu.rs`, `src-tauri/src/docwin.rs`, `commands/shell.rs` |
| §6.7 Edit menu clipboard | Cut / Copy from a menu: the editor's own clipboard handlers (`execCommand` on the focused editor). Paste / Paste as Plain Text: `clipboard_read` (text and the "HTML Format" fragment, read in Rust) fed to ProseMirror's `pasteHTML` / `pasteText`, or one CodeMirror transaction. | `mdedit-platform/src/windows/clipboard.rs`, `shell.ts` `clipboard`, `paste` |
| §6.8 find bar | Find (Ctrl+F), Replace (Ctrl+H), match case, whole word, regular expression (raw view only), previous / next (Shift+Enter / Enter, F3), Replace (the current match), Replace All (one undo entry), the count, highlights in both views; the query survives a toggle. Matching is the model's (`findRanges`, `rawMatches`), the same as the contract's `find_replace`. | `shell/findbar.ts`, `pm/find.ts`, `cm/view.ts`, `commands.ts`, `cm/raw.ts` |
| §11.4 dialogs | Settings, Insert / Edit Link, Keyboard Shortcuts, About (HTML, modal; fields with access keys). | `shell/dialogs.ts`, `shell/dialog.ts` |
| §11.5 settings | `settings_set {patch}`: theme, zoom, toolbar, status bar, raw view line numbers and word wrap; validated, saved (other keys of the file kept), applied to every window, announced with `settings-changed`. `session_init` returns them with the version. | `src-tauri/src/commands/settings.rs` |
| §11.6 themes | Light, dark, follow Windows: Rust sets every window's theme (title bar, and WebView2's preferred colour scheme for the shared profile); the page and `github-markdown.css` follow `prefers-color-scheme`; both views, menus, dialogs, find bar, bars, status bar, title bar and the native context menu switch without a restart; new windows and the next start use it. | `settings.rs`, `docwin.rs`, `ui/src/app/window.css`, `shell.ts` `applyTheme` |
| §11.6 zoom | 50–400 % in browser steps (Ctrl+Plus / Minus, Ctrl+wheel, View menu, status bar, Settings); WebView2's zoom factor on every window, clamped in Rust; the chrome carries the inverse CSS zoom; saved. | `settings.rs`, `shell.ts` `zoomStep`, `menu.ts` (positions under zoom) |
| §9.4 remaining WebView2 settings | DevTools off in release builds; link status bubble, built-in error page, password saving, autofill and WebView2's own zoom control off. | `mdedit-platform/src/windows/mod.rs` `apply_webview_settings` |
| §6.9 raw view | Line numbers and word wrap from the settings (compartments). | `cm/view.ts`, `app/editor.ts` |
| §6.6 keys | One capture-phase handler: the menu bar's keys, the registry's shortcuts (§5.5), F3, F6 / Shift+F6 (menu bar, toolbar, find bar, editor, status bar), Esc closes the find bar; F5 / Ctrl+R / Ctrl+P do nothing. | `shell.ts` `onKey` |

## 2. "Ends with"

Shown on the real application (release build with the `e2e` feature), driven by WebdriverIO over
tauri-driver and Edge WebDriver (trusted key and pointer input into the page). WebView2's native
context menu is opened by a WebDriver right-click, read back with `e2e_context_menu`, pictured from
the screen, and answered with real keys (`os-keys.ps1`) only while the MDEdit window is in front.
Run: `node e2e/build.mjs`, then `node e2e/run6.mjs --evidence <dir>` from `mdedit/`. Evidence:
`6-milestones/evidence/M6/`.

Last run (`evidence/M6/e2e6-log.txt`, `e2e6-results.json`): **all 184 checks passed** (~4 min).

| Part | What is checked | Result |
|---|---|---|
| **Every command by keyboard** (UI-7; `keyboard`) | The page lists the menus' 80 commands with their access-key paths (`Shell.keyboardMap`, the registry's own data). The walk opens each one's menu by keys only — rotating Alt+letter, Alt then the letter, and F10 then the letter — presses the access keys of the sub-menu and the item, and checks that exactly that command ran (the shell's command log) and what it did: a window opened (and was closed), a dialog or the find bar opened (and was closed with Esc), the document changed (and Ctrl+Z took it back). Close and Exit, last, ask about the unsaved document and Cancel keeps the window. The 11 menu commands of milestones 7 and 8 are reached the same way and shown disabled; pressing their key runs nothing. Then every shortcut of the registry (31 shortcuts of 27 commands, including Ctrl+Shift+7 / 8 / ., Ctrl+0 … 6, Ctrl+/, the zoom keys with Shift and the keypad) runs its command; Ctrl+P runs nothing. The editors' own keys shown in the menus work: Ctrl+A, Ctrl+C / Ctrl+V, Ctrl+X, Tab / Shift+Tab. Edit > Copy, Paste and Paste as Plain Text through the menus paste through the editor (the plain paste without the bold). The commands found only in context menus are keyboard-reachable through Shift+F10 (in `context`). | 120 of 120 |
| **Theme switch** (V-7; `theme`) | Starts at "follow system" (Windows: light on this machine). View > Theme > Dark by keys, no restart: the formatted view, menu bar, toolbar, status bar, a menu, a dialog, the find bar and the raw view all take GitHub's dark colours (computed styles); the title bar is dark (`DWMWA_USE_IMMERSIVE_DARK_MODE`, `os-theme.ps1`); a new window (Ctrl+N) opens dark; choosing Light in that window turns the first one light too. Light, then Follow System: the same checks, the title bar follows Windows. The setting is saved; a new start opens dark. Pictures: `theme-{dark,light,system}-{formatted,raw,menu}.png`. | 18 of 18 |
| **Zoom range** (V-8; `zoom`) | Ctrl+Plus ×14: 400 % and no further (status "400%", `devicePixelRatio` ×4, heading and paragraph ×4 on screen, menu bar / toolbar / status bar the same physical size, a menu opens exactly under its name). Ctrl+Minus ×20: 50 % and no further, the document ×0.5, the chrome unchanged. Raw view at 200 %: line height ×2, chrome unchanged. Ctrl+wheel: one step (200 → 250 %). A click on the status-bar figure: 100 %. Saved (150 %); a new start opens at 150 %. Ctrl+0 leaves the zoom alone (Normal paragraph). Pictures: `zoom-400.png`, `zoom-50.png`, `zoom-raw-200.png`. | 13 of 13 |
| **Context menu** (UI-4, SP-2; `context`) | With the window in front: right-click on a misspelled word → WebView2's suggestion first, Cut / Copy / Paste, then Paste as Plain Text; no Undo, Redo, Select All, emoji or browser items; Enter chooses the suggestion, the word is corrected in the editor and Ctrl+Z takes it back. Table cell → the table items; B inserts a row below. **Shift+F10** opens the menu at the caret; B inserts a row (keyboard reach of the context commands). Link → Edit / Open / Remove; V removes the link. Alert → Alert Type ▸ Warning (Y, W). Status bar → no menu. Raw view → Paste as Plain Text, no Undo / Redo. Dark theme → a menu with the app's items, drawn dark (picture; *corrected by the review, F9: this check did not require the spelling suggestion; it does now, §9*). Pictures: `context-spelling-light.png`, `context-spelling-dark.png`, `context-table-light.png`. | 15 of 15 |
| **Find and replace** (CMD-9; `find`) | Ctrl+F focuses the bar; the count; Enter / Shift+Enter select the next / previous match; Alt+C match case; regex offered in raw view only; Ctrl+H, Replace (Alt+E) the current match, Esc + Ctrl+Z undoes it, Replace All (Alt+A), one Ctrl+Z undoes all; raw view: the query survives the toggle, a regular expression with `$1` replaces both matches. | 10 of 10 |
| **Settings and more** (§11.5, UI-5; `settings`) | Bold pressed in bold text, the heading list says Heading 1 in the title (UI-5); File > Settings by keys hides toolbar and status bar, turns line numbers on and word wrap off, saved; View menu switches them back; in raw view Ctrl+B, Ctrl+2 and the Bullet List button write `**`, `## `, `- ` and Ctrl+Z takes each back; the page cannot store other settings, open a `file:` or `C:\` link, or send a malformed menu; Help > Keyboard Shortcuts lists the shortcuts; a real Alt+F4 still closes the window. | 8 of 8 |

## 3. Gates

| Gate | Result |
|---|---|
| Runner (`--cases ../3-tests/suite --cases ../3-tests/holdout --properties`) | 409 of 409 cases pass; **must 0/828, should 0/180** (unchanged); P-01 … P-14 and P-17 ok (64 runs each); P-15, P-16 not implemented in the runner (as before) |
| `cargo test --workspace` | 109 passed, 0 failed, 1 ignored (the symbolic-link test of M5 review F10, as before) |
| `npm test` (ui) | 41 of 41 (5 files; milestone 5: 28); `npm run check` 0 errors, 0 warnings |
| `node drivers/coder-2/fuzz.ts` 1 / 2 / 3 | 488 saves each; 1 / 0 / 2 failures (`0393`; —; `0316`, `0470`): the same fidelity warnings as on the base, no crash, no new kind |
| `npm run tauri:build` | builds `target/release/mdedit.exe` (12,729,344 bytes; milestone 5: 12,504,064). `grep -a` finds none of `e2e_context_menu`, `e2e_dialog_answer`, `MDEDIT_E2E`, `allow-title` in it (the e2e executable contains them) |
| End-to-end, milestone 4 suite (`node e2e/run.mjs`) | all checks pass (flows 3 and 4, raw-view open, 500 KB paragraph p95 43.7 ms, toggle times, reloads); `evidence/M6/m4-suite-log.txt` |
| End-to-end, milestone 5 suite (`node e2e/run5.mjs`) | 217 of 217 (their status-bar menus now go through the new menu component); `evidence/M6/m5-suite-log.txt` |
| End-to-end, milestone 6 suite (`node e2e/run6.mjs`) | see §2 |

## 4. Tests added

- **Vitest** `ui/src/shell.test.ts` (12): the menus hold exactly UI-1's items; every item has an access key, unique in its menu (and sub-menu); the context menu's keys clash neither with each other nor with WebView2's Cut / Copy / Paste; every command has its label, every string a value; shortcuts do not collide; key matching (letters by key, digits and punctuation by physical key) and the command of each §5.5 shortcut, with the editors' own keys never intercepted; raw-view formatting (wrap / unwrap, line prefixes toggled and replaced, numbering, task, quote, link, fence, inserted lines; one undo entry each); find at or after the caret, wrapping round, invalid regular expressions.
- **Rust**: `commands::settings` (a patch is checked and the zoom clamped; unknown keys, bad types, the recent list refused; defaults), `windows::contextmenu` (which WebView2 items stay), `windows::clipboard` (the "HTML Format" fragment, link schemes accepted by `open_external`, UTF-16 text).
- **End-to-end** `e2e/run6.mjs`, `e2e/shell.mjs`: `keyboard`, `theme`, `zoom`, `context`, `find`, `settings` (§2). Helpers: `os-screen.ps1` (a picture of the window's screen area, for the native menu), `os-theme.ps1` (Windows' app theme and the window's dark title-bar attribute), `os-front.ps1` (brings the window to the front, no input). `e2e/files.mjs` `menuPick` follows the new menu items.

## 5. Deviations

Each is also in ARCHITECTURE.md, marked "(milestone 6, 2026-11-14)".

| § | Instead | Why |
|---|---|---|
| 6.8 | Find uses MDEdit's own matching (`findRanges`, `rawMatches`) and highlights instead of `prosemirror-search` and `@codemirror/search`. | They are the functions the contract runner's `find_replace` already uses; the bar and the contract cannot disagree about a match or a whole word; two fewer dependencies. |
| 7.3, 7.4, 11.6 | No `view_set_theme`, `view_set_zoom` or `theme-changed`: theme and zoom are settings (`settings_set`), applied by Rust to every window; the page follows `prefers-color-scheme`. | The profile's colour scheme is shared by all windows anyway, so the theme is application-wide; one path for the menu, the Settings dialog and other windows; Windows' own theme changes arrive through WebView2 without an event of ours. |
| 11.1, 11.2, 11.4 | Menu bar, toolbar, status bar, find bar and dialogs are plain DOM components in TypeScript, not Svelte components. | Milestone 5 built its menu, dialogs and bars that way; one style, and the registry drives them directly. |
| 11.1 | Extra items: File keeps Save with Encoding, Reopen with Encoding and Close (milestone 5); Edit > Line Endings; Format > Code Block; View shows Formatted and Raw as radio items. | F-4's convert command and CMD-5's Code block style need a keyboard path (UI-7); milestone 5's commands stay where users found them. |
| 11.5 | The Settings dialog holds the theme, the zoom, toolbar and status bar, line numbers and word wrap only. | The other settings belong to features of milestones 7–9 and arrive with them. |

## 6. Decisions made (please confirm)

1. **Theme and zoom are application-wide**: a change in one window applies to every window, is saved, and is used by new windows and at the next start (VS Code's behaviour; WebView2's colour scheme is per profile anyway).
2. **Zoom steps**: 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400 % (the browser's), one step per Ctrl+Plus / Minus or wheel notch; Ctrl+Shift+= and the keypad keys too. Ctrl+0 stays Normal paragraph (§5.5).
3. **Commands of later milestones are shown disabled**: Insert Image, Table, Code Block (with its language picker), Math, Diagram, Front Matter, Image Properties (7); Export, Page Setup, Print (8). Ctrl+P does nothing until then. **Enabled now** because their model commands exist and need no new editor: Format > Table (rows, columns, alignment, delete), Insert Alert, Insert Footnote, Insert Horizontal Rule, Alert Type.
4. **Insert Link** (Ctrl+K, toolbar) is built now: a dialog with the text and the address; inside a link it edits that link. Edit Link, Open Link (browser; http, https, mailto) and Remove Link are in the link's context menu.
5. **Format > Code Block** is in the Format menu as the paragraph style of CMD-5; Insert > Code Block (with the language picker) waits for milestone 7.
6. **Raw view**: the toolbar and Format menu write the syntax GitHub's editor writes — `**`, `*` (*review F6: italic is `*` as CMD-1 says, or `_` when the document writes its emphasis with `_`; first version: always `_`*), `~~`, a backtick, `<ins>`, `<sub>`, `<sup>`, `# `…, `> `, `- `, `1. `, `- [ ] `, fences — and take it away when it is already there. Clear Formatting and the table commands are formatted-view only.
7. **Context menu**: Paste as Plain Text is always offered; the app's items carry access keys chosen not to clash with Cut (T), Copy (C) and Paste (P): Remo&ve Link, &Image Properties, Column Ali&gnment, Alert T&ype. No menu at all on the menu bar and status bar.
8. **Find**: Replace replaces the current match (the first at or after the caret) and moves to the next one (VS Code); Esc closes the bar and returns to the editor; Ctrl+Z in the bar's fields is the field's own undo.
9. **Menus**: a menu that opens under a resting pointer does not select the item there (Windows' behaviour); Alt / F10 alone toggle the menu bar on key-up.
10. **Word count**: runs of letters and digits, with inner apostrophes and hyphens.

## 7. Known gaps

- **Milestone 7 owns** the commands shown disabled (Insert Image, Table with the grid picker, Code Block with the language picker, Math, Diagram, Front Matter; Image Properties), Ctrl+click on links, copying as Markdown (`clipboard_write`), Markdown parsing of pasted plain text (Ctrl+V of text is ProseMirror's literal paste for now; Ctrl+Shift+V and Paste as Plain Text are literal as they must be), and the Settings fields for typing conversion, the images folder and remote images. **Milestone 8**: Export, Page Setup, Print (Ctrl+P does nothing until then). **Milestone 9**: Register / Unregister in Settings, window geometry.
- **Spell check** is still WebView2's (BRIEF §5): en-US only, no "Add to dictionary" (SP-1, SP-2 as decided). The suggestions work in the edited menu and go through the editor (undoable).
- **Programmatic focus and spell check** (prototype P4): F6 into an editor the user has not clicked yet, and Edit > Cut / Copy / Paste from a menu before any click, focus the editor by script; prototype P4 found that this can stop the whole-document spell check of that session. Clicking into the editor first (the normal case) is not affected.
- **Not checked automatically**: high contrast (`forced-colors` rules are in place: focus, pressed buttons, find matches), display scaling above 100 %, a Narrator pass, and Alt / F10 with a physical keyboard (the tests use WebDriver keys, and real keys only for WebView2's menu). These belong to milestone 10's accessibility pass and manual checklist.
- **The native menu outside the window**: the end-to-end pictures of WebView2's menu are clipped to the window; a menu that opens above the window's top edge is partly outside the picture.
- The main bundle grew from 562 KB to 678 KB (the shell); lazy loading is milestone 10's (cold start, NF-1).

## 8. Blocking issues

None.

## 9. Review fixes (2026-11-14)

The review (`6-milestones/M6-REVIEW.md`, "accept with fixes", 0 blockers, 3 majors, 9 minors) is
answered on `main` after `41e48ed`. Every finding is fixed; what stays open is listed at the end.
Each fix has a test that fails on the code before it, except where the table says otherwise.

| Finding | Fix | Test |
|---|---|---|
| **F1** (major) shortcuts and access keys depend on the layout's character | `shell/keys.ts`, `registry.ts` `keyMatches`: a letter is the layout's Latin letter, else the physical key (`code`) — Ctrl+S / Z / B / F / K and Alt+F work with a Russian layout, and Ctrl+Z stays the Z key on a German one, as in ProseMirror's and CodeMirror's keymaps. Digits and Shift+punctuation are physical keys (Ctrl+1 on French AZERTY, Ctrl+Shift+7). Ctrl+/, Ctrl+Plus and Ctrl+Minus go by the character the layout types ("+" counts as "=", Chrome's rule), by the keypad, and by the US key position only when the key there types none of those characters — so on Spanish and German keyboards Ctrl+Minus zooms out and Ctrl+Plus zooms in. Access keys (menu bar, menus, dialogs, form fields, find bar, info bars) match the character typed or, when it is not Latin, the physical key. Since Ctrl+Z is now matched on every layout, the browser's own Undo no longer runs behind the editor. | Vitest `keys on other keyboard layouts`: Chromium's key / code pairs for Russian (Ctrl+S, Z, Y, B, F, K, Shift+X, /, =, -; Ctrl+C / V stay the editor's), Spanish and German (`-` on the Slash key zooms out, `+` on BracketRight zooms in, Ctrl+Shift+7 is Numbered List, keypad / switches views, German Z / Y), French digits, access keys. |
| **F2** (major) raw-view Horizontal Rule turned the paragraph above into a heading | `cm/format.ts` `rawInsertLines`: the block goes on the caret's line when it is blank, else after it, with a blank line before it unless the line above is blank or absent, and one after it unless the line below is blank or absent. The same class was checked in every raw insert and prefix command: Alert (lazy continuation into the line below), Quote and lists (a paragraph line above or below is kept out; a line taken out of a quote or list no longer continues it), Normal above `---` (setext), Code Block next to a list or quote. | Vitest `inserts a block so that it stands alone …` (the reviewer's case, a paragraph line, the first and last line, an alert above a paragraph) and `turns lines into quotes and lists without pulling in or leaking into their neighbours`. |
| **F3** (major) the e2e suite damaged the user's clipboard | By default nothing touches the system clipboard: the walk reaches Edit > Cut / Copy / Paste / Paste as Plain Text with the page's clipboard calls replaced by recorders, and the checks that need the real clipboard are skipped (printed as `skip`). `MDEDIT_E2E_CLIPBOARD=1` runs them, and then the whole clipboard is saved before and restored after them by `e2e/os-clipboard.ps1`: every memory format byte for byte (text in every encoding, HTML, RTF, PNG, DIB, copied files, application formats; registered formats by name), with the restore marked to stay out of the clipboard history. Formats held as GDI handles (bitmap and metafile handles) are not copied; Windows makes the bitmap again from the DIB. | A save, restore, save round trip on this machine's clipboard gave the same seven formats byte for byte. The suite (182 checks) ran without touching the clipboard. |
| **F4** find misses visible text | `commands.ts` `findRanges`: a soft break is a space in the searched text (one position, one character, so offsets map one to one); a match across it is replaced as one range. Code blocks are searched. | Vitest `find reads a soft break as a space and searches code blocks`; the runner is unchanged. |
| **F5** raw-view regular expressions | `cm/raw.ts`: the `m` flag (`^` / `$` per line); replacements expanded from the match itself (`$1`…`$99`, `$<name>`, `$&`, the text before and after the match, `$$`), so lookarounds work; only the characters that differ are replaced, so a line break a replacement puts back keeps its ending. | Vitest `raw-view regular expressions: lookarounds, ^ and $ per line, groups, line endings kept` (the reviewer's three cases). |
| **F6** raw-view formatting edge cases | `cm/format.ts`: the selection is trimmed before wrapping; a marker counts only as an exact run (`_` next to `__` is not italic); link text is escaped and an address with spaces or parentheses goes in `<…>`; a fence is longer than any fence inside; a heading goes after a list or quote marker; Indent / Outdent act on list items only (by the parent's marker width); bold and italic follow the document's style — `**` and `*` (CMD-1) unless the document writes `__` / `_` (decision 6 changed accordingly). | Vitest `writes what the button says on edge cases`, `writes emphasis in the document's style`. |
| **F7** a settings file with a BOM or a typo was silently replaced | `settings.rs`: a UTF-8 BOM is accepted; a file that cannot be read is renamed to `….bak` (a free name, never overwritten), defaults are used, and the first window shows a bar naming the kept file; if it cannot be renamed, it is left alone and not written that session. `settings_set` writes once per patch. The Settings dialog keeps a zoom between the steps. | Rust `a_bom_is_accepted_and_unknown_keys_kept`, `an_unreadable_file_is_kept_aside_not_overwritten`. |
| **F8** Ln, Col left in the formatted view | `shell.ts` `showStatus`: the formatted view writes its last word count at once. | e2e `settings`: Ln, Col in raw view, the word count after switching back without edits. |
| **F9** the dark-menu check was weaker than reported | The report's claim is corrected (§2). The check now right-clicks a word not yet corrected, before any view switch, and requires WebView2's suggestion first. What is known about when WebView2 checks spelling is in ARCHITECTURE §11.7 (review-fix note). | e2e `context`: "dark: the native menu has the spelling suggestion first …". |
| **F10** keyboard reach at the edges | F6 visits the info bars; their actions have underlined access keys (with or without Alt while the focus is in the bar). Alt pressed in another window (Alt+Tab) no longer counts as "Alt alone": the state is reset when the window loses the focus. | Not covered automatically (it needs real Alt+Tab); see below. |
| **F11** strings outside `en.json` | Key names (`key.ctrl`, `key.shift`, `key.plus`, `key.numpadAdd` …), the zoom percentage (`zoom.percent`) and the find toggles' titles (`find.toggleTitle`) come from `en.json`; the Keyboard Shortcuts dialog shows "Ctrl+Num +", not "Ctrl+NumpadAdd". | Vitest: every string has a value; menus show "Ctrl+Plus". |
| **F12** the window's key handler and nested editors; test hooks in release | Keys typed in a shell field or in any editable element other than the active view (milestone 7's nested editors; mark them `data-nested-editor`) run only the window's commands. `window.mdedit` and the command log exist only in e2e builds (`VITE_MDEDIT_E2E`, set by `e2e/build.mjs`). `keyboardMap` (the registry's own data) stays. | e2e `settings`: a nested editable element keeps Ctrl+B and Ctrl+2 to itself. The release bundle has no `mdedit=` (gates). |

Commits: `966009c` F1, `428d491` F2 and F6, `8554219` F3, `f43b03d` F4 and F5, `311e424` F7 and F11,
`fe39bf8` F8, F9, F10 and F12, then the architecture notes and this section (each architecture note
is marked "(milestone 6 review fixes, 2026-11-14)").

Gates after the fixes (final state):

| Gate | Result |
|---|---|
| Runner (suite + holdout + properties) | 409 of 409; **must 0/828, should 0/180** (unchanged); P-01 … P-14 and P-17 ok; P-15, P-16 not implemented in the runner |
| `cargo test --workspace` | 111 passed, 0 failed, 1 ignored (the symbolic-link test, as before) |
| `npm test` (ui) | 51 of 51; `npm run check` 0 errors, 0 warnings |
| Fuzz seeds 1 / 2 / 3 | 1 / 0 / 2 failures (`0393`; —; `0316`, `0470`): the same fidelity warnings as on the base |
| `npm run tauri:build` | `target/release/mdedit.exe`, 12,698,624 bytes; `grep -a` finds none of `e2e_context_menu`, `e2e_dialog_answer`, `MDEDIT_E2E`, `allow-title`, `mdedit=` in it, nor `mdedit=` in the release bundle |
| `node e2e/run6.mjs` | **182 of 182**, the clipboard checks skipped (no `MDEDIT_E2E_CLIPBOARD`); `evidence/M6/review-fixes/e2e6-log.txt`, the dark menu with its suggestion in `context-spelling-dark.png` |
| `node e2e/run5.mjs` | 217 of 217 (`evidence/M6/review-fixes/m5-suite-log.txt`) |
| `node e2e/run.mjs` | all checks pass (`evidence/M6/review-fixes/m4-suite-log.txt`) |

**Left open, with reasons:**
- **F9, when WebView2 checks spelling.** In this session's runs it offered suggestions for a word that was clicked into and given a few seconds; the reviewer saw none in three short runs. Finding out why needs runs with a physical mouse and window activation, which the harness cannot reproduce; it is on milestone 10's manual checklist.
- **F10 with real keys.** Alt+Tab and the info bars' keys are not tested end to end (they need real OS keys and a window switch on the user's desktop).
- **F1 with a real Russian, Spanish or German layout.** Tested with Chromium's key / code values in the real matcher; the desktop's layout was not switched (it would change the user's input language).
- **German Ctrl+/** (decision for the user): "/" is Shift+7 there, which is GitHub's Numbered List; Ctrl+/ is the keypad's / there (and the View menu, the toolbar, the status bar).
- **Review §5, decision 8** (decision for the user): the find bar's Alt+E (Replace) shadows the Edit menu's Alt+E while the bar has the focus, as in VS Code's find widget.
- **`mailto:` parameters** (review §4 note): passed through as they are; dropping all but subject, body, cc and bcc is left for milestone 9's link and shell work.
- **Two MDEdit executables sharing one settings file** (review §6): not addressed; single instance covers the normal case.
- The clipboard checks now run only with `MDEDIT_E2E_CLIPBOARD=1`.
