# Judging brief — MDEdit test sets

Today is 2026-11-11. Two test authors, working independently and without seeing each other's work, each wrote a test set for MDEdit's document core under a different stance: **conformance** (cover every requirement and spec example) and **adversarial** (try to break the save path). You are the judge. You wrote neither set.

Unlike architecture plans, test sets are not alternatives: the goal is **one merged suite** that is correct, free of duplicates and as strong as the two sets together. Your main job is to make sure that no wrong expectation enters the suite, because a wrong test will later push the developers to build the wrong behaviour.

## 1. What to read

1. `1-requirements/REQUIREMENTS.md` (Draft v0.4) — the specification.
2. `3-tests/TEST-CONTRACT.md` — scope, decided behaviours B1–B21, format, steps and checks. Binding.
3. `3-tests/BRIEF.md` — the brief both authors received.
4. Everything in `3-tests/conformance/` and `3-tests/adversarial/`.

**Do not read `2-architecture/`.** The suite must stay independent of the design.

**Contract version.** Both sets were written against contract v1.0. The contract is now **v1.1**: its header lists the technical fixes made in answer to the authors' specification questions. The merged suite must follow v1.1. Convert cases to its forms (reference field names, fixture paths, `output_encoding`), and re-check every case whose expectation depends on a changed rule, especially encoding detection (B9) and the 2 MiB threshold (B19). Questions that v1.1 answers are closed and are not passed on to the user. Merge the remaining questions from both READMEs into one deduplicated list in §5 of your judgement.

## 2. How to judge

### 2.1 Validate
Write a validator in your scratch directory and run it over both sets: JSON parses; every `op` and `check` exists in the contract with the right fields; IDs are unique; every `select`, `within` and block ref occurs in the input's visible text; every referenced fixture exists. Record every failure.

### 2.2 Verify expectations
For every case decide whether its expectations follow from the requirements and the contract. In particular:
- `must` checks that encode a guess about the implementation, not a requirement or a B-number → downgrade to `should`, or remove.
- `bytes` checks where more than one output is acceptable → replace with `unchanged_except` + `equivalent_to` + targeted `contains` / `matches`.
- Inputs that do not parse the way the case claims, and `equivalent_to` targets that do not render the same as the intended result. Check these with a GitHub-dialect parser in your scratch directory: a small Rust project with the `comrak` crate and its GFM options is recommended (Rust 1.99.1 and Node 24 are installed; downloads go into the scratch directory only). Do not use `pulldown-cmark`. Verify at least every case whose verdict depends on a parsing subtlety, and a random sample of 20% of the rest.
- `unchanged_except` ranges that are too wide to catch anything, or too narrow for the edit.

### 2.3 Find conflicts
List every pair of cases, across or within the sets, whose expectations contradict each other for the same or equivalent input and edit, and every place where the two authors read the specification differently. **Do not settle these yourself.** They go to the user as specification questions (§4), with your recommendation. Until the user answers, keep the affected checks at `should` strength or leave them out of the suite, and say which.

### 2.4 Merge
- Keep every correct case that can catch a bug no other kept case catches.
- Where two cases catch the same bug, keep the stronger one, or combine them into one case with all their checks.
- Renumber as `T-<AREA>-NNN` and add `provenance` (contract §4).
- Merge both `PROPERTIES.md` files the same way: deduplicate, verify, renumber `P-NN`.
- **Fill gaps:** using the coverage of the merged suite against every in-scope requirement ID and B1–B21, add cases where coverage is missing or thin. Mark them `"provenance": ["judge"]`. Keep these to what is needed.

## 3. Rules

- Do not modify anything in `3-tests/conformance/`, `3-tests/adversarial/`, the contract or the briefs. Write only your outputs.
- Do not run git commands that change anything.
- Web queries must be generic: no user name, paths or project details.

## 4. Outputs

### 4.1 `3-tests/suite/`
- `cases/<area>.json` and `fixtures/` — the merged suite, valid against the contract.
- `PROPERTIES.md` — the merged properties.
- `README.md` — the coverage table (every in-scope requirement ID and B1–B21 → case and property IDs; "none" with the reason), and how to read `must` and `should`.

### 4.2 `3-tests/TEST-JUDGEMENT.md`
1. **Summary** — counts in, counts out, and the overall quality of each set, in at most 10 lines.
2. **Validation** — failures found, per set.
3. **Wrong or weakened expectations** — table: case, problem, evidence, what you did.
4. **Duplicates merged** — compact table.
5. **Conflicts and specification questions for the user** — numbered; for each: the question, the cases involved, each author's reading, your recommendation, and the status of the affected checks in the suite until the user answers.
6. **Gaps filled** — the cases you added and why.
7. **Strengths of each set** — what each stance found that the other missed.
8. **Remaining gaps** — what the suite still does not cover, within the scope of the contract.
9. **Verification log** — what you checked with a reference parser, and what you did not.

## 5. Final message

Reply with: the output paths; case and property counts (in from each set, out in the suite); the specification questions in one line each with your recommendation; the most serious wrong expectations you removed; and a plain statement of what you verified and what you could not.
