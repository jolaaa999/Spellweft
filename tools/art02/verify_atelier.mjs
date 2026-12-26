#!/usr/bin/env node
/** 只读 PNG 验收。SVG 按 1/4 边长截取，内分界线旁必须有透明间隙。 */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { decodePng } from "./read-png.mjs";

const web = new URL("../../apps/web/", import.meta.url);
const source = readFileSync(new URL("src/hub/components/atelier.ts", web), "utf8");
const size = Number(source.match(/ATLAS_SIZE\s*=\s*(\d+)/)?.[1]);
const image = new URL("public/assets/art/ui/atelier-atlas.png", web);
const { width, height, data } = decodePng(image);
assert.deepEqual([width, height], [size, size], "工坊图集与裁切坐标不一致");
const side = size / 4;
const counts = new Uint32Array(16);
const innerGutter = v => Math.min(...[1,2,3].map(i => Math.abs(v + .5 - i * side)));
const gutters = Array.from({ length: size }, (_, i) => innerGutter(i) < 3);
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  const alpha = data[(y * width + x) * 4 + 3];
  if (alpha <= 30) continue;
  if (gutters[x] || gutters[y]) assert.fail("工坊图集相邻格粘连 " + x + "," + y);
  if (alpha > 128) counts[Math.floor(y / side) * 4 + Math.floor(x / side)]++;
}
for (const [index, pixels] of counts.entries()) {
  const ratio = pixels / (side * side);
  assert(ratio > .08 && ratio < .83, "工坊图集 #" + index + " 前景覆盖率异常 " + ratio);
}
console.log("Atelier 16/16 independently cropped, 6 transparent gutters, " + size + "px");
