# M22 report: the raw view's colours from VS Code, and YAML values (CR-016)

Item: `../7-changes/CR-016.md`, approved 2026-12-31 and built ahead of M21. Lane Small: the tests first, one coder (the coordinator), one
independent reviewer. No separate brief: the item's points 1–4 were the brief. Dates are UTC (2026-12-31).

| Commit | What |
|---|---|
| `b7de4a4` | Requirements v0.18 (V-2, V-10), ARCHITECTURE §6.9 |
| `e5cf754` | The colours, the YAML values, the tests; version 0.1.0-rc.16 |
| `de07cf6` | After the review of the code |
| `384ec59` | After the check in the app; BUG-025 filed |

## 1. Done

- **Colours.** The raw view has the token colours of VS Code's Light+ and Dark+ on MDEdit's own backgrounds, in Markdown files too. The newest VS Code
  themes (Light 2026, Dark 2026) were not taken: they have the colours that MDEdit had. All 24 colours reach 4.5:1 on the editor's background.
- **Kinds apart:** keywords, control keywords, functions, types, variables, properties, tags, attributes, attribute values, numbers, constants,
  regular expressions, escapes. Before, several shared one colour.
- **YAML:** unquoted values are marked as text, number or constant, also in YAML code blocks of a Markdown file (`mdedit/ui/src/cm/yaml.ts`).
- **Find:** the current match shows its text in the text colour; in a Windows contrast theme, marks have the system's text colour throughout.
- **Unchanged:** code blocks of the formatted view and exports (GitHub's colours), the Rust code, the bytes of any file.

## 2. Expected results that changed

All in run14 (`mdedit/e2e/changes14.mjs`), from V-2 and V-10 v0.18: the unquoted YAML value has a colour (approved by the user by name); XML
attributes and values, Python and Rust types, JSON keys and constants have their own colours; in Markdown, a level-one heading and its mark have the heading colour,
the address of a link the text colour, and code blocks the same rules as code files.

## 3. Review

Verdict: first "fix first", then **approve** after a check in the real app. No security finding. Fixed: a wrong expectation in run14, unreadable text on the
current match in the dark theme, marks in contrast themes, YAML keys behind an anchor or a tag, tests for each kind of token. Left:

- In the light theme unquoted YAML text and `true`/`null` have the same blue, as in VS Code. V-10 says so.
- YAML aliases have the anchor's colour, and the dark theme's quote mark the list mark's: the parsers give them one kind.
- Older than M22 and filed: BUG-024 (YAML nested about 2,000 deep), BUG-025 (slow typing in a long line with many short values; two crashes of the page
  in the reviewer's first runs of such lines, not seen again). The new YAML marks stop at 250 in a line, so they add little to it.

## 4. Gates

| Gate | Result |
|---|---|
| `npm test`, `npm run check` | 429 passed; 0 errors |
| `cargo test --workspace --locked` | 248 passed, 0 failed, 2 ignored |
| Runner, suite and holdout | 460/460, must 0/970, should 0/184; P-15 and P-16 not implemented, as before |
| `cargo audit`; `npm audit --omit=dev` (`ui`, `e2e`) | 0 vulnerabilities (11 allowed warnings); 0 / 0 |
| End-to-end, all 13 suites | all passed, run12 32/32 and run14 137/137 among them; run7 147/148 (only the opt-in cmark-gfm check, as before) |
| Typing, p95 (F-10: 50 ms), before the 250 limit was added | YAML 250 KB 40 ms, JSON 500 KB 32 ms |

Not run: the save fuzzer; neither the Rust code nor the formatted view's code changed.
