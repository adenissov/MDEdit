// HTML in documents (ARCHITECTURE §9.3; MD-4, NF-3): sanitized with DOMPurify against GitHub's
// allow-list (`sanitize.json`, the list html-pipeline's SanitizationFilter publishes, plus `picture`
// and `source`) before it is shown. No scripts, styles, event handlers, forms, frames, `class`, `id`
// or `style`; links only to http, https, mailto and relative targets; every image source goes
// through the image protocol (§9.1), so remote images stay blocked (IMG-6).

import DOMPurify from "dompurify";
import allow from "./sanitize.json";

let rewrite: (src: string) => string | null = () => null;

/** How image sources become protocol URLs (set by the window). */
export function setImageRewrite(f: (src: string) => string | null): void {
  rewrite = f;
}

const purify = DOMPurify(window);
purify.addHook("uponSanitizeAttribute", (node, data) => {
  const el = node as Element;
  const tag = el.nodeName.toLowerCase();
  if (data.attrName === "src" && (tag === "img" || tag === "source")) {
    const url = rewrite(data.attrValue);
    if (url) data.attrValue = url;
    else data.keepAttr = false;
    data.forceKeepAttr = !!url;
  }
  if (data.attrName === "srcset" && (tag === "img" || tag === "source")) {
    const parts = data.attrValue.split(",").map((p) => {
      const [u, ...d] = p.trim().split(/\s+/);
      const url = u ? rewrite(u) : null;
      return url ? [url, ...d].join(" ") : null;
    });
    if (parts.some((p) => p === null)) data.keepAttr = false;
    else {
      data.attrValue = parts.join(", ");
      data.forceKeepAttr = true;
    }
  }
  if (data.attrName === "href" && !/^(https?:|mailto:|#|[^:]*$)/i.test(data.attrValue.trim())) data.keepAttr = false;
});

/** Sanitized HTML: the only HTML ever assigned to `innerHTML` from a document. */
export function sanitize(html: string): string {
  return purify.sanitize(html, {
    ALLOWED_TAGS: allow.tags,
    ALLOWED_ATTR: allow.attributes,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: true,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["style", "script", "iframe", "object", "embed", "form", "input", "textarea", "select", "button", "link", "meta", "base", "svg", "math"],
    FORBID_ATTR: ["style", "class", "id"],
  }) as string;
}
