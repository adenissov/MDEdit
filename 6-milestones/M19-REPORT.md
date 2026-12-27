# M19 report: pasted attributes (BUG-012), navigation (BUG-010), left edge and line numbers (CR-011)

Brief: `M19-BRIEF.md`. Items: `../7-changes/BUG-012.md`, `BUG-010.md`, `CR-011.md`. Dates are UTC.

| Commit | What |
|---|---|
| `75f3597` | BUG-012 |
| `1764f57` | BUG-010 |
| `6f20574` | CR-011, and the ARCHITECTURE notes of all three items |
| `46e8601` | Version 0.1.0-rc.14 |

This report and its evidence (`evidence/M19/`) are committed after them and touch only
`6-milestones/`. **The release build should be made from `46e8601`.**

**One gate fails and needs a decision:** run10's axe check of the raw view (colour contrast of the
line numbers), see §3.5.

## 1. BUG-012: no paste stops a save or a recovery copy

### 1.1 What was wrong

The document goes to Rust as one JSON body, at a save and at every recovery copy. If Rust cannot read
one value in it, it refuses all of it. The failing check came first, in the real application
(`bug012-hostile-before.txt`): **23 of 33 checks failed**. (The fence case of that run did not reach the document; corrected, it ended the application, in a separate run on the old build.) The ways in were wider than the item's two:

| Way in | Effect before |
|---|---|
| `data-md` with a wrong type, nesting over 128, the RawValue key in two layers | refused, or an error in the page |
| `data-pm-slice`, ProseMirror's own mark, which any page can write: it names nodes *and their attributes* | the same; past every parse rule |
| `data-pm-slice` that does not match its content (`null`) | ProseMirror threw, and the browser inserted the HTML itself |
| 100 nested quotes or lists in ordinary HTML | refused (serde_json's limit of 128) |
| Half a surrogate pair in text or an attribute, in **both** views | refused |
| A code block with a fence of 9,007,199,254,740,991 characters | **the application ended**: Rust tried to allocate the fence |

### 1.2 What changed

- `ui/src/pm/attrs.ts` lists every attribute of every node and mark, with its kind, set or range,
  as the Rust side reads it. A value that does not fit gets the default; an unknown attribute, also
  `__proto__`, is dropped. The parse rules use it, including `data-label`, `data-href`, `start`,
  `data-lang` and the image width.
- `transformPasted` checks the whole slice again, which covers `data-pm-slice`. A mark that does not
  match its content is ignored, and the content is pasted without it. A drop from another program is
  always read without the mark, because it cannot be tried twice.
- A paste reaches at most 40 levels (a file is parsed to 32 containers). Deeper containers give way
  to their paragraphs; the text is kept.
- Inserted content that would still nest beyond 58 levels, and a paste or drop the schema does not
  allow, are refused with a new message, "This content could not be inserted."
- Half a surrogate pair goes to Rust as U+FFFD, from both views, however it came into the document.

### 1.3 Tests

- `ui/src/pasteattrs.test.ts`, 23 tests. The table must name exactly the schema's attributes. Each of
  the nine node types with an own rule is pasted with wrong types, an unknown attribute, deep nesting,
  the RawValue key, `__proto__` and values out of the set. Also: genuine copies come back as the same
  nodes; 150 random hostile pastes go through the real core, each with a raw-view text and a save.
- `e2e/run7.mjs`, section `hostile`: 33 checks, all pass now (`bug012-hostile-after.txt`).

## 2. BUG-010: navigation only to the application's own origin

The guard compared the host alone. In the locked sources (`tauri` 2.12.5, `protocol::origin`,
`get_app_url`) the served origin on Windows is `http://tauri.localhost`; https only with
`use_https_scheme`, which no window sets. `may_navigate` now asks for that scheme and host, no port,
no user information. `http://localhost:1420` passes in a debug build only. The `tauri:` scheme, not
served on Windows, no longer passes.

The unit test (33 foreign URLs; the commit message says 32; each as release and as debug, and the application's own forms) was run
against the old rule first and failed. That windows still open with content is shown by every e2e
suite, which starts the application with the new guard.

**Known limit (point 2 of the item):** Tauri lets a URL through that its own parser refuses, for
example `ms-settings://h:1\x` (`tauri-runtime-wry` 2.12.3, `unwrap_or(true)`). The guard is not asked.

## 3. CR-011: left-edge line and line numbers

### 3.1 What changed

- The line is the right border of CodeMirror's gutter area. A gutter without content, outside the
  numbers' setting, keeps it there when the numbers are off.
- Numbers, line and text are placed together, 12 px each side of the line. The width of the text in a
  wide window is as before (916 px).
- Line and numbers share a new variable, `--cm-edge`. The caret's line has no mark in the gutter.
- `raw.lineNumbers` defaults to true in the three places the brief names. A stored value wins.
- A fault found on the way: CodeMirror does not measure wrapped lines again when only the gutter makes
  the text narrower, so numbers stood beside the wrong rows. A small plugin makes it measure.

### 3.2 Contrast

| | Colour | Contrast with the background | Text, for comparison |
|---|---|---|---|
| Light | `#afb8c1` | 2.01 | 15.8 |
| Dark | `#484f58` | 2.28 | 17.39 |
| Forced colours (emulated) | `CanvasText` | system | system |

### 3.3 Tests

`run16`: 127 of 127, unchanged by me. Rust test `defaults_and_stored_values`: nothing stored,
`false`, `true`, only `wordWrap`, and damaged values; it failed before the change.
Pictures: `evidence/M19/cr011-*.png`.

### 3.4 Large documents

Medians of 3 runs, old and new build in turn (`cr011-raw-open-scroll.txt`). Old build: numbers off;
new build: numbers on.

| Document | Shown, ms | Scroll step p95, ms | Far jump, slowest, ms |
|---|---|---|---|
| prose-500k | 2453 → 2131 | 33.5 → 33.8 | 117 → 97 |
| tables-lists-500k | 2127 → 2189 | 33.5 → 35.9 | 126 → 116 |
| one-paragraph-500k | 2042 → 2085 | 41.8 → 48.2 | 36 → 41 |
| prose-2m | 2181 → 2211 | 33.8 → 33.6 | 121 → 121 |

A step is two frames. With three runs, only one-paragraph-500k hints at a small cost.

### 3.5 Needs a decision: contrast of the numbers

axe (run10) asks for 4.5:1 for text and finds the numbers at about 2:1. V-2 asks for *light* grey. I
kept the brief's colours, and did not add an exception to the check. Either accept it (an exception
for `.cm-gutterElement` in `hardening.mjs`), or choose a darker grey, such as the previous colour of
the numbers (`#6e7781` light, `#8b949e` dark), which is no longer a light grey.

## 4. Changed expected results in existing tests

All because the numbers are now on by default; none switches them off to keep an old result.

| Test | Change |
|---|---|
| `src-tauri/src/commands/settings.rs`, `defaults_and_stored_values` | default `lineNumbers: true` |
| `ui/src/shell.test.ts`, Settings writes back only changes | starts from on, switches off |
| `e2e/shell.mjs`, Settings by keyboard, then the View menu | the same keys now switch off, then on again; the picture is renamed |
| `e2e/shell.mjs`, restore after the command walk | restores on |
| `e2e/changes13.mjs`, word wrap off | sets only the word wrap; the numbers keep their default |

## 5. Decisions made

- An empty file and the row after a final line break have a number, as CodeMirror does. A click on a
  number does nothing new.
- A wide window centres the group for the usual width; the margin is whole pixels, so the digits look
  the same when a long line is scrolled sideways.
- `data-lang` from MDEdit's own copy now keeps the whole info string (`rust title=x`), which was lost.
  `<ol start="0">` stays 0.
- A forged mark that puts a table around bare text gives an empty table. ProseMirror never writes it.

## 6. Known gaps

- **Nesting made without a paste:** Increase Quote or Tab in a list, repeated past about 58 levels,
  still makes a document Rust refuses. The brief is about pastes; I left the commands alone.
- During an input-method composition ProseMirror leaves the paste to the browser. The parse rules
  still check the attributes; this path has no test.
- Drops go through the same checks, but no test drops hostile HTML from another program.
- **Stored `lineNumbers: false` nobody chose:** builds up to 0.1.0-rc.2 wrote every field when Settings
  was closed with OK (fixed in `c3749bd`). Such a file keeps the numbers off. Later builds write only
  what was changed.
- Forced colours were tested by emulation only, as the brief asks.

## 7. Gates

| Gate | Result | M18 |
|---|---|---|
| Runner, suite and holdout | 460/460, must 0/970, should 0/184; P-01 to P-14 and P-17 ok; P-15, P-16 not implemented | same |
| `cargo test --workspace` | 243 passed, 0 failed, 2 ignored | 242, 2 ignored |
| `npm test` | 26 files, 306 tests passed | 25, 283 |
| `npm run check` | no errors | |
| Fuzz, seeds 1, 2, 3 | 1, 0, 2 failures of 488 saves each | same counts |
| `npm run tauri:build` | built from `46e8601`; path check passed | |
| run6 | 186/186 | |
| run7 | **114/115**: cmark-gfm is not installed here | 81/82, same cause |
| run8 (print and export) | 99/99, unchanged | 99/99 |
| run10 | **135/136**: axe, contrast of the line numbers (§3.5) | 136/136 |
| run13 | 47/47 | |
| run14 | 137/137 | |
| run16 | 127/127 | |

run7 and run16 ran on a build of `46e8601`. run6, run8, run10, run13 and run14 ran on a build of the
same code before the version commit. The release executable was built but not started: it would read
the user's own settings.

## 8. Blocking issues

None in the code. The release waits for the decision in §3.5.
