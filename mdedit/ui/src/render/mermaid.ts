// Diagrams (ARCHITECTURE §6.1, §6.4; MD-2): Mermaid, loaded the first time a document shows one, with
// `securityLevel: "strict"` (HTML in labels is encoded, clicks are off) and the classic look. Pictures
// are cached by source and theme.

type Mermaid = typeof import("mermaid").default;
let mermaid: Promise<Mermaid> | null = null;
let theme = "";
const cache = new Map<string, string>();
let seq = 0;

async function load(dark: boolean): Promise<Mermaid> {
  const m = await (mermaid ??= import("mermaid").then((x) => x.default));
  const want = dark ? "dark" : "default";
  if (theme !== want) {
    m.initialize({ startOnLoad: false, securityLevel: "strict", theme: want, look: "classic", layout: "dagre", flowchart: { htmlLabels: false } });
    theme = want;
  }
  return m;
}

/** The diagram as SVG markup, or the parse error. */
export async function renderDiagram(src: string, dark: boolean): Promise<{ svg: string } | { error: string }> {
  const key = `${dark ? "d" : "l"}:${src}`;
  const hit = cache.get(key);
  if (hit) return { svg: hit };
  const m = await load(dark);
  try {
    await m.parse(src);
    const { svg } = await m.render(`mdedit-diagram-${++seq}`, src);
    if (cache.size > 200) cache.clear();
    cache.set(key, svg);
    return { svg };
  } catch (e) {
    // Mermaid leaves its error element in the page.
    document.getElementById(`dmdedit-diagram-${seq}`)?.remove();
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** Insert > Diagram (CMD-20): a short flowchart to start from. */
export const DIAGRAM_TEMPLATE = "flowchart TD\n    A[Start] --> B{Is it working?}\n    B -->|Yes| C[Done]\n    B -->|No| D[Fix it]\n    D --> B";
