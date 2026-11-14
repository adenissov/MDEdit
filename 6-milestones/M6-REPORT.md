# Milestone 6 report — shell

Date: 2026-11-14. Base: commit 92315c8. Brief: `6-milestones/BRIEF.md`. ARCHITECTURE §16 row 6:
menu bar, toolbar, status bar, command registry, native context menu bridge, find bar, settings,
themes, zoom, strings file. **Ends with:** every command of UI-1 reachable by keyboard; theme switch;
zoom range.

*Work in progress; this report is kept current as the milestone goes.*

## Status

- Built: command registry, menu bar (WAI-ARIA, Alt / F10 / Alt+letter), pop-up menus with sub-menus,
  toolbar, status bar, find bar, Settings / Link / Keyboard Shortcuts / About dialogs, native context
  menu bridge (spelling items kept, Undo / Redo / Select All removed, the page's items added),
  `settings_set` with theme and zoom applied to every window, clipboard read for Edit > Paste,
  `open_external`, WebView2 settings (status bubble, error page, autofill, DevTools in release).
- Next: end-to-end suite `e2e/run6.mjs` (keyboard walk of every command, theme, zoom, context menu,
  find), evidence, gates, report.
