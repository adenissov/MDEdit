# MDEdit — whole-codebase review and vulnerability audit (2026-11-15)

Release candidate 0.1.0-rc.1, commit 4678f53. Five read-only reviewers (brief: `WHOLE-REVIEW-BRIEF.md`):
data integrity (DI), document core (DC), security and privacy (SP), cross-feature behaviour (CF), and a
dedicated vulnerability audit (VA). One verifier checked every finding independently, with temporary
tests where possible (removed afterwards). Raw findings with locations: `WHOLE-REVIEW-FINDINGS.md`.

**Result: 30 findings, 29 confirmed or plausible, 1 refuted.** 8 major, 21 minor. The user asked to fix
all confirmed findings, security first.

## Verified findings

Verdicts: T = confirmed by a failing test or measurement, R = confirmed by tracing the code,
P = mechanism real, trigger unproven, X = refuted.

### Security and privacy (fix first)

| ID | V | Severity | Impact |
|---|---|---|---|
| SP-2 | T | major | Allowing remote images (bar or setting) also opens `\\host\share` images on any host → Windows sends NTLM credentials. A UNC-only document never shows the bar. |
| VA-1 | T | major | A few hundred nested `>` or `- ` (a ~500-byte file) overflow the stack on open: the whole process aborts, all windows close. Edits inside quotes ~60 deep / lists ~30 deep fail to save (serde_json 128-level limit on IPC). |
| VA-2 | T | major | DLL planting: `bcrypt.dll`, `bcryptprimitives.dll`, `dwmapi.dll` (static imports) and `uxtheme.dll`, `dbghelp.dll` (runtime) are looked up in the exe's folder first. `DependentLoadFlags` 0, no `SetDefaultDllDirectories`. |
| VA-3 | R | major | A planted `mdedit-settings.json` beside the exe is trusted (portable mode whenever the folder is writable): UNC `recent` entries are opened at every start (NTLM, no user action), remote images can be switched on; recent paths are written into e.g. Downloads. |
| SP-1 | T | minor | Exports embed/copy any local image the document names (`../`, absolute), also hidden ones. |
| VA-4 | R | minor | Any `.<name>.*.mdedit-tmp` next to a recent file is offered as the user's interrupted save, whoever wrote it. |
| VA-5 | R/P | minor | A symlink image to a UNC path bypasses the network-path check (needs symlink rights). |
| VA-6 | R | minor | Remote fetcher reaches loopback/LAN/link-local hosts, also via redirects; follows https→http. |
| SP-4 | R | minor | Ctrl+click on a `C:/…` link does nothing. |
| SP-3 | X | – | Refuted: wry denies new-window requests when no handler is set. |

### Data loss, hangs, fidelity

| ID | V | Severity | Impact |
|---|---|---|---|
| DC3 | T | major | After ~30 saves of a 1 MB file (~110 of 300 KB) old generations are evicted: undo past them reformats untouched blocks on save; the first raw view's undo base is empty. |
| DC2 | T | major (raised) | Find is quadratic per text block: 4 s at 30 KB, 72 s at 120 KB. |
| DC1 | T | major | Case-insensitive Find/Replace is off by one per "İ" → Replace edits the wrong characters. |
| DI-1 | R | major | Start-up `read_dir` of each recent file's folder on the main thread → no window while shares are unreachable. |
| DI-2 | T | minor | `README` takes `README.md`'s temporaries (offer, restore, delete). |
| DI-3 | T | minor | A briefly locked settings file → defaults overwrite it on the next write. |
| DI-4 | R | minor | Text typed into an Untitled window while a file opens into it is lost. |
| DI-5 | R | minor | After a renderer crash, a deleted-outside document comes back clean; close loses it. |
| DI-6 | T | minor | Shift_JIS/Big5/GBK: untouched bytes change after any edit (`ED 40` → `FA 5C`). |
| DI-7 | P | minor | A panic while loading blocks that window and every later open. |
| DC4 | T | minor | Pasted reference links ignore the document's definitions; saved escaped. |
| DC6 | T | minor | Sid index overflow beyond 2^22 blocks (unreachable within the 2 MB formatted limit). |

### Cross-feature behaviour

| ID | V | Severity | Impact |
|---|---|---|---|
| CF8 | T | minor | Find-bar Replace / Paste during a view toggle edits the view being left. |
| CF5 | R | minor | File drop blocks the UI thread of all windows while the target session is locked or loading (also for .md drops). |
| CF1 | R | minor | Insert > Front Matter on existing front matter selects all of it. |
| CF2 | R/P | minor | Diagrams keep the old theme after a theme switch; view/export renders can mix themes. |
| CF3 | R | minor | Save As to another folder breaks relative images without notice. |
| CF4 | R | minor | Settings OK writes back theme/zoom from when the dialog opened. |
| CF6 | R | minor | One 8-worker image pool for all windows; slow remote fetches starve local images. |
| CF7 | R | minor | A page that failed to start closes only via "not responding"; recovery offers consumed. |
| CF9 | R | minor | Remote image cache has no size cap. |

### Supply chain

`npm audit --omit=dev`: 0 vulnerabilities. RustSec pages checked by hand for rustls, rustls-webpki,
ammonia, quick-xml, tauri, ureq, html5ever, png: locked versions are patched. `cargo audit` was not
installed and not run; `proc-macro-error` is unmaintained (build time only).

## Fixes

See the fix reports `WHOLE-FIX-REPORT.md` (security, part 1) and `WHOLE-FIX-REPORT-2.md` (the rest).
