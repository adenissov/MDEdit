// The app icons (requirement W-6, CR-002, CR-006): every icon file the build uses is made from the
// logo picture `src-tauri/icons/MDEdit-logo.png` (by `icons/src/make-icons.mjs`), in every size,
// with no metadata in the files.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";

const DIR = join(__dirname, "..", "..", "src-tauri", "icons");

type Png = { width: number; height: number; chunks: string[]; rgba: Uint8Array };

/** Decodes an 8-bit RGBA, non-interlaced PNG (what the icons are). */
function png(buf: Buffer): Png {
  expect(buf.subarray(1, 4).toString("latin1")).toBe("PNG");
  const chunks: string[] = [];
  const idat: Buffer[] = [];
  let width = 0;
  let height = 0;
  for (let o = 8; o < buf.length; ) {
    const len = buf.readUInt32BE(o);
    const type = buf.subarray(o + 4, o + 8).toString("latin1");
    const data = buf.subarray(o + 8, o + 8 + len);
    chunks.push(type);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      expect([data[8], data[9], data[12]]).toEqual([8, 6, 0]);
    }
    if (type === "IDAT") idat.push(data);
    o += 12 + len;
    if (type === "IEND") break;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= 4 ? rgba[y * stride + x - 4] : 0;
      const b = y > 0 ? rgba[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y > 0 ? rgba[(y - 1) * stride + x - 4] : 0;
      const p = a + b - c;
      const pr = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      rgba[y * stride + x] = (v + [0, a, b, (a + b) >> 1, pr][f]) & 255;
    }
  }
  return { width, height, chunks, rgba };
}

/** The picture's mean colour over its opaque pixels, and the share of opaque pixels. */
function look(p: Png): number[] {
  let n = 0;
  const sum = [0, 0, 0];
  for (let i = 0; i < p.rgba.length; i += 4) {
    if (p.rgba[i + 3] < 128) continue;
    n++;
    for (let k = 0; k < 3; k++) sum[k] += p.rgba[i + k];
  }
  return [...sum.map((s) => s / n), (100 * n) / (p.width * p.height)];
}

function icoEntries(buf: Buffer): Buffer[] {
  const n = buf.readUInt16LE(4);
  return Array.from({ length: n }, (_, i) => buf.subarray(buf.readUInt32LE(6 + 16 * i + 12), buf.readUInt32LE(6 + 16 * i + 12) + buf.readUInt32LE(6 + 16 * i + 8)));
}

const ONLY_IMAGE = ["IHDR", "IDAT", "IEND"];
/** Sizes drawn on the pixel grid (the user's decision on the 16-px icon, M11 §9.2; CR-006). */
const HAND_DRAWN = [16, 20, 24];

describe("app icons (W-6, CR-002)", () => {
  const logo = look(png(readFileSync(join(DIR, "MDEdit-logo.png"))));

  it("icon.ico holds 16 to 256 pixels without metadata: 16, 20 and 24 hand-drawn on the pixel grid, the larger sizes made from the logo", () => {
    const entries = icoEntries(readFileSync(join(DIR, "icon.ico"))).map(png);
    expect(entries.map((e) => e.width)).toEqual([16, 20, 24, 32, 48, 64, 128, 256]);
    for (const e of entries) {
      expect(e.width).toBe(e.height);
      expect(e.chunks.filter((c) => c !== "IDAT"), `${e.width}`).toEqual(["IHDR", "IEND"]);
      if (HAND_DRAWN.includes(e.width)) {
        // The small sizes (M11 §9.2): exactly their source picture in icons/src/.
        const src = png(readFileSync(join(DIR, "src", `${e.width}.png`)));
        expect([src.width, src.height]).toEqual([e.width, e.width]);
        expect(Buffer.from(e.rgba).equals(Buffer.from(src.rgba)), `${e.width} px differs from src/${e.width}.png`).toBe(true);
        continue;
      }
      // The same picture: the mean colour and the covered share within a few levels of the logo's.
      const tol = e.width < 48 ? 10 : 5;
      look(e).forEach((v, k) => expect(Math.abs(v - logo[k]), `${e.width} px, channel ${k}: ${look(e)} vs ${logo}`).toBeLessThan(tol));
    }
  });

  it("the drawn sources are the logo's page and blue with a white M and arrow on whole pixels, without metadata", () => {
    for (const n of HAND_DRAWN) {
      const p = png(readFileSync(join(DIR, "src", `${n}.png`)));
      expect(p.chunks.every((c) => ONLY_IMAGE.includes(c)), `${n}: ${p.chunks}`).toBe(true);
      // Only opaque white, opaque blues of the logo's range, the light fold, half-covered corners, and transparency.
      const kinds = new Set<string>();
      for (let i = 0; i < p.rgba.length; i += 4) {
        const [r, g, b, a] = [p.rgba[i], p.rgba[i + 1], p.rgba[i + 2], p.rgba[i + 3]];
        if (a === 0) kinds.add("clear");
        else if (r === 255 && g === 255 && b === 255) kinds.add("white");
        else if (b > r + 60 && b > g && g > r) kinds.add("blue");
        else kinds.add(`other ${r},${g},${b},${a}`);
      }
      expect([...kinds].sort(), `${n}`).toEqual(["blue", "clear", "white"]);
      // The M's two legs (2 px each) and the arrow's shaft are whole-pixel white columns.
      const white = (x: number, y: number) => p.rgba[(y * n + x) * 4] === 255 && p.rgba[(y * n + x) * 4 + 1] === 255 && p.rgba[(y * n + x) * 4 + 3] === 255;
      const cols = [...Array(n).keys()].filter((x) => [...Array(n).keys()].filter((y) => white(x, y)).length >= n / 4);
      expect(cols.length, `${n}: columns`).toBe(n === 16 ? 5 : 6);
      // The folded corner: the top-right pixel is transparent, the page's top-left is not.
      expect(p.rgba[(n - 1) * 4 + 3], `${n}: fold`).toBe(0);
    }
  });

  it("icon.png and the sized PNGs are made from the logo, without metadata", () => {
    for (const [file, size] of [["icon.png", 512], ["32x32.png", 32], ["128x128.png", 128], ["128x128@2x.png", 256]] as const) {
      const p = png(readFileSync(join(DIR, file)));
      expect([p.width, p.height], file).toEqual([size, size]);
      expect(p.chunks.every((c) => ONLY_IMAGE.includes(c)), `${file}: ${p.chunks}`).toBe(true);
      const tol = size < 48 ? 10 : 5;
      look(p).forEach((v, k) => expect(Math.abs(v - logo[k]), `${file}, channel ${k}: ${look(p)} vs ${logo}`).toBeLessThan(tol));
    }
  });
});
