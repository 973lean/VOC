// Draws the extension icons (no image library needed): a dark rounded square with the five platform colours as a
// band across the top and three table rows below. Run: node tools/make-icons.js
const fs = require("fs"), zlib = require("zlib"), path = require("path");
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const COLORS = ["#ff4500", "#ff0000", "#ff9900", "#fe2c55", "#00b67a"].map(hex), INK = hex("#15171c"), ROW = hex("#e9ebef");

// Colour at (x, y) in a 1x1 unit square, or null for transparent.
function shade(x, y) {
  const r = 0.2, inside = (() => { const cx = Math.min(Math.max(x, r), 1 - r), cy = Math.min(Math.max(y, r), 1 - r); return (x - cx) ** 2 + (y - cy) ** 2 <= r * r; })();
  if (!inside) return null;
  if (y < 0.24) return COLORS[Math.min(4, Math.floor(x * 5))];
  for (const [y0, w] of [[0.37, 0.64], [0.55, 0.64], [0.73, 0.42]]) if (y >= y0 && y < y0 + 0.09 && x >= 0.18 && x < 0.18 + w) return ROW;
  return INK;
}

function png(size) {
  const ss = 4, raw = Buffer.alloc((size * 4 + 1) * size);
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      let rr = 0, gg = 0, bb = 0, aa = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const c = shade((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size);
        if (c) { rr += c[0]; gg += c[1]; bb += c[2]; aa++; }
      }
      const o = py * (size * 4 + 1) + 1 + px * 4;
      raw[o] = aa ? rr / aa : 0; raw[o + 1] = aa ? gg / aa : 0; raw[o + 2] = aa ? bb / aa : 0; raw[o + 3] = Math.round(255 * aa / (ss * ss));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const out = path.join(__dirname, "..", "extension", "icons");
for (const s of [16, 32, 48, 128]) fs.writeFileSync(path.join(out, `icon${s}.png`), png(s));
console.log("icons written to", out);
// The desktop app's icon (electron-builder makes the Windows .ico from it).
fs.mkdirSync(path.join(__dirname, "..", "desktop", "build"), { recursive: true });
fs.writeFileSync(path.join(__dirname, "..", "desktop", "build", "icon.png"), png(512));
