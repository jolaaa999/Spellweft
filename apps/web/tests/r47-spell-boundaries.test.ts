import { describe, expect, it } from "vitest";
import { drainEvents, spawnEnemy, stepCombat, vec3, type CombatState } from "@spellweft/combat-core";
import { DEFAULT_MATERIAL_IDS, WorldGrid } from "@spellweft/world-core";
import { createTerrainService } from "@spellweft/world-runtime";
import { PRACTICE_WAND, SpellTrial } from "../src/hub/trial/trial";
import { previewLoadout } from "../src/hub/components/wand/loadout";

function trial(cards: string[], x: number, wall = false) {
  const { state } = new SpellTrial(wall ? "wall" : "rank", PRACTICE_WAND, cards.map(id => "spell." + id));
  state.enemies.length = 0;
  state.player.position = vec3(x, 0, 0.5);
  return state;
}

function fire(state: CombatState, frames: number) {
  for (let i = 0; i < frames; i++) {
    stepCombat(state, {
      moveX: 0, moveZ: 0, dash: false,
      cast: { wantsToFire: i === 0, aimDirection: vec3(1, 0, 0), targetId: null, aimSource: "manual", mode: "manual" },
    }, 1 / 60);
  }
  return drainEvents(state);
}

function post(state: CombatState, x: number, z = 0.5) {
  return spawnEnemy(state, {
    id: "target.opaque", name: "石靶", maxHp: 100, speed: 0, radius: 0.48, attackDamage: 0,
    attackCooldown: 100, attackRange: 0.1, color: "#fff", behavior: "melee", xp: 0,
  }, vec3(x, 0, z));
}

describe("实战飞行边界", () => {
  it("光束停在第一处未加载边界，后面的触发时刻无效", () => {
    const s = trial(["straight_edge", "fuse_braid", "spark_bolt", "icicle"], 15);
    const events = fire(s, 1);
    const stop = events.find(e => e.type === "terrain-hit");
    expect(stop?.blockedByUnloaded).toBe(true);
    expect(stop?.position.x).toBeCloseTo(16);
    expect(events.find(e => e.type === "weave-beam")?.position.x).toBeCloseTo(16);
    expect(events.some(e => e.type === "trigger-activated")).toBe(false);
    expect(s.projectiles).toHaveLength(0);
  });

  it("触发时刻在边界之前仍在已加载侧释放一次", () => {
    const s = trial(["straight_edge", "fuse_braid", "spark_bolt", "icicle"], 8);
    const events = fire(s, 1);
    expect(events.filter(e => e.type === "trigger-activated")).toHaveLength(1);
    expect(s.projectiles).toHaveLength(2);
    for (const p of s.projectiles) {
      expect(p.position.x).toBeLessThan(16);
      expect(s.terrain!.solidityAt(p.position.x, p.position.z)).toBe("empty");
    }
  });

  it("网格保留未知区之后的命中供诊断，战斗适配层遇到第一个缺口即停止", () => {
    const grid = new WorldGrid({ chunkSize: 16, cellSize: 1 });
    grid.ensureChunk(0, 0);
    grid.ensureChunk(2, 0);
    grid.setMaterial(32.5, 0.5, DEFAULT_MATERIAL_IDS.rock);
    const ray = grid.castTerrainRay({ x: 15, z: 0.5 }, { x: 9, z: 0 }, 30);
    expect(ray.hit?.distance).toBeCloseTo(17);
    expect(ray.crossedUnloaded).toBe(true);
    const terrain = createTerrainService(grid, { x: 8, z: 0 });
    const cross = terrain.castRay({ x: 7, z: 0.5 }, { x: 9, z: 0 }, 30);
    expect(cross).toMatchObject({ x: 8, distance: 1, crossedUnloaded: true });
    const start = terrain.castRay({ x: 10, z: 0.5 }, { x: -1, z: 0 }, 30);
    expect(start).toMatchObject({ x: 10, distance: 0, crossedUnloaded: true });
    const diagonal = terrain.castRay({ x: -7, z: 2 }, { x: -4, z: 3 }, 30);
    expect(diagonal?.distance).toBeCloseTo(1.25);
    expect(diagonal?.x).toBeCloseTo(-8);
    expect(diagonal?.z).toBeCloseTo(2.75);
  });

  it("宽弹接触半径先过墙时仍不能伤害墙后靶子", () => {
    const s = trial(["wide_loom", "ash_kite"], -2, true);
    const target = post(s, 1.49);
    expect(s.terrain!.queryCircle(1.49, 0.5, 0.48).blocked).toBe(false);
    fire(s, 7);
    expect(s.terrain!.solidityAt(0.5, 0.5)).toBe("solid");
    expect(target.hp).toBe(100);
  });

  it("同一面墙前的靶子仍被正常击中", () => {
    const s = trial(["wide_loom", "ash_kite"], -3, true);
    const target = post(s, -0.49);
    fire(s, 7);
    expect(target.hp).toBeLessThan(100);
  });
});

describe("充能与施法间隔同步", () => {
  it.each([["quick_wind"], ["long_rest"], ["quick_wind", "long_rest"], []].map(ids => ({ ids })))(
    "配方 $ids 的循环与连续试射相差至多一步", ({ ids }) => {
      const slots = [...ids, "spark_bolt"].map(id => "spell." + id);
      const s = new SpellTrial("rank", PRACTICE_WAND, slots);
      const preview = previewLoadout(PRACTICE_WAND, slots);
      const times: number[] = [];
      for (let frame = 0; frame < 120 && times.length < 2; frame++) {
        if (s.step(vec3(1, 0, 0), true).some(e => e.type === "cast")) times.push(s.state.run.tick);
      }
      expect(times).toHaveLength(2);
      expect(Math.abs(preview.cycleSeconds - (times[1]! - times[0]!) / 60)).toBeLessThan(0.017);
    });
});
