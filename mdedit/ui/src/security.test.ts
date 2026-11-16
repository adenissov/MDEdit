// Security fix round (whole-codebase review, 2026-11-15): page-side parts.

import { describe, expect, it } from "vitest";
import { imageUrl, isNetworkImage } from "./app/images";
import en from "./strings/en.json";

describe("SP-2: network images of other computers", () => {
  it("are recognised, as written and as their protocol URL, so the placeholder can say why", () => {
    for (const src of ["\\\\server\\share\\a.png", "//server/share/a.png", "file://server/share/a.png", "%5C%5Cserver%5Cshare%5Ca.png", "\\\\server@SSL\\DavWWWRoot\\a.png", "\\/server/share/a.png"]) {
      expect(isNetworkImage(src), src).toBe(true);
      expect(isNetworkImage(imageUrl(src)!), `${src} as its URL`).toBe(true);
    }
    for (const src of ["images/a.png", "C:\\pics\\a.png", "C:/pics/a.png", "file:///C:/a.png", "file://localhost/C:/a.png", "\\\\?\\C:\\a.png", "https://example.com/a.png", ""]) {
      expect(isNetworkImage(src), src).toBe(false);
    }
  });

  it("the bar and the setting speak of web images; the placeholder of blocked network images", () => {
    expect(en["bar.remote"]).toContain("web images");
    expect(en["button.loadRemote"].replace("&", "")).toBe("Load web images");
    expect(en["settings.alwaysLoadRemote"].replace("&", "")).toBe("Always load web images");
    expect(en["image.networkBlocked"]).toMatch(/network images from other computers are blocked/i);
  });
});
