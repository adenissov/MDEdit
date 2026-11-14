// HTML in documents (ARCHITECTURE §9.3; MD-4, NF-3): sanitized with DOMPurify against GitHub's
// allow-list (`sanitize.json`, the list html-pipeline's SanitizationFilter publishes, plus `picture`,
// `source` and `u`) before it is shown. No scripts, styles, event handlers, forms, frames, `class`,
// `id` or `style`; links only to http, https, mailto, `#` and relative targets; every image source
// goes through the image protocol (§9.1), so remote images stay blocked (IMG-6).
//
// Only the explicit lists apply (milestone 7 review F3: DOMPurify's `USE_PROFILES` would replace
// them with its own HTML profile). `sanitize-vectors.json` holds the attack vectors and the markup
// that must survive; the unit test runs this sanitizer over it, and milestone 8's `ammonia` export
// runs the same file, so the view and the export sanitize alike.

import DOMPurify from "dompurify";
import allow from "./sanitize.json";

type Rewrite = (src: string) => string | null;

let rewrite: Rewrite = () => null;

/** How image sources become protocol URLs (set by the window). */
export function setImageRewrite(f: Rewrite): void {
  rewrite = f;
}

/** A sanitizer on a window (the page's, or a test DOM's); image sources go through `imageUrl`. */
export function makeSanitizer(win: Window & typeof globalThis, imageUrl: () => Rewrite): (html: string) => string {
  const purify = DOMPurify(win);
  // (No `forceKeepAttr`: DOMPurify then skips writing the rewritten value back, and the original
  // source would stay.)
  purify.addHook("uponSanitizeAttribute", (node, data) => {
    const el = node as Element;
    const tag = el.nodeName.toLowerCase();
    if (data.attrName === "src" && (tag === "img" || tag === "source")) {
      const url = imageUrl()(data.attrValue);
      if (url) data.attrValue = url;
      else data.keepAttr = false;
    }
    if (data.attrName === "srcset" && (tag === "img" || tag === "source")) {
      const parts = data.attrValue.split(",").map((p) => {
        const [u, ...d] = p.trim().split(/\s+/);
        const url = u ? imageUrl()(u) : null;
        return url ? [url, ...d].join(" ") : null;
      });
      if (parts.some((p) => p === null)) data.keepAttr = false;
      else data.attrValue = parts.join(", ");
    }
    if (data.attrName === "href" && !/^(https?:|mailto:|#|[^:]*$)/i.test(data.attrValue.trim())) data.keepAttr = false;
  });
  return (html) =>
    purify.sanitize(html, {
      ALLOWED_TAGS: allow.tags,
      ALLOWED_ATTR: allow.attributes,
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
      ALLOW_UNKNOWN_PROTOCOLS: false,
      FORBID_TAGS: ["style", "script", "iframe", "object", "embed", "form", "input", "textarea", "select", "button", "link", "meta", "base", "svg", "math"],
      FORBID_ATTR: ["style", "class", "id"],
    }) as string;
}

let page: ((html: string) => string) | null = null;

/** Sanitized HTML: the only HTML ever assigned to `innerHTML` from a document. */
export function sanitize(html: string): string {
  page ??= makeSanitizer(window, () => rewrite);
  return page(html);
}
