// The menu bar's menus (UI-1, ARCHITECTURE §11.1): File, Edit, Format, Insert, View, Help, exactly
// the items of UI-1, as command ids of the registry. Sub-menus are named; three are filled when they
// open (Open Recent, Save with Encoding, Reopen with Encoding).

export type MenuEntry = string | "-" | { submenu: string; label: string; items: MenuEntry[] } | { dynamic: "recent" | "saveEncoding" | "reopenEncoding"; label: string };

export type Menu = { id: string; label: string; items: MenuEntry[] };

export const MENUS: Menu[] = [
  {
    id: "file",
    label: "menu.file",
    items: [
      "file.new",
      "file.open",
      { dynamic: "recent", label: "menu.file.recent" },
      "-",
      "file.save",
      "file.saveAs",
      { dynamic: "saveEncoding", label: "menu.file.saveWithEncoding" },
      { dynamic: "reopenEncoding", label: "menu.file.reopenWithEncoding" },
      "-",
      { submenu: "export", label: "menu.file.export", items: ["file.exportHtml", "file.exportPdf", "file.exportDocx"] },
      "file.pageSetup",
      "file.print",
      "-",
      "file.settings",
      "-",
      "file.close",
      "file.exit",
    ],
  },
  {
    id: "edit",
    label: "menu.edit",
    items: [
      "edit.undo",
      "edit.redo",
      "-",
      "edit.cut",
      "edit.copy",
      "edit.paste",
      "edit.pastePlain",
      "-",
      "edit.selectAll",
      "-",
      "edit.find",
      "edit.replace",
      "-",
      { submenu: "eol", label: "menu.edit.eol", items: ["edit.eolCrlf", "edit.eolLf"] },
    ],
  },
  {
    id: "format",
    label: "menu.format",
    items: [
      "format.paragraph",
      "format.h1",
      "format.h2",
      "format.h3",
      "format.h4",
      "format.h5",
      "format.h6",
      "format.codeBlock",
      "-",
      "format.bold",
      "format.italic",
      "format.strike",
      "format.underline",
      "format.sub",
      "format.sup",
      "format.code",
      "-",
      "format.quote",
      "format.bulletList",
      "format.orderedList",
      "format.taskList",
      "format.indent",
      "format.outdent",
      "-",
      {
        submenu: "table",
        label: "menu.format.table",
        items: ["table.rowAbove", "table.rowBelow", "table.colLeft", "table.colRight", "-", "table.deleteRow", "table.deleteCol", "-", "table.alignLeft", "table.alignCenter", "table.alignRight", "table.alignNone", "-", "table.delete"],
      },
      "-",
      "format.clear",
    ],
  },
  {
    id: "insert",
    label: "menu.insert",
    items: [
      "insert.link",
      "insert.image",
      "insert.table",
      "insert.codeBlock",
      { submenu: "math", label: "menu.insert.math", items: ["insert.mathInline", "insert.mathBlock"] },
      "insert.diagram",
      "insert.alert",
      "insert.footnote",
      "insert.hr",
      "insert.frontMatter",
    ],
  },
  {
    id: "view",
    label: "menu.view",
    items: [
      "view.formatted",
      "view.raw",
      "-",
      "view.zoomIn",
      "view.zoomOut",
      "view.zoomReset",
      "-",
      { submenu: "theme", label: "menu.view.theme", items: ["theme.system", "theme.light", "theme.dark"] },
      "-",
      "view.lineNumbers",
      "view.wordWrap",
      "-",
      "view.toolbar",
      "view.statusBar",
    ],
  },
  { id: "help", label: "menu.help", items: ["help.shortcuts", "help.about"] },
];

/** Every command id the menus name (also inside sub-menus). */
export function menuCommands(items: MenuEntry[] = MENUS.flatMap((m) => m.items)): string[] {
  return items.flatMap((e) => (typeof e === "string" ? (e === "-" ? [] : [e]) : "submenu" in e ? menuCommands(e.items) : []));
}
