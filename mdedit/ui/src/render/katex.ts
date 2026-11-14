// Math (ARCHITECTURE §6.1, §6.4; MD-1, MD-6): KaTeX, loaded the first time a document shows a
// formula. `trust: false` (no \href, \url, \htmlClass …), `throwOnError: false` (an error is shown in
// place and never blocks saving), HTML and MathML output.

type Katex = typeof import("katex").default;
let katex: Promise<Katex> | null = null;

function load(): Promise<Katex> {
  return (katex ??= import("./katex-impl.ts").then((m) => m.default));
}

/** Renders `tex` into `el`; the error message, if KaTeX reports one. */
export async function renderTex(el: HTMLElement, tex: string, display: boolean): Promise<string | null> {
  const k = await load();
  try {
    el.innerHTML = k.renderToString(tex, { displayMode: display, throwOnError: true, trust: false, output: "htmlAndMathml", strict: "ignore", maxExpand: 1000, maxSize: 50 });
    return null;
  } catch (e) {
    // The message, and the formula drawn as well as KaTeX can (errors in red).
    el.innerHTML = k.renderToString(tex, { displayMode: display, throwOnError: false, trust: false, output: "htmlAndMathml", strict: "ignore", maxExpand: 1000, maxSize: 50 });
    return e instanceof Error ? e.message : String(e);
  }
}

/** The formula as KaTeX's HTML and MathML (exports, §10.1); errors are drawn in red, as in the view. */
export async function texToString(tex: string, display: boolean): Promise<string> {
  const k = await load();
  return k.renderToString(tex, { displayMode: display, throwOnError: false, trust: false, output: "htmlAndMathml", strict: "ignore", maxExpand: 1000, maxSize: 50 });
}
