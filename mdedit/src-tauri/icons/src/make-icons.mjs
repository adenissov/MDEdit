// Makes every app icon from the logo picture (CR-006, CR-010). Run: node make-icons.mjs (in this folder).
//
// 1. MDEdit-logo3.png (the picture as given) has an opaque white background, not transparency.
//    The page is the blue area: the white or grey around it (background and shadow) is
//    flood-filled from the border and made transparent; edge pixels get a partial alpha from their
//    colourfulness, with the grey taken back out. The result, centred on a square, is
//    ../MDEdit-logo.png.
// 2. 32 px and larger are scaled from it (area average, premultiplied alpha).
// 3. 16, 20 and 24 px are drawn on the pixel grid below (scaled, the M and arrow are a blur).
// 4. icon.ico holds 16 … 256 as PNG entries. Every file holds image data only (IHDR, IDAT, IEND).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "..");

// ---- PNG ----
function decode(buf) {
  let o = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (o < buf.length) {
    const l = buf.readUInt32BE(o), t = buf.toString("latin1", o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + l);
    if (t === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; if (d[8] !== 8 || d[12] !== 0 || (ct !== 2 && ct !== 6)) throw new Error("8-bit RGB(A), not interlaced, only"); }
    if (t === "IDAT") idat.push(d);
    o += 12 + l;
    if (t === "IEND") break;
  }
  const bpp = ct === 6 ? 4 : 3, st = w * bpp, raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(w * h * bpp);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (st + 1)];
    for (let x = 0; x < st; x++) {
      const v = raw[y * (st + 1) + 1 + x];
      const a = x >= bpp ? px[y * st + x - bpp] : 0, b = y ? px[(y - 1) * st + x] : 0, c = x >= bpp && y ? px[(y - 1) * st + x - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      px[y * st + x] = (v + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f]) & 255;
    }
  }
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { for (let k = 0; k < 3; k++) rgba[i * 4 + k] = px[i * bpp + k]; rgba[i * 4 + 3] = bpp === 4 ? px[i * bpp + 3] : 255; }
  return { w, h, rgba };
}
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc(b) { let c = -1; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(t, d) { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t, "latin1"), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); }
function encode(w, h, rgba) {
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

// ---- 1. the logo without the painted checkerboard ----
function cut({ w, h, rgba }) {
  const T = 50, R = 5;
  const chroma = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2]; chroma[i] = Math.max(r, g, b) - Math.min(r, g, b); }
  const bg = new Uint8Array(w * h), st = [];
  for (let x = 0; x < w; x++) st.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) st.push(y * w, y * w + w - 1);
  while (st.length) {
    const i = st.pop(); if (bg[i] || chroma[i] >= T) continue; bg[i] = 1;
    const x = i % w, y = (i / w) | 0;
    if (x > 0) st.push(i - 1); if (x < w - 1) st.push(i + 1); if (y > 0) st.push(i - w); if (y < h - 1) st.push(i + w);
  }
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (bg[i]) continue;
    let cmax = 0, nb = 0; const B = [0, 0, 0];
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
      const j = Y * w + X;
      if (bg[j]) { nb++; for (let k = 0; k < 3; k++) B[k] += rgba[j * 4 + k]; } else cmax = Math.max(cmax, chroma[j]);
    }
    let a = 1; const C = [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]];
    if (nb > 0 && cmax > 0) {
      a = Math.min(1, chroma[i] / cmax);
      if (a > 0.02) for (let k = 0; k < 3; k++) C[k] = Math.max(0, Math.min(255, (C[k] - (1 - a) * B[k] / nb) / a));
    }
    out.set([Math.round(C[0]), Math.round(C[1]), Math.round(C[2]), Math.round(a * 255)], i * 4);
  }
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (out[(y * w + x) * 4 + 3] > 8) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, m = Math.max(bw, bh), S = m + 2 * Math.round(m * 0.02);
  const sq = new Uint8Array(S * S * 4), ox = ((S - bw) / 2) | 0, oy = ((S - bh) / 2) | 0;
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const s = ((y + y0) * w + x + x0) * 4, d = ((y + oy) * S + x + ox) * 4;
    if (out[s + 3]) sq.set(out.subarray(s, s + 4), d);
  }
  return { w: S, h: S, rgba: sq };
}

// ---- 2. scaling ----
function resize(src, S, D) {
  const out = new Uint8Array(D * D * 4), f = S / D;
  for (let y = 0; y < D; y++) for (let x = 0; x < D; x++) {
    let a = 0, r = 0, g = 0, b = 0, wt = 0;
    const sy0 = y * f, sy1 = (y + 1) * f, sx0 = x * f, sx1 = (x + 1) * f;
    for (let sy = Math.floor(sy0); sy < Math.ceil(sy1); sy++) {
      const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
      for (let sx = Math.floor(sx0); sx < Math.ceil(sx1); sx++) {
        const ww = (Math.min(sx + 1, sx1) - Math.max(sx, sx0)) * wy, i = (sy * S + sx) * 4, al = src[i + 3] / 255;
        a += al * ww; r += src[i] * al * ww; g += src[i + 1] * al * ww; b += src[i + 2] * al * ww; wt += ww;
      }
    }
    const o = (y * D + x) * 4;
    if (a > 0) { out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a); }
    out[o + 3] = Math.round((a / wt) * 255);
  }
  return out;
}

// ---- 3. the small sizes, on the pixel grid ----
// B page (each row in the logo's blue), b half-covered corner, F the folded corner (the logo's
// light blue), W white, . transparent.
const DRAWN = {
  16: [
    "..bBBBBBBBBF....",
    "..BBBBBBBBBFF...",
    "..BBBBBBBBBFFF..",
    "..BBBBBBBBBFFFF.",
    "..BBBBBBBBBBBBB.",
    "..BWWBBBBWWBBBB.",
    "..BWWWBBWWWBBBB.",
    "..BWWWWWWWWBBBB.",
    "..BWWBWWBWWBWBB.",
    "..BWWBBBBWWBWBB.",
    "..BWWBBBBWWBWBB.",
    "..BWWBBBBWWBWBB.",
    "..BBBBBBBBBWWWB.",
    "..BBBBBBBBBBWBB.",
    "..BBBBBBBBBBBBB.",
    "..bBBBBBBBBBBBb.",
  ],
  20: [
    "..bBBBBBBBBBF.......",
    "..BBBBBBBBBBFF......",
    "..BBBBBBBBBBFFF.....",
    "..BBBBBBBBBBFFFF....",
    "..BBBBBBBBBBFFFFF...",
    "..BBBBBBBBBBBBBBB...",
    "..BBWWBBBBWWBBBBB...",
    "..BBWWWBBWWWBBBBB...",
    "..BBWWWWWWWWBBBBB...",
    "..BBWWBWWBWWBBBBB...",
    "..BBWWBBBBWWBWWBB...",
    "..BBWWBBBBWWBWWBB...",
    "..BBWWBBBBWWBWWBB...",
    "..BBWWBBBBWWBWWBB...",
    "..BBWWBBBBWWBWWBB...",
    "..BBBBBBBBBBWWWWB...",
    "..BBBBBBBBBBBWWBB...",
    "..BBBBBBBBBBBBBBB...",
    "..BBBBBBBBBBBBBBB...",
    "..bBBBBBBBBBBBBBb...",
  ],
  24: [
    "...bBBBBBBBBBBBF........",
    "...BBBBBBBBBBBBFF.......",
    "...BBBBBBBBBBBBFFF......",
    "...BBBBBBBBBBBBFFFF.....",
    "...BBBBBBBBBBBBFFFFF....",
    "...BBBBBBBBBBBBFFFFFF...",
    "...BBBBBBBBBBBBBBBBBB...",
    "...BBBBBBBBBBBBBBBBBB...",
    "...BBWWBBBBBWWBBBBBBB...",
    "...BBWWWBBBWWWBBBBBBB...",
    "...BBWWWWBWWWWBBBBBBB...",
    "...BBWWBWWWBWWBBBBBBB...",
    "...BBWWBBWBBWWBBWWBBB...",
    "...BBWWBBBBBWWBBWWBBB...",
    "...BBWWBBBBBWWBBWWBBB...",
    "...BBWWBBBBBWWBBWWBBB...",
    "...BBWWBBBBBWWBBWWBBB...",
    "...BBWWBBBBBWWBBWWBBB...",
    "...BBBBBBBBBBBBWWWWBB...",
    "...BBBBBBBBBBBBBWWBBB...",
    "...BBBBBBBBBBBBBBBBBB...",
    "...BBBBBBBBBBBBBBBBBB...",
    "...BBBBBBBBBBBBBBBBBB...",
    "...bBBBBBBBBBBBBBBBBb...",
  ],
};

/** The logo's page blue for a row of an n-pixel icon, from the darker lower half of its gradient. */
function rowBlue(logo, n, y) {
  const { w, rgba } = logo;
  // Sample a band near the page's left edge, below the middle (the M and arrow are not there).
  let x0 = 0; while (rgba[((w >> 1) * w + x0) * 4 + 3] < 255) x0++;
  const top = Math.round(w * 0.5), bot = Math.round(w * 0.95);
  const ys = Math.round(top + ((bot - top) * (y + 0.5)) / n);
  const s = [0, 0, 0]; let c = 0;
  // Only blue pixels count: in the third logo the M reaches into this band.
  for (let x = x0 + 4; x < x0 + 40; x++) for (let yy = ys - 3; yy <= ys + 3; yy++) { const i = (yy * w + x) * 4; if (rgba[i + 3] === 255 && rgba[i + 2] > rgba[i] + 60) { for (let k = 0; k < 3; k++) s[k] += rgba[i + k]; c++; } }
  return s.map((v) => Math.round(v / c));
}
/** The fold's light blue: the mean of the lightest blue pixels in the logo's top-right corner. */
function foldBlue(logo) {
  const { w, rgba } = logo; const px = [];
  for (let y = 0; y < w * 0.3; y++) for (let x = Math.round(w * 0.6); x < w; x++) {
    const i = (y * w + x) * 4; if (rgba[i + 3] === 255 && rgba[i + 2] > rgba[i] + 60) px.push([rgba[i], rgba[i + 1], rgba[i + 2]]);
  }
  px.sort((a, b) => b[0] + b[1] - a[0] - a[1]);
  const top = px.slice(0, Math.max(1, px.length >> 3));
  return [0, 1, 2].map((k) => Math.round(top.reduce((n, p) => n + p[k], 0) / top.length));
}
function drawn(logo, n) {
  const rows = DRAWN[n], out = new Uint8Array(n * n * 4), fold = foldBlue(logo);
  if (rows.length !== n || rows.some((r) => r.length !== n)) throw new Error(`${n}: grid size`);
  for (let y = 0; y < n; y++) {
    const blue = rowBlue(logo, n, y);
    for (let x = 0; x < n; x++) {
      const c = rows[y][x], o = (y * n + x) * 4;
      if (c === "B") out.set([...blue, 255], o);
      else if (c === "b") out.set([...blue, 128], o);
      else if (c === "F") out.set([...fold, 255], o);
      else if (c === "W") out.set([255, 255, 255, 255], o);
      else if (c !== ".") throw new Error(`${n}: ${c}`);
    }
  }
  return out;
}

// ---- 4. write ----
const logo = cut(decode(fs.readFileSync(path.join(HERE, "MDEdit-logo3.png"))));
fs.writeFileSync(path.join(OUT, "MDEdit-logo.png"), encode(logo.w, logo.w, logo.rgba));
const sized = (n) => (DRAWN[n] ? drawn(logo, n) : resize(logo.rgba, logo.w, n));
for (const n of Object.keys(DRAWN).map(Number)) fs.writeFileSync(path.join(HERE, `${n}.png`), encode(n, n, sized(n)));
for (const [file, n] of [["icon.png", 512], ["32x32.png", 32], ["128x128.png", 128], ["128x128@2x.png", 256]]) fs.writeFileSync(path.join(OUT, file), encode(n, n, sized(n)));
const ICO = [16, 20, 24, 32, 48, 64, 128, 256];
const pngs = ICO.map((n) => encode(n, n, sized(n)));
const head = Buffer.alloc(6 + 16 * ICO.length);
head.writeUInt16LE(1, 2); head.writeUInt16LE(ICO.length, 4);
let off = head.length;
ICO.forEach((n, i) => {
  const e = 6 + 16 * i;
  head[e] = n & 255; head[e + 1] = n & 255; head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(pngs[i].length, e + 8); head.writeUInt32LE(off, e + 12); off += pngs[i].length;
});
fs.writeFileSync(path.join(OUT, "icon.ico"), Buffer.concat([head, ...pngs]));
console.log(`logo ${logo.w} px; icon.ico ${ICO.join(", ")}; icon.png, 32x32, 128x128, 128x128@2x; drawn ${Object.keys(DRAWN).join(", ")}`);
