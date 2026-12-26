import { describe, expect, it } from "vitest";
import { PLAYER_DEFAULTS, stepCombat, terrainFootprint, type InputCommand } from "@spellweft/combat-core";
import { createRig, FIXED_DT, tick } from "./support";
import { guidePassage } from "../src/game/passageInput";

const right: InputCommand = { moveX: 1, moveZ: 0, dash: false };
const step = PLAYER_DEFAULTS.moveSpeed * FIXED_DT;

function opening() {
  const rig = createRig({ seedInput: "spellweft-20261027" });
  const state = rig.target.combat;
  state.spawn = null;
  state.enemies = [];
  return { rig, state };
}

describe("单格窄道的键盘进路", () => {
  it.each([8, 9, 10, 11])("出生点向下 %i 步后横移，真实地图和原碰撞均保持不变", count => {
    const { rig, state } = opening();
    const p = state.player;
    tick(rig, count, { moveZ: -1 });
    expect(p.position.z).toBeCloseTo(15.5 - count * step, 6);
    const r = terrainFootprint(p.radius);
    expect(state.terrain!.queryCircle(19.5, p.position.z, r).blocked).toBe(true);
    for (let i = 0; i < 59; i++) {
      const before = p.position;
      const intent = guidePassage(state, right, FIXED_DT);
      expect(p.position).toBe(before);
      stepCombat(state, intent, FIXED_DT);
      const { x, z } = p.position;
      expect(state.terrain!.queryCircle(x, z, r).blocked).toBe(false);
      expect(Math.hypot(x - before.x, z - before.z)).toBeLessThanOrEqual(step + 1e-8);
    }
    expect(p.position.x).toBeGreaterThan(21.7);
    expect(p.position.z).toBeCloseTo(14.5, 5);
    expect(state.terrain!.queryCircle(19.5, 14.525, r).blocked).toBe(true);
  });

  it.each([0.025,-0.025,0.135,-0.135])("镜像和转向后也能沿道路通过，误差 %f", offset => {
    const { state } = opening();
    const native = state.terrain!;
    for (const swap of [false, true]) for (const sign of [-1, 1]) {
      // 将同一个真实路口绕原点映射到四个方向，包括负坐标格。
      const project = (x: number, z: number): [number, number] => swap ? [z * sign, x] : [x * sign, z];
      state.terrain = {
        ...native,
        queryCircle: (x, z, r) => native.queryCircle(...project(x, z), r),
        solidityAt: (x, z) => native.solidityAt(...project(x, z)),
      };
      const p = state.player;
      p.position = swap ? { x: 14.5 + offset, y: 0, z: 18.5 * sign }
        : { x: 18.5 * sign, y: 0, z: 14.5 + offset };
      expect(state.terrain.queryCircle(p.position.x, p.position.z, terrainFootprint(p.radius)).blocked).toBe(false);
      const direction = { moveX: swap ? 0 : sign, moveZ: swap ? sign : 0, dash: false };
      const input = Object.freeze({ ...direction, cast: { mode: "manual", wantsToFire: false,
        aimDirection: null, aimSource: "none", targetId: null } } satisfies InputCommand);
      for (let i = 0; i < 48; i++) {
        const cmd = guidePassage(state, input, FIXED_DT);
        expect(cmd.cast).toBe(input.cast);
        expect(Math.hypot(cmd.moveX, cmd.moveZ)).toBeCloseTo(1, 8);
        stepCombat(state, cmd, FIXED_DT);
      }
      const [along, across] = project(p.position.x, p.position.z);
      expect(along).toBeGreaterThan(22);
      expect(across).toBeCloseTo(14.5, 4);
    }
  });

  it.each([0.7, 1.25, 1.6])("移速倍率 %f 下从另一侧经过孤柱，不加速也不反向", multiplier => {
    const { state } = opening();
    state.playerMods = { moveSpeedMultiplier: multiplier };
    state.player.position = { x: 24.5, y: 0, z: 14.36 };
    const left = { ...right, moveX: -1 };
    const length = step * multiplier;
    for (let i = 0; i < Math.ceil(8 / length); i++) {
      const before = state.player.position;
      const cmd = guidePassage(state, left, FIXED_DT);
      expect(cmd.moveX).toBeLessThanOrEqual(0);
      stepCombat(state, cmd, FIXED_DT);
      const { x, z } = state.player.position;
      expect(Math.hypot(x - before.x, z - before.z)).toBeLessThanOrEqual(length + 1e-8);
    }
    expect(state.player.position.x).toBeLessThan(17.5);
    // 能通过就停止纠偏。步长刚好略短于偏差时，不应强行吸附到精确中线。
    const r = terrainFootprint(state.player.radius);
    expect(Math.abs(state.player.position.z - 14.5)).toBeLessThanOrEqual(0.5 - r);
    expect(state.terrain!.queryCircle(19.5, state.player.position.z, r).blocked).toBe(false);
  });

  it("完整墙、未加载区、半边墙、远离入口、斜走、冲刺和后退不替玩家转向", () => {
    const { state } = opening();
    const p = state.player;
    p.position = { x: 18.85833, y: 0, z: 14.525 };
    const original = state.terrain!;
    const guide = (input = right) => guidePassage(state, input, FIXED_DT);
    expect(guide().moveZ).toBeLessThan(0);
    for (const command of [
      { ...right, moveZ: -1 }, { ...right, moveX: 0 }, { ...right, moveX: -1 }, { ...right, dash: true },
    ]) expect(guide(command)).toBe(command);
    p.dashTimer = 0.05;
    expect(guide()).toBe(right);
    p.dashTimer = 0;
    p.position.z = 14.85;
    expect(guide()).toBe(right);
    p.position.z = 14.525;
    const solid = { ...original, solidityAt: () => "solid" as const };
    state.terrain = { ...solid, queryCircle: () => ({ blocked: true, touchesUnloaded: false, contacts: [] }) };
    expect(guide()).toBe(right);
    state.terrain = { ...original, queryCircle: (...args) => ({ ...original.queryCircle(...args), touchesUnloaded: true }) };
    expect(guide()).toBe(right);
    state.terrain = { ...original, solidityAt: (x,z) => z < 14 ? "empty" : original.solidityAt(x, z) };
    expect(guide()).toBe(right);
    state.terrain = { ...original, solidityAt: (x,z) => z < 14 ? "unloaded" : original.solidityAt(x, z) };
    expect(guide()).toBe(right);
    state.terrain = original;
    p.position = { x: 15.5, y: 0, z: 15.55 };
    expect(guide()).toBe(right);
  });
});
