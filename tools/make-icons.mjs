// アイコン PNG を生成（依存なし）: node tools/make-icons.mjs
import fs from "node:fs";
import zlib from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, px) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// 512 基準の図形（4x スーパーサンプリング）
const BG = [16, 19, 23], PLATE = [245, 197, 24], INK = [26, 21, 0], GREEN = [55, 201, 120];
function shade(x, y) {
  // 銘板（角丸長方形）
  const inRR = (x0, y0, x1, y1, r) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  // 検出枠のコーナー（緑）
  const corner = (cx, cy, dx, dy) => {
    const t = 18, L = 70;
    const inH = dx > 0 ? x >= cx && x <= cx + L : x <= cx && x >= cx - L;
    const inV = dy > 0 ? y >= cy && y <= cy + L : y <= cy && y >= cy - L;
    return (inH && Math.abs(y - cy) <= t / 2) || (inV && Math.abs(x - cx) <= t / 2);
  };
  if (corner(96, 128, 1, 1) || corner(416, 128, -1, 1) || corner(96, 384, 1, -1) || corner(416, 384, -1, -1)) return GREEN;
  if (inRR(136, 168, 376, 344, 18)) {
    // ねじ
    for (const [sx, sy] of [[160, 192], [352, 192], [160, 320], [352, 320]]) if ((x - sx) ** 2 + (y - sy) ** 2 < 64) return INK;
    // 文字の線
    for (const [lx0, lx1, ly] of [[190, 322, 220], [190, 300, 256], [190, 322, 292]]) if (x >= lx0 && x <= lx1 && Math.abs(y - ly) <= 8) return INK;
    return PLATE;
  }
  return BG;
}

for (const size of [192, 512]) {
  const px = Buffer.alloc(size * size * 4);
  const ss = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
        const c = shade(((x + (i + 0.5) / ss) * 512) / size, ((y + (j + 0.5) / ss) * 512) / size);
        r += c[0]; g += c[1]; b += c[2];
      }
      const o = (y * size + x) * 4;
      px[o] = r / (ss * ss); px[o + 1] = g / (ss * ss); px[o + 2] = b / (ss * ss); px[o + 3] = 255;
    }
  }
  fs.writeFileSync(path.join(root, "icons", `icon-${size}.png`), png(size, px));
  console.log(`icons/icon-${size}.png`);
}
