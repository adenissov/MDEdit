// The toolbar's icons (ARCHITECTURE §11.2, UI-2), also shown next to the same commands in the menus
// (CR-003). Drawn for MDEdit on a 16-pixel grid in `currentColor`, so they follow the theme and high
// contrast like the text.

/** Icons drawn on a 16-pixel grid with `currentColor` (high contrast keeps them visible). */
export const ICONS: Record<string, string> = {
  // A diskette (CR-003): the body with a cut corner, the shutter with its window at the top, the label below.
  "file.save": '<path fill-rule="evenodd" d="M2 2h9.4L14 4.6V14H2zm1.5 1.5v9h9V5.2l-1-1V7h-7V3.5zm3 0v2h4v-2zm-1.5 6h6v3h-6z"/>',
  "format.bold": '<path d="M4 2h4.5a3 3 0 0 1 2.1 5.15A3.25 3.25 0 0 1 9 14H4zm2 2v3h2.5a1.5 1.5 0 0 0 0-3zm0 5v3h3a1.5 1.5 0 0 0 0-3z"/>',
  "format.italic": '<path d="M6 2h6v2H9.9l-2 8H10v2H4v-2h2.1l2-8H6z"/>',
  "format.strike": '<path d="M2 7.25h12v1.5H2z"/><path d="M8 2c2 0 3.4.9 3.9 2.4l-1.8.6C9.8 4.3 9.1 3.8 8 3.8c-1.3 0-2.1.6-2.1 1.4 0 .4.2.8.6 1H4.3A2.8 2.8 0 0 1 4 5.2C4 3.3 5.7 2 8 2zm3.8 8c.1.3.2.6.2 1 0 1.9-1.7 3-4 3-2.1 0-3.6-.9-4.1-2.6l1.8-.6c.3 1 1.1 1.4 2.3 1.4 1.3 0 2.1-.5 2.1-1.2 0-.4-.2-.7-.5-1z"/>',
  "format.underline": '<path d="M4 2h2v5a2 2 0 0 0 4 0V2h2v5a4 4 0 0 1-8 0zM3 13h10v1.5H3z"/>',
  "format.quote": '<path d="M2 3h1.5v10H2zM5 4h9v1.5H5zm0 3.25h9v1.5H5zm0 3.25h6V12H5z"/>',
  "format.code": '<path d="M5.3 4.3 1.6 8l3.7 3.7 1-1.1L3.8 8l2.5-2.6zm5.4 0-1 1.1L12.2 8l-2.5 2.6 1 1.1L14.4 8z"/>',
  "insert.link": '<path d="M7.8 5.2 9.2 3.8a3 3 0 0 1 4.2 4.2l-2 2a3 3 0 0 1-4.2 0l1-1a1.5 1.5 0 0 0 2.1 0l2-2a1.5 1.5 0 0 0-2.1-2.1L8.8 6.2zM8.2 10.8l-1.4 1.4a3 3 0 0 1-4.2-4.2l2-2a3 3 0 0 1 4.2 0l-1 1a1.5 1.5 0 0 0-2.1 0l-2 2a1.5 1.5 0 0 0 2.1 2.1l1.4-1.3z"/>',
  "format.bulletList": '<circle cx="2.5" cy="4" r="1.25"/><circle cx="2.5" cy="8" r="1.25"/><circle cx="2.5" cy="12" r="1.25"/><path d="M5.5 3.25H14v1.5H5.5zm0 4H14v1.5H5.5zm0 4H14v1.5H5.5z"/>',
  "format.orderedList": '<path d="M2 2.5h1.5V6H2.5V3.5H2zM1.8 8.2c.3-.5.8-.7 1.3-.7.8 0 1.3.5 1.3 1.1 0 .5-.3.8-.7 1.1l-.6.4h1.3V11H1.7v-.8l1.3-1c.3-.2.4-.4.4-.6s-.1-.3-.3-.3-.4.1-.5.4zM5.5 3.25H14v1.5H5.5zm0 4H14v1.5H5.5zm0 4H14v1.5H5.5z"/>',
  "format.taskList": '<path d="M1.5 2.5h3.5V6H1.5zm1 1v1.5H4V3.5zM1.5 9.5h3.5V13H1.5zm1 1V12H4v-1.5zM6.5 3.5H14V5H6.5zm0 7H14V12H6.5z"/>',
  "insert.table": '<path d="M1.5 2h13v12h-13zm1.5 1.5v2.5h4.25V3.5zm5.75 0v2.5H13V3.5zM3 7.5v2.5h4.25V7.5zm5.75 0v2.5H13V7.5zM3 11.5v1h4.25v-1zm5.75 0v1H13v-1z"/>',
  "insert.image": '<path d="M1.5 2.5h13v11h-13zM3 4v6.4l2.8-2.8 2.5 2.5 1.7-1.7 3 3V4zm7.5 1a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5z"/>',
};


/** An icon as markup: 16 × 16, hidden from assistive technology (the button or item has the name). */
export function iconSvg(id: string): string | null {
  const icon = ICONS[id];
  return icon ? `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor">${icon}</svg>` : null;
}
