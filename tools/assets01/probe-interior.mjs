import { readPng } from "./png-alpha-audit.mjs";
const files = process.argv.slice(2);
for (const f of files) {
  const p = readPng(f);
  const { w, h, channels, pixels } = p;
  const a = (x, y) => (channels === 4 ? pixels[y * w * 4 + x * 4 + 3] : 255);
  const cx = Math.floor(w / 2), cy = Math.floor(h / 2);
  const inset = Math.floor(w * 0.18);
  let transparentInterior = 0, samples = 0;
  for (let y = Math.floor(h * 0.3); y < h * 0.7; y++) for (let x = inset; x < w - inset; x++) { samples++; if (a(x, y) < 24) transparentInterior++; }
  console.log(f.split("/").slice(-1)[0] + " centerAlpha=" + a(cx, cy) + " interiorTransparent=" + Math.round((transparentInterior / samples) * 100) + "%");
}