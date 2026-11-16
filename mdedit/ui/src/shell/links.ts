// What a Ctrl+click on a link does (ARCHITECTURE §9.3), decided from its target alone.

/** `external`: web and mail links, opened in the browser; `file`: a Markdown or text file, opened by
 *  Rust (`link_open_file`) in a window of its own, also an absolute drive path (`C:\x.md`, `C:/x.md`,
 *  which is not a scheme `C:`; SP-4); `anchor`: a heading of this document; `null`: nothing. */
export function linkKind(href: string): "external" | "file" | "anchor" | null {
  if (/^(https?:|mailto:)/i.test(href)) return "external";
  if (/^#/.test(href)) return "anchor";
  if (!/^[a-z][a-z0-9+.-]*:/i.test(href) || /^file:/i.test(href) || /^[a-z]:[\\/]/i.test(href)) return "file";
  return null;
}
