import fs from "node:fs";
import zlib from "node:zlib";

/** 极简 PNG 解码（8bit RGBA/RGB/灰度，无隔行），返回像素采样信息用于资产体检。 */
export function readPng(file) {
  const buf = fs.readFileSync(file);
  let off = 8;
  let w = 0, h = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; }
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    off += 12 + len;
  }
  if (bitDepth !== 8) return { w, h, bitDepth, colorType, unsupported: true };
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * channels;
  const out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev ? prev[x] : 0;
      const c = prev && x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c; const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[x] = v & 0xff;
    }
  }
  return { w, h, bitDepth, colorType, channels, pixels: out };
}

/** 统计 alpha 内容框、四角是否不透明（抠图残留）、半透明边缘比例。 */
export function analyze(file) {
  const p = readPng(file);
  if (p.unsupported || !p.channels) return { file, unsupported: true };
  const { w, h, channels } = p;
  const alphaAt = (x, y) => (channels === 4 ? p.pixels[y * w * 4 + x * 4 + 3] : channels === 2 ? p.pixels[y * w * 2 + x * 2 + 1] : 255);
  let minX = w, minY = h, maxX = -1, maxY = -1, soft = 0, opaque = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = alphaAt(x, y);
    if (a > 8) { if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y; }
    if (a > 8 && a < 248) soft++;
    if (a >= 248) opaque++;
  }
  const corners = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].map(([x, y]) => alphaAt(x, y));
  return {
    file: file.split("/").slice(-1)[0], w, h, hasAlpha: channels === 4 || channels === 2,
    bbox: maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
    fillRatio: maxX < 0 ? 0 : +(((maxX - minX + 1) * (maxY - minY + 1)) / (w * h)).toFixed(2),
    softRatio: +((soft / (w * h)) * 1e3).toFixed(1), cornerAlpha: corners,
  };
}

if (process.argv[1].endsWith("png-alpha-audit.mjs")) {
  for (const f of process.argv.slice(2)) console.log(JSON.stringify(analyze(f)));
}
