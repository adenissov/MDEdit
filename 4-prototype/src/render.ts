// P7: KaTeX and Mermaid under the strict CSP (lazy chunk).
import katex from "katex";
import "katex/dist/katex.min.css";
import mermaid from "mermaid";

const FORMULAS = [
  "e^{i\\pi}+1=0", "\\int_0^\\infty e^{-x^2}\\,dx=\\frac{\\sqrt\\pi}{2}", "\\sum_{k=1}^n k=\\frac{n(n+1)}{2}",
  "\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}", "\\mathbb{R}^n\\to\\mathcal{C}", "\\sqrt[3]{x^2+y^2}", "\\overbrace{a+b}^{n}",
  "\\color{red}x", "\\href{javascript:alert(1)}{x}", "\\unknowncommand{x}",
];

export async function katexTest(host: HTMLElement) {
  const t0 = performance.now();
  const out: { tex: string; ok: boolean; err?: string }[] = [];
  for (const tex of FORMULAS) {
    try {
      const html = katex.renderToString(tex, { throwOnError: false, trust: false, output: "htmlAndMathml", displayMode: true });
      const d = document.createElement("div"); d.innerHTML = html; host.appendChild(d);
      out.push({ tex, ok: !html.includes("katex-error") });
    } catch (e) { out.push({ tex, ok: false, err: String(e) }); }
  }
  const t1 = performance.now();
  await document.fonts.ready;
  const fontOk = document.fonts.check("16px KaTeX_Main");
  return { ms: t1 - t0, fontOk, results: out };
}

export const DIAGRAMS: Record<string, string> = {
  flowchart: "flowchart TD\n  A[Start] --> B{Is it?}\n  B -->|Yes| C[OK]\n  B -->|No| D[\"<b>bold</b> <img src=x onerror=alert(1)>\"]\n  click A call alert()",
  sequence: "sequenceDiagram\n  Alice->>John: Hello John\n  John-->>Alice: Great!\n  loop Every minute\n    John->>John: tick\n  end",
  class: "classDiagram\n  Animal <|-- Duck\n  Animal : +int age\n  Duck : +swim()",
  state: "stateDiagram-v2\n  [*] --> Still\n  Still --> Moving\n  Moving --> Crash\n  Crash --> [*]",
  er: "erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ LINE-ITEM : contains",
  gantt: "gantt\n  title A Gantt\n  dateFormat YYYY-MM-DD\n  section S\n  Task a :a1, 2026-01-01, 30d\n  Task b :after a1, 20d",
  pie: "pie title Pets\n  \"Dogs\" : 386\n  \"Cats\" : 85",
  journey: "journey\n  title My day\n  section Work\n    Code: 5: Me\n    Meet: 2: Me, Cat",
  gitGraph: "gitGraph\n  commit\n  branch dev\n  commit\n  checkout main\n  merge dev",
  mindmap: "mindmap\n  root((MD))\n    Editor\n      PM\n      CM\n    Export",
  timeline: "timeline\n  title History\n  2024 : A\n  2025 : B : C",
  quadrant: "quadrantChart\n  x-axis Low --> High\n  y-axis Low --> High\n  A: [0.3, 0.6]\n  B: [0.7, 0.2]",
  xychart: "xychart-beta\n  x-axis [a, b, c]\n  bar [1, 3, 2]\n  line [1, 3, 2]",
  sankey: "sankey-beta\nA,B,10\nA,C,5\nB,D,7",
  block: "block-beta\n  columns 3\n  a b c",
  packet: "packet-beta\n  0-15: \"Source Port\"\n  16-31: \"Destination Port\"",
  architecture: "architecture-beta\n  group api(cloud)[API]\n  service db(database)[Database] in api\n  service server(server)[Server] in api\n  db:L -- R:server",
  kanban: "kanban\n  todo[Todo]\n    a[Write tests]\n  done[Done]\n    b[Design]",
  radar: "radar-beta\n  axis A, B, C\n  curve c1{1, 2, 3}",
  requirement: "requirementDiagram\n  requirement r1 {\n    id: 1\n    text: the text\n    risk: high\n    verifymethod: test\n  }",
  c4: "C4Context\n  Person(a, \"User\")\n  System(b, \"MDEdit\")\n  Rel(a, b, \"uses\")",
};

let inited = false;
export async function mermaidTest(host: HTMLElement, theme: "default" | "dark" = "default") {
  if (!inited) {
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme, layout: "dagre", look: "classic" } as any);
    inited = true;
  }
  const results: { type: string; ok: boolean; ms: number; svgBytes?: number; err?: string; scriptInSvg?: boolean }[] = [];
  let n = 0;
  for (const [type, src] of Object.entries(DIAGRAMS)) {
    const t0 = performance.now();
    try {
      const { svg } = await mermaid.render("m" + ++n + "x" + Date.now(), src);
      const d = document.createElement("div"); d.className = "diagram"; d.innerHTML = svg; host.appendChild(d);
      results.push({ type, ok: true, ms: performance.now() - t0, svgBytes: svg.length, scriptInSvg: /<script|onerror=|javascript:/i.test(svg) });
    } catch (e: any) {
      results.push({ type, ok: false, ms: performance.now() - t0, err: String(e?.message ?? e).slice(0, 200) });
    }
  }
  return results;
}
