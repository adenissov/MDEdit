# Changes: bugs and change requests

This folder is MDEdit's tracker. Every bug and every change request is one Markdown file here, and
`QUEUE.md` says what is worked on next. Set up 2026-11-21.

Rules that hold for every file in this folder:

- **Dates only, in UTC**, never clock times. (The commit dates are UTC; a local date next to them
  would show the time zone.)
- **No names, account names, folder paths of a real PC, or machine details.** A path in a report is
  written as `<Documents>\…` or replaced by a made-up one.
- **No screenshots that show real folders or documents.** A screenshot is kept only if it shows a
  test document.

## 1. Items

| Kind | File | What it is |
|---|---|---|
| Bug | `BUG-nnn.md` | MDEdit does something other than the requirements, the architecture or the test contract say; or it loses data, crashes, or is unsafe. |
| Change request | `CR-nnn.md` | The behaviour is as specified, and something else is wanted: a new feature, a changed behaviour, a changed limit. |

Numbers are given in order and never reused. A report that turns out to be a duplicate, or not a
bug, keeps its file with the status `rejected` and the reason.

Start a new item from `TEMPLATE.md`. The reporter fills in only "Report"; a single sentence is
enough. The coordinator fills in the rest at triage.

`found-by` records who found the item: `owner-use` (the owner, using the app), `external-user`
(anyone else, for example a GitHub issue), `agent-review` (a reviewer or verifier agent),
`coordinator` (the coordinating session, outside a review) or `ci-gate` (an automated check). A bug
whose `found-in` is a release candidate escaped every gate before that build; the count of such bugs
by `found-by` is the escaped-defect metric in `../8-metrics/GAPS.md`.

## 2. Reporting

Any of these works:

1. Tell the coordinator in the chat.
2. Write notes in a file on the PC where the problem showed (for example in MDEdit), and bring the
   text over.
3. Write the item file directly.
4. Put a report as you wrote it into `7-changes/inbox/`. That folder is not in the repository
   (git ignores it), so a raw report may hold real paths and names; the coordinator writes the
   cleaned item from it.

What helps most: what you did, what you expected, what happened, and the build (Help > About, or
the SHA-256 of the exe).

## 3. Triage (coordinator)

For each new report:

1. **Clean it:** remove names, paths and machine details.
2. **Reproduce it** on the named build, or the current one. A report that cannot be reproduced
   stays `new` with what was tried.
3. **Name what it touches:** the requirement, architecture section or contract clause. This decides
   the kind: the specification is clear and MDEdit differs (bug); the specification is silent or
   says otherwise (change request).
4. **Set the severity and the lane** (below).
5. **Propose a place in `QUEUE.md`.** The user decides the order.

**Severity**

| Severity | Meaning |
|---|---|
| `security` | Anything that lets a document, a file or the network do what the user did not allow. |
| `data-loss` | Text or a file is lost, damaged or silently changed. |
| `major` | A feature does not work, with no reasonable way round it. |
| `minor` | It works, with a flaw or a way round it. |
| `wish` | Change requests only. |

## 4. Lanes

| Lane | What goes in | Pipeline |
|---|---|---|
| **Hotfix** | `security`, `data-loss` | At once, alone, ahead of the queue: failing test, one fixer, an independent security review, every gate, a new build. |
| **Small** | A bug where the specification is clear | In a batch: failing test first, one coder, one reviewer. |
| **Feature** | A change request that fits the architecture | The requirement change is approved by the user first. Then tests by an author who does not see the code, plus holdout cases the coder never sees; one coder; one reviewer. |
| **Large** | A new subsystem, or a change to the architecture | The full contest: two designs and a judge, then two coders and a judge. |

A **Small** item moves to the contest form (two coders, or two independent diagnoses) when its
first fix fails review, or when the cause is unclear after one attempt.

Rules for every lane:

- **Test first.** Every bug gets a permanent test that fails before the fix. A bug only a person can
  see gets a step in `6-milestones/MANUAL-CHECKLIST.md`.
- **Expected results of existing tests change only with a requirement change or the user's
  approval.**
- **A reviewer who did not write the change** checks it in the real app, not only through the
  tests.
- **Requirements first.** A change request changes `REQUIREMENTS.md`, then the test contract and
  cases, then the code; never the other way round.

## 5. Batches

- **One batch at a time** (one build and test run at a time on this PC). A hotfix interrupts it.
- A batch is 3–8 related items from the top of "Next" in `QUEUE.md`, and is a change milestone
  (M11, M12, …) with its report and review in `6-milestones/`.
- A batch ends with: every gate green, a new build with its own version, the new SHA-256 in
  checklist step R1, and a line per item in the batch's report.
- The user then checks each item on that build. Only that closes an item.

## 5a. From release candidate to release

(Decided by the user, 2026-11-23.) A release candidate becomes the release when all of these hold:

1. No open item of severity `security`, `data-loss` or `major`.
2. The user has checked the candidate: every step of the manual checklist
   (`6-milestones/MANUAL-CHECKLIST.md`) done, each item of its batches `verified`.
3. Every open decision on the sign-off page and in `PROCESS-LOG.md` §6 answered.
4. Two weeks of everyday use of that candidate with no new `security`, `data-loss` or `major`
   item. A new candidate restarts the two weeks only if it fixes one of those or changes behaviour;
   a candidate that changes only the icon, texts or documents does not.

Then the same commit is built again with only the version changed (for example `0.1.0`), checked
as in checklist R1, and tagged.

## 6. Status

`new` → `triaged` → `queued` → `in work` → `fixed` (names the build) → `verified` (by the user) →
`closed`.

Side exits: `rejected` (with the reason), `deferred` (with what would bring it back).

The status in the item file is the record. `QUEUE.md` lists the same items in working order.
