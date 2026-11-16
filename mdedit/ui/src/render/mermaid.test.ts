// Review CF2: each diagram render uses its own theme; renders in two themes never mix.

import { describe, expect, it, vi } from "vitest";

let theme = "";
vi.mock("mermaid", () => ({
  default: {
    initialize: (c: { theme: string }) => (theme = c.theme),
    parse: async () => true,
    // Mermaid reads its global configuration while it draws.
    render: async (_id: string, src: string) => {
      await new Promise((r) => setTimeout(r, 5));
      return { svg: `${src}:${theme}` };
    },
  },
}));

// cleanSvg's DOM, as far as it is used here: the markup passes through.
class FakeParser {
  parseFromString(s: string) {
    return { documentElement: { nodeName: "svg", markup: s, attributes: [], querySelectorAll: () => [] } };
  }
}
class FakeSerializer {
  serializeToString(root: { markup: string }) {
    return root.markup;
  }
}
vi.stubGlobal("DOMParser", FakeParser);
vi.stubGlobal("XMLSerializer", FakeSerializer);
vi.stubGlobal("document", { getElementById: () => null });

describe("diagram themes (review CF2)", () => {
  it("renders in two themes at once each come out in their own theme, and are cached by theme", async () => {
    const { renderDiagram } = await import("./mermaid");
    const out = await Promise.all([renderDiagram("a", true), renderDiagram("b", false), renderDiagram("c", true), renderDiagram("a", false)]);
    expect(out).toEqual([{ svg: "a:dark" }, { svg: "b:default" }, { svg: "c:dark" }, { svg: "a:default" }]);
    expect(await renderDiagram("a", true)).toEqual({ svg: "a:dark" });
    expect(await renderDiagram("a", false)).toEqual({ svg: "a:default" });
  });
});
