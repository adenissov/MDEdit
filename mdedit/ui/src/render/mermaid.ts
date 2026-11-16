// Diagrams (ARCHITECTURE §6.1, §6.4; MD-2): Mermaid, loaded the first time a document shows one, with
// `securityLevel: "strict"` (HTML in labels is encoded, clicks are off) and the classic look. Pictures
// are cached by source and theme.
//
// Mermaid's configuration is global: one render at a time, each with its own theme set just before it
// (review CF2: a view render and an export render in another theme could mix, and cache the
// picture under the wrong theme).

type Mermaid = typeof import("mermaid").default;
let mermaid: Promise<Mermaid> | null = null;
const cache = new Map<string, string>();
let seq = 0;
/** The renders, one after another. */
let queue: Promise<unknown> = Promise.resolve();

/** The configuration of a render in `theme`. */
export function mermaidConfig(dark: boolean) {
  return {
    startOnLoad: false,
    securityLevel: "strict" as const,
    theme: dark ? ("dark" as const) : ("default" as const),
    look: "classic" as const,
    layout: "dagre",
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    // Keys a diagram's own %%{init}%% directive may not change (milestone 7 review F6: it could turn
    // HTML labels on, and they let an <img> into the page). Mermaid's defaults first.
    secure: ["secure", "securityLevel", "startOnLoad", "maxTextSize", "suppressErrorRendering", "maxEdges", "htmlLabels", "flowchart", "themeCSS", "dompurifyConfig"],
  };
}

/** Runs `f` after every render before it has finished. */
function serial<T>(f: () => Promise<T>): Promise<T> {
  const run = queue.then(f, f);
  queue = run.catch(() => undefined);
  return run;
}

/** The diagram as SVG markup, or the parse error. */
export async function renderDiagram(src: string, dark: boolean): Promise<{ svg: string } | { error: string }> {
  const key = `${dark ? "d" : "l"}:${src}`;
  const hit = cache.get(key);
  if (hit) return { svg: hit };
  return serial(async () => {
    const again = cache.get(key);
    if (again) return { svg: again };
    const m = await (mermaid ??= import("mermaid").then((x) => x.default));
    m.initialize(mermaidConfig(dark));
    const id = `mdedit-diagram-${++seq}`;
    try {
      await m.parse(src);
      const { svg: raw } = await m.render(id, src);
      const svg = cleanSvg(raw);
      if (cache.size > 200) cache.clear();
      cache.set(key, svg);
      return { svg };
    } catch (e) {
      // Mermaid leaves its error element in the page.
      document.getElementById(`d${id}`)?.remove();
      return { error: e instanceof Error ? e.message : String(e) };
    }
  });
}

/** Insert > Diagram (CMD-20): a short flowchart to start from. */
export const DIAGRAM_TEMPLATE = "flowchart TD\n    A[Start] --> B{Is it working?}\n    B -->|Yes| C[Done]\n    B -->|No| D[Fix it]\n    D --> B";

/**
 * The diagram's SVG without anything that could load or run (review F6, defence in depth behind
 * Mermaid's own strict mode and the CSP): no foreignObject (HTML labels), images, scripts, links or
 * event handlers.
 */
export function cleanSvg(svg: string): string {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if (root.nodeName.toLowerCase() !== "svg") return "";
  for (const el of [...root.querySelectorAll("foreignObject, foreignobject, img, image, script, iframe, object, embed")]) el.remove();
  for (const el of [root, ...root.querySelectorAll("*")]) {
    for (const a of [...el.attributes]) {
      const v = a.value.trim().toLowerCase();
      // Links keep their text but point nowhere; only references inside the picture (`#id`) stay.
      if (/^on/i.test(a.name) || ((a.name === "href" || a.name === "xlink:href") && !v.startsWith("#")) || /url\(\s*["']?\s*(https?:|\/\/|file:|javascript:|data:)/.test(v)) el.removeAttribute(a.name);
    }
  }
  return new XMLSerializer().serializeToString(root);
}
