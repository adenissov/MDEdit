// @vitest-environment happy-dom
// Help > About (requirement UI-9, CR-001, CR-005): the version and the commit the build was made from,
// and the author under the product description.
import { describe, expect, it } from "vitest";

describe("Help > About", () => {
  it("shows the version with the short commit ID, a + for a build from uncommitted changes, unknown without one", async () => {
    const { aboutText } = await import("./shell/dialogs");
    expect(aboutText("0.1.0-rc.3", "1a2b3c4", "142.0").split("\n")[0]).toBe("MDEdit 0.1.0-rc.3 (1a2b3c4)");
    expect(aboutText("0.1.0-rc.3", "1a2b3c4+", "142.0").split("\n")[0]).toBe("MDEdit 0.1.0-rc.3 (1a2b3c4+)");
    expect(aboutText("0.1.0-rc.3", "", "142.0").split("\n")[0]).toBe("MDEdit 0.1.0-rc.3 (unknown)");
  });

  it("names the author on its own line directly under the description, before the WebView2 line (CR-005)", async () => {
    const { aboutText } = await import("./shell/dialogs");
    expect(aboutText("0.1.0-rc.4", "1a2b3c4", "142.0").split("\n")).toEqual(["MDEdit 0.1.0-rc.4 (1a2b3c4)", "A Markdown editor for Windows.", "Author: Alexander Denissov", "", "WebView2 142.0"]);
  });
});
