# Whole-codebase review: raw findings to verify (2026-11-15, RC 0.1.0-rc.1 at 4678f53)

Four read-only reviewers (brief: `WHOLE-REVIEW-BRIEF.md`). Nothing below is confirmed yet. DC5 duplicates
DI-6 and is merged into it. Severities are the reviewers'.

## Security and privacy (SP)

- **SP-1 major.** Exports (HTML embed/copy, DOCX, PDF) include the bytes of every local image the
  document names, anywhere on the drive (`../`, absolute), also images hidden in `<details>` or 1 px.
  A received document can make the user's export carry their private pictures. Where:
  `src-tauri/src/protocol.rs:116-150` (`load_image`/`local_path`), `src-tauri/src/commands/export.rs:367-431`
  (`image_rewrite`), `crates/mdedit-core/src/export/assets.rs:76-109`, `export/docx.rs:755-790`,
  `src-tauri/src/images.rs:163-197`. Repro: doc in `<tmp>\a\doc.md` with `<img src="../secret.png" width="1">`,
  PNG at `<tmp>\secret.png`; export HTML (embed) → contains `data:image/png;base64` of it. Unit test via
  `image_rewrite(... ImageMode::Embed ...)` with `found` from `load_image`.
- **SP-2 major.** The remote-images permission (bar click or "Always load remote images") also allows
  UNC/network image paths outside the document's share → Windows sends the NTLM hash to a host the
  document names; a doc with only UNC images never shows the bar. Where: `protocol.rs:101-110,153-155`,
  `ui/src/app/images.ts:28-41`. Evidence: test `network_paths_are_gated` asserts `local_path(\\server\share\a.png, Some(doc), true).is_ok()`.
- **SP-3 minor.** Middle-click on a link in a raw-HTML block: only `click` is cancelled
  (`ui/src/pm/nodeviews/index.ts:170`); no `on_new_window` handler (`src-tauri/src/docwin.rs:189-196`)
  → possibly an uncontrolled WebView2 pop-up. Needs a run.
- **SP-4 minor.** Ctrl+click on `C:/docs/x.md` / `C:\x.md` does nothing: `/^[a-z][a-z0-9+.-]*:/i` treats
  `C:` as a scheme (`ui/src/shell/shell.ts:486`).

## Data integrity (DI)

- **DI-1 major (hang).** `setup` runs `read_dir` on each recent file's folder on the main thread before
  any window (`src-tauri/src/app.rs:269-288`, `crates/mdedit-platform/src/fs.rs:70-79`); unreachable shares
  → long start-up stall.
- **DI-2 minor.** `leftover_temporaries` matches `.<name>.*.mdedit-tmp`, so `README` also takes
  `README.md`'s temporaries; `drop_own_leftovers` can delete another file's safety copy
  (`fs.rs:70-90`, `app.rs:276-283`, `docwin.rs:73-79,121-130`). Unit test: `README.md` + `.README.md.1-0.mdedit-tmp`,
  `leftover_temporaries(dir/"README")` should be empty.
- **DI-3 minor.** Any non-parse read error of the settings file → defaults, path kept, next flush
  overwrites the file (`src-tauri/src/settings.rs:60-77`). Unit test: hold file with share_mode(0), load, set, release.
- **DI-4 minor.** Opening a file into an untouched Untitled window: `untouched()` checked, lock released
  during load, `slot.fill` without re-check → text typed meanwhile is lost (`docwin.rs:304-315`).
- **DI-5 minor.** "File deleted/renamed outside" state lives only in the page (`forcedDirty`); after a
  page reload Rust never re-reports (`watch.rs:95-98`, `commands/doc.rs:55-80`) → clean window, recovery
  copy deleted, close without prompt.
- **DI-6 minor (= DC5).** Legacy Shift_JIS/Big5/GBK: after any edit the whole text is re-encoded; WHATWG
  encoders don't round-trip some sequences (SJIS `ED 40` → `FA 5C`; Big5 duplicates) → untouched bytes
  change silently (`crates/mdedit-core/src/session.rs:256-266`, `text/encode.rs:61-81`). Unit test:
  `Session::open(b"# A\r\n\r\n\xED\x40\r\n", SHIFT_JIS, None)`, edit the heading, save → expect `ED 40`.
- **DI-7 minor, low.** Loader thread runs `load()` without `catch_unwind`; a panic leaves the slot
  loading forever → `Slot::with` blocks every later open (`docwin.rs:175-180,262-267`, `session.rs:262-271`).

## Document core (DC)

- **DC1 major.** Formatted-view Find/Replace with match case off uses `text.toLowerCase()` indexes as
  positions; "İ" (U+0130) lowercases to 2 units → every later match shifted (`ui/src/commands.ts:741-748`,
  used by `findRanges`/`findReplace` 758, 793-805). Vitest: `findMatches("İstanbul cat dog",{find:"cat"})`
  → expected `[[9,12]]`.
- **DC2 minor (hang).** `findMatches` spreads `text.slice(...)` into arrays per match → quadratic; a
  500 KB paragraph freezes (`commands.ts:745-746`). Vitest timing on `"ab ".repeat(170000)`, find `a`.
- **DC3 major.** Arena evicts oldest generations past 32 MB (≥4 kept), pinning nothing
  (`crates/mdedit-core/src/arena/generation.rs:72-79`); `toRaw` sends `$keep` of the loaded root
  (`ui/src/controller/index.ts:308-317`); walker gives `""` for a Keep of a missing generation and
  `base=None` (default style) for a missing root generation (`emit/walker.rs:28-37`). → first raw view
  after ~100 saves of a 300 KB file starts empty; undo past eviction reformats the whole file silently.
  Core test: open 1 MB doc, 40 × save with one-char edit + rebase, then `to_text(Keep{Sid::new(1,0)})` → `""`.
- **DC4 minor.** `parse_fragment(text, _defs)` ignores the document's link definitions
  (`crates/mdedit-core/src/lib.rs:171`; callers pass `Default::default()` `src-tauri/src/commands/doc.rs:189`)
  → pasted `See [GitHub][gh].` saved escaped as literal.
- **DC6 minor, low.** `Sid::new` ORs index into 22 bits unchecked (`lib.rs:104-112`) → >4,194,304
  blocks collide with the next generation. Unit test: `Sid::new(g, 1<<22).generation() == g`.

## Cross-feature (CF)

- **CF1 minor.** Insert > Front Matter on an existing block opens it fully selected; first keystroke
  replaces all YAML (`ui/src/shell/shell.ts:360-377`, `ui/src/pm/nodeviews/source.ts:87`).
- **CF2 minor.** Theme switch never redraws Mermaid diagrams; global `mermaid.initialize` per render can
  mix themes between view and export renders and cache under the wrong key (`ui/src/render/mermaid.ts:11-45`,
  `shell.ts:848-853`).
- **CF3 minor.** Save As to another folder: relative images (e.g. pasted into `images/`) break silently;
  view keeps old images (`ui/src/app/files.ts:138-141,185`, `images.ts:18-24`, `protocol.rs:59-66`).
- **CF4 minor.** Settings dialog OK writes back the theme/zoom snapshot from when it opened, reverting
  changes made meanwhile (`ui/src/shell/dialogs.ts:190-201`, `shell.ts:258-261`).
- **CF5 minor.** File drop runs `is_file` and `images_dropped` → `slot.with` on the main thread; blocks
  all windows while a session lock is held (e.g. `watch.rs:68-70` compare on a dead share)
  (`src-tauri/src/app.rs:117,138-142`, `commands/images.rs:195-197`).
- **CF6 minor.** One static pool of 8 protocol workers for all windows; slow remote fetches (10 s each)
  starve other windows' local images (`protocol.rs:184-200`).
- **CF7 minor.** If the page fails to start, no `close-requested` listener → close only via the
  "not responding" dialog after 3 s, and recovery offers are consumed (`ui/src/App.svelte:28,47-51`,
  `app.rs:74-98`, `commands/doc.rs:69`).
- **CF8 minor, low–medium.** Find-bar Replace and a pending Paste bypass `editor.busy`; an edit during a
  toggle lands in the view being left (`ui/src/shell/findbar.ts:207-227`, `shell.ts:161-191`,
  `controller/index.ts:207-241`). Controller test: start `toggleWith([])`, run replace, await.
- **CF9 minor.** Remote image bytes cached per session with no size cap (`src-tauri/src/images.rs:27`).

## Vulnerability audit (VA), added after the user's request for a security-focused review

- **VA-1 major.** No nesting limit: deeply nested quotes/lists (~20 KB file) recurse in `parse/tree.rs:67-72,140-160,289-310`,
  serde serialization in `commands/doc.rs` `reply`, Drop/guard/emit walkers → stack overflow aborts the whole process
  (`catch_unwind` cannot catch it); all windows close, recent edits lost. Also serde_json 128-level limit may break
  `doc_to_text` beyond ~60 levels. Core test: `parse_generation(0, Arc::from(">".repeat(20000) + " x"))`, and `"- ".repeat(10000)`.
- **VA-2 major.** No DLL-planting hardening for a portable exe: no `SetDefaultDllDirectories`, no `/DEPENDENTLOADFLAG`
  (`src-tauri/src/main.rs`, `build.rs`). Non-KnownDLL imports (dwmapi, uxtheme, version, userenv…) and bare-name
  `LoadLibrary` in deps are searched in the exe's folder first. Check with `dumpbin /imports` / `/loadconfig` if available.
- **VA-3 major.** Portable mode trusts any `mdedit-settings.json` in a writable exe folder (`settings.rs:34-54`): a planted
  file in Downloads can set `alwaysLoadRemote` and fill `recent` with UNC paths that `setup` `read_dir`s at every start
  (NTLM leak with no user action, combines with DI-1/SP-2); also writes the user's recent paths into Downloads.
- **VA-4 minor.** Leftover `.<name>.*.mdedit-tmp` files are offered as the user's own interrupted save regardless of
  owner/age (`fs.rs:70-79`, `app.rs:276-283`, `docwin.rs:73-79`) → in a shared/synced folder another person's text can be
  restored and saved as the user's. (Related: DI-2.)
- **VA-5 minor.** Symlinks/junctions bypass the text-only network-path check for images (`images.rs:116-200`,
  `protocol.rs:100-171`): `images/a.png` → `\host\share\a.png` is opened without the remote permission (also export,
  `link_open_file`). Needs symlink creation rights (Developer Mode / git symlinks).
- **VA-6 minor.** Remote fetcher reaches loopback/private/link-local hosts, also via redirects, and allows https→http
  redirects (`protocol.rs:69-93,175-180`).
- **Supply chain: not finished.** Run `npm audit` (ui) and `cargo audit` if available; check rustls-webpki 0.103.17,
  ureq 3.5.2, html5ever, Mermaid's transitive packages; `proc-macro-error` unmaintained (build time only).
