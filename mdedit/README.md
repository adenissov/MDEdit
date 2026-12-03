# MDEdit

A WYSIWYG Markdown editor for Windows (GitHub-flavoured Markdown), in one portable executable.
Release candidate **0.1.0-rc.12** (milestone 10, the security fix rounds (`../6-milestones/WHOLE-FIX-REPORT*.md`), the change batches M11 to M15 (`../6-milestones/M11-REPORT.md`, `../6-milestones/M12-REPORT.md`, `../6-milestones/M13-REPORT.md`, `../6-milestones/M14-REPORT.md`, `../6-milestones/M15-REPORT.md`), and the new app icons (`../7-changes/CR-006.md`, `../7-changes/CR-010.md`)). Requirements: `../1-requirements/REQUIREMENTS.md`;
design: `../2-architecture/ARCHITECTURE.md`; results of the release candidate: `../6-milestones/RESULTS-RC.md`;
what to check by hand: `../6-milestones/MANUAL-CHECKLIST.md`.

## Running it

- **The program is one file**, `mdedit.exe` (no installer, ARCHITECTURE §12.4). Copy it to a folder of
  your own, for example `C:\Tools\MDEdit\`, and start it. Open a file by double-click (after
  registering, below), by dragging it onto the window, with *File > Open*, or from a command line:
  `mdedit.exe notes.md` (several files open several windows; `--raw` opens in the raw view).
- **Windows 10 or 11 with the Microsoft Edge WebView2 runtime** (part of Windows 11 and of current
  Windows 10). Without it MDEdit says so and offers the download page.
- **Unsigned** (NF-7): on another PC Windows SmartScreen may warn "Windows protected your PC" the first
  time; *More info > Run anyway* starts it.

## Where it keeps things

| What | Where |
|---|---|
| Settings | `%APPDATA%\MDEdit\settings.json`, or **`mdedit-settings.json` next to `mdedit.exe`** when you have created that file there yourself (portable mode; an empty `{}` is enough). A writable folder alone no longer makes MDEdit portable, so a settings file someone else put beside the exe (in Downloads, say) is only used if you made it on purpose. The file is written when something is stored (a setting, the window's place on close); if it exists but cannot be read (locked by another program, no access), MDEdit says so and does not write it in that session. |
| Recovery copies of unsaved documents | `%LOCALAPPDATA%\MDEdit\recovery\` (one folder per window; deleted on save and normal close; offered at the next start after a crash). |
| WebView2's data (cache, spelling) | `%LOCALAPPDATA%\MDEdit\WebView2\` |
| Registration (only after *Register*) | `HKEY_CURRENT_USER\Software\Classes\MDEdit.Document`, `…\Classes\.md`, `.markdown`, `.txt` `\OpenWithProgids`, `…\Classes\Applications\mdedit.exe`, `HKCU\Software\MDEdit`, `HKCU\Software\RegisteredApplications\MDEdit` |

To remove MDEdit: *File > Settings > File types > Unregister*, close it, delete the exe (and its
`mdedit-settings.json`, if you made one), and delete `%LOCALAPPDATA%\MDEdit` and `%APPDATA%\MDEdit`.

**Portable use** (for example from a USB stick): create a text file `mdedit-settings.json` containing
`{}` next to `mdedit.exe` before the first start; MDEdit then keeps its settings, recent files and
window place in it. The recovery folder and WebView2's data stay under `%LOCALAPPDATA%\MDEdit`.

## Registering for .md files (W-1, W-2)

*File > Settings… > File types > Register*. MDEdit adds itself to "Open with" for `.md`, `.markdown`
and `.txt` (per user, no administrator rights) and opens Windows' *Default apps* page, where you choose
MDEdit for `.md` (Windows does not let a program make itself the default). *Unregister* removes exactly
what Register wrote. If you move the exe after registering, the next start shows a bar offering to
**Repair** the registration for the new place. The jump list (recent files on the taskbar icon) works
only after registering.

## Building

From `mdedit/ui`: `npm install`, then `npm run tauri:build` → `mdedit/target/release/mdedit.exe`
(`--no-bundle`: no installer). The build script also puts the short ID of the commit into Help > About (with `+` when the files of
`mdedit/` differ from it, `unknown` without git), maps the folders of the build computer (the user
profile, Cargo's and rustup's folders, the repository) to neutral names so that none of them is written
into the exe, and then runs the path check: `node ui/scripts/check-exe.mjs <exe>` searches a file for
this computer's user folder (also its 8.3 short name), account name, computer name, repository folder
and Cargo folder (read from the environment, in UTF-8 and UTF-16, ignoring case) and fails with the
number found, naming only the kinds, never the strings; a value shorter than 3 characters is reported
as not searched (that alone does not fail the check). It also fails when the PE header holds what looks
like the link time (the exe is linked with `/Brepro`, which writes a hash there); it prints the header
values only when they are such hashes, never a time it found. It can be run alone on any exe. A `RUSTFLAGS` or `CARGO_ENCODED_RUSTFLAGS`
variable would replace the build's compiler flags, so the build refuses to start while one is set. A plain `cargo build --release` at the workspace root overwrites
`mdedit.exe` with a build without the embedded frontend. Toolchain: Rust ≥ 1.90 (MSVC), Node 24.

Tests: `cargo test --workspace`; `npm test` in `ui`; the contract suite and the fuzz (see
`../6-milestones/BRIEF.md` §3); the end-to-end suites need `node e2e/build.mjs` (an `e2e` build in
`target/e2e`, never shipped) and then `node e2e/all.mjs` (every suite, one at a time).

## Known limitations of this release candidate

- **Large documents in the formatted view:** a single very long paragraph (500 KB) or a document near
  2 MB types slower than F-10's 50 ms per key in the formatted view; the raw view is fast for all of them.
  The first start after copying the exe takes about 2 s (WebView2 sets up its profile once). Files over
  2 MiB open in the raw view (Ctrl+/ switches). Numbers: `RESULTS-RC.md`.
- **Spell check** is WebView2's: English (US) only, no "Add to dictionary"; it may start only after the
  first click into the document.
- **Printing a very large document** (thousands of pages) takes minutes; the print step itself cannot be
  cancelled once it runs (MDEdit asks first above about 500 pages).
- **DOCX**: formulas and diagrams are pictures; checked in Word 2007 only (see the manual checklist).
- **A last-resort save** (rare: the save had to rewrite a whole table to stay correct) writes that table
  in MDEdit's default style; list numbers are kept.
- **Rendering differences with GitHub** (all rare, the saved file is unchanged): `H~2~O` is not shown
  struck through; `[a][^1]` with `[a]` defined shows a link GitHub does not.
- The exe is unsigned.
- **States Markdown cannot write** (rare; found by fuzzing): emphasis that CommonMark's rules cannot open
  or close at that spot, a task box on an item that starts with a quote, an item holding only a line
  break. The save keeps the text and shows a fidelity warning instead of writing something else.
