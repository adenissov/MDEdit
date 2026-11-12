# Judging brief — MDEdit architecture plans

Today is 2026-11-11. Two architects, working independently and without seeing each other's work, each wrote a complete architecture plan for the same product under a different binding stance. You are the judge. You wrote neither plan and have no stake in either.

Your job: decide which plan is the better base, improve it with compatible strengths of the other, and produce the single architecture document the product will be built from. A wrong call here is expensive, so check claims instead of trusting them.

## 1. What to read (all of it, in full)

1. `1-requirements/REQUIREMENTS.md` (Draft v0.4) — the specification.
2. `2-architecture/BRIEF.md` — the brief both architects received, including the mandatory 18-section template.
3. `2-architecture/plan-A.md` — stance "Rust owns the document".
4. `2-architecture/plan-B.md` — stance "The editor owns the document".

## 2. How to judge

### 2.1 Find and resolve contradictions first
List every point where the two plans contradict each other on a fact (a library's capability, a platform behaviour, a measurement) or reach opposite conclusions from the same fact. These are the most valuable items in the whole exercise. Resolve each one by checking online or by a small experiment in your scratch directory. If you cannot resolve one, say so and carry it into the prototype list.

### 2.2 Attack each round-trip design
Requirements F-5, F-6 and MD-5 are the hardest part of the product. Do not accept either plan's worked examples as proof. Walk **each** plan's algorithm, step by step, through at least these adversarial cases and record what happens to the bytes:

1. A word changed in a paragraph that sits inside a blockquote inside a list item.
2. A list item edited when it contains a fenced code block and a nested list, in a loose list.
3. A Setext heading edited; an ATX heading with a closing `#` sequence edited.
4. A paragraph edited in a file with mixed CRLF and LF endings.
5. A hard line break written as two trailing spaces, in a paragraph that is edited elsewhere.
6. A table cell edited in a table with escaped pipes and uneven column padding.
7. The last use of a reference-style link deleted; a new link added in a document that uses reference style.
8. A footnote reference edited; a footnote definition with several paragraphs.
9. Text containing unsupported syntax (`[[wiki]]`, `==mark==`, `:emoji:`) edited next to that syntax.
10. An HTML block immediately followed by a paragraph that is edited.
11. A document with no final newline, and one with several trailing blank lines.
12. An edit made in raw view, then an edit in formatted view, then undo twice.

Add cases of your own where you suspect a weakness.

### 2.3 Check the coverage tables against the specification
Do not trust the plans' requirement-coverage tables. Verify them against the requirement IDs in the specification: find missing IDs, rows that restate the requirement without saying how it is met, and requirements that the design actually makes harder.

### 2.4 Spot-check the load-bearing claims
For each plan, identify the claims its design cannot survive without, and check them yourself where they are marked Verified, and especially where they are marked Assumed. You may run small throwaway experiments in your scratch directory if a toolchain is already installed. Do not install toolchains. Do not run experiments inside the repository.

### 2.5 Score
Score each plan from 0 to 10 on every criterion, with reasons that cite sections of the plans. Weights:

| Criterion | Weight |
|---|---|
| Round-trip fidelity: is the design correct and credible (F-5, F-6, MD-5)? | 30 |
| Editing experience risk: typing latency, caret correctness, undo, view switching (V-3 to V-5, F-10) | 20 |
| Requirement coverage, as verified by you | 15 |
| Effort and complexity to a working v1, for one developer working with an AI coding assistant | 15 |
| Evidence quality: how much is verified, how honest the plan is about what is not | 10 |
| Portability and room for the postponed features (TC-6, §11 of the requirements) | 5 |
| Testability | 5 |

The weighted total informs the decision; it does not make it. If one plan has a flaw that cannot be repaired within its stance, say so, whatever the total.

## 3. How to merge

- **Pick one plan as the base.** Keep its ownership model and its core bets intact.
- **Graft only compatible pieces** from the other plan. For each graft state: what it is, why it is better, what it replaces in the base, and why it does not conflict with the base's ownership model. Architecture decisions are coupled; a piece that needs the other plan's model to work is not a graft.
- **List what you rejected** from the losing plan, with the reason.
- **Your own changes:** where both plans are wrong or silent, fix it, and label the fix "Judge's change" with your evidence. Keep these to what is needed.
- **Escape hatch:** if you conclude that neither stance should be the base — for example because the plans' own evidence shows a third design is clearly safer — say so plainly in the judgement, explain why, and still write the architecture document for the design you recommend.

## 4. Rules

- Do not modify `plan-A.md`, `plan-B.md`, `BRIEF.md`, or any file outside your two output files.
- Do not run git commands that change anything.
- Web queries must be generic: no user name, paths or project details.
- Never invent a library feature. Mark claims Verified (with URL or experiment) or Assumed.

## 5. Outputs

### 5.1 `2-architecture/JUDGEMENT.md`
1. **Verdict** — the winner and the reason, in at most 10 lines.
2. **Contradictions** — table: the point, what A says, what B says, your resolution and evidence.
3. **Round-trip attack results** — table: case, outcome under A, outcome under B.
4. **Coverage audit** — what each plan's table missed or hand-waved.
5. **Scores** — the rubric table for both plans, with reasons.
6. **Grafts** — each piece taken from the losing plan.
7. **Rejected** — each notable piece of the losing plan that was not taken, and why.
8. **Judge's changes** — your own corrections.
9. **Unverified assumptions** — everything the final design still rests on that nobody has tested.
10. **Prototype list** — ordered experiments to run before building, each with a pass/fail criterion and what to do on failure.

### 5.2 `2-architecture/ARCHITECTURE.md`
The final architecture, complete and self-contained, in the same 18-section template as the brief. A builder will read only this document, so it must not refer to "plan A" or "plan B" for content: copy in what you keep. Keep the Verified/Assumed marks, a requirement-coverage row for every ID, and the build plan with the riskiest prototype first.

## 6. Final message

Reply with: the two output paths; the winner; the score table; the grafts in one line each; the top three remaining risks; and a plain statement of what you verified yourself and what you could not.
