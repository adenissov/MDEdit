// @vitest-environment happy-dom
// The stray-bytes info bar (F-3, BUG-006, review of M12): the count decides "character(s)", the
// lines "line(s)"; after a save the bar's text changes in place.
import { describe, expect, it } from "vitest";

describe("the stray-bytes bar", () => {
  it("says character or characters by the count, line or lines by the lines", async () => {
    const { strayBarText } = await import("./app/stray");
    expect(strayBarText({ stray: 1, strayLines: [5], strayEncoding: "windows-1252" })).toBe("This file is UTF-8, but 1 character (line 5) is in another encoding (windows-1252).");
    expect(strayBarText({ stray: 2, strayLines: [5], strayEncoding: "windows-1252" })).toBe("This file is UTF-8, but 2 characters (line 5) are in another encoding (windows-1252).");
    expect(strayBarText({ stray: 3, strayLines: [5, 7], strayEncoding: "windows-1252" })).toBe("This file is UTF-8, but 3 characters (lines 5, 7) are in another encoding (windows-1252).");
    expect(strayBarText({ stray: 12, strayLines: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], strayEncoding: null as unknown as string })).toBe("This file is UTF-8, but 12 characters (lines 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, …) are in another encoding (windows-1252).");
  });

  it("changes its text in place: the same bar, its buttons and the focus stay", async () => {
    const { Bars } = await import("./shell/bars");
    const host = document.createElement("div");
    document.body.append(host);
    const bars = new Bars(host);
    bars.show("other", "Another bar.");
    bars.show("stray", "Old text.", [{ key: "button.keepAsIs", run: () => undefined }]);
    const bar = host.querySelector('[data-bar="stray"]')!;
    const button = bar.querySelector("button.action") as HTMLButtonElement;
    button.focus();
    bars.setText("stray", "New text.");
    expect(host.querySelector('[data-bar="stray"]')).toBe(bar);
    expect(bar.querySelector("span")!.textContent).toBe("New text.");
    expect([...host.children].map((b) => (b as HTMLElement).dataset.bar)).toEqual(["other", "stray"]);
    expect(document.activeElement).toBe(button);
    // No bar of that topic: nothing is shown.
    bars.setText("missing", "x");
    expect(host.querySelector('[data-bar="missing"]')).toBeNull();
  });
});
