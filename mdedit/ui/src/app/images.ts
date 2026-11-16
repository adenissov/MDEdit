// Image sources as the window shows them (ARCHITECTURE §9.1, §9.2): every image goes through the
// image protocol, local ones by their source as written (Rust resolves it against the document's
// folder and serves only image bytes), remote ones through Rust, which refuses them until "Load
// remote images" (IMG-6). The page itself never loads a file or a remote URL.

import type { Node as PMNode } from "prosemirror-model";
import { schema } from "../pm/schema.ts";

const ORIGIN = "http://mdimg.localhost";
/** Bumped when remote images are allowed: their URLs change, so the webview asks again. */
let epoch = 0;

export function allowRemoteEpoch(): void {
  epoch++;
}

/** Bumped when the document moves to another folder (Save As, review CF3): local URLs change, so
 *  the webview asks again and Rust resolves the sources against the new folder. */
let folderEpoch = 0;

export function folderChangedEpoch(): void {
  folderEpoch++;
}

/** The protocol URL that shows an image source; null for none (a `data:` URL, another scheme, nothing). */
export function imageUrl(src: string): string | null {
  const s = src.trim();
  if (!s || s.startsWith("mdedit-pending:")) return null;
  if (/^https?:\/\//i.test(s)) return `${ORIGIN}/remote?u=${encodeURIComponent(s)}${epoch ? `&e=${epoch}` : ""}`;
  // Drive paths (`C:\x.png`, `C:/x.png`) and `file:` URLs are local; any other scheme is not served.
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^file:/i.test(s) && !/^[a-z]:[\\/]/i.test(s)) return null;
  return `${ORIGIN}/local?src=${encodeURIComponent(s)}${folderEpoch ? `&f=${folderEpoch}` : ""}`;
}

/** Whether an image source (as written, or as its protocol URL) names a network location: a UNC
 *  path (`\\host\share`, `//host/share`, WebDAV `\\host@SSL\…`) or `file://host/…`. Rust never
 *  opens those unless the document is on that share (SP-2); the placeholder says why. */
export function isNetworkImage(src: string): boolean {
  let s = src.trim();
  const local = `${ORIGIN}/local?`;
  if (s.startsWith(local)) s = new URLSearchParams(s.slice(local.length)).get("src") ?? "";
  try {
    s = decodeURIComponent(s);
  } catch {
    /* kept as written */
  }
  s = s.trim().replace(/\//g, "\\");
  const file = /^file:(.*)$/i.exec(s);
  if (file) {
    const host = /^\\\\([^\\]*)/.exec(file[1]);
    return !!host && host[1] !== "" && host[1].toLowerCase() !== "localhost";
  }
  return s.startsWith("\\\\") && !s.startsWith("\\\\?") && !s.startsWith("\\\\.");
}

const REMOTE = /^https?:\/\//i;
const REMOTE_IN_HTML = /<(?:img|source)\b[^>]*\s(?:src|srcset)\s*=\s*["']?\s*https?:/i;

/** Whether the document references remote images (Markdown images or `<img>` in its HTML). */
export function hasRemoteImages(doc: PMNode): boolean {
  let found = false;
  doc.descendants((n) => {
    if (found) return false;
    if (n.type === schema.nodes.image && REMOTE.test(n.attrs.src.trim())) found = true;
    else if ((n.type === schema.nodes.html_block || n.type === schema.nodes.html_inline) && REMOTE_IN_HTML.test(n.attrs.src)) found = true;
    return !found;
  });
  return found;
}
