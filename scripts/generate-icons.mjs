// Generates crisp, valid PNG icons (16x16, 48x48, 128x128) with zero external dependencies using Node zlib.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const iconsDir = path.resolve(__dirname, '../public/icons');
fs.mkdirSync(iconsDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([len, combined, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const r = size * 0.22;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Rounded square mask
      const nx = x + 0.5;
      const ny = y + 0.5;
      let dx = 0;
      let dy = 0;
      if (nx < r) dx = r - nx;
      else if (nx > size - r) dx = nx - (size - r);
      if (ny < r) dy = r - ny;
      else if (ny > size - r) dy = ny - (size - r);
      const dist = Math.hypot(dx, dy);

      const idx = (y * size + x) * 4;
      if (dist > r) {
        buf[idx + 3] = 0;
        continue;
      }

      // Bilibili-inspired vibrant pink-to-cyan gradient background
      const t = (x + y) / (2 * size);
      let cr = Math.round(251 * (1 - t) + 0 * t); // #FB7299 -> #00A1D6
      let cg = Math.round(114 * (1 - t) + 161 * t);
      let cb = Math.round(153 * (1 - t) + 214 * t);
      let ca = 255;

      // Subtle dark inner TV/screen card
      const pad = size * 0.14;
      const inScreen = nx >= pad && nx <= size - pad && ny >= pad * 1.1 && ny <= size - pad;
      if (inScreen) {
        cr = Math.round(cr * 0.18 + 18);
        cg = Math.round(cg * 0.18 + 20);
        cb = Math.round(cb * 0.22 + 30);
      }

      // Two stylized subtitle bars (top = yellow translated, bottom = white original)
      const bar1Y0 = size * 0.44;
      const bar1Y1 = size * 0.55;
      const bar2Y0 = size * 0.64;
      const bar2Y1 = size * 0.73;

      if (ny >= bar1Y0 && ny <= bar1Y1 && nx >= size * 0.22 && nx <= size * 0.78) {
        cr = 255;
        cg = 224;
        cb = 102; // Gold translated subtitle bar
      } else if (ny >= bar2Y0 && ny <= bar2Y1 && nx >= size * 0.28 && nx <= size * 0.72) {
        cr = 240;
        cg = 246;
        cb = 255; // Crisp white original subtitle bar
      }

      // Two cute Bilibili-style top antenna dots
      const leftAnt = Math.hypot(nx - size * 0.34, ny - size * 0.28) <= size * 0.055;
      const rightAnt = Math.hypot(nx - size * 0.66, ny - size * 0.28) <= size * 0.055;
      if (leftAnt || rightAnt) {
        cr = 251;
        cg = 114;
        cb = 153;
      }

      // Antialiased outer corner edge
      if (dist > r - 1) {
        ca = Math.max(0, Math.min(255, Math.round((r - dist) * 255)));
      }

      buf[idx] = cr;
      buf[idx + 1] = cg;
      buf[idx + 2] = cb;
      buf[idx + 3] = ca;
    }
  }
  return encodePng(size, size, buf);
}

for (const size of [16, 48, 128]) {
  const png = renderIcon(size);
  fs.writeFileSync(path.join(iconsDir, `icon${size}.png`), png);
}
console.log('Generated icons in', iconsDir);
