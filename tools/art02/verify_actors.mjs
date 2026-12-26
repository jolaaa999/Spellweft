#!/usr/bin/env node
/** 演出图集只读验收。读取运行时的帧矩形，检查实际 PNG，不能只看行列数量。 */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { decodePng } from "./read-png.mjs";

const web = new URL("../../apps/web/", import.meta.url);
const actors = JSON.parse(readFileSync(new URL("src/game/visual/assets/woodlandFrames.json", web), "utf8"));
const creatures = ["chaser", "hexer", "brute", "queen"];
const required = [
  "wizard", "action", "slime", "skeleton", "mage",
  "frostbell", "frostbellAction", "stormcaller", "stormcallerAction", ...creatures,
];
for (const actor of required) assert(Object.hasOwn(actors, actor), "动作表缺失 " + actor);
let count = 0;
for (const actor of Object.keys(actors)) {
  const sheet = actors[actor];
  const { width, height, data } = decodePng(new URL("public/assets/art/characters/anim/" + sheet.file, web));
  assert.deepEqual([width, height], [sheet.width, sheet.height], actor + " 尺寸");
  assert.equal(sheet.frames.length, 16);
  assert(Number.isFinite(sheet.unit) && sheet.unit > 0, actor + " 缺少世界缩放基准");
  if (actor.startsWith("frostbell") || actor.startsWith("stormcaller") || creatures.includes(actor)) {
    assert.equal(sheet.offsets?.length, 16, actor + " 足点");
    assert(sheet.offsets.every(v => Number.isInteger(v) && Math.abs(v) <= 28), actor + " 横向偏移");
  }
  const covered = new Uint8Array(width * height);
  for (const [i, [x,y,w,h]] of sheet.frames.entries()) {
    const label = actor + " #" + i;
    assert([x,y,w,h].every(Number.isInteger) && x >= 0 && y >= 0 && w > 0 && h > 0 &&
      x+w <= width && y+h <= height, label + " 越界");
    if (creatures.includes(actor)) {
      // 即使当前矩形内只剩透明边，也不能和相邻格的矩形发生交叠。
      for (const [u, v, a, b] of sheet.frames.slice(0, i)) {
        assert(x + w <= u || u + a <= x || y + h <= v || v + b <= y, label + " 帧边界重叠");
      }
    }
    let ink = 0, clipped = 0;
    for (let j = y; j < y+h; j++) for (let k = x; k < x+w; k++) {
      const pixel = j * width + k;
      const alpha = data[4*pixel+3];
      if (creatures.includes(actor) && alpha >= 24) {
        assert(k >= x + 4 && k < x + w - 4 && j >= y + 4 && j < y + h - 4, label + " 保护边不足");
      }
      if (alpha < 160) continue;
      assert(!covered[pixel], label + " 取样重叠");
      covered[pixel] = 1;
      ink++;
      if (k === x || k === x+w-1 || j === y || j === y+h-1) clipped++;
    }
    assert(ink >= 8000 && ink < w*h*.9, label + " 透明或失去背景透明度 " + ink);
    assert.equal(clipped, 0, label + " 边缘裁切 " + clipped);
    count++;
  }
  let skipped = 0;
  for (let i = 0; i < covered.length; i++) if (data[4*i+3] >= 160 && !covered[i]) skipped++;
  // 忽略微量游离像素。轮廓、魔杖、帽尖等任意可辨认部件都必须落进帧区域。
  assert(skipped < 48, actor + " 未归属像素 " + skipped);
  console.log(actor, "16/16", "unused opaque pixels", skipped);
}
console.log("actors", count, "frames passed");
