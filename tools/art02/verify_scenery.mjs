#!/usr/bin/env node
/** 读运行时坐标与原图，确认同一片轮廓的所有可见像素均属于唯一帧，并且有透明保护边。 */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { decodePng } from "./read-png.mjs";

const web = new URL("../../apps/web/", import.meta.url);
const frames = JSON.parse(readFileSync(new URL("src/game/visual/assets/sceneryFrames.json", web), "utf8"));
assert.deepEqual(Object.keys(frames).sort(), ["botanical", "observatory", "solstice"]);
let count = 0;
for (const [name, boxes] of Object.entries(frames)) {
  const { width, height, data } = decodePng(new URL("public/assets/art/props/" + name + ".png", web));
  assert.deepEqual([width, height], [1254, 1254], name);
  assert.equal(boxes.length, 16);
  const covered = new Uint8Array(width * height);
  for (const [i, [x, y, w, h]] of boxes.entries()) {
    const label = name + " #" + i;
    assert([x, y, w, h].every(Number.isInteger) && x >= 0 && y >= 0 && w > 8 && h > 8 &&
      x + w <= width && y + h <= height, label + " 越界");
    let ink = 0;
    const gaps = [w, h, w, h];
    for (let j = 0; j < h; j++) for (let k = 0; k < w; k++) {
      const pixel = (j + y) * width + k + x;
      assert.equal(covered[pixel], 0, label + " 帧重叠");
      covered[pixel] = 1;
      if (data[4 * pixel + 3] <= 24) continue;
      ink++;
      gaps[0] = Math.min(gaps[0], k);
      gaps[1] = Math.min(gaps[1], j);
      gaps[2] = Math.min(gaps[2], w - k - 1);
      gaps[3] = Math.min(gaps[3], h - j - 1);
    }
    assert(ink > 8000 && ink < w * h * 0.9, label + " 失去透明度或缺失主体");
    assert.deepEqual(gaps, [4, 4, 4, 4], label + " 透明边距与贴地偏移不一致");
    count++;
  }
  let skipped = 0;
  for (let i = 0; i < covered.length; i++) if (!covered[i] && data[4 * i + 3] > 24) skipped++;
  assert.equal(skipped, 0, name + " 有遗漏像素");
}
console.log("六域景物 " + count + " 帧，未发现串帧、缺失或贴地偏差。");
