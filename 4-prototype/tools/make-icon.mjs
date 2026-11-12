// Writes src-tauri/icons/icon.ico (a plain 32x32 PNG-in-ICO placeholder; W-6 allows the placeholder icon).
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
const W = 32, H = 32;
const raw = Buffer.alloc((W * 4 + 1) * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const o = y * (W * 4 + 1) + 1 + x * 4; const edge = x < 2 || y < 2 || x > 29 || y > 29;
  raw[o] = edge ? 30 : 9; raw[o + 1] = edge ? 30 : 105; raw[o + 2] = edge ? 30 : 218; raw[o + 3] = 255;
}
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
const hdr = Buffer.alloc(22); hdr.writeUInt16LE(0, 0); hdr.writeUInt16LE(1, 2); hdr.writeUInt16LE(1, 4);
hdr[6] = W; hdr[7] = H; hdr.writeUInt16LE(1, 10); hdr.writeUInt16LE(32, 12); hdr.writeUInt32LE(png.length, 14); hdr.writeUInt32LE(22, 18);
mkdirSync(new URL("../src-tauri/icons/", import.meta.url), { recursive: true });
writeFileSync(new URL("../src-tauri/icons/icon.ico", import.meta.url), Buffer.concat([hdr, png]));
writeFileSync(new URL("../docs/test.png", import.meta.url), png);
console.log("icon.ico + docs/test.png written");
