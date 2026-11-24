# Milestone brief — M14, syntax colours by file type

M14 follows `6-milestones/BRIEF.md` (milestones 4–10), the rules added in `6-milestones/M11-BRIEF.md`
§3, and `6-milestones/M13-BRIEF.md` §3, with the changes below. Where they differ, this brief wins.

## 1. What changed since M13

- Requirements are **v0.12**: V-2 changed and V-10 is new (CR-009). Read "Changes in v0.12". The
  test contract is unchanged (v1.6). Every file is still parsed as Markdown (B19); only the raw
  view's colours, its spell-check scope and the status bar change.
- The version is `0.1.0-rc.7`. M14 ends with a release build made by the coordinator, so the last
  **code** commit of the batch sets the version to `0.1.0-rc.8` in every place, as `0af3f63` did.
  Review fixes come before it, or the version commit is made again after them.
- The tracker item: `7-changes/CR-009.md`. Read it in full; it has the coordinator's impact estimate.

## 2. The item

**CR-009** (V-2, V-10 v0.12). The raw view colours a file by its language.

- **Today:**
  - Code blocks inside Markdown are already coloured by their info string, through
    `ui/src/render/highlight.ts` and the CodeMirror language packages in `@codemirror/language-data`.
  - The raw view always uses the Markdown language (`ui/src/cm/view.ts`, `languageFor`), or plain
    text for a paragraph over 10 KB (`ui/src/cm/plain.ts`).
- **The language.** Choose it from the file name and the first line, exactly as V-10 says: the
  extension list, a `#!` line naming `python` or `node`, an `<?xml` declaration, Markdown otherwise.
  - Use the same parsers as the code blocks, so that both are coloured alike, and load them lazily.
  - The language follows the document's current file name: after Save As with another extension
    the colours change, and an untitled document is Markdown.
  - Find out how the UI learns the file name today: the window title, `files.ts`, the session.
- **Colours** in the raw view for code tokens: keywords, strings, numbers, comments, property names,
  tags and attributes, and so on.
  - Use the raw view's existing highlight style and theme variables. They must work in the light,
    dark and high-contrast themes and keep M10's contrast checks green (run10 `contrast`).
  - The Markdown file's own colours must not change.
- **Status bar:** it names the language, in the light and dark themes and for screen readers (UI-3,
  NF-5). The text lives in `ui/src/strings/en.json` (TC-7).
- **Spell check** in a file that is not Markdown: only in comments and strings. Today the raw view's
  `spellcheckScope` limits it for Markdown; extend the same idea.
- **Large files:**
  - Measure typing latency in the raw view for each of the seven new languages. Use files of the
    sizes of the M10 performance documents (500 KB and 2 MB), including one long single-line JSON
    file and minified JavaScript.
  - Against F-10's typing target (50 ms), add a per-language fallback to plain text where needed,
    and record the numbers.
- **Nothing else changes:**
  - the formatted view (Ctrl+/ still renders the file as Markdown);
  - the starting view (CR-004);
  - saving (the bytes on disk);
  - the encoding rules;
  - exports;
  - Find and the selection layer of M13 (the selection is painted over coloured text; check that).
- **Security:** a file's content selects nothing but a parser from a fixed list. Nothing is fetched,
  evaluated or built as HTML from the file. The first-line check reads only the first line, with a
  length limit.
- **Tests, failing first:**
  - unit tests for the language choice: every extension in V-10 in upper and lower case; no
    extension with each first-line sign; a `#!` line that names something else; `<?xml` after a BOM;
    `.txt`; after Save As;
  - an e2e suite `e2e/run14.mjs`, listed in `all.mjs`. It opens a made-up file of each language and
    checks that tokens of each kind carry the language's colour classes, that the status bar names
    the language, and that spell check is off outside comments and strings. It also checks that a
    `.md` file is unchanged, that Save As to `.py` changes the colours, and that the large-file
    fallback works.
  - a contrast check of the new colours in all three themes (extend run10 `contrast`, or add one to
    run14).

## 3. Rules

As M13-BRIEF §3. In short:
- Commits by `MDEdit <noreply@mdedit.invalid>` with `TZ=UTC`, ending with the single
  `Co-Authored-By` line. No session links.
- No clock times (also not as epoch or hex values), paths, account or machine names, or emails in
  anything committed.
- Stage by path; never stage `3-tests/` or `7-changes/`. Never push.
- Made-up files only. Never change this computer's theme, registry, input language or file
  associations; test forced colours by CDP emulation.
- Run only the suites you touch; report a run killed for low memory instead of retrying.
- Do not kill an MDEdit that is running from `mdedit/target/release/`.
- If the item seems to need a change of the requirements, the test contract, the runner or the
  driver, stop and ask.

## 4. Output

`6-milestones/M14-REPORT.md`, in the form of BRIEF.md §7. It has:
- what was done, the tests, the evidence;
- the typing-latency table per language and size, before and after;
- the colours chosen, with their contrast ratios per theme;
- the decisions you made, and the known gaps;
- the gates.
