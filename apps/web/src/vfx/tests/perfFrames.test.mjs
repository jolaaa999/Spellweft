import assert from "node:assert/strict";
import test from "node:test";
import { frameBoundary, parseSamples, requireSteadyLoad } from "./perfFrames.mjs";

const steady = count => Array.from({ length: count }, (_, i) => ({
  t: 16 * i, projectiles: 10, bundles: 10, moving: true, gapMs: 16, updateMs: 0.4,
}));

test("样本轮数必须为正整数，不能通过空跑取得性能结论", () => {
  assert.equal(parseSamples(undefined), 5);
  assert.equal(parseSamples("2"), 2);
  for (const value of ["", "0", "3.5", "abc", "-1", "Infinity"]) assert.throws(() => parseSamples(value));
});

test("创建结束由已记录的连续满载帧决定，不受第一次 CDP 读数迟到影响", () => {
  assert.equal(frameBoundary(steady(19), 10, 20), null);
  assert.equal(frameBoundary(steady(211), 10, 20), 20);
  const ramp = steady(30);
  ramp[18].bundles = 7;
  assert.equal(frameBoundary(ramp, 10, 20), 23);
  assert.equal(frameBoundary(steady(380), 50, 20), null);
});

test("预热与稳定的每一帧都必须有足量、运动的实体和特效", () => {
  const check = rows => requireSteadyLoad(rows, 10, 360);
  assert.doesNotThrow(() => check(steady(360)));
  assert.throws(() => check(steady(359)));
  for (const delta of [{ projectiles: 0 }, { bundles: 9 }, { moving: false }, { updateMs: NaN }]) {
    for (const index of [0, 59, 60, 359]) {
      const rows = steady(360);
      Object.assign(rows[index], delta);
      assert.throws(() => check(rows));
    }
  }
});
