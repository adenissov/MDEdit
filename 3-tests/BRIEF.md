# Test-writing brief — MDEdit document core

Today is 2026-11-11. You are one of two independent test authors. Each of you writes a test set for the same product under a different, binding stance. A judge will later merge both sets. You will not see the other set, and you must not look for it.

The code does not exist yet. Your tests are data: they will be run by a runner the developers build against `TEST-CONTRACT.md`. The point of writing them now, from the specification alone, is that they cannot inherit the developers' blind spots. Do not try to guess how MDEdit will be built.

## 1. What to read

1. `1-requirements/REQUIREMENTS.md` (Draft v0.4) — the specification.
2. `3-tests/TEST-CONTRACT.md` — the scope, the decided behaviours (B1–B21), the case format, the steps and the checks. **Read all of it; it is binding.**

**Do not read anything in `2-architecture/`**, and nothing in `3-tests/` other than the contract and this brief. Avoiding the design is the purpose of this exercise.

## 2. What to produce

Everything goes in your own folder, given in your task prompt:

| File | Content |
|---|---|
| `cases/<area>.json` | One file per area of the contract (`open.json`, `inl.json`, …), each a JSON array of cases. |
| `fixtures/` | Exact-byte input files, for inputs that JSON text cannot express (non-UTF-8 encodings, invalid bytes, a BOM, very large files). Generate them with a script in your scratch directory; keep only the fixtures in the repository. |
| `PROPERTIES.md` | Property-based tests that data cases cannot express (§4). |
| `README.md` | Coverage table: every in-scope requirement ID and every behaviour B1–B21 → the case IDs that check it, with "none" where you have nothing and why. Then a list of **specification questions**: places where the requirements or the contract are ambiguous, contradictory or silent, each with the case IDs affected and the interpretation you chose. |

**Size:** aim for 150–250 cases. Quality matters more than count: every case must be able to fail for a real bug, and no two cases should catch the same bug.

## 3. How to write a case

- **Expectations must follow from the specification.** Every expectation must be justified by a requirement ID or a B-number. Do not encode a guess about the implementation as `must`.
- **Choose the right check.** Use `bytes` only where exactly one output is correct: the unedited save, and edits where B4 fixes the result (make these `should`, as B4 is a quality target). Where several outputs are acceptable, combine `unchanged_except` (`must`), `equivalent_to` (`must`), and `contains` / `not_contains` / `matches` for the specific style rule the case is about.
- **Make every case independently understandable:** a precise title and a rationale that names the bug it would catch.
- **Check your inputs parse the way you think.** A test whose input is not what it claims (a list you believe is loose but is tight, a "front matter" block that is really a thematic break) is worse than no test. You may verify this with a GitHub-dialect parser in your scratch directory: building a small Rust project with the `comrak` crate (with its GFM options enabled) is the recommended way. The Rust toolchain is 1.99.1 and Node 24 is installed; you may download crates or npm packages **into your scratch directory only**. Do not use `pulldown-cmark` for this: it is the parser MDEdit will use, so it would hide exactly the bugs you are looking for.
- **Check your `equivalent_to` claims** the same way where they are not obvious: render both Markdown texts and compare.
- **Validate your files:** every case file must parse as JSON; every `op` and `check` must be one the contract defines with the fields it defines; IDs must be unique; every `within`, `select` and block ref must actually occur in the input's visible text. Write a small validator in your scratch directory and run it before you finish.
- **Use the contract as written.** If you need an operation or a check the contract does not have, do not invent one: write the case as well as the contract allows and record the gap as a specification question.

## 4. Properties

`PROPERTIES.md` describes tests over generated inputs, which the developers will implement with property-testing tools. For each property give: an ID (`P-<set>-NN`), the statement, the requirement IDs and B-numbers, how inputs and edits are generated, the oracle (how a failure is recognized), and two or three concrete example inputs that a generator must be able to produce. Write 8–15 properties. Do not repeat what the data cases already cover.

## 5. Rules

- Do not modify any file outside your own folder. Do not run git commands that change anything.
- Web queries must be generic: no user name, paths or project details.
- Experiments and downloads go in your scratch directory, never in the repository.

## 6. Final message

When the files are written, reply with: your folder path; the number of cases per area and the number of properties; the five cases you think are most likely to catch a real bug; the specification questions in one line each; and a plain statement of what you verified with a reference parser and what you did not.
