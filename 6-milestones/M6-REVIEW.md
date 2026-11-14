# Milestone 6 review: shell

Date: 2026-11-14. Commit range: `92315c8..0ee2495` on `main` (`63ec232` in between only touches `PROCESS-FLOW.html`). This review follows `6-milestones/REVIEW-BRIEF.md`. The builder's report is `6-milestones/M6-REPORT.md`.

## 1. Verdict

**Accept with fixes.**

The milestone is solid where its "Ends with" points:
- Every menu command is reached by access keys in the end-to-end walk, which runs on the real window and goes through the registry's own data.
- The shortcuts run the same model commands the contract driver uses: `commands.ts` in formatted view, `cm/raw.ts` and `cm/format.ts` in raw view.
- Keys typed into a dialog, the find bar or an open menu do not reach the document. I checked this myself on the real window.
- Light, dark and "follow Windows" switch every surface without a restart, and the zoom range stops at both ends.
- WebView2's own menu is trimmed with an allow-list. Only the spelling items and Cut, Copy and Paste remain, and all three raise the page's clipboard events.
- The new IPC commands check what they are given. Test-only code is absent from the shipped executable.
- Every gate is green, and so are all three end-to-end suites.

Three major findings should be fixed before milestone 7 builds on this:
- **F1:** shortcuts and Alt+letter are matched on the character the keyboard layout produces. With a non-Latin layout active (Russian is installed on this machine), Ctrl+S, Ctrl+Z, Ctrl+B, Ctrl+F and every other letter shortcut do nothing. On Spanish, German and French layouts, Ctrl+Minus switches the view and Ctrl+Plus does not zoom.
- **F2:** in raw view, Insert > Horizontal Rule on the blank line under a paragraph writes `---` directly below that paragraph. This turns the paragraph into a heading. I reproduced it in the app, and the result was saved.
- **F3:** the end-to-end suite "saves and restores" the user's clipboard as text through Windows PowerShell's console encoding. Images, files and rich formats on the clipboard are lost, and non-ASCII text comes back mangled (reproduced). Everyone who runs `run6.mjs` on their desktop is exposed to this.

Counts: **0 blockers, 3 majors, 9 minors.**

## 2. Gate results (rerun by the reviewer)

| Gate | Result |
|---|---|
| `cargo build --release -p mdedit-cli -p mdedit-test-runner` | ok |
| Runner (`--cases ../3-tests/suite --cases ../3-tests/holdout --properties`) | 409 of 409 cases pass. **must 0/828, should 0/180** (unchanged). P-01 to P-14 and P-17 ok (64 runs each). P-15 and P-16 are not implemented in the runner. |
| `cargo test --workspace` | 109 passed, 0 failed, 1 ignored (the symbolic-link test, as before) |
| `npm test` (ui) | 41 of 41 (5 files); `npm run check`: 0 errors, 0 warnings |
| `node drivers/coder-2/fuzz.ts` 1 / 2 / 3 | 488 saves each. Failures: 1 (`0393`), 0, and 2 (`0316`, `0470`). These are the same fidelity warnings as on the base; there are no crashes and no new kinds of failure. |
| `npm run tauri:build` | Builds `target/release/mdedit.exe` (12,729,344 bytes, as reported). `grep -a` finds none of `e2e_context_menu`, `e2e_dialog_answer`, `MDEDIT_SETTINGS_DIR` or `allow-title` in it; the e2e executable contains all four. |
| `node e2e/build.mjs`, then `node e2e/run6.mjs` | **184 of 184** checks pass |
| `node e2e/run5.mjs` (milestone 5 suite) | **217 of 217** checks pass |
| `node e2e/run.mjs` (milestone 4 suite) | All checks pass. Raw 500 KB paragraph: p95 49.1 ms. Toggles on 500 KB: 443, 146, 153 and 341 ms. F5, Ctrl+R and Ctrl+Shift+R as OS keys keep the edits. Flow 4 gives equal bytes on three files. |

Before the clipboard checks, I saved the clipboard myself. It held only Unicode text, so a text copy preserves it fully. I restored it afterwards and checked that it was byte for byte the same. The other end-to-end runs and my own probes use separate settings, recovery and WebView2 folders per run (the e2e build's isolation). No process was left running.

My own probes are in the scratch directory. None of them is in the repository.
- **Contract-format cases**, run through the real runner and driver. They test find and replace in both views, on CRLF and mixed files.
- **Node scripts** that import the real `cm/format.ts`, `cm/raw.ts` and `shell/registry.ts`.
- **Scripts on the e2e build:** settings files, keys while a dialog, the find bar or a menu has the focus, raw-view toolbar edits on a CRLF file, `open_external` and `settings_set` refusals, and spelling after a view toggle.

## 3. Findings

### F1 (major): shortcuts and access keys depend on the character the layout produces

- **Where:**
  - `mdedit/ui/src/shell/registry.ts:406-422` (`keyMatches`, `commandForKey`);
  - `mdedit/ui/src/shell/menubar.ts:125-128, 152-153` (Alt+letter, letters in the menu bar);
  - `mdedit/ui/src/shell/menu.ts:204-212` (access keys in menus).
- **What is wrong:**
  - **Letters are matched on `e.key`.** Chromium reports the layout's character there, also while Ctrl is held. ProseMirror's and CodeMirror's own keymaps fall back to the physical key for exactly this case; the shell's matcher does not.
  - **Digits and punctuation are matched on `e.code` *or* `e.key`.** On some layouts this makes one key match two specs, and on others it makes a key match none.
- **Failure scenarios:** probed with the real `commandForKey`; key and code values as Chromium reports them.
  1. **Russian layout active** (it is installed on this machine). Ctrl+B arrives as `key: "и", code: "KeyB"`, so no command matches. Ctrl+S does not save, and Ctrl+F, Ctrl+O, Ctrl+N, Ctrl+K and Ctrl+I do nothing.
     - Ctrl+Z is not intercepted either. It falls through to the browser's own Undo in the editable element, behind the editor's history. That is the very path milestone 6 closed for the context menu.
     - Alt+letter opens no menu, and access keys inside menus do nothing.
     - I did not send real OS keys with a Russian layout, because that would switch the desktop's input language. The `key` value is Chromium's documented behaviour, and it is the reason `prosemirror-keymap` and `@codemirror/view` have their `keyCode` fallback.
  2. **Spanish or German layout:**
     - The key right of `.` gives `key: "-", code: "Slash"`. It matches `Ctrl+/` (by code) before `Ctrl+-` (by key), so **Ctrl+Minus switches the view** instead of zooming out.
     - The `+` key gives `key: "+", code: "BracketRight"`. It matches nothing, so **Ctrl+Plus does not zoom** (V-8); only the keypad works.
  - Milestone 5's Ctrl+S, Ctrl+O and Ctrl+Z had the same letter matching. Milestone 6 extends it to every shortcut and to the menus. The end-to-end tests send US key values only.
- **Fix:** match the way `prosemirror-keymap` does:
  - **Letters:** use `e.key` when it is an ASCII letter, otherwise the letter of `e.code` (`KeyB`).
  - **Punctuation:** use `e.key` first (`+` counts as `=`); fall back to `e.code` only when `e.key` is not ASCII.
  - **Access keys:** use the same fallback.
  - **Tests:** add unit tests with Russian, Spanish and German key and code pairs.

### F2 (major): raw view, Insert > Horizontal Rule on a blank line turns the paragraph above into a heading

- **Where:** `mdedit/ui/src/cm/format.ts:151-158` (`rawInsertLines`).
- **What is wrong:** when the caret's line is blank, nothing is put before the block, and `---` goes onto that line. If the line above is a paragraph line, `para` + `---` is a setext heading (level 2).
- **Failure scenario (reproduced in the app):**
  1. Open `Para one.␍␊␍␊Para two.␍␊` and switch to raw view.
  2. Put the caret on the blank line and choose Insert > Horizontal Rule.
  3. The source becomes `Para one.\n---\n\nPara two.\n`. Saved, it is `Para one.␍␊---␍␊␍␊Para two.␍␊`. GitHub shows "Para one." as a heading and no rule.

  The formatted view inserts the rule correctly. Undo restores the bytes exactly (checked).
- **Fix:** make the inserted block stand alone:
  - put a blank line before it unless the previous line is blank (or the block is at the start of the document);
  - put a blank line after it unless the next line is blank.

  Add unit tests for a caret on a blank line, on the first line, and on the last line.

### F3 (major, test harness): the end-to-end suite damages the user's clipboard

- **Where:** `mdedit/e2e/shell.mjs:66-80` (`clipboardText`, `restoreClipboard`), used by the `keyboard` and `context` sections.
- **What is wrong:**
  - Only the text is saved, with Windows PowerShell's `Get-Clipboard -Raw`.
  - It is restored by piping it to `$input | Set-Clipboard`. Both directions go through the console code page, not UTF-8.
  - The trailing line break is cut off.
  - Anything that is not text (an image, copied files, rich text with its HTML or RTF formats) is not saved at all and is gone after the run.
  - The test text also lands in the Windows clipboard history (and in cloud clipboard sync, if that is on).
- **Failure scenario (reproduced with the builder's two functions):**
  - `héllo ☃ 中` comes back as `h∩┐╜llo ? ?`;
  - `line1␍␊line2␍␊` comes back without its last line break;
  - a screenshot on the clipboard before `node e2e/run6.mjs` is lost.

  Every later builder and reviewer runs this suite on the user's desktop.
- **Fix:** do one of these, in this order of preference:
  1. Give the tests their own clipboard. For example, check the editor's copy through the page (the `copy` event's `clipboardData`) instead of the system clipboard.
  2. Snapshot every clipboard format in a long-lived helper process (`OpenClipboard` / `EnumClipboardFormats` / `GetClipboardData`, restored with `SetClipboardData`) before the first clipboard check, and restore it afterwards. Exclude the test entries from history with the `ExcludeClipboardContentFromMonitorProcessing` format.
  3. At the very least, skip the clipboard checks unless the clipboard holds only Unicode text, and move that text through a UTF-8 file.

### F4 (minor): find in formatted view misses visible text

- **Where:** `mdedit/ui/src/commands.ts:536-556` (`findRanges`).
- **What is wrong:**
  - **Soft breaks:** a match is cut at every inline leaf, including the `softbreak` that a hard-wrapped Markdown line becomes. ARCHITECTURE §6.8 says "soft breaks match as spaces". The milestone-6 note on §6.8 does not mention that this was dropped.
  - **Code blocks are skipped** (`node.type.spec.code`). The contract leaves source blocks open, but a code block's text is on screen, and the bar says "No results".
- **Failure scenario (runner probe):**
  - In `hello␊world again␊` (shown as one line in formatted view), Replace All of "hello world" finds nothing.
  - In a code block holding `foo cat`, "cat" is not found in formatted view.

  Hard-wrapped READMEs are common, so a phrase search often fails in formatted view.
- **Fix:**
  - Treat `softbreak` as a space in the searched text, mapping positions back. Replace a match that spans a soft break as one range; the contract leaves this open.
  - Search the text of code blocks as well, or say in the bar that code blocks are not searched. Decide this before milestone 7 turns code blocks into nested editors.
  - Record the remaining deviation in §6.8.

### F5 (minor): raw-view regular expressions behave unlike CodeMirror and VS Code, and some replacements fail silently

- **Where:** `mdedit/ui/src/cm/raw.ts:64-82` (`rawMatches`).
- **What is wrong:**
  1. **The replacement re-runs the regex on the matched text alone** (`m[0].replace(new RegExp(…))`).
     - With a lookahead or lookbehind, the second match fails and the "replacement" is the original text.
     - `` $` `` and `$'` refer to the wrong context.
  2. **There is no `m` flag**, so `^` and `$` match only at the start and end of the document. In CodeMirror's search and in VS Code they match at every line.
  3. **A `$1` that re-inserts a captured line break** writes the dominant ending. In a mixed file, a line whose text did not change goes from LF to CRLF.
- **Failure scenarios (runner probes and the app):**
  - In `foobar foobaz`, regex `foo(?=bar)` → `X`: the bar shows "1 of 1", and Replace All leaves `foobar foobaz` unchanged.
  - In `# a␍␊# b␍␊`, regex `^# ` → `## ` changes only the first line.
  - In `a␊b␍␊c␍␊d␍␊`, regex `(a\n)b` → `$1B` gives `a␍␊B…`.

  The contract allows all three (`with` has no line breaks, and the contract has no regex-semantics case), so the runner stays green.
- **Fix:**
  - Expand the replacement from the match object itself: groups, named groups, `$&`, `` $` `` and `$'` against the whole text. Or call `String.prototype.replace` with a callback over the whole text.
  - Use the `m` flag.
  - When a replacement re-inserts a line break, keep the ending mark of the break it replaces.

### F6 (minor): raw-view formatting edge cases write Markdown that does not mean what the button says

- **Where:** `mdedit/ui/src/cm/format.ts` (`rawWrap` 23-48, `rawLinePrefix` 107-130, `rawCodeBlock` 133-139, `rawLink` 142-148); `shell/registry.ts:233, 240` (Indent and Outdent in raw view).
- **What is wrong:** each was probed with the real commands. Undo works for every one, and none of them damages bytes outside the selection.
  - **Italic on `x` inside `__x__`** finds `_` "just outside" and removes it: bold becomes italic.
  - **Trailing whitespace or a final line break inside the selection is wrapped:**
    - `**one **two` is not bold.
    - Select All + Bold gives `**Para one.\n\nPara two.\n**`.

    GitHub's toolbar trims the selection (`trimFirst`).
  - **Insert Link does not escape its text and address:**
    - text `a]b` with address `u v)` gives `[a]b](u v))`, a broken link;
    - `]` should be escaped, and an address with spaces or parentheses should go in `<…>`.
  - **Code Block around lines that hold a ```` ``` ```` fence** closes early. Use a fence longer than any fence inside.
  - **Heading on `  - item`** gives `##   - item`.
  - **Format > Indent in raw view** is CodeMirror's `indentMore`. Twice on a paragraph line makes it an indented code block, while the formatted view's Indent does nothing outside a list (§6.6).
  - **Italic writes `_`.** CMD-1 names `*`, and F-6 says to infer the style from the document. Decision 6 picked GitHub's `_`, which the user should confirm.
- **Fix:**
  - Trim the selection before wrapping.
  - Check "already wrapped" against the exact marker run (`_` next to `__` is not italic).
  - Escape link text and use `<…>` addresses when needed.
  - Use a longer fence when the content has fences.
  - Leave Indent and Outdent as no-ops on non-list lines in raw view.
  - Take the emphasis character from the document's style profile.

### F7 (minor): a settings file with a BOM or a typo is silently replaced

- **Where:** `mdedit/src-tauri/src/settings.rs:39-48` (`Settings::load`), together with `set` (every write saves the whole map).
- **What is wrong:**
  - Any parse failure gives an empty map, and that includes a UTF-8 BOM, which `serde_json` does not accept.
  - The next write replaces the file. Opening a document already writes, because it updates the recent list.
  - Theme, zoom, the recent list and every unknown key are lost, with no notice. §12.4 promises that unknown keys are preserved.
- **Failure scenario (reproduced on the e2e build, isolated settings folder):**
  - A file saved by an editor that adds a BOM: `{"theme":"dark","zoom":1.5,"recent":[…],"myKey":42}` opens as "system" and 100 %. After the start it holds only `recent` (the new file), `version`, and the one changed key.
  - A file with a missing brace is lost the same way.
  - Hand-edited bad values (`"theme":"blue"`, `"zoom":9`, `"raw":"x"`) are handled well: defaults and clamping are applied, and the other keys are kept.
- **Fix:**
  - Strip a BOM before parsing.
  - On a parse error, rename the file to `settings.json.bad` (or keep it untouched and stop writing to it for the session), and show a notice.
- **Related, smaller:**
  - `settings_set` writes the file once per key: five atomic writes for the Settings dialog's OK.
  - OK also resets a zoom that is not one of the steps (a hand-edited `1.3`) to 100 %.

### F8 (minor): after switching back to formatted view, the status bar shows the raw view's "Ln, Col"

- **Where:** `mdedit/ui/src/shell/shell.ts:300-323` (`showStatus`).
- **What is wrong:** the word count is recomputed only when the formatted document object changed (`c.pm.doc !== this.wordsDoc`). A toggle with no edit in raw view keeps the same document, so the position field keeps "Ln 1, Col 1" from the raw view.
- **Failure scenario:** the builder's own evidence `context-spelling-dark.png` shows the formatted view with "Ln 1, Col 1" in the status bar. My probe reproduced it: after Ctrl+/ twice with no edit, the formatted view's status bar read "Ln 3, Col 28".
- **Fix:** when the active view is formatted and the field does not hold the word count, write the cached count (keep the last count with its document).

### F9 (minor): the dark-menu check is weaker than reported, and spell checking is not reliable in my runs

- **Where:**
  - `mdedit/e2e/shell.mjs:697-705` (the dark check accepts any menu that has "Paste as Plain Text");
  - report §2: "Dark theme → the same menu, drawn dark".
- **What is wrong:** the picture `context-spelling-dark.png` has no suggestion and no squiggle under "mispelled". The context test went to raw view and back before it. The check that produced the picture passes on any menu that holds "Paste as Plain Text", so the report's "the same menu" is not what was tested. I tried to find out whether suggestions survive a view toggle or a theme change. In three runs of my own (a short document, a WebDriver click into the word, then waits of 4–9 s), WebView2 never underlined the word and never offered a suggestion, not even before any toggle. The builder's suite, run in the same session, did get one. So the cause is not pinned down. It may be the order of focus and window activation (prototype P4), or the document. Either way, spell checking that works only under some starting conditions is a risk for SP-1 and SP-2.
- **Fix:** Find the conditions under which WebView2 stops checking (programmatic focus, window activation, a view toggle), and write them down in §11.7. In the e2e test, check the suggestion's presence in the dark menu, as the light check does.

### F10 (minor): keyboard reach and Alt handling at the edges

- **Where:** `mdedit/ui/src/shell/shell.ts:417-430` (`cyclePanes`), `mdedit/ui/src/shell/menubar.ts:139-182`.
- **What is wrong:**
  - **F6 skips the info bars.** Their buttons have no access keys. Reload after an external change, Restore, "Load remote images" (milestone 7) and Switch to formatted view are reachable only by Tab from the toolbar or the menu bar. UI-7 wants every command reachable; VS Code's F6 visits the notification area.
  - **`altDown` is never reset when the window loses the focus.** Alt+Tab away and back sends MDEdit a lone Alt key-up, which can switch the menu bar on. The next letter typed then opens a menu instead of reaching the document. I did not reproduce this, because it needs real OS keys.
- **Fix:**
  - Add the visible info bar to the F6 cycle and give its buttons access keys.
  - Reset `altDown` and `altCombo` on `blur`, and ignore an Alt key-up without its key-down.

### F11 (minor): strings outside `en.json`

- **Where:**
  - `shell/registry.ts:425-429` and `shell/dialogs.ts:150` (key names);
  - `shell/dialogs.ts:73` (`${…} %`);
  - `shell/findbar.ts:100` (`(Alt+C)`).
- **What is wrong:**
  - Shortcut texts are built from the key specs: `Ctrl`, `Shift`, `Plus`, `Minus`. The Keyboard Shortcuts dialog shows the raw `Ctrl+NumpadAdd` and `Ctrl+NumpadSubtract`.
  - The zoom list's percent format and the find toggles' "(Alt+C)" titles are hard-coded.

  A Spanish file (D-2) could not translate these, for example `Mayús` for Shift. Everything else visible is in `en.json`, and the alert titles reach the schema through `setAlertTitles`.
- **Fix:** add key-name strings (`key.ctrl`, `key.shift`, `key.plus`, `key.numpadAdd` …) and a `zoom.percent` format, and build the texts from them.

### F12 (minor, design for milestone 7): the window-level key handler runs before nested editors

- **Where:** `mdedit/ui/src/shell/shell.ts:46, 374-414`.
- **What is wrong:**
  - Shortcuts are matched in the window's capture phase and stopped there.
  - The only exemption is "the focus is in an `input`, `textarea` or `select`". Milestone 7's nested editors (code block and front matter in CodeMirror, math and diagram sources) are `contenteditable`. Ctrl+Z, Ctrl+B, Ctrl+K and Ctrl+0 … 6 typed there would act on the outer document.
  - Also, the page's test hooks ship in the release bundle: `window.mdedit`, `shell.ran` and `keyboardMap`. `ran` grows by one entry per command for the whole session. This is harmless, but it is not "test-only code absent from release" for the page.
- **Fix:**
  - Give the registry a notion of the focused editor. Either commands route to a nested editor that claims the focus, or `IN_FIELD` covers any element marked as a nested editor.
  - Cap `ran`, or keep it only in e2e builds (a build-time flag).

## 4. Requirement coverage

| Req. | Status | Notes |
|---|---|---|
| UI-1 Menu bar | Met | Every UI-1 item, plus the documented additions. Milestone 7 and 8 items are shown disabled. |
| UI-2 Toolbar | Met | GitHub order; raw view writes Markdown (F2, F6). Table and Image wait for milestone 7. |
| UI-3 Status bar | Met, one defect | F8 (stale Ln/Col after a toggle) |
| UI-4 Context menus | Met for table, link, alert and spelling | Image Properties waits for milestone 7. The trimmed WebView2 menu keeps only spelling items and Cut, Copy and Paste, which go through the editors. No menu appears on the chrome or in dialogs beyond the native field items. |
| UI-5 State in toolbar and menus | Met | |
| UI-6 Geometry, high DPI | Not in scope | Milestone 9; high DPI not checked |
| UI-7 Everything by keyboard | Partly met | Met with a US layout (walk 120/120). F1: letters and Alt+letter fail under non-Latin layouts. F10: info bars are outside F6. |
| UI-8, TC-7 Strings | Mostly met | F11 |
| V-7 Themes | Met | Every surface switches with no restart, and new windows and the next start use the theme. I did not switch Windows' own theme while the app ran (that would change the user's desktop). |
| V-8 Zoom | Met with a US layout | 50–400 % with clamping, Ctrl+wheel, status-bar reset, View > Reset; Ctrl+0 is not a reset. F1: Ctrl+Plus and Ctrl+Minus on European layouts. |
| CMD-1 to CMD-3 in raw view | Met with caveats | `_` for italic (F6) |
| CMD-5 Paragraph styles | Met | Includes Code Block in the Format menu |
| CMD-9 Find / Replace | Partly met | Both views, match case, whole word, regex in raw view only, Replace All as one undo step (also on CRLF and mixed files; P-08 and B7 hold after save in my probes). Gaps: F4 (soft breaks, code blocks) and F5 (regex semantics). |
| CMD-10 Clipboard from menus | Met | Markdown parsing of pasted text is milestone 7's |
| CMD-12 Clear Formatting | Met (formatted view) | Disabled in raw view (decision 6) |
| CMD-13 Link (Ctrl+K) | Met | Raw view: F6 (escaping) |
| CMD-15 Inline code (Ctrl+E) | Met | |
| CMD-17 Horizontal rule | Formatted: met; raw: defect | F2 |
| CMD-18 Footnote, CMD-21 Alert | Met (footnote in formatted view only) | |
| SP-2 Suggestions | Met when the word is checked | No "Add to dictionary" (BRIEF §5). F9: spell checking did not run in my own runs, and the dark check is weak. |
| §11.5 Settings | Met | F7 (BOM or corrupt file) |
| §9.4 Security | Met | See below |

**Security, checked in detail:**
- `open_external` accepts only `http://`, `https://` and `mailto:`, without control characters or `"`, and launches through `ShellExecuteW("open", url)` with no arguments. I confirmed that the IPC refuses `file:`, drive paths, UNC paths, `https:\\`, `javascript:`, `ms-settings:`, `shell:`, quotes, NUL and line breaks.
  - A note for later: a `mailto:` link's query (for example `attach=`) is passed through to the mail program. Older mail clients honoured `attach`; consider dropping every parameter except `subject`, `body`, `cc` and `bcc`.
- `settings_set` refuses `recent`, unknown keys, unknown `raw.*` keys and wrong types.
- `context_menu_spec` refuses more than 64 items and more than three levels.
- The capability file and the CSP are unchanged.
- DevTools are off in release builds.

## 5. The builder's decisions and deviations

- **Find on MDEdit's own matching instead of `prosemirror-search` and `@codemirror/search`:** justified. The bar and the contract cannot disagree, and two dependencies are saved. The cost is that the libraries' behaviour now has to be rebuilt by hand, and parts are missing (F4, F5). Milestone 7's nested editors will need their own search hook.
- **Plain TypeScript components instead of Svelte:** justified and consistent with milestone 5. The registry drives them directly. This makes nothing harder later.
- **Theme and zoom as application-wide settings, no `view_set_theme` or `theme-changed`:** justified (WebView2's colour scheme is per profile).
  - The page styles follow `prefers-color-scheme`, not `data-theme`. Milestone 8's light-only export and print must therefore render outside this cascade, or force the light sheet explicitly.
- **Decisions 1–10:** reasonable. Two should go to the user:
  - Decision 6, raw italic as `_` (CMD-1 says `*`);
  - Decision 8, the find bar's Alt+E (Replace) shadows the Edit menu's Alt+E while the bar has the focus.
- **For milestones 7–10:**
  - F12 (nested editors and the window-level key handler) must be solved in milestone 7.
  - F4's code-block decision must be made in milestone 7.
  - F3 must be fixed before anyone runs `run6.mjs` again on the user's desktop.

## 6. What I could not verify

- **Real OS keys under a Russian, Spanish or German layout (F1).** Switching layouts would change the desktop's input language. The finding rests on the code, on unit-level probes with Chromium's key and code values, and on the documented `key` behaviour that both editor libraries work around.
- **"Follow Windows" while Windows' own theme changes.** I did not change the user's Windows theme. The mechanism (Tauri `set_theme(None)` → WebView2 `PreferredColorScheme` Auto → `prefers-color-scheme`) was read, not run.
- **Alt+Tab and the menu bar (F10)**, which needs real OS keys.
- **High contrast, display scaling above 100 %, Narrator.** These are listed by the builder for milestone 10.
- **Two MDEdit processes writing the same settings file.** One process with a mutex is what single-instance gives; two copies of the executable sharing `%APPDATA%` would overwrite each other's changes with their own copy of the file. This was not tested.
- **Native context-menu items other than those WebView2 showed in these runs** (for example, an image or a selection in non-editable content). The allow-list keeps only spelling, Cut, Copy and Paste, so a new item would be dropped rather than kept.
