# Architecture planning brief — MDEdit

Today is 2026-11-11. You are one of several independent architects. Each of you writes a complete architecture plan for the same product under a different, binding design stance. A separate judge will later compare the plans. You will not see the other plans, and you must not look for them.

## 1. What to read

1. `1-requirements/REQUIREMENTS.md` (Draft v0.4) — read all of it. This is the specification.
2. (The interview files `1-requirements/Interview1.txt` and `Interview2.txt` were removed on 2026-11-25.)

Do not read any other file in `2-architecture/`.

## 2. What is binding and what is not

- **Binding:** every requirement with an ID (TC, V, MD, SP, IMG, F, EX, UI, W, NF), the two guiding rules in §1 of the requirements, and your assigned stance (given in your task prompt).
- **Not binding:** the list "Proposed building blocks" in §2 of the requirements. It is a first guess. Keep, replace or drop any item on its merits.
- **Design for later, don't build:** the postponed features in §11 of the requirements. The architecture must not rule them out. Say briefly how D-1 (Linux/macOS), D-2 (other UI languages), D-9 (split view), D-10 (tabs) and D-11 (outline pane) would fit.

If your stance forces a weakness, do not abandon the stance. Design the best architecture possible under it and state the weakness honestly in the risks section.

## 3. How to work

- **This is a plan, not an implementation.** Do not scaffold a project, and do not create or change any file in the repository except your single output file.
- **Make sure bets.** Prefer proven, actively maintained libraries with permissive licenses. Every important choice needs evidence. Where a choice is a gamble, say so and say what the fallback is.
- **Verify, don't recall.** Library and platform facts change. For every library, crate or platform API your design depends on, check its current state online: latest version, maintenance activity, license, and the specific capability you rely on (for example: does the parser really give byte-accurate source positions for every node type? does it parse GitHub alerts, footnotes, `$` math, front matter? can Tauri 2 reach the WebView2 interface needed for PDF output? what does WebView2 spell check expose?). Mark each such claim **Verified** (with a URL) or **Assumed**. Never invent a feature.
- **Experiments are allowed, not required.** If a Rust or Node toolchain is already installed, you may run small throwaway experiments in your scratch directory (given in your task prompt) to test an assumption, for example a parser's source positions on awkward input. Do not install toolchains. Do not run experiments inside the repository.
- **Privacy:** web queries must be generic. Do not put the user's name, paths or project details in any query or request.
- **Decide.** Do not write "X or Y could be used". Pick one, give the reason, and put the alternative in the rejected-decisions section.
- **Be specific.** Name types, modules, commands, message shapes and algorithms. A reader should be able to start building from your plan without making architectural decisions.

## 4. Output

Write one Markdown file at the path given in your task prompt, with exactly these sections in this order.

1. **Summary** — at most 15 lines: the design in a nutshell and its three main bets.
2. **Architecture overview** — components and processes, who owns what, with a diagram (Mermaid or ASCII).
3. **Document model and source of truth** — where the canonical document lives; the data structures; how the raw text, the parsed tree and the editor state relate to each other.
4. **Round-trip design (F-5, F-6, MD-5)** — the exact algorithm:
   - how an unedited save is byte-identical;
   - what a "block" is, how block identity is tracked, and how "changed" is detected;
   - how a changed block is re-serialized, and how its style is inferred;
   - constructs that span or interact across blocks: reference-link definitions, footnote definitions, nested lists, tight versus loose lists, nested blockquotes, tables, front matter, HTML blocks, alerts;
   - mixed line endings, encodings, trailing whitespace, final newline;
   - **three worked examples** with source before and after: (a) one word changed in a paragraph of a document that uses reference links and `_` emphasis; (b) a task checkbox toggled inside a nested list; (c) a row inserted into a table.
5. **View switching (V-3 to V-5)** — how formatted and raw views hand over; caret and scroll mapping; undo history across views.
6. **Editing surface** — library choices for the formatted and raw views; a mapping table covering every Markdown feature in §4 of the requirements (feature → parsed node → editor node → serialized form); handling of math, Mermaid, alerts, front matter, raw HTML and the four editor-written HTML tags; typing shortcuts (§5.3); paste handling.
7. **Rust core** — crate and module layout; key types; the full command and event surface between webview and Rust, with payload shapes; what crosses that boundary per keystroke, and how F-10 is met.
8. **Files** — encoding detection, line endings, atomic save, external-change detection, crash recovery, recent files.
9. **Images and security** — how local images are served, remote-image blocking, HTML sanitization, content security policy.
10. **Export and print** — the pipeline for HTML, PDF, DOCX and print, including how math and diagrams get into each.
11. **UI shell** — menu bar (native or in the webview: decide and justify, including dark theme), toolbar, context menus, status bar, settings, themes, spell check.
12. **Windows integration and platform layer** — file associations, jump list, one document per window (F-2), portable settings, and the shape of the platform abstraction (TC-6).
13. **Testing strategy** — per NF-6, with the corpus and the properties tested.
14. **Requirement coverage** — one table row for **every** requirement ID in the specification: where and how it is satisfied, or "at risk" with the reason. No ID may be missing.
15. **Assumptions and risks** — ranked, most dangerous first. For each: what is assumed, whether it is verified, what breaks if it is wrong, and the cheapest experiment that would test it.
16. **Build plan** — ordered milestones, each ending in something demonstrable, with relative size (S/M/L). The first milestone must be a prototype that tests the most dangerous assumption.
17. **Rejected decisions** — the alternatives you considered and why you rejected them. You must cover at least: the other ownership model (see your stance); a text-canonical "live preview" design in which the raw text is the only model and the formatted view is the text editor with rendering decorations; and a pure-Rust UI without a webview.
18. **Sources** — the URLs you consulted.

Write completely, without padding. Do not shorten a section to save effort; do not repeat the requirements back.

## 5. Final message

When the file is written, reply with: the output path; a summary of at most 10 lines; your top three risks; and a plain statement of what you verified and what you could not.
