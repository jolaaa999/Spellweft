import { readPng } from "./png-alpha-audit.mjs";
const f = process.argv[2];
const p = readPng(f);
const { w, h, channels, pixels } = p;
const y = Math.floor(h / 2);
const row = [];
for (let i = 1; i <= 9; i++) {
  const x = Math.floor((w * i) / 10);
  const o = (y * w + x) * channels;
  row.push(x + ":#" + [pixels[o], pixels[o + 1], pixels[o + 2]].map((v) => v.toString(16).padStart(2, "0")).join(""));
}
console.log(f.split("/").slice(-1)[0] + " :: " + row.join(" "));