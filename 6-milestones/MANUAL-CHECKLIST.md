# MDEdit — manual checklist (milestone 10)

Date: 2026-11-14. This list collects every check that the automated suites could not do: the
"Known gaps", "Not checked automatically" and "What I could not verify" items of
`6-milestones/M4-REPORT.md` … `M9-REPORT.md` and `M4-REVIEW.md` … `M9-REVIEW.md`, the clean-machine
list of M9-REPORT §2.3 with the review's additions (F4, F12), and ARCHITECTURE §13.5: "A manual
checklist covers what automation cannot see: the print dialog, the Default Apps page, the jump list,
a Narrator pass, a contrast theme." Each expected result follows REQUIREMENTS.md v0.5 and the
product decisions recorded in the reports. Where a report already says a behaviour is a known
limitation, the step says so, so that you do not read it as a new bug.

**How to use it.** Work through the sections in order; section A needs a clean machine, the others do
not. For each step, do what **Do** says and compare with **Expected**. Tick the box (`- [x]`) only
when the result matches. When it does not, leave the box empty and write what you saw under
**Notes / result** (a screenshot name helps). Write "n/a" for a step you skip on purpose, with the
reason. Nothing in this list touches your own documents: every file used is a test copy in the test
folder below.

Menu paths are written as *Menu > Item*. Keys in brackets are the access keys: for example
*File > Settings…* (Alt+F, G) means press Alt+F, then G.

## Contents

- 0 — Before you start (prerequisites)
- A — Registration on a clean machine (steps 1–19)
- B — Window placement, two monitors, display scaling (steps 20–24)
- C — Physical keyboard and mouse (steps 25–33)
- D — Non-US keyboard layouts (steps 34–40)
- E — Themes: follow Windows and contrast themes (steps 41–45)
- F — Narrator pass (steps 46–54)
- G — Spell check with a physical mouse (steps 55–60)
- H — Clipboard: Word, Google Docs, browser, screenshots (steps 61–66)
- I — Printing and PDF (steps 67–74)
- J — DOCX and HTML in other programs (steps 75–79)
- K — Rendering compared with github.com (steps 80–82)
- L — Remote images over real HTTPS (steps 83–86)
- M — Files: links, network drives, large files (steps 87–98)
- N — Crashes, recovery, sign-out (steps 99–105)
- O — Missing WebView2 runtime (step 106, optional)
- Q — Further checks after the review (Q1–Q15; do them before P)
- R — Another PC and real use (R1–R6; added 2026-11-15)
- P — Cleanup (steps 107–113)

---

## 0. Before you start (prerequisites)

**Machine.**
- Section A (registration, double-click, jump list, Default Apps) and the sign-out test (step 105)
  should run on a **spare PC or a virtual machine** with Windows 10 (1809 or later) or Windows 11
  where MDEdit was never registered. Windows Sandbox also works for section A, but it forgets
  everything when closed, so do section A in one sitting there.
- The other sections can run on any Windows PC, also your daily one: the test copy of MDEdit keeps its
  settings next to its own exe (portable mode, because you create its `mdedit-settings.json` in step 1
  below; since the security fix round of 2026-11-15 a writable folder alone is not enough). It shares two folders with any other MDEdit on that
  PC: the recovery folder `%LOCALAPPDATA%\MDEdit\recovery\` and WebView2's cache
  `%LOCALAPPDATA%\MDEdit\WebView2\` (ARCHITECTURE §8.5, §12.4).
- Some steps change Windows settings for a while (theme, contrast, display scale, keyboard layouts,
  Narrator, Developer Mode). Each such step says how to switch back, and section P lists them again.

**Which executable.** The release candidate `mdedit/target/release/mdedit.exe` (built with
`npm run tauri:build` in `mdedit/ui`), never an `e2e` build from `mdedit/target/e2e/`.
1. Create the folder `C:\Tools\MDEdit\` and copy `mdedit.exe` into it. Do not start it from the
   build folder. Next to it, create a text file **`mdedit-settings.json`** containing just `{}` (in
   PowerShell: `Set-Content C:\Tools\MDEdit\mdedit-settings.json '{}'`): this makes the copy portable,
   so it never uses your real settings in `%APPDATA%\MDEdit\`.
2. If the exe came to the test PC over the network, a USB stick or a download, Windows may show
   "Windows protected your PC" (the exe is unsigned, NF-7): choose *More info > Run anyway*. That is
   expected.

**Test folder.** Create `%USERPROFILE%\Documents\MDEdit-test\` (in Documents, **not** under `%TEMP%`:
Windows never puts files from the temporary folder into Recent items or jump lists, M9-REPORT §2.3).
Copy into it:

| What | From the repository | Into the test folder |
|---|---|---|
| Ordinary documents | `mdedit/corpus/c5/docs/*.md` (30 GitHub READMEs and book chapters) | `MDEdit-test\` |
| Large documents | `mdedit/corpus/c7/prose-500k.md`, `prose-2m.md`, `one-paragraph-500k.md`, `tables-lists-500k.md` | `MDEdit-test\large\` |
| Feature tour (every feature) | `6-milestones/evidence/M7/feature-tour.md` | `MDEdit-test\tour\` |
| Its pictures | `6-milestones/evidence/M7/logo.png` and `image-20261114-121027.png` | `MDEdit-test\tour\images\` (the tour refers to `images/…`) |
| Reference exports | `6-milestones/evidence/M8/feature-tour.docx`, `feature-tour.html`, `feature-tour.pdf` | `MDEdit-test\reference\` |

Then create these small files in Notepad (*File > Save as*, "Save as type: All files", Encoding
UTF-8) in `MDEdit-test\`:

`notes.md`:

```markdown
# Notes

A first paragraph with **bold** and *italic* text.

- one
- two
```

`notes.txt`: any two lines of text.

`spell.md`:

```markdown
---
title: Speling test
---

This sentense has a mispelled word, and anothr one.

Code is not checked: `codde wrnog`, nor are links like https://exampel.com/wrnog or math $\alpah + \betta$.
```

`remote.md`:

```markdown
# Remote images

A PNG: ![Rust logo](https://www.rust-lang.org/logos/rust-logo-512x512.png)

An SVG: ![GitHub mark](https://github.githubassets.com/favicons/favicon.svg)
```

(Any `https://` image address works; if one of these no longer exists, use another one you trust.)

`links-odd.md`:

```markdown
# Odd links

[my notes](<my notes.md>), [full](https://example.com/100%), [space url](<https://example.com/a b>),
[café](café.md), [back](docs\spec.md), [share](//host/share/file.md), [unc](<\\host\share\x.md>)
```

`wide.md`: a table with 14 columns and a very long code line, to check that printing wraps instead
of cutting off (M8 review F3):

````markdown
| c1 | c2 | c3 | c4 | c5 | c6 | c7 | c8 | c9 | c10 | c11 | c12 | c13 | c14 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| AAAAAAAAAAAAAAAA | BBBBBBBBBBBBBBBB | CCCCCCCCCCCCCCCC | DDDDDDDDDDDDDDDD | EEEEEEEEEEEEEEEE | FFFFFFFFFFFFFFFF | GGGGGGGGGGGGGGGG | HHHHHHHHHHHHHHHH | IIIIIIIIIIIIIIII | JJJJJJJJJJJJJJJJ | KKKKKKKKKKKKKKKK | LLLLLLLLLLLLLLLL | MMMMMMMMMMMMMMMM | ENDOFROW |

```text
0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 0123456789 ENDOFLINE
```
````

**A file larger than 2 MiB.** `prose-2m.md` is 2,000,073 bytes, which is *below* the 2 MiB
(2,097,152 bytes) limit, so it opens in the formatted view. For the large-file path make a bigger
copy: open a command prompt in `MDEdit-test\large\` and run
`copy /b prose-2m.md + prose-500k.md big-2_5m.md` (about 2.5 MB), then
`copy big-2_5m.md big-2_5m-original.md` (kept for comparison in step 96).

**Record the versions.**

- [ ] **0. Versions and machine**
  - Do: start `C:\Tools\MDEdit\mdedit.exe`; *Help > About MDEdit* (Alt+H, A). Close MDEdit again.
  - Expected: the dialog shows the MDEdit version and the WebView2 version.
  - Notes / result (MDEdit version, WebView2 version, Windows edition and build, PC or VM, monitors and scale):

---

## A. Registration on a clean machine (W-1, W-2, W-4, F-9)

The sequence of M9-REPORT §2.3 with the review's additions (F4, F12). Do it in this order; the steps
build on each other.

**If you do this section on your daily PC instead of a spare one** (review F8), it changes your own
settings: step 1 turns on "Show recently opened items" (turn it back off at the end if it was off);
MDEdit becomes the default app for `.md` files when you choose it on the Default Apps page; and after
Unregister (step 17) a double-click on a `.md` file asks which app to use until you pick one again in
*Windows Settings > Apps > Default apps*. Note your current default app for `.md` before you start.
Your other files and programs are not changed.

"Windows Settings" means the Windows Settings app; "Settings" alone means
MDEdit's *File > Settings…* dialog.

- [ ] **1. Turn on recently opened items**
  - Do: Windows 11: *Settings > Personalization > Start*; Windows 10: *Settings > Personalization >
    Start*. Turn on **"Show recently opened items in Start, Jump Lists and File Explorer"**.
  - Expected: the switch is on. (Without it Windows shows no jump list at all, for any program, and
    step 9 would fail for reasons that have nothing to do with MDEdit.)
  - Notes / result:

- [ ] **2. Test files in place**
  - Do: check that `notes.md` and `notes.txt` are in `%USERPROFILE%\Documents\MDEdit-test\` and that
    `mdedit.exe` is in `C:\Tools\MDEdit\` (section 0).
  - Expected: both files are in Documents, not under `%TEMP%`.
  - Notes / result:

- [ ] **3. Status before registering**
  - Do: start `C:\Tools\MDEdit\mdedit.exe`; *File > Settings…* (Alt+F, G); look at the **File types**
    group.
  - Expected: "MDEdit is not registered for .md, .markdown and .txt files."; **Unregister** is
    disabled; **Register MDEdit for .md / .txt** and **Default Apps…** are enabled.
  - Notes / result:

- [ ] **4. Register**
  - Do: click **Register MDEdit for .md / .txt** (Alt+G).
  - Expected: Settings says "Registered. Windows Settings is open: choose MDEdit there to make it the
    default app for these files (Windows lets only you make that choice)." Windows Settings opens:
    - **Windows 11:** on MDEdit's own Default Apps page (*Apps > Default apps > MDEdit*), listing
      `.md`, `.markdown` and `.txt` (compare `6-milestones/evidence/M9/default-apps-settings.png`, which
      shows the test names).
    - **Windows 10:** on the general *Default apps* page. There, choose **Choose default apps by file
      type**, then find `.md`.
  - Notes / result (Windows 10 or 11, which page opened):

- [ ] **5. Make MDEdit the default for .md only**
  - Do: in Windows Settings, set MDEdit as the default for `.md` (Windows 11: click the current app
    under `.md`, choose MDEdit, **Set default**). Do **not** change `.txt` or `.markdown`. Close Windows
    Settings, click OK in MDEdit's Settings, and close MDEdit.
  - Expected: `.md` now names MDEdit; `.txt` still names Notepad (or what it named before).
  - Notes / result:

- [ ] **6. Double-click a .md file**
  - Do: in File Explorer, double-click `notes.md`.
  - Expected: MDEdit opens it; the title is "notes.md - MDEdit"; the formatted view shows the heading,
    bold, italic and the list. Windows may first ask **"How do you want to open this file?"** because
    a new app can open the type: choose MDEdit (and "Always") for `.md`. If the same question appears
    later for a `.txt` file, keep **Notepad** for `.txt` (step 8 checks that its default is unchanged).
  - Notes / result:

- [ ] **7. More files into the running MDEdit; five at once**
  - Do: with MDEdit running, double-click another `.md` file of the test folder. Then select five `.md`
    files in Explorer and press Enter.
  - Expected: each file opens in a window of its own, all in the **same** MDEdit: one taskbar group,
    and one `mdedit.exe` in Task Manager (*Details* tab). A file that is already open is brought to the
    front instead of opening twice.
  - Notes / result:

- [ ] **8. "Open with" for .txt and .markdown**
  - Do: right-click `notes.txt` > *Open with*. Then choose MDEdit. (Optional: rename a copy of a `.md`
    file to `.markdown` and do the same.)
  - Expected: MDEdit is listed; the default for `.txt` is still Notepad (double-clicking `notes.txt`
    still opens Notepad); choosing MDEdit opens the file in MDEdit, rendered as Markdown (F-1).
  - Notes / result:

- [ ] **9. The jump list**
  - Do: right-click MDEdit's taskbar button.
  - Expected: the jump list has a **Recent** category with the files opened in steps 6–8; clicking one
    opens it in MDEdit (or brings its window to the front).
  - Notes / result:

- [ ] **10. Clear Recently Opened also clears the jump list**
  - Do: *File > Open Recent* (Alt+F, R): note the list (newest first, numbered). Then *File > Open
    Recent > Clear Recently Opened* (Alt+F, R, C). Right-click the taskbar button again. Then open
    `notes.md` again with *File > Open…* (Ctrl+O).
  - Expected: Open Recent showed the files of steps 6–8; after Clear it shows "(none)" and the jump
    list's Recent category is gone (M9 decision 7); after the new open, `notes.md` is back in both.
  - Notes / result:

- [ ] **11. Window place is remembered; the settings file appears**
  - Do: close all MDEdit windows but one. Move and resize that window, close MDEdit, start it again.
    Then maximize it, close MDEdit, start it again. Look into `C:\Tools\MDEdit\`.
  - Expected: it opens where it was, in its size; after the second restart it opens maximized (no
    flash of a smaller window first). The **`mdedit-settings.json`** you created next to the exe in
    section 0 is no longer just `{}` (portable mode: it is written when something is stored, such as
    the window's place on close, so it may already have changed after an earlier close; merely opening
    Settings does not write it, M9 review F4.4).
  - Notes / result:

- [ ] **12. A double-click while the Open dialog is up**
  - Do: in MDEdit, *File > Open…* (Ctrl+O) and leave the dialog open. In Explorer, double-click a
    `.md` file of the test folder that is not open yet.
  - Expected: the file opens in a new MDEdit window; the Open dialog stays open and still works
    (Cancel closes it, and the first window works normally afterwards) (M9 review F12).
  - Notes / result:

- [ ] **13. A second copy of the exe**
  - Do: close MDEdit. Copy `mdedit.exe` to a second folder, `C:\Tools\MDEdit-second\`, create an
    `mdedit-settings.json` containing `{}` next to it (as in section 0), and start that copy.
  - Expected: an info bar names the first copy's path ("MDEdit is registered to open .md, .markdown and
    .txt files from another location (C:\Tools\MDEdit\mdedit.exe). Repair …") with **Repair**. Close
    the bar with × and do **not** repair (M9 decision 4: the bar comes back at every start of this
    copy). Close this copy.
  - Notes / result:

- [ ] **14. Move the exe: the repair prompt**
  - Do: move the folder `C:\Tools\MDEdit\` to `C:\Apps\MDEdit\` (create `C:\Apps\` first). Start
    `C:\Apps\MDEdit\mdedit.exe`.
  - Expected: the first window shows the bar "MDEdit is registered to open .md, .markdown and .txt
    files from another location (C:\Tools\MDEdit\mdedit.exe). Repair the registration so that these
    files open with this copy." with **Repair**. (Before repairing, a double-click on a `.md` file
    would fail or ask for an app, because the registered path no longer exists.)
  - Notes / result:

- [ ] **15. Repair**
  - Do: click **Repair** (Alt+R). Then double-click `notes.md` in Explorer.
  - Expected: the bar says "Repaired: MDEdit's registration for .md, .markdown and .txt files names
    this copy again."; Windows Settings does **not** open; the file opens in MDEdit from the new place;
    `.md` is still MDEdit's default (no new "How do you want to open" question). A new start of
    `C:\Apps\MDEdit\mdedit.exe` shows no bar.
  - Notes / result:

- [ ] **16. Default Apps… button**
  - Do: *File > Settings…* > **Default Apps…** (Alt+D).
  - Expected: Windows Settings opens on the same Default Apps page as in step 4. Close it.
  - Notes / result:

- [ ] **17. Unregister**
  - Do: *File > Settings…* > **Unregister** (Alt+U). Right-click the taskbar button. Right-click a
    `.md` file > *Open with*.
  - Expected: Settings says "Unregistered. MDEdit is no longer offered for .md, .markdown and .txt
    files, and its jump list is cleared."; Unregister becomes disabled; the jump list has no Recent
    category; *Open with* no longer lists MDEdit.
  - Notes / result:

- [ ] **18. Nothing left in the registry**
  - Do: in a command prompt run, one by one:
    `reg query HKCU\Software\Classes\MDEdit.Document`
    `reg query HKCU\Software\MDEdit`
    `reg query HKCU\Software\RegisteredApplications /v MDEdit`
    `reg query HKCU\Software\Classes\Applications\mdedit.exe`
    `reg query HKCU\Software\Classes\.md\OpenWithProgids /v MDEdit.Document` (and the same for
    `.markdown` and `.txt`)
  - Expected: every command answers "ERROR: The system was unable to find the specified registry key
    or value." (`.md\OpenWithProgids` itself may still exist with other programs' entries; only the
    `MDEdit.Document` value must be gone.)
  - Notes / result:

- [ ] **19. What a .md double-click does after Unregister**
  - Do: double-click `notes.md` in Explorer.
  - Expected: Windows asks which app to use. This is expected, not a bug: Windows' own default choice
    for `.md` still names MDEdit's ProgID, which no longer exists, and only you can change that choice
    (M9 review F4.5). Choose any app or cancel. Later sections open files with *File > Open…*
    (Ctrl+O) or by dragging them onto the window.
  - Notes / result:

From here on, "MDEdit" means `C:\Apps\MDEdit\mdedit.exe`.

---

## B. Window placement, two monitors, display scaling (UI-6)

Steps 20–22 need two monitors with **different** scale (for example a laptop at 150 % and an external
monitor at 100 %). Without a second monitor write "n/a" (M9 known gap: tested only with injected work
areas).

- [ ] **20. Drag a window between monitors**
  - Do: open `tour\feature-tour.md`. Drag the window slowly from one monitor to the other and back.
  - Expected: when the window crosses over, its text, menus and toolbar are redrawn at the new scale:
    sharp, not blurry, and the window's physical size adapts to the scale (per-monitor DPI awareness
    v2). Menus open right under their names on both monitors; a right-click menu opens at the pointer.
  - Notes / result:

- [ ] **21. Remembered on the second monitor**
  - Do: leave the window on the second monitor (not maximized), close MDEdit, start it. Then maximize
    it on the second monitor, close, start.
  - Expected: it opens on the second monitor where it was, in its size; then maximized on that
    monitor.
  - Notes / result:

- [ ] **22. The second monitor disappears**
  - Do: put the window on the second monitor, close MDEdit, disconnect that monitor (or set Windows to
    "Show only on 1"), start MDEdit.
  - Expected: it opens on the remaining monitor, fully visible (title bar reachable), in its size or
    limited to the screen. Reconnect the monitor afterwards.
  - Notes / result:

- [ ] **23. Display scaling above 100 %**
  - Do: *Windows Settings > System > Display > Scale*: set 125 %, then 150 % (and 175 % if offered)
    while MDEdit is open; then restart MDEdit at that scale. Look at the formatted view, the raw view
    (Ctrl+/), an open menu, the toolbar, the status bar, *File > Settings…*, *Insert > Table…* (grid
    picker) and a right-click menu. Set the scale back to its old value afterwards.
  - Expected: everything is sharp and in proportion at every scale, without a restart; menus open
    under their names; dialogs are centred and not cut off; the right-click menu opens at the pointer;
    the window keeps its place after the restart. (Not checked automatically: M6 known gaps.)
  - Notes / result (scales tried):

- [ ] **24. Zoom and scaling together**
  - Do: at 150 % display scale, zoom the document to 200 % (Ctrl+Plus) and open a menu and the find bar
    (Ctrl+F).
  - Expected: only the document grows; menu bar, toolbar, status bar, find bar and dialogs keep their
    size; a menu still opens right under its name. Reset the zoom by clicking the zoom figure in the
    status bar (100 %).
  - Notes / result:

---

## C. Physical keyboard and mouse (UI-4, UI-7, V-8, W-4)

The automated tests sent WebDriver keys; real Alt / F10, Alt+Tab and a real mouse wheel were never
used (M6 known gaps and review F10).

- [ ] **25. Alt alone and F10 alone**
  - Do: click into the document of `notes.md`. Press and release **Alt** alone. Press Alt again. Then
    press and release **F10**; press Esc.
  - Expected: the first Alt moves the focus to the menu bar and underlines the access keys (File,
    Edit, Format, Insert, View, Help); the second Alt (or Esc) returns to the document with the caret
    where it was. F10 does the same as Alt.
  - Notes / result:

- [ ] **26. Menus by keys**
  - Do: Alt+F (hold Alt, press F). Use Down / Up, Right / Left (into the next menu and into a
    sub-menu such as *Open Recent*), type a letter, Esc.
  - Expected: Alt+F opens File; Right moves to Edit, Format, …; in a sub-menu Right opens it and Left
    closes it; an underlined letter runs that item; Esc steps back one level, then to the document.
    Items show their shortcuts (Save shows Ctrl+S).
  - Notes / result:

- [ ] **27. Alt+Tab does not leave the menu bar active**
  - Do: with the caret in the document, press Alt+Tab to another program, then Alt+Tab back. Type a
    letter.
  - Expected: the letter goes into the document; the menu bar did not take the focus and no access
    keys are underlined (M6 review F10).
  - Notes / result:

- [ ] **28. F6 cycle and info bars**
  - Do: open `notes.md`, change it from outside (open it in Notepad, add a line, save) and come back:
    an info bar appears. Press F6 repeatedly, then Shift+F6. In the bar, press its underlined key with
    and without Alt (Reload is Alt+R).
  - Expected: F6 visits the menu bar, the toolbar, the info bar, the document and the status bar (and
    the find bar when it is open), Shift+F6 in reverse; the bar's actions have underlined access keys
    and work with or without Alt while the focus is in the bar; Reload loads Notepad's version.
  - Notes / result:

- [ ] **29. Shift+F10 and the Menu key**
  - Do: put the caret in a table cell of `tour\feature-tour.md`; press Shift+F10; Esc; press the
    keyboard's Menu (context) key if it has one.
  - Expected: the context menu opens at the caret (not at the mouse pointer) with the table items
    (Insert Row Above / Below, columns, Column Alignment, Delete Table) plus Cut, Copy, Paste, Paste as
    Plain Text.
  - Notes / result:

- [ ] **30. Ctrl+wheel with a real mouse wheel**
  - Do: hold Ctrl and turn the wheel one notch at a time, up to the top and down to the bottom; watch
    the zoom figure in the status bar. Then click the figure. Then press Ctrl+0.
  - Expected: one step per notch (100 → 110 → 125 → 150 … 400 %, and down to 50 %), never beyond 400 %
    or below 50 %; the menu bar, toolbar and status bar keep their size; a click on the figure resets
    to 100 %; **Ctrl+0 does not reset the zoom** (it makes the paragraph Normal, §5.5; Ctrl+Z undoes
    it). With a high-resolution or free-spinning wheel or a touchpad, note how many steps one movement
    gives.
  - Notes / result (mouse model, steps per notch):

- [ ] **31. The native context menu with a real mouse**
  - Do: in `tour\feature-tour.md`, right-click in turn: plain text, a selected word, a table cell, a
    link, an image, the WARNING alert, the status bar, the menu bar. Switch to raw view (Ctrl+/) and
    right-click there. Switch to *View > Theme > Dark* (Alt+V, T, D) and right-click again; then
    *View > Theme > Follow System*. Also right-click near the bottom and the right edge of the screen.
  - Expected: no Undo, Redo, Select All, emoji, "writing direction" or browser items (Back, Reload,
    Inspect, Save as…) ever appear. Text: Cut, Copy, Paste, Paste as Plain Text. Table cell: the table
    items. Link: Edit Link…, Open Link, Remove Link. Image: Image Properties…. Alert: Alert Type ▸ Note
    / Tip / Important / Warning / Caution. Status bar and menu bar: **no menu**. Raw view: Cut, Copy,
    Paste, Paste as Plain Text. In the dark theme the menu is drawn dark. Near the screen edge the menu
    opens fully visible (flipped up or left), not cut off.
  - Notes / result:

- [ ] **32. Drag and drop from Explorer**
  - Do: drag `notes.txt` from Explorer onto an MDEdit window that holds an edited document. Then open
    a new window (Ctrl+N) and drop a `.md` file on it. Then drag `tour\images\logo.png` onto the
    document of a saved file, inside a paragraph.
  - Expected: the text file opens in a new window (the edited one keeps its document); the untouched
    new window loads the dropped `.md` file itself; the image drop asks "copy into the document's
    images folder, or link to the file where it is?" with **Copy into the images folder** (default)
    and **Link to the file**, and inserts the picture at the drop point (Ctrl+Z removes it). (Drops were
    tested only with a simulated drop.)
  - Notes / result:

- [ ] **33. Ctrl+click on links**
  - Do: in `tour\feature-tour.md`, Ctrl+click a web link; in a document with a relative link to another
    `.md` file (or add `[n](notes.md)` to a test file), Ctrl+click it; also a link to an absolute
    drive path such as `[n](C:/Users/<you>/Documents/MDEdit-test/notes.md)` (SP-4, 2026-11-15).
    Click a link without Ctrl.
  - Expected: Ctrl+click opens a web link in your browser and a relative `.md` link in a new MDEdit
    window; a click without Ctrl only places the caret (no navigation).
  - Notes / result:

---

## D. Non-US keyboard layouts (M6 review F1)

Tested only with key values fed to the key matcher; the desktop's layout was never switched. Add the
layouts in *Windows Settings > Time & language > Language & region* (Windows 10: *Time & Language >
Language*): add the language (you can untick speech and handwriting), then under its *Language options*
check the keyboard. Switch layouts with **Win+Space** (the indicator next to the clock shows the
current one). Keys are where the chosen layout puts them, not what is printed on your keys; the
on-screen keyboard (Win+Ctrl+O) shows the layout. Remove the layouts afterwards (step 110).

- [ ] **34. Russian layout: Ctrl shortcuts and Alt access keys**
  - Do: with the Russian layout active, click into `notes.md`: press Ctrl+B with a word selected (the
    key labelled И), type Cyrillic text, Ctrl+Z (Я), Ctrl+Y (Н), Ctrl+F (А), Esc, Ctrl+K (Л), Esc,
    Ctrl+S (Ы); Alt+F (А) and then the key of S (Ы) inside the File menu; Ctrl+/ (press the key that is "/" on a US
    keyboard, right of the full-stop key; on the Russian layout it types "."); Ctrl+C / Ctrl+V.
  - Expected: each command runs as on a US keyboard (bold, undo, redo, find bar, link dialog, save,
    the File menu and its Save item, view switch, copy and paste); Cyrillic text is typed normally; the
    browser's own Undo never runs behind the editor.
  - Notes / result:

- [ ] **35. German layout: Z/Y, Plus/Minus, Ctrl+/**
  - Do: with German (QWERTZ): Ctrl+Z (the key that types Z on German), Ctrl+Y; Ctrl+Plus (the "+"
    key right of Ü) and Ctrl+Minus (the "-" key right of the full stop); Ctrl+Shift+7; Ctrl+/ on the
    numeric keypad; Ctrl+1 … Ctrl+6 and Ctrl+0.
  - Expected: Ctrl+Z undoes and Ctrl+Y redoes (by the German letters); Ctrl+Plus zooms in, Ctrl+Minus
    zooms out; Ctrl+Shift+7 makes a numbered list (GitHub's shortcut); keypad / switches views;
    Ctrl+1 … 6 set headings and Ctrl+0 Normal. Known decision, not a bug: on German "/" is Shift+7, so
    Ctrl+/ on the main keys is Ctrl+Shift+7 (numbered list); use the keypad, the View menu, the toolbar
    or the status bar to switch views (M6 review fixes, "left open").
  - Notes / result:

- [ ] **36. French AZERTY: digits and letters**
  - Do: with French (AZERTY): Ctrl+1 (the "&" key, top row, without Shift), Ctrl+2, Ctrl+0; Ctrl+Z
    (AZERTY's Z), Ctrl+A (AZERTY's A); Ctrl+Shift+8.
  - Expected: Ctrl+1 / Ctrl+2 make Heading 1 / 2 and Ctrl+0 Normal (digits go by the physical key);
    Ctrl+Z undoes, Ctrl+A selects all (letters go by the layout's letter); Ctrl+Shift+8 makes a bullet
    list.
  - Notes / result:

- [ ] **37. AltGr characters are typed, not taken as shortcuts**
  - Do: German: type AltGr+Q (@), AltGr+E (€), AltGr+8 / 9 ([ ]), AltGr+7 / 0 ({ }), AltGr+ß (\),
    AltGr+< (|), AltGr++ (~). French: AltGr+0 (@), AltGr+3 (#), AltGr+5 ([), AltGr+) (]), AltGr+8 (\),
    AltGr+6 (|). Do it in the formatted view, the raw view, the find bar (Ctrl+F) and the Insert Link
    dialog (Ctrl+K). In the formatted view type `[text](https://example.com)` and a table row
    `| a | b |` + Enter using AltGr for the brackets and pipes.
  - Expected: every character appears where typed, in every place; no command runs (AltGr is Ctrl+Alt
    to Windows, so AltGr+E must not make inline code, AltGr+Q must not do anything else); the typed link
    becomes a link and the pipe row becomes a table, as with a US keyboard.
  - Notes / result:

- [ ] **38. Dead keys**
  - Do: German: "^" (left of 1) then e → ê; "´" (right of ß) then e → é; Shift+´ (`) then a → à;
    "^" then Space → ^. French: "^" (right of P) then e → ê; Shift+^ (¨) then i → ï; AltGr+7 then
    Space → a backtick; type `` `code` `` with it. (Or US-International: ' then e → é, " then Space → ".)
    Try in both views, the find bar and a formula's source editor (click a formula of the tour).
  - Expected: the composed characters appear once and correctly everywhere, with no stray accent
    characters; the backtick pair makes inline code in the formatted view (Convert Markdown as I type).
  - Notes / result:

- [ ] **39. Shortcuts shown in menus**
  - Do: with each layout, open *Format* and *View* and *Help > Keyboard Shortcuts*.
  - Expected: shortcuts are shown with key names such as "Ctrl+Plus", "Ctrl+Num +", "Ctrl+Shift+7"
    (never "NumpadAdd"); they are fixed and do not change with the layout (v1, D-17).
  - Notes / result:

- [ ] **40. Optional: an input method (IME)**
  - Do: with the Japanese (or Chinese) IME, type `nihon` and convert to 日本, commit with Enter, in the
    formatted view; start another composition and, while it is still underlined, press Ctrl+/; then
    commit and toggle back.
  - Expected: composition shows underlined and commits correctly; a toggle during composition loses no
    committed text and leaves no half-composed characters (untested so far, M4 review §6).
  - Notes / result:

---

## E. Themes: follow Windows and contrast themes (V-7, NF-5)

- [ ] **41. Follow Windows while MDEdit runs**
  - Do: *View > Theme > Follow System* (Alt+V, T, S). Open `tour\feature-tour.md` and a second window
    in raw view. Switch Windows to dark: Windows 11 *Settings > Personalization > Colors > Choose your
    mode: Dark*; Windows 10 *Settings > Personalization > Colors > Choose your default app mode: Dark*.
    Then back to Light.
  - Expected: without a restart, both windows switch: document (GitHub dark colours), raw view, menu
    bar, menus, toolbar, status bar, find bar, info bars, dialogs, the native right-click menu, and the
    **title bar**; the Mermaid diagram is drawn again in the dark style; formulas follow the text
    colour. Back to Light: all light again. (Never run automatically: M6 review §6.)
  - Notes / result:

- [ ] **42. A manual theme ignores Windows**
  - Do: *View > Theme > Dark*; switch Windows to Light. Close and start MDEdit. Then *View > Theme >
    Follow System* and restart.
  - Expected: with Dark chosen, MDEdit stays dark whatever Windows uses, also after a restart; with
    Follow System it starts in Windows' mode. A theme change in one window applies to all windows
    (M6 decision 1).
  - Notes / result:

- [ ] **43. Exports and printing stay light**
  - Do: in the dark theme, Ctrl+P (look at the preview, then Esc) and *File > Export > PDF…*
    (Alt+F, T, P).
  - Expected: the print preview and the PDF have white pages with the light GitHub style (V-7).
  - Notes / result:

- [ ] **44. A contrast theme**
  - Do: Windows 11: *Settings > Accessibility > Contrast themes*, choose **Night sky** (then also try
    **Desert**), Apply. Windows 10: *Settings > Ease of Access > High contrast > Turn on high contrast*.
    (Left Alt + Left Shift + Print Screen switches it on and off too.) With MDEdit running, check
    `tour\feature-tour.md` in both views, then restart MDEdit and check again:
    - keyboard **focus rings**: Tab / arrows through the toolbar, a menu, a dialog (*File >
      Settings…*), the find bar;
    - **pressed toolbar buttons**: caret in bold text → Bold shows pressed (Highlight colours);
    - **find matches**: Ctrl+F, search `the`: every match marked, the current one distinguishable;
    - **menus**: the focused item highlighted; disabled items look disabled;
    - **dialogs**: borders, fields, buttons, the Insert Table grid picker (*Insert > Table…*);
    - **selection** of text in both views;
    - **links**, **inline code** and **code blocks**, **tables** (cell borders), **alerts** (border,
      icon, title), quote bars, task checkboxes, the rule, the front-matter "Metadata" block, image
      placeholders, formulas and the diagram;
    - status bar, info bars, the title bar, the native right-click menu.
  - Expected: everything stays visible and readable in the theme's colours; nothing disappears into
    the background, no focus ring is missing (NF-5, ARCHITECTURE §11.6: focus, pressed buttons and find
    matches use system colours). Note anything hard to see, and which theme.
  - Notes / result:

- [ ] **45. Back from the contrast theme**
  - Do: Windows 11: *Contrast themes: None*, Apply (Windows 10: turn high contrast off), with MDEdit
    running.
  - Expected: MDEdit returns to its normal light or dark colours without a restart.
  - Notes / result:

---

## F. Narrator pass (NF-5, ARCHITECTURE §11.9)

Start Narrator with **Win+Ctrl+Enter** (the same keys stop it). Use only the keyboard. Write down what
Narrator says when it differs from the expectation; exact wording varies with the Windows version, so
judge whether the name, the role and the state are spoken.

- [ ] **46. Window and document**
  - Do: open `tour\feature-tour.md`; click into the first paragraph; read with the arrow keys; switch to
    raw view (Ctrl+/) and back.
  - Expected: the window title "feature-tour.md - MDEdit"; the formatted view is announced as
    "Document", an editable multi-line field, and its text is read; in Narrator's scan mode
    (Narrator key + Space) H moves between headings and T to the table; the raw view is announced as
    "Markdown source", editable.
  - Notes / result:

- [ ] **47. Menu bar and menus**
  - Do: press Alt; move with Left / Right; open File with Down; go through the items; open *Open
    Recent* and *View > Theme*.
  - Expected: "Menu bar"; each menu name with "menu item" and "collapsed / expanded" (it has a pop-up);
    each item's name; check items (*View > Toolbar*) with checked / not checked; radio items
    (*Theme*: Follow System / Light / Dark) with selected; disabled items as unavailable; sub-menus as
    having a sub-menu.
  - Notes / result:

- [ ] **48. Toolbar**
  - Do: F6 to the toolbar; Left / Right through it; caret in bold text first.
  - Expected: "Formatting, toolbar"; "Paragraph style" with its value (Normal, Heading 1 …); each button
    by name (Bold, Italic, Strikethrough, Underline, Quote, Inline Code, Link, Bullet List, Numbered
    List, Task List, Table, Image, Formatted / Raw) as a toggle button with pressed / not pressed where
    it applies.
  - Notes / result:

- [ ] **49. Status bar**
  - Do: F6 to the status bar; move through its fields.
  - Expected: "Status bar"; the fields are read: the word count (formatted) or "Ln …, Col …" (raw), the
    encoding (UTF-8 …), line endings (CRLF / LF), the view mode (Formatted / Raw), the zoom (100%);
    the clickable ones as buttons with their purpose ("Switch view (Ctrl+/)", "Zoom: click to reset to
    100%"). While you type in the document, Narrator does **not** read the word count or the position
    after each key (the status bar is not a live region; milestone 10); a save message such as a
    fidelity notice is read once.
  - Notes / result:

- [ ] **50. Dialogs**
  - Do: *File > Settings…*; Tab through every field; Esc. Then Ctrl+K (Insert Link); Esc. Then
    *Insert > Table…*, arrow keys in the grid.
  - Expected: "Settings, dialog"; each field with its label (Theme, Zoom, Show the toolbar, … File
    types and its buttons); Tab stays inside the dialog; Esc closes it and the focus returns to the
    document. The table grid reads its size as it changes ("3 × 4").
  - Notes / result:

- [ ] **51. Info bars**
  - Do: change an open file from Notepad and return (as in step 28); open `remote.md`.
  - Expected: the change bar is announced when it appears ("notes.md has been changed by another
    program."), without moving the focus; the web-images bar too ("This document contains web
    images…"); F6 reaches the bars and their buttons are read.
  - Notes / result:

- [ ] **52. Find bar**
  - Do: Ctrl+F, type `the`, Enter, Shift+Enter, Esc.
  - Expected: "Find" field; the count is announced ("3 of 12" or "No results"); the toggles (Match
    case, Match whole word, regular expression) read their state; Esc returns to the document.
  - Notes / result:

- [ ] **53. Node views and context menu**
  - Do: move the caret to the images, the formula and the diagram of the tour; open a formula's source
    (click it, or Enter on it); Shift+F10 on a table cell.
  - Expected: an image is read by its alt text ("Logo"); the source editor is announced by its label
    ("Formula (LaTeX)", "Diagram (Mermaid)"); the native context menu's items are read.
  - Notes / result:

- [ ] **54. Settings and the close prompt**
  - Do: edit the document, press Alt+F4.
  - Expected: "Do you want to save changes to feature-tour.md?" with Save / Don't Save / Cancel read as
    buttons; Cancel keeps the window. Stop Narrator (Win+Ctrl+Enter).
  - Notes / result:

---

## G. Spell check with a physical mouse (SP-1 … SP-3; ARCHITECTURE §11.7)

Spell checking is WebView2's: it checks English (en-US) and has no "Add to dictionary" (BRIEF §5, a
decision that overrides SP-2's "Add to dictionary"). Prototype P4 found that whole-document checking
starts after the user's first click and can stop after the editor is focused by a program. The
automated runs saw it work only sometimes (M6 review F9), so this needs a real mouse.

- [ ] **55. Squiggles after a click**
  - Do: start MDEdit fresh, open `spell.md` with Ctrl+O. **Click** into the word "sentense" with the
    mouse and wait 5 seconds.
  - Expected: red squiggles under "sentense", "mispelled" and "anothr"; **none** under the code
    (`codde wrnog`), the web address, the formula or the front matter (SP-3).
  - Notes / result (seconds until squiggles appeared):

- [ ] **56. Suggestions in the right-click menu**
  - Do: right-click "mispelled"; choose the suggestion; then Ctrl+Z.
  - Expected: WebView2's suggestions ("misspelled") come first, then Cut, Copy, Paste, then Paste as
    Plain Text; no "Add to dictionary", Undo, Redo or Select All. Choosing a suggestion corrects the
    word, the title gets `*`, and Ctrl+Z brings the old word back.
  - Notes / result:

- [ ] **57. Raw view**
  - Do: Ctrl+/; look at the old misspellings; click at the end of a line and type ` wrnog anothr ` ;
    right-click the new word.
  - Expected: known limitation (P4, M4 known gaps): in raw view WebView2 may underline only newly typed
    words, so the old ones may have no squiggles. The newly typed words get squiggles and their
    right-click menu offers suggestions; code fences, URLs and front matter are excluded on a
    best-effort basis.
  - Notes / result:

- [ ] **58. After a view switch**
  - Do: Ctrl+/ back to formatted; click into a paragraph; wait 5 s.
  - Expected: squiggles are shown again in the formatted view (record if they are not).
  - Notes / result:

- [ ] **59. The programmatic-focus caveat (P4)**
  - Do: start MDEdit fresh with `spell.md` (or Ctrl+N and paste its text). **Before clicking** into the
    document, press F6 until the document has the focus (or use *Edit > Paste* from the menu), type
    `wrnog` and wait 5 s. Then click into the document with the mouse and wait again.
  - Expected: known limitation (M6 known gaps): after such a programmatic focus the whole-document
    check of that window may stop, so there may be no squiggles. Record whether squiggles appear before
    and after the click. Clicking first (the normal case) is not affected.
  - Notes / result:

- [ ] **60. Other Windows languages**
  - Do: if Windows has a second display or input language (for example German), type a sentence in it
    with a deliberate mistake.
  - Expected: v1 decision: only en-US is checked, so correct non-English words may be underlined and
    the mistake may not be suggested. Record what happens (for a later decision on the Windows spell
    checker route).
  - Notes / result:

---

## H. Clipboard: Word, Google Docs, browser, screenshots (CMD-10, IMG-2, IMG-3)

These steps use the **real clipboard**: whatever is on it now will be replaced. The automated suites
used a fake clipboard (M6 review F3, M7 known gaps), and pasting from real Word was never tried
(M7 review F8).

- [ ] **61. Paste from Word**
  - Do: in Word, make a document with: a Heading 1; bold, italic, underlined text; H₂O (subscript)
    and x² (superscript); red, large, Comic Sans text; a bulleted list with a nested item; a numbered
    list; a 3 × 3 table; a hyperlink; an inserted picture. Select all, copy. In MDEdit, create
    `paste-word.md` (Ctrl+N, Ctrl+S into the test folder first, so the images folder has a place),
    then Ctrl+V. Look at the result, then Ctrl+/ for the raw view.
  - Expected: Heading 1; bold `**`, italic `*`, underline `<ins>`, `<sub>`, `<sup>`; colour, size and
    font dropped; real Markdown lists (no stray "·", "o" or "1." text, nesting kept); a table grid; the
    link; the picture copied into `images\` next to the document and shown. The raw view has no
    `<span`, `style=`, `mso-`, `<o:p>` or `class=`. **One** Ctrl+Z removes the whole paste.
  - Notes / result (Word version):

- [ ] **62. Paste as plain text**
  - Do: with the same clipboard, Ctrl+Shift+V; then *Edit > Paste as Plain Text* (Alt+E, X).
  - Expected: the text only, no formatting, no picture, written literally (a `*` stays a `*`).
  - Notes / result:

- [ ] **63. Paste from Google Docs and a browser (optional)**
  - Do: copy a formatted part of a Google Docs document (headings, bold, a list, a table) and paste it;
    then copy part of a web page with links, a list and a table (for example a Wikipedia article) and
    paste it.
  - Expected: as in step 61; with Google Docs the whole paste is **not** turned bold (its wrapper is
    cleaned); links keep their addresses; colours and fonts are dropped; tables become grids.
  - Notes / result:

- [ ] **64. Paste a screenshot**
  - Do: Win+Shift+S, select an area. In the saved `paste-word.md`, Ctrl+V; then *Edit > Paste*
    (Alt+E, P). Then Ctrl+N (untitled) and Ctrl+V.
  - Expected: each paste in the saved document writes a PNG `images\image-YYYYMMDD-HHMMSS.png` (a
    `-1` suffix for a second one in the same second) and inserts `![image](images/…png)`; the untitled
    document first asks "Save the document first" (IMG-3); Cancel inserts nothing.
  - Notes / result:

- [ ] **65. Copy out of MDEdit**
  - Do: in `tour\feature-tour.md`, select a heading, a bold word and a list; Ctrl+C. Paste into
    Notepad, then into Word. Then use *Edit > Cut* and *Edit > Copy* from the menu, and Ctrl+X.
  - Expected: Notepad gets Markdown text (`#`, `**`, `-`); Word gets formatted text (heading, bold,
    list); the menu's Cut / Copy work like the keys; a cut is one undo step.
  - Notes / result:

- [ ] **66. Copy within and between MDEdit windows**
  - Do: copy a formula and a footnote reference from the tour; paste into another MDEdit window.
  - Expected: they paste back as a formula and a footnote (not as plain text).
  - Notes / result:

---

## I. Printing and PDF (EX-2, EX-4; M8 §7, §9)

Physical printers were never used by the tests. **Printing on a real printer uses paper and ink;
you decide whether and on which printer.** Print one page only (in the dialog: *Pages: Custom: 1*).
Open `tour\feature-tour.md` for these steps.

- [ ] **67. Page Setup**
  - Do: *File > Page Setup…* (Alt+F, U): paper A4 (or Letter), Portrait, all margins 20 mm, Header off,
    Footer on; OK.
  - Expected: the dialog offers paper size (A4 / Letter), orientation, four margins in mm (0–60), Header
    "the document's title" and Footer "the page number". Its paper default follows the Windows region.
  - Notes / result:

- [ ] **68. The print dialog**
  - Do: switch to the dark theme and zoom 150 %; Ctrl+P (or *File > Print…*, Alt+F, P). Look at the
    preview; open *More settings* and tick **Headers and footers**; look again.
  - Expected: the browser-style print dialog with a preview: white pages in the light style, not
    zoomed, only the document (no menu bar, toolbar or status bar); "1 / 2", "2 / 2" at the bottom; the
    top margin empty; **no date, time, "MDEdit", window title or file path** in any margin, also with
    Headers and footers ticked (M8 review F2). Shading of code blocks and the table header shows even
    with "Background graphics" off.
  - Notes / result:

- [ ] **69. Header on, footer off**
  - Do: Esc; *File > Page Setup…*: Header on, Footer off; Ctrl+P.
  - Expected: the title "Feature tour" at the top of each page, no page number, and no browser date or
    address anywhere.
  - Notes / result:

- [ ] **70. Wide content wraps**
  - Do: open `wide.md`; Ctrl+P.
  - Expected: the 14-column table fits the page width (cells wrap inside the long words) and
    "ENDOFROW" is visible; the long code line wraps and "ENDOFLINE" is visible; nothing is cut off at
    the right edge; no scroll bar is printed (M8 review F3).
  - Notes / result:

- [ ] **71. A real printer (your choice)**
  - Do: only if you want to: in the dialog choose your printer, *Pages: Custom: 1*, Print.
  - Expected: the printed page matches the preview: paper size from Page Setup, margins, footer,
    formula and diagram, code shading. After the dialog closes the window shows the document as before.
  - Notes / result (printer):

- [ ] **72. Print to PDF**
  - Do: Ctrl+P, printer **Microsoft Print to PDF**, Print; save as `MDEdit-test\tour\printed.pdf`.
    Open it.
  - Expected: the pages match the preview (A4, light, footer). Known (M8 §7): this printer stores
    pictures of the pages, so the text may not be selectable.
  - Notes / result:

- [ ] **73. Export to PDF**
  - Do: *File > Export > PDF…* (Alt+F, T, P), save as `MDEdit-test\tour\feature-tour.pdf`. Open it in
    Edge or another PDF viewer; compare with `reference\feature-tour.pdf` and `printed.pdf`.
  - Expected: same pages as the print; the text is selectable; paper and margins from Page Setup;
    the title and page numbers as set; formulas, diagram and images present; light pages. The
    document's title is "Feature tour" in the PDF's properties.
  - Notes / result:

- [ ] **74. Cancel, and the long-print question**
  - Do: Ctrl+P and press Esc. Then open `large\big-2_5m.md` (made in section 0; it prints to thousands of
    pages) and press Ctrl+P. (`prose-500k.md` may stay under the ~500-page threshold, so the question
    may not appear for it.) Also try *File > Export > PDF…* on `big-2_5m.md`: a progress bar with
    **Cancel**, and the same question; choose **Cancel**.
  - Expected: after Esc nothing is printed and the window shows the document normally. For the long
    file a progress bar with **Cancel** may show first, then the question "Long print: This document
    will print to about N pages … Continue?" with **Continue** / **Cancel**: choose **Cancel** (do
    **not** continue to a real printer); nothing is printed (M8 review F14).
  - Notes / result (N shown):

---

## J. DOCX and HTML in other programs (EX-1, EX-3; M8 §7)

Only Word 2007 was checked. Use a current Word (Microsoft 365, 2021 or 2019) and LibreOffice Writer
(free, current version) if you have them.

- [ ] **75. Export the tour to DOCX**
  - Do: Page Setup as in step 67 (header and footer both on); *File > Export > Word Document (DOCX)…*
    (Alt+F, T, W); save as `MDEdit-test\tour\feature-tour.docx`.
  - Expected: a bar "Exported feature-tour.docx."
  - Notes / result:

- [ ] **76. Open in a current Word**
  - Do: open the new DOCX (and `reference\feature-tour.docx`) in Word; open the Navigation pane.
  - Expected: no "unreadable content" or repair message. Headings 1–6 use Word's Heading styles (they
    appear in the Navigation pane); bullet, numbered and nested lists are real Word lists (the
    numbered list starts where the file says); task items show ☐ / ☑; the table has a bold, shaded
    header row that repeats on a new page and a right-aligned Value column; code in Consolas with grey
    shading; bold, italic, strikethrough, underline, subscript, superscript; links clickable; the
    footnote at the page bottom; the quotes and the Warning / Tip alerts in the Quote style with their
    title; formulas and the diagram as pictures (alt text = their source); the images with alt text
    "Logo"; the header with the title and the footer "n / N"; paper and margins from Page Setup.
  - Notes / result (Word version):

- [ ] **77. Open in LibreOffice Writer**
  - Do: open the same DOCX in LibreOffice Writer.
  - Expected: opens without an error; the same structure as step 76 (heading styles, lists, table,
    footnote, pictures, header and footer); note visual differences.
  - Notes / result (LibreOffice version):

- [ ] **78. Odd link targets**
  - Do: open `links-odd.md`; export it to DOCX and HTML. Open the DOCX in Word and LibreOffice; open
    the HTML in a browser and hover the links.
  - Expected: the DOCX opens without "The file appears to be corrupted" (M8 review F1); the links with
    spaces or `%` point to percent-encoded addresses (`my%20notes.md`, `100%25`); `docs\spec.md`
    becomes `docs/spec.md`; the `//host/…` and `\\host\…` ones are plain text, not links (M8 review F8).
  - Notes / result:

- [ ] **79. The HTML export in other browsers**
  - Do: *File > Export > HTML…* (Alt+F, T, H), Images: **Embedded in the file**; open the file in
    Firefox and/or Chrome, also with the network switched off. Then export again with Images:
    **Linked (copied next to the file when outside its folder)** into another folder and open that.
  - Expected: looks like a GitHub page in the light style: headings, alerts with colours, the table with
    alignment, code colours, formulas (KaTeX), the diagram (SVG), footnotes; works offline; no script.
    In Linked mode the images are found next to the file (copied into `<name>_files\` when they were
    outside the export's folder), and the bar after the export says how many were copied. Images
    outside the **document's** folder (`../`, other folders, absolute paths) are never included
    (SP-1, 2026-11-15): placeholders, and the bar says how many were left out and why.
  - Notes / result (browsers):

---

## K. Rendering compared with github.com (MD-1, MD-2, MD-3, MD-7; M7 §2, review F15)

MDEdit's file is checked with cmark-gfm, GitHub's engine, but not GitHub's alerts, math, Mermaid or
front-matter display. The test content is generic (no personal data).

- [ ] **80. Put the tour on GitHub**
  - Do: on github.com create a **private** repository (for example `mdedit-render-test`) and upload
    `tour\feature-tour.md` and the folder `tour\images\` with its two pictures (*Add file > Upload
    files*). Optionally also upload `katex--katex--readme.md` and `mermaid-js--mermaid--readme.md` from
    the test folder. (A secret gist works for a quick look, but a repository resolves the relative image
    paths.)
  - Expected: the files are in the repository.
  - Notes / result:

- [ ] **81. Compare side by side**
  - Do: open `feature-tour.md` on github.com next to the same file in MDEdit's formatted view.
  - Expected: GitHub shows, and MDEdit matches: the front matter as a small table above the document
    (MDEdit: a collapsed "Metadata" block); the **WARNING** and **TIP** alerts as coloured call-outs
    with icon and title; inline math and the formula block ∫₀¹ x dx = ½ drawn as math (the `\,` is a
    thin space, not a visible comma or backslash); the Mermaid flowchart drawn as a diagram;
    underline (`<ins>`), subscript, superscript; the `<img width="64">` logo small, the other images
    full size; `www.` addresses as links; the footnote at the bottom with a back link; the task list
    with one box ticked; the table's right-aligned column; headings 1–6; the code colours.
  - Notes / result (differences):

- [ ] **82. The other way round (optional)**
  - Do: download a README from GitHub that uses alerts or math (for example one you know), open it in
    MDEdit, save it unchanged, and compare it with the original (`fc /b original.md saved.md`).
  - Expected: it looks as on GitHub; the unchanged save is byte-identical ("FC: no differences
    encountered", F-5).
  - Notes / result:

Delete the test repository afterwards if you like (*Settings > Delete this repository* on GitHub).

---

## L. Remote images over real HTTPS (IMG-1, IMG-6; M7 known gaps)

The tests used a local `127.0.0.1` server only. Loading remote images contacts those servers.

- [ ] **83. Blocked by default**
  - Do: open `remote.md`.
  - Expected: placeholders with the alt text ("Rust logo", "GitHub mark") and the bar "This document
    contains web images. They are not loaded until you allow it." with **Load web images**.
  - Notes / result:

- [ ] **84. Load web images**
  - Do: click **Load web images** (Alt+L).
  - Expected: both pictures appear (PNG and SVG) over HTTPS. Export to HTML (Embedded): both are in the
    file; export to DOCX: both are in the document.
  - Notes / result:

- [ ] **85. The permission ends with the document**
  - Do: close `remote.md` and open it again.
  - Expected: blocked again, with the bar (IMG-6: the permission lasts until the document is closed).
    An export while blocked leaves the pictures out (alt text), and the bar says how many were left
    out.
  - Notes / result:

- [ ] **86. Always load web images**
  - Do: *File > Settings…*, tick **Always load web images** (Alt+E), OK; open `remote.md` again.
    Then untick it again.
  - Expected: with the setting on, the pictures load at once without a bar; with it off, the block is
    back.
  - Notes / result:

---

## M. Files: links, network drives, large files (NF-4, F-8, F-10; M5 §6–§9)

### Symbolic and hard links (M5 decisions 1 and 2, review F10)

Never tested: no account here could create symbolic links. Creating one needs **Developer Mode**
(*Windows Settings > System > For developers* (Windows 10: *Update & Security > For developers*) >
Developer Mode on) or a command prompt opened with *Run as administrator*. Hard links need neither.

- [ ] **87. Save through a symbolic link**
  - Do: in a command prompt in `MDEdit-test\`: `copy notes.md target.md`, then
    `mklink link.md target.md`. Open `link.md` in MDEdit (Ctrl+O), add a word, Ctrl+S. Then run
    `dir` and `type target.md`.
  - Expected: the title is "link.md - MDEdit"; after the save `dir` still lists `link.md` as
    `<SYMLINK>` pointing to `[target.md]` (the link stays a link); `target.md` holds the new word; no
    `.target.md.….mdedit-tmp` file is left; no external-change bar appears for MDEdit's own save.
  - Notes / result:

- [ ] **88. A symbolic link to another folder, and a relative one**
  - Do: `mkdir sub`, `copy notes.md sub\deep.md`, `mklink linkdeep.md sub\deep.md`; open `linkdeep.md`,
    edit, save; change `sub\deep.md` in Notepad and return to MDEdit.
  - Expected: the save goes to `sub\deep.md`, the link stays a link; the change made in Notepad
    shows the change bar (or note if it does not: the watcher watches the link's folder).
  - Notes / result:

- [ ] **89. Hard links**
  - Do: `copy notes.md hard1.md`, `mklink /H hard2.md hard1.md`. Open `hard1.md` in MDEdit, edit,
    save. Open `hard2.md` in Notepad. Run `fsutil hardlink list hard1.md`.
  - Expected: `hard2.md` shows the new content (the file is written in place, so both names keep seeing
    the same file); `fsutil` still lists both names.
  - Notes / result:

Turn Developer Mode off again if you turned it on for this.

### Network drives (M5 known gaps, M7 review, M9 review F3)

Only if you have a network share (a NAS or another PC). Write "n/a" otherwise.

- [ ] **90. Open and save on a mapped drive**
  - Do: map the share (*File Explorer > This PC > … > Map network drive*, for example `Z:`), copy
    `notes.md` there, open it with Ctrl+O, edit, Ctrl+S.
  - Expected: saved without an error; the title loses `*`; no `.notes.md.….mdedit-tmp` file is left on
    the share; reopening shows the change.
  - Notes / result:

- [ ] **91. External change on the share**
  - Do: with the file open and clean, change it on the share from another PC (or from Notepad), then
    click into MDEdit's window.
  - Expected: the bar "notes.md has been changed by another program." appears, at the latest when the
    MDEdit window gets the focus; Reload loads the new version, and Ctrl+Z brings back the old one.
  - Notes / result:

- [ ] **92. The share disappears while editing**
  - Do: edit the file, disconnect the network (or the NAS), press Ctrl+S. Reconnect and Ctrl+S again.
  - Expected: the first save fails with a message (could not be saved …), the document stays edited
    (`*`), nothing is lost; after reconnecting the save works. MDEdit does not hang for long.
  - Notes / result:

- [ ] **93. Images on another computer are never loaded** (changed 2026-11-15, SP-2)
  - Do: put a picture on the share and reference it from a local document
    (`![nas](Z:/pictures/x.png)` or `\\server\share\x.png`). Hover over the placeholder. Then add a
    web image (`![w](https://www.rust-lang.org/logos/rust-logo-512x512.png)`) and click **Load web
    images**.
  - Expected: a placeholder; for the `\\server\…` form its tooltip says "Network images from other
    computers are blocked."; no bar for it. After Load web images the web image appears, the
    network one stays a placeholder (Windows never contacts the server). A document saved on that
    share shows its own pictures there as before.
  - Notes / result:

- [ ] **94. Optional: registered exe on an unreachable share (on the spare PC)**
  - Do: copy `mdedit.exe` to the share, start it from there and register it (*File > Settings… >
    Register*); close it; disconnect the share; start the local `C:\Apps\MDEdit\mdedit.exe`; open and
    save a file. Afterwards reconnect, Unregister from the local copy.
  - Expected: MDEdit starts without a noticeable hang; the repair bar names the share's path; opening
    and saving are not slowed down (M9 review F3).
  - Notes / result:

### Large files (F-10, B19; M4 review F11, M5 §2)

- [ ] **95. A 2 MB file below the limit**
  - Do: open `large\prose-2m.md` (2,000,073 bytes); type in it; scroll.
  - Expected: it opens in the **formatted** view (it is below 2 MiB); record how long opening takes and
    whether typing feels smooth.
  - Notes / result (seconds to open):

- [ ] **96. A file above 2 MiB opens in raw view**
  - Do: open `large\big-2_5m.md`. Type a word in the first paragraph. Ctrl+/ to the formatted view,
    type a word, Ctrl+/ back. Ctrl+S. In a command prompt in `large\`:
    `fc big-2_5m-original.md big-2_5m.md`.
  - Expected: it opens in the raw view (status bar "Raw") with the bar "This file is larger than 2 MB
    and opened in raw view. Ctrl+/ switches to the formatted view, but typing there will be slow.";
    typing in raw view is smooth; Ctrl+/ reaches the formatted view after a few seconds (slow typing
    there is expected); back in raw view both words are there; `fc` shows only the lines with the two
    new words.
  - Notes / result (seconds for the switch):

- [ ] **97. One giant paragraph**
  - Do: open `large\one-paragraph-500k.md`; Ctrl+/ to raw; type; Ctrl+/ to formatted.
  - Expected: in raw view the status bar says "Raw (plain text)" (no syntax colours) and typing stays
    smooth; switching to formatted shows the bar "This document has a very long paragraph: typing in
    the formatted view will be slow. Ctrl+/ returns to the raw view."
  - Notes / result:

- [ ] **98. 500 KB documents (performance target)**
  - Do: open `large\prose-500k.md` and `large\tables-lists-500k.md`; type a few sentences; toggle
    views twice.
  - Expected: each opens in the formatted view in under 2 s (F-10, on a mid-range PC); typing has no
    visible lag; caret and scroll position stay at the same place across the toggles (V-4).
  - Notes / result (seconds to open):

---

## N. Crashes, recovery, sign-out (F-7, F-11; M5 §2, §7, review F13)

Only MDEdit's processes are ended here, and only with test documents open. Save and close work in
other programs first.

- [ ] **99. MDEdit is killed: the recovery offer**
  - Do: open `notes.md`, type a line, wait 5 seconds. Task Manager > *Processes* > MDEdit > **End
    task**. Open `notes.md` in Notepad (not MDEdit). Start MDEdit.
  - Expected: the file in Notepad is unchanged (the recovery copy never touches it). MDEdit shows
    "Recover unsaved documents — MDEdit did not close normally. These documents had unsaved changes:"
    listing `notes.md` (folder, time) with **Restore** / **Discard**, plus **Restore all**, **OK**,
    **Later**. Restore all → the window shows the typed line, the title is `*notes.md - MDEdit`, the
    bar "Restored from a recovery copy: the unsaved changes are back. Save to keep them."; Ctrl+Z shows
    the version on disk, Ctrl+Y the edit again; Ctrl+S saves it.
  - Notes / result:

- [ ] **100. An untitled document, and Later**
  - Do: Ctrl+N, type text, wait 5 s, End task as above, start MDEdit, choose **Later**; close MDEdit;
    start again.
  - Expected: the dialog offers "Untitled document"; after Later it is offered again at the next start;
    Restore then brings the text back in an untitled window.
  - Notes / result:

- [ ] **101. The editor process (renderer) is killed**
  - Do: with one MDEdit window open on an edited test document (wait 5 s after typing): Task Manager >
    *Details* tab; right-click a column header > *Select columns* > tick **Command line**. Find the
    `msedgewebview2.exe` whose command line contains **`--type=renderer`** and **`\MDEdit\WebView2`**
    (only MDEdit's; other programs use WebView2 too). End task on that one only. If you cannot tell
    which one it is, skip this step and steps 102–103 and write "not tried".
  - Expected: within a few seconds the window reloads by itself, shows the edit again (title `*`) and
    has the keyboard focus; Ctrl+S saves. Edits typed in the last seconds before the kill can be missing
    (the copy is at most 20 s old, M5 decision 11).
  - Notes / result:

- [ ] **102. The crash-loop guard (optional)**
  - Do: repeat step 101 three times within one minute (kill, wait for the reload, kill again).
  - Expected: after the third crash the window is not reloaded again and a message says "The editor
    in this window has failed three times within a minute and is not started again. Its last recovery
    copy is kept, and MDEdit offers it the next time it starts. Close the window and open the file
    again." Close the window; start MDEdit: the recovery dialog offers the document. (This guard has no
    automated test, M5 review F13.)
  - Notes / result:

- [ ] **103. The WebView2 main process is killed (optional, known gap)**
  - Do: as in step 101, but end the `msedgewebview2.exe` of MDEdit **without** `--type=` in its command
    line (the WebView2 browser process). Close MDEdit (End task if needed) and start it.
  - Expected: known gap (M5 §7): the window goes blank or dead and is not rebuilt; the next start
    offers the recovery copy.
  - Notes / result:

- [ ] **104. A window that does not respond**
  - Do: observation only, if it ever happens during these tests: a close that does not react within
    3 s.
  - Expected: a native box "This window is not responding. Close it anyway? … Choose No to keep
    waiting."; Yes closes it and keeps the recovery copy.
  - Notes / result:

- [ ] **105. Sign-out or restart with unsaved documents (spare PC or VM)**
  - Do: open `notes.md` and type a line; Ctrl+N and type text; wait 5 s. *Start > (your account) > Sign
    out* (or restart). If Windows lists MDEdit as preventing sign-out, choose *Sign out anyway*. Sign in
    and start MDEdit.
  - Expected: known gap (M5 §7): MDEdit does not ask to save during sign-out. At the next start the
    recovery dialog offers both documents (at most 20 s old); `notes.md` on disk is unchanged until you
    save.
  - Notes / result:

---

## O. Missing WebView2 runtime (TC-5; M9 §2.2)

- [ ] **106. Optional: start without the runtime**
  - Do: only on a machine without the Microsoft Edge WebView2 Runtime (for example an older
    Windows 10 VM where it was never installed; on Windows 11 it is part of Windows and should not be
    removed). Start `mdedit.exe`. Answer **No** once; start again and answer **Yes**.
  - Expected: a message box titled "MDEdit": "MDEdit cannot start: the Microsoft Edge WebView2 Runtime
    is not installed on this computer. …" with the address
    `https://developer.microsoft.com/microsoft-edge/webview2` and "Open the download page now?"
    (compare `6-milestones/evidence/M9/webview-missing.png`). No: MDEdit ends, nothing opens. Yes:
    the download page opens in the default browser and MDEdit ends.
  - Notes / result:

---

## Q. Further checks (added after the milestone 10 review, F7)

Steps Q1–Q15 are numbered on their own so the numbers above stay as they are. Do them before section P.
Use only test copies in `MDEdit-test`. Q1–Q3 deliberately interrupt a save: do them on a spare PC or
with a USB stick that holds nothing else, never with files you need.

- [ ] **Q1. Power loss during a save** (M4/M5 reviews; NF-4) — *optional, spare PC or VM only*
  - Do: open `large\prose-2m.md`, type a word, press Ctrl+S and at once switch the PC off at the power
    button (a VM: "power off", not "shut down"). Start again; open the file. Repeat once with Save As
    to a new name.
  - Expected: the file is either the old version or the new one, complete, never a mix or empty; a
    left-over temporary file next to it may exist; MDEdit offers the recovery copy
    of the unsaved edit if it was older than the save.
  - Notes / result:

- [ ] **Q2. A full disk during a save** (M5 review §6)
  - Do: on a small USB stick (or a small VHD) filled almost full, open a copy of `prose-2m.md` from
    it, paste a large block so the file grows, Ctrl+S.
  - Expected: an error bar says the save failed (disk full); the file on the stick is the old version,
    complete; the window keeps the edits (title with `*`); after freeing space Ctrl+S works.
  - Notes / result:

- [ ] **Q3. A USB stick removed while a file on it is open** (M5 review §6)
  - Do: open `notes.md` copied to a USB stick; type; remove the stick (without "eject"); Ctrl+S.
    Then put it back and Ctrl+S again.
  - Expected: the first save fails with an error bar, edits kept (`*`); the "file deleted / changed"
    bar may appear; after re-inserting, the save works or Save As offers another place. No crash.
  - Notes / result:

- [ ] **Q4. A CJK system code page** (M5 review §6) — *optional, spare PC*
  - Do: set *Language for non-Unicode programs* to Japanese (932) or Chinese Simplified (936)
    (Windows Settings > Time & language > Language & region > Administrative language settings;
    needs a restart). Open a Shift-JIS or GBK text file without BOM made with Notepad ("ANSI"); type;
    save. Set the code page back afterwards (restart).
  - Expected: the text reads correctly (encoding shown in the status bar as the system's ANSI code
    page); the saved file is in the same encoding; characters the code page cannot hold are refused
    with the encoding question, not written as `?`.
  - Notes / result:

- [ ] **Q5. Two copies sharing one settings file** (M6 review §6)
  - Do: put two copies of the exe in two folders **without** an `mdedit-settings.json` (for example
    `C:\Tools\MDEdit-q5-1` and `-2`), so both use `%APPDATA%\MDEdit\settings.json`. Only on a spare PC,
    or after copying your own `%APPDATA%\MDEdit\settings.json` aside if you use MDEdit for real (put it
    back afterwards). Start both; change the theme in one.
  - Expected: neither window breaks; the other copy shows the new theme at the latest after its next
    start; the settings file stays valid and keeps both copies' settings (nothing reset to defaults). Delete both folders and `%APPDATA%\MDEdit` afterwards (only if it did not exist
    before; otherwise put your copy of `settings.json` back).
  - Notes / result:

- [ ] **Q6. Ctrl+click on a relative link on a network share** (M7 review F14) — *only with a share*
  - Do: on a share (`\\server\share\…`), make `a.md` with `[b](b.md)` and a `b.md`; open `a.md`;
    Ctrl+click the link.
  - Expected: `b.md` opens in a new MDEdit window (or MDEdit asks first, as for other network paths);
    no hang.
  - Notes / result:

- [ ] **Q7. A symbolic link to a network path used as an image** (M7 review §7) — *only with a share*
  - Do: in an administrator prompt in `MDEdit-test`: `mklink pic.png \\server\share\pic.png`; write
    `![x](pic.png)` in a document and open it.
  - Expected: the picture is treated as a network image of another computer (VA-5, SP-2, changed
    2026-11-15): never loaded, also after Load web images or with Always load web images; the
    placeholder stays.
  - Notes / result:

- [ ] **Q8. Spanish layout** (M6 review F1)
  - Do: add Spanish (Spain); as in step 35: Ctrl+Z, Ctrl+Y, Ctrl+Plus / Minus, Ctrl+/ (the US "/"
    position), AltGr characters (`[`, `]`, `{`, `}`, `#`, `@`), the dead accent keys (´ then a → á).
  - Expected: as on a US keyboard; the characters are typed into the document; no command runs by
    mistake.
  - Notes / result:

- [ ] **Q9. Image Properties and Alert Type from the context menu** (M7 §7)
  - Do: right-click a picture in the formatted view, choose *Image Properties…*, change the alt text,
    OK. Right-click inside an alert, choose its alert type item, pick another type.
  - Expected: the dialog opens with the picture's values and the change is applied (undoable with
    Ctrl+Z); the alert changes type (`[!NOTE]` → `[!WARNING]` in the raw view).
  - Notes / result:

- [ ] **Q10. A menu near the top edge of the screen** (M6 §7)
  - Do: move the window so its menu bar touches the top of the screen; right-click near the top of
    the document; open the File menu.
  - Expected: the context menu and the File menu open fully visible (below, or moved inside the
    screen), not cut off.
  - Notes / result:

- [ ] **Q11. Footer off with the print dialog's "Headers and footers"** (M8 review §6)
  - Do: *File > Page Setup…*: header off, footer off; Ctrl+P; in the dialog tick *More settings >
    Headers and footers*; look at the preview; Cancel.
  - Expected: no date, time, title or address appears in the margins; the pages are otherwise as
    before. (Untick it again if it was off.)
  - Notes / result:

- [ ] **Q12. The large-PDF export path** (M8 F14)
  - Covered by step 74 (export of `big-2_5m.md`: progress bar, Cancel, the "about N pages" question).
    Nothing more to do here.

- [ ] **Q13. Links to device and verbatim network paths** (fix round part 3, R2-1) — *needs an
  administrator prompt or Developer Mode; no share needed*
  - Do: in an administrator prompt in `MDEdit-test`:
    `mklink q13a.png \\?\unc\192.0.2.1\share\pic.png`,
    `mklink q13b.png \\.\UNC\192.0.2.1\share\pic.png` and
    `mklink /D q13dir \\?\GLOBALROOT\Device\Mup\192.0.2.1\share`
    (192.0.2.1 is a documentation address: nothing answers there). Write a document `q13.md` in
    `MDEdit-test` with `![a](q13a.png)`, `![b](q13b.png)`, `![c](q13dir/pic.png)` and the link
    `[open](q13dir/x.md)`; open it; Ctrl+click the link; *File > Export > HTML…* (embedded).
  - Expected: the three pictures show the placeholder at once (no wait of several seconds, which
    would mean MDEdit tried to reach that address); the Ctrl+click opens nothing; the export has
    placeholders for them. Delete the three links afterwards (`del q13a.png q13b.png`, `rmdir q13dir`).
  - Notes / result:

- [ ] **Q14. A downloaded portable settings file is not used** (fix round part 3, R2-2) — *spare PC,
  or with your own `%APPDATA%\MDEdit\settings.json` copied aside first (put it back afterwards)*
  - Do: copy the exe to a new folder `C:\Tools\MDEdit-q14\`. In PowerShell:
    `Set-Content C:\Tools\MDEdit-q14\mdedit-settings.json '{"theme":"dark","recent":["\\\\192.0.2.1\\share\\a.md","\\\\?\\unc\\192.0.2.1\\share\\b.md"]}'`
    then mark it as downloaded:
    `Set-Content C:\Tools\MDEdit-q14\mdedit-settings.json -Stream Zone.Identifier -Value "[ZoneTransfer]","ZoneId=3"`.
    Start that copy. Open *File > Open Recent*. Close it. Then run
    `Unblock-File C:\Tools\MDEdit-q14\mdedit-settings.json` and start the copy again.
  - Expected: first start: the window opens at once (no wait of several seconds), with a bar
    "MDEdit did not use the settings file … beside the program: it was downloaded from the internet
    (or extracted from a download). Your own settings are used instead. …"; the theme is your own, not the file's
    dark one; Open Recent shows your own list. After `Unblock-File`: no bar, the dark theme, and Open
    Recent lists the two network entries, yet the start is still immediate (MDEdit does not look at
    them until you choose one). Delete `C:\Tools\MDEdit-q14\` afterwards.
  - Notes / result:

- [ ] **Q15. A temporary file MDEdit did not write is not offered** (fix round part 3, R2-4)
  - Do: in `MDEdit-test`, open `notes.md` in MDEdit, type a word, Ctrl+S, close MDEdit. In
    PowerShell in `MDEdit-test`: `Set-Content .notes.md.4242-0.mdedit-tmp 'planted text'` (a name
    exactly like a temporary of an interrupted save; a sync client or an archive would write it the
    same way, under your account). Start MDEdit. Afterwards delete `.notes.md.4242-0.mdedit-tmp`.
  - Expected: no "Recover unsaved documents" entry for `notes.md` (MDEdit offers only temporaries it
    recorded when it wrote them, with their content unchanged); `notes.md` is unchanged. After normal
    saves, `%LOCALAPPDATA%\MDEdit\saves\` is empty or missing (a record lives only while its
    temporary does). A real interrupted save (step Q1) is still offered.
  - Notes / result:

---

## R. Another PC and real use (added 2026-11-15)

The release `mdedit.exe` copied on its own to a second PC, then used for your real work over several
sessions to collect usability feedback and change requests. All other tests ran on the build PC
only. R1–R2 can be done at once; R3–R5 run over days; R6 when you stop.

- [ ] **R1. The copied file starts on the other PC**
  - Do: on the other PC, put `mdedit.exe` in a folder of its own (for example `C:\Apps\MDEdit\`). In
    PowerShell: `Get-FileHash C:\Apps\MDEdit\mdedit.exe` (or in cmd:
    `certutil -hashfile C:\Apps\MDEdit\mdedit.exe SHA256`). Double-click `mdedit.exe`.
  - Expected: the hash is `59C501D82AB0CDA48179DCCEBB4A8C5E418BCE19AD80DF668A01D8AA43E47030` (0.1.0-rc.16, batch M22, commit `2227cbb`, 2026-12-31; 21,336,576 bytes). The exe shows the third logo, a blue page with a folded corner and a white `M` and a down arrow drawn with light and shadow, in Explorer and the taskbar; Help > About says `0.1.0-rc.16 (2227cbb)`.
    Windows SmartScreen may say "Windows protected your PC" (the file is not signed): *More info >
    Run anyway*. The window opens with an empty document within about 2–3 s the first time, faster
    afterwards. No message about a missing DLL or Visual C++. If a box says the WebView2 Runtime is
    missing, see step 106.
  - Notes / result (Windows version from `winver`; the PC's RAM):

- [ ] **R2. Where the settings are**
  - Do: *File > Settings…*, change one setting you would change anyway; close MDEdit; look in the
    exe's folder, then in `%APPDATA%\MDEdit\`.
  - Expected: `%APPDATA%\MDEdit\settings.json` holds the setting, and nothing new is next to
    `mdedit.exe` (since 2026-11-15 a writable folder does not make MDEdit portable). If you want the
    settings to stay with the copy instead, create `mdedit-settings.json` containing `{}` next to the
    exe before starting it: then that file holds them. Either way, on the next start the setting is
    kept.
  - Notes / result:

- [ ] **R3. Real documents keep their unedited parts**
  - Do: for the first sessions, work on copies of real `.md`/`.txt` files (or files under git or
    another backup). Open one, edit a single paragraph in the formatted view, save, close. Compare
    the saved file with the original (`git diff`, or `fc original.md copy.md` in cmd).
  - Expected: only the edited paragraph differs; line endings, list markers, tables, spacing and
    front matter elsewhere are byte-for-byte unchanged. If MDEdit warned before saving, note the
    warning's text.
  - Notes / result:

- [ ] **R4. Real use over several sessions: keep a feedback log**
  - Do: use MDEdit for your normal Markdown work. Whenever something is wrong, slow, confusing or
    missing, add one line to a log (a text file on that PC is enough): date · what you were doing ·
    what happened · what you expected · kind (bug / annoyance / wish) · how much it matters (1–3) ·
    a sample file name if you can share it.
  - Expected: no data loss and no crash. Everything else in the log is input for change requests.
    A crash or a lost edit: write down the time and keep the file; the recovery copies are in
    `%LOCALAPPDATA%\MDEdit\recovery\`.
  - Notes / result (where the log is; number of entries):

- [ ] **R5. Speed on that PC**
  - Do: note how the other PC feels compared with the build PC: start-up, opening your largest
    document, typing in a long document and in a table, switching views with Ctrl+/.
  - Expected: typing without visible lag in normal documents; very large single paragraphs and
    files over 2 MB may be slower (known: RESULTS-RC.md, decision d04 and d09).
  - Notes / result:

- [ ] **R6. When you stop testing on that PC**
  - Do: bring the feedback log back to this project: each problem or wish becomes an item in
    `7-changes/` (tell the coordinator, or bring the text over); then answer the open decisions on the sign-off page. To
    remove MDEdit from that PC: delete the exe's folder, `%LOCALAPPDATA%\MDEdit\` and
    `%APPDATA%\MDEdit\`; if you registered it, unregister first (step 107).
  - Expected: nothing else of MDEdit is left on that PC.
  - Notes / result:

## S. Changes in 0.1.0-rc.3 (batch M11, added 2026-11-23)

Each step checks one item of `7-changes/`. They were built into rc.3; check them on the current build (rc.16), where S1 reads `0.1.0-rc.16 (2227cbb)`. An item is closed only when you have
checked it here. Use made-up files in a test folder.

- [ ] **S1. Help > About (CR-001)**
  - Do: Help > About.
  - Expected: `MDEdit 0.1.0-rc.3 (99aa335)`, without `+`. Nothing else about the build computer.
  - Notes / result:

- [ ] **S2. The app icon (CR-002, CR-006)**
  - Do: look at the exe in Explorer (small, medium and large icons), the window's title bar, the
    taskbar and Alt+Tab; if you use display scaling 125 % or 150 %, look there too.
  - Expected: the new logo, the blue page with a folded corner and a white `M` with a down arrow, in
    every place, with no grey square or checkerboard around it; at the smallest sizes the `M` and the
    arrow are crisp and readable (16, 20 and 24 px are drawn on the pixel grid). The old `#` icon
    appears nowhere (if Explorer still shows it, that is its icon cache).
  - Notes / result:

- [ ] **S3. Find scrolls to the match (BUG-001)**
  - Do: open a long document (several screens) in the formatted view; Ctrl+F; type a word that
    appears near the end and further down; press Enter, Shift+Enter, F3, Shift+F3, the arrow buttons,
    and Replace; then the same in the raw view (Ctrl+/).
  - Expected: each time the current match is visible in the document pane; F3 moves one match, not
    two.
  - Notes / result:

- [ ] **S4. Save keeps the scroll position (BUG-003)**
  - Do: in a long document, type something, scroll away from the caret, then File > Save with the
    mouse; again with Alt, F, S; again with Ctrl+S. Then type a letter.
  - Expected: the text does not move on any save (no small jump either); after the save, typing goes
    into the document without a click.
  - Notes / result:

- [ ] **S5. Save button and menu icons (CR-003)**
  - Do: look at the toolbar's left end and at the File and Format menus; edit, then press the Save
    button; switch between light and dark theme.
  - Expected: a diskette button left of the Heading list, greyed out while there is nothing to save,
    enabled after an edit, tooltip "Save (Ctrl+S)"; File > Save and the formatting items show the
    same icons as the toolbar; the labels line up; the diskette follows the theme.
  - Notes / result:

- [ ] **S6. A UTF-8 file with a few stray bytes (BUG-002)**
  - Do: make a test file: in PowerShell,
    `[IO.File]::WriteAllBytes("$env:TEMP\mdedit-stray.md", [byte[]](0x23,0x20,0x41,0x20,0xE2,0x80,0x94,0x20,0x6F,0x6B,0x20,0xE2,0x80,0x94,0x0A,0x42,0x61,0x64,0x20,0x96,0x20,0x6C,0x69,0x6E,0x65,0x20,0xB7,0x20,0x68,0x65,0x72,0x65,0x0A))`
    (the line `# A — ok —` in UTF-8 and the line `Bad – line · here` with `–` and `·` as single
    Windows-1252 bytes). Open it. Press **Keep as is**, edit the first line, save. Reopen it, press
    **Convert to UTF-8**, save.
  - Expected: on open, both lines show correctly, the status bar says UTF-8, and a bar says 2
    characters on line 2 are in another encoding (windows-1252). After Keep as is and the save, the
    second line is unchanged on disk; after Convert and the save, the bar is gone and the file is plain
    UTF-8 (reopen: no bar). Your original real file with this problem can be checked the same way, on a
    copy.
  - Notes / result:

- [ ] **S7. A save that would leave such a file unreadable as UTF-8 (BUG-002, review)**
  - Do: make the same test file again; open it; in the first line delete both `—`; Ctrl+S; close
    and reopen.
  - Expected: no question on the save; on reopen the file is plain UTF-8 with no bar, and `–` and `·`
    show correctly.
  - Notes / result:

## T. Changes in 0.1.0-rc.4 (batch M12, added 2026-11-23)

Each step checks one item of `7-changes/`. They were built into rc.4; check them on the current build (rc.16). An item is closed only when you have
checked it here. Use made-up files in a test folder.

- [ ] **T1. A double-clicked file opens in front (BUG-004)**
  - Do: with MDEdit open on one file, double-click other `.md` files in Explorer, one after another
    (at least ten); also with unsaved changes in the first window, with it minimised, and right after
    starting MDEdit.
  - Expected: each file opens in its own new window, in front of Explorer, with its content. If Windows
    does not allow it to come to the front, its taskbar button flashes instead; it never opens behind
    without a sign. No menu bar of Explorer opens by itself.
  - Notes / result:

- [ ] **T2. The stray-bytes bar follows each save (BUG-006)**
  - Do: make the test file of S6 again, but with two stray lines: in PowerShell,
    `[IO.File]::WriteAllBytes("$env:TEMPmdedit-stray2.md", [byte[]](0x23,0x20,0x41,0x20,0xE2,0x80,0x94,0x20,0x6F,0x6B,0x20,0xE2,0x80,0x94,0x0A,0x58,0x20,0x96,0x20,0x79,0x0A,0x5A,0x20,0xB7,0x20,0x77,0x0A))`.
    Open it; do not close the bar. Edit the line `X – y` (retype the `–`), Ctrl+S.
  - Expected: on open, the bar says 2 characters (lines 2, 3); after the save it says 1 character
    (line 3). Saving again without that bar's stray byte (delete the `·` and retype it, Ctrl+S) hides
    the bar.
  - Notes / result:

- [ ] **T3. Help > About names the author (CR-005)**
  - Do: Help > About.
  - Expected: `MDEdit 0.1.0-rc.16 (2227cbb)`, then "A Markdown editor for Windows.", then
    "Author: Alexander Denissov", then the WebView2 line. Nothing else personal.
  - Notes / result:

- [ ] **T4. The starting view by file type (CR-004)**
  - Do: open made-up files `a.md`, `b.markdown`, `C.MD`, `d.txt` and `e` (no extension), each
    with a heading and a list. In `d.txt` press Ctrl+/ twice; then File > Reload and Save As `f.md`.
    Also open a `.md` file over 2 MiB, and File > New.
  - Expected: `a.md`, `b.markdown` and `C.MD` open formatted; `d.txt` and `e` open raw (plain
    text); Ctrl+/ switches as before; Reload and Save As keep the view you are in; the large file
    opens raw; a new document starts formatted.
  - Notes / result:

## U. Changes in 0.1.0-rc.7 (batch M13, added 2026-11-24)

Each step checks one item of `7-changes/`. They were built into rc.7; check them on the current build (rc.16). An item is closed only when you have
checked it here. Use made-up files in a test folder.

- [ ] **U1. Find starts where you clicked, and wraps (CR-007)**
  - Do: open a made-up document with the word `marker` in five paragraphs. Click in the third
    paragraph, before its `marker`. Ctrl+F, type `marker`, press Enter several times; then
    Shift+Enter and Shift+F3. With the find bar open, click near the top of the document and press
    Enter. Then Ctrl+H, replace `marker` with `markermarker` with the Replace button twice, and
    Ctrl+Z. Do the same in the raw view (Ctrl+/).
  - Expected: the first Enter selects the `marker` in the third paragraph (the count says "3 of 5");
    each Enter goes to the next; after the fifth it goes on from the top ("1 of 5"); Shift+Enter goes
    back, and from the first to the last. After the click near the top, Enter selects the first match
    after the click. Replace goes on after the inserted text (it never selects the `marker` inside
    `markermarker`), and Ctrl+Z undoes it.
  - Notes / result:

- [ ] **U2. The selection ends at each line's real end (CR-008)**
  - Do: make a test document: short and long lines, a line with three spaces at the end, a line with
    two tabs at the end, an empty line, a heading, a list, a quote, a code block, a table, a
    horizontal rule (`***`), and front matter at the top (`---`, `title: test`, `---`). In the
    raw view press Ctrl+A, and look where the highlight ends; scroll. Then in the formatted view
    Ctrl+A; open "▸ Metadata" and Ctrl+A again. Look in the view where you first saw the problem, in
    the light and the dark theme.
  - Expected: on every line the highlight ends where the text ends, the trailing spaces and tabs
    included, plus a narrow mark about one character wide; an empty line shows that narrow mark;
    nothing is filled to the right edge. The rule, a diagram and the closed Metadata block are
    highlighted whole; the opened Metadata block line by line. Copy and delete work as before.
  - Notes / result:

## V. Changes in 0.1.0-rc.8 (batch M14, added 2026-11-24)

Each step checks one item of `7-changes/`. They were built into rc.8; check them on the current build (rc.16). An item is closed only when you have
checked it here. Use made-up files in a test folder.

- [ ] **V1. Syntax colours by file type (CR-009)**
  - Do: make small made-up files `a.json`, `b.YAML`, `c.sql`, `d.js`, `e.xml`, `f.py`, `g.rs`,
    each with a comment (where the language has one), a string, a number and a keyword; a file `h`
    without extension whose first line is `#!/usr/bin/env python3`; and a `.md` file with a code
    block. Open each and press Ctrl+/ for the raw view where needed. In `f.py` misspell a word in a
    comment, in a string and in a name. Save `a.json` as `a2.py` (File > Save As). Look in the
    light and the dark theme.
  - Expected: each code file is coloured (keywords, strings, numbers, comments, property names, tags
    and attributes); the status bar names the language ("JSON", "Python" …) in the raw view only;
    `h` is coloured as Python; the `.md` file has the colours of AC1. Red underlines only under the words in
    the comment and the string, not under the name. After Save As the colours become Python's.
  - Notes / result:

- [ ] **V2. A very long line falls back to plain text (CR-009)**
  - Do: make a made-up one-line JSON file of about 600 KB (in PowerShell:
    `'[' + ((1..60000 | % { '{"k":' + $_ + '}' }) -join ',') + ']' | Set-Content "$env:TEMP\mdedit-long.json"`).
    Open it, Ctrl+/ if needed, and type a few characters. Then open a small `.json` file and paste
    that whole line into it.
  - Expected: the status bar says "Raw (plain text)"; typing keeps up, with no pause per key, also
    after the paste.
  - Notes / result:

- [ ] **V3. Find Previous from inside a match (BUG-007)**
  - Do: in a made-up document with `marker` in five paragraphs, Ctrl+F `marker`, close the bar
    (Esc), click in the middle of the third `marker`, then Shift+F3. Do the same in the raw view.
  - Expected: Shift+F3 selects the second `marker` (the count says "2 of 5"), not the third.
  - Notes / result:

## W. Changes in 0.1.0-rc.9 (batch M15, added 2026-11-25)

Each step checks one item of `7-changes/`. They were built into rc.9; check them on the current build (rc.16). An item is closed only when you have
checked it here. Use made-up files in a test folder.

- [ ] **W1. A `<details>` section folds like GitHub's (BUG-008)**
  - Do: make a made-up `.md` file with a paragraph, then the example of BUG-008 (`<details>`,
    `<summary>▸ Why this</summary>`, a blank line, a list item, a two-line paragraph, `</details>`),
    then a paragraph with the word `marker` inside the section and one after it. Open it in the
    formatted view. Click the summary twice. Select the summary block and press Enter. With the
    section folded, Ctrl+F `marker` and press Enter a few times. Fold it again, put the caret on the
    paragraph above it and press Down, then Up from the paragraph after it. Type a few words above the
    section, then search again. Fold and unfold, then look at the title bar (no unsaved mark) and
    press Ctrl+Z. Ctrl+/ for the raw view.
  - Expected: the section starts folded, showing only the summary; no `</details>` text or grey chip.
    A click or Enter opens and folds it. Find opens it to show the match, also after typing above it.
    Down and Up go over a folded section. Folding marks nothing unsaved, and Ctrl+Z does not fold. The
    raw view shows the file unchanged.
  - Notes / result:

- [ ] **W2. Export and print of a section (BUG-008)**
  - Do: with the file of W1, File > Export as HTML and open it in a browser; Print preview (do not
    print); Export as PDF (or print to PDF) and Export as DOCX.
  - Expected: HTML shows the section folded with its summary, and it opens in the browser. PDF and
    the print preview show it as the view does (see X2). DOCX shows the
    content.
  - Notes / result:

## X. Changes in 0.1.0-rc.10 and rc.11 (batch M16, added 2026-11-25)

Each step checks one item of `7-changes/`. They were built into rc.10 and rc.11; check them on the current build (rc.16). An item is closed only when you have
checked it here.

- [ ] **X1. The app icon from the third logo (CR-010)**
  - Do: look at the exe in Explorer (small, medium and large icons), the window's title bar, the
    taskbar and Alt+Tab. For the icon of `.md` files, register again from
    this exe: Settings > File types > Register (the icon of a file type comes from the registration,
    not from the exe alone).
  - Expected: the third logo in every place, with no white square around it; at the smallest sizes
    the `M` and the arrow are crisp (16, 20 and 24 px are drawn on the pixel grid). The second logo
    appears nowhere (if Explorer still shows it, that is its icon cache).
  - Notes / result:

- [ ] **X2. PDF and print show each `<details>` section as the view shows it (BUG-008, rc.11)**
  - Do: with the file of W1, section folded in the view: Export as PDF and open it; Print preview (do
    not print). Then click the summary to open the section and do both again. Then File > Export as
    HTML and open it in a browser.
  - Expected: folded on screen, the PDF and the preview show the summary only; open on screen, the
    summary and the section's list and paragraph. The HTML file starts folded either way (the file's
    own state, as on GitHub).
  - Notes / result:

## Y. Changes in 0.1.0-rc.12 (batch M17, added 2026-12-08)

A security hotfix: two Rust libraries updated to their patched versions (`url` 2.5.9, `cookie`
0.18.3). Nothing visible changed. It was built into rc.12; check it on the current build (rc.16). An item is closed only when you have
checked it here.

- [ ] **Y1. The hotfix build works as before (BUG-009)**
  - Do: Help > About. Then open a Markdown file with links and a remote image; click "Allow" on the
    remote-image bar; open a link with its context menu > Open; File > Export as HTML and open it in
    a browser.
  - Expected: About says `0.1.0-rc.16 (2227cbb)`. The remote image loads only after "Allow"; the
    link opens in your browser; the HTML export looks as before. No error message.
  - Notes / result:

## Z. Changes in 0.1.0-rc.13 (batch M18, added 2026-12-12)

A security hotfix: a Rust library and a UI library updated to their patched versions
(`serde_json` 1.0.157, `DOMPurify` 3.5.0, the library that cleans HTML in documents). Nothing
visible changed. It was built into rc.13; check it on the current build (rc.16). An item is closed only when you have checked it here.

- [ ] **Z1. The hotfix build works as before (BUG-011)**
  - Do: Help > About. Then open a made-up Markdown file with an HTML block (for example
    `<details><summary>More</summary>Text</details>` and `<b>bold</b>`), a Mermaid diagram and a
    table. Change a word and save (Ctrl+S); close and reopen it. Copy a paragraph and paste it back.
    File > Export as HTML and open it in a browser.
  - Expected: About says `0.1.0-rc.16 (2227cbb)`. The HTML block, the diagram and the table show as
    before; the save, the reopen and the paste work; the HTML export looks as before. No error
    message.
  - Notes / result:

## AA. Changes in 0.1.0-rc.14 (batch M19, added 2026-12-30)

Safer and more exact pasting, and the raw view's left edge with line numbers. An item is closed only when
you have checked it here. Use made-up files in a test folder. AA3 to AA5 use your clipboard.

- [ ] **AA1. The raw view's edge line and line numbers (CR-011, CR-013)**
  - Do: open a Markdown file with a long wrapped line in the raw view. Make the window wide, then narrow. View >
    Line Numbers off and on again. Repeat in the dark theme.
  - Expected: a light-grey line stands close to the text, with clearly less than a space between them, over the full height at
    every width. The numbers left of it have the same light grey; a wrapped line has one number. Without
    numbers the line stays. The choice is kept after a restart.
  - Notes / result:

- [ ] **AA2. The caret in the dark theme (BUG-018)**
  - Do: File > Settings, theme Dark; raw view; click in the text, also on an empty line. Then the same with
    theme Follow System while Windows is dark, if you use that.
  - Expected: a light blinking caret, easy to see. In the light theme it is dark, as before.
  - Notes / result:

- [ ] **AA3. A real paste from Word and Excel (BUG-012)**
  - Do: in Word, copy a heading, a paragraph with bold text and a link, a bulleted list with a second level, and a small table;
    paste into the formatted view. In Excel, copy a range of about 5 by 4 cells with one empty cell; paste. Save (Ctrl+S),
    close, reopen. Then undo a paste with Ctrl+Z.
  - Expected: heading, bold, link, list levels and tables arrive as such, and nothing is lost; the save works without
    a message; the reopened file shows the same; one Ctrl+Z removes one paste.
  - Notes / result:

- [ ] **AA4. Copy and paste inside MDEdit (BUG-013)**
  - Do: type the text `data-src="x" data-href="y"` into a paragraph, and add an image and a link. Copy all of it
    and paste it at the end, in the same window and in a second one.
  - Expected: the text, the image and the link are the same as the originals.
  - Notes / result:

- [ ] **AA5. A real copy and a real drag from a browser (BUG-012)**
  - Do: copy part of a web page with a list and a table, and paste it. Then drag selected text from the browser
    into the document. Save.
  - Expected: both arrive with their formatting; the window does not leave the document; the save works. A
    drag that cannot be inserted shows "This content could not be inserted."
  - Notes / result:

- [ ] **AA6. Links still open (BUG-010)**
  - Do: open a web link of a document with its context menu > Open.
  - Expected: it opens in your browser; MDEdit's window keeps the document.
  - Notes / result:

## AB. Changes in 0.1.0-rc.15 (batch M20, added 2026-12-31)

A security update of the library that cleans HTML for exports. An item is closed only when you have checked it here. Use made-up
files in a test folder.

- [ ] **AB1. The build and an export (BUG-019)**
  - Do: Help > About. Open a document with a heading, a table, a link, a picture and an HTML block; File > Export to HTML and to Word; open both files.
  - Expected: About says `0.1.0-rc.16 (2227cbb)`. Both files show what the formatted view shows.
  - Notes / result:

- [ ] **AB2. A picture named by its full path in raw HTML (BUG-020)**
  - Do: put a picture into the document's folder and write, on a line of its own in the raw view,
    `<img src="C:/…/picture.png">` with its real full path. Export to HTML. Then name a picture outside the folder and export again.
  - Expected: the first export shows the picture. The second leaves it out and says so.
  - Notes / result:

## AC. Changes in 0.1.0-rc.16 (batch M22, added 2026-12-31)

The raw view's syntax colours are those of VS Code's Light+ and Dark+ themes. An item is closed only when you have checked it here. Use made-up
files in a test folder.

- [ ] **AC1. VS Code's colours in the raw view (CR-016)**
  - Do: Help > About. Open a `.md` file with a heading, bold, italic, a list, a link and a code block, and a `.js`, `.py` or `.sql` file, in the raw view.
    Look at each in the light and in the dark theme. Press Ctrl+F and find a word that is in a coloured string.
  - Expected: About says `0.1.0-rc.16 (2227cbb)`. The colours are easy to tell apart, and look like VS Code's Light+ and Dark+. The current match is
    easy to read. Code blocks in the formatted view look as before.
  - Notes / result:

- [ ] **AC2. YAML values (CR-016)**
  - Do: open a `.yaml` and a `.yml` file with lines like `name: fresh beans`, `beds: 12`, `open: true` and `note: "text"`.
  - Expected: keys, unquoted text, numbers, quoted text and comments are coloured. In the light theme, unquoted text and `true` have the same
    blue, as in VS Code.
  - Notes / result:

## P. Cleanup

Nothing here deletes your own documents: only the test folders and the test copy's own files.

- [ ] **107. Unregister**
  - Do: if any copy is still registered (step 94, or a repeat of section A): start
    `C:\Apps\MDEdit\mdedit.exe`, *File > Settings… > Unregister*; repeat the three `reg query`
    commands of step 18.
  - Expected: all three say "unable to find". If you made MDEdit the default for `.md`, choose another
    default app for `.md` in Windows Settings (*Apps > Default apps*), so that a double-click no longer
    asks.
  - Notes / result:

- [ ] **108. Check for recovery copies, then close MDEdit**
  - Do: start MDEdit once more. If the recovery dialog appears: choose **Discard only for test
    documents** (files in `MDEdit-test`, or untitled ones you made here); for any other document choose
    **Later**: the recovery folder is shared with any real MDEdit on this PC (review F8). Close every MDEdit window.
  - Expected: no `mdedit.exe` is left in Task Manager.
  - Notes / result:

- [ ] **109. Delete the test copies**
  - Do: delete `C:\Apps\MDEdit\` (it holds the exe and its portable `mdedit-settings.json`, which also
    holds the recent list, Page Setup and window place), `C:\Tools\MDEdit-second\`, and the share copy
    of step 94; delete `C:\Tools\` and `C:\Apps\` if they are empty. Delete
    `%USERPROFILE%\Documents\MDEdit-test\` (only test files and the pictures and exports made in it).
  - Expected: gone. A copy started without its own `mdedit-settings.json` keeps its settings in
    `%APPDATA%\MDEdit\settings.json`; delete that only if no other MDEdit on this PC uses it.
  - Notes / result:

- [ ] **110. MDEdit's local data**
  - Do: on the spare PC or VM, or if no other MDEdit is used on this PC: delete `%LOCALAPPDATA%\MDEdit\`
    (the `recovery\` folder, which should be empty after step 108, and WebView2's cache `WebView2\`). On
    your daily PC, if you use MDEdit there for real documents, leave this folder alone.
  - Expected: gone (or left on purpose).
  - Notes / result:

- [ ] **111. Windows settings back**
  - Do: put back what you changed: the light / dark mode (*Personalization > Colors*), the contrast
    theme (None), the display scale, Developer Mode (off), the keyboard layouts and languages added in
    section D (remove them under *Time & language*), the second monitor's arrangement, the "Show
    recently opened items" switch (step 1) if it was off before.
  - Expected: as before the tests.
  - Notes / result:

- [ ] **112. GitHub test repository**
  - Do: delete the private repository of step 80 if you no longer need it.
  - Expected: gone.
  - Notes / result:

- [ ] **113. Report back**
  - Do: save this file with your ticks and notes and hand it back (or list the step numbers that did
    not match).
  - Expected: —
  - Notes / result:
