import { describe, expect, it } from "vitest";
import { createWandState, evaluateCast, previewWandCycle, type PlannedProjectile } from "@spellweft/spell-core";
import { APPRENTICE_WAND, generateWandLoot, SPELLS, STARTING_SLOTS, UPGRADE_POOL, WEAVE_SPELLS } from "../src";

const library = Object.values(SPELLS);
const core = ["spell.spark_bolt", "spell.spitter", "spell.icicle", "spell.rubber", "spell.spark", "spell.thorn"];
function cast(slots: string[], mana = APPRENTICE_WAND.manaMax) {
  const wand = { ...APPRENTICE_WAND, capacity: slots.length };
  return evaluateCast({
    build: { wandId: wand.id, slots }, wand, catalog: SPELLS, time: 0,
    state: { ...createWandState(wand), mana },
  });
}

// 资源花费、名称和数值之外，每个弹体或触发器都需要有独特的战术机制。
function identity(p: PlannedProjectile) {
  return JSON.stringify({
    element: p.element, weave: p.weave, explosion: !!p.explosion, conditions: p.onHit?.conditions,
    payload: p.onHit?.projectiles.length,
  });
}

describe("星织法术库", () => {
  it("每个 id 与名称唯一，五系各有 12 种原创投射物，七种轨迹与六种场齐全", () => {
    expect(library.length).toBeGreaterThanOrEqual(160);
    expect(library.length).toBe(17 + WEAVE_SPELLS.length);
    expect(new Set(library.map(spell => spell.name)).size).toBe(library.length);
    const shots = WEAVE_SPELLS.filter(s => s.kind === "projectile");
    for (const element of ["fire", "ice", "lightning", "poison", "arcane"]) {
      expect(shots.filter(s => s.element === element).length).toBeGreaterThanOrEqual(12);
    }
    expect(new Set(shots.map(s => s.weave?.motion).filter(Boolean)).size).toBe(7);
    expect(new Set(shots.map(s => s.weave?.field).filter(Boolean)).size).toBe(6);
    expect(new Set(WEAVE_SPELLS.flatMap(s => s.kind === "trigger" ? [s.hook] : [])).size).toBe(3);
    expect(new Set(WEAVE_SPELLS.flatMap(s => s.kind === "multicast" ? [s.formation?.kind] : [])).size).toBe(3);
  });

  it("逐张用真实解释器展开，旧杖付得起基本搭配，载荷有内容，排除仅换名或调数字的弹体", () => {
    const signatures = new Set<string>();
    for (const spell of library) {
      expect(SPELLS[spell.id]).toBe(spell);
      expect(spell.id).toMatch(/^spell\.[a-z0-9_]+$/);
      expect(spell.description).toMatch(/[\u4e00-\u9fff]/);
      const count = spell.kind === "multicast" ? spell.drawCount + 1 :
        spell.kind === "trigger" ? spell.payloadDraws : spell.kind === "modifier" ? 1 : 0;
      const slots = [spell.id, ...core.slice(0, count)];
      const result = cast(slots);
      expect(result.ok, spell.id).toBe(true);
      expect(result.plan.budget.exhausted).toBeNull();
      expect(result.plan.manaCost).toBe(slots.reduce((sum, id) => sum + SPELLS[id].manaCost, 0));
      const [shot] = result.plan.projectiles;
      if (spell.kind === "projectile" || spell.kind === "trigger") {
        expect(shot.damage).toBeGreaterThan(0);
        expect(shot.speed).toBeGreaterThan(0);
        expect(shot.lifetime).toBeGreaterThan(0);
        expect(shot.weave).toEqual(spell.weave);
        if (WEAVE_SPELLS.includes(spell)) {
          expect(signatures.has(identity(shot)), spell.id).toBe(false);
          signatures.add(identity(shot));
        }
        if (spell.kind === "trigger") {
          expect(shot.onHit?.projectiles).toHaveLength(count);
          expect(shot.onHit?.hook).toBe(spell.hook);
        }
      } else if (spell.kind === "multicast") {
        expect(result.plan.projectiles).toHaveLength(count);
        if (spell.formation) {
          expect(new Set(result.plan.projectiles.map(p => JSON.stringify(p.weave))).size).toBe(count);
        }
      } else {
        expect(shot.appliedModifiers).toEqual([spell.id]);
        const { appliedModifiers: _, ...actual } = shot;
        const { appliedModifiers: __, ...plain } = cast([core[0]]).plan.projectiles[0];
        expect(actual).not.toEqual(plain);
      }
    }
  });

  it("负费用以实际账单结算且不突破法力上限，不足以支付整链则拒绝", () => {
    const source = WEAVE_SPELLS.find(s => s.manaCost < 0)!;
    const restored = cast([source.id, core[0]], 0);
    expect(restored.ok).toBe(true);
    expect(restored.state.mana).toBe(-source.manaCost - SPELLS[core[0]].manaCost);
    expect(cast([source.id, core[0]]).state.mana).toBe(APPRENTICE_WAND.manaMax);
    expect(cast([source.id, "spell.fireball"], 0).reason).toBe("no-mana");
  });

  it("所有新增卡可由升级获取，维持强化、开路和新法术各自的预算", () => {
    const ids = new Set(WEAVE_SPELLS.map(s => s.id));
    const pool = UPGRADE_POOL;
    const grants = pool.filter(s => s.effect.kind === "grant-spell" && ids.has(s.effect.spellId));
    expect(grants).toHaveLength(ids.size);
    expect(new Set(pool.map(s => s.id)).size).toBe(pool.length);
    const total = pool.reduce((sum, entry) => sum + entry.weight, 0);
    expect(grants.reduce((sum, entry) => sum + entry.weight, 0) / total).toBeGreaterThan(0.35);
    expect(pool.filter(e => e.repeatable).reduce((sum, e) => sum + e.weight, 0) / total).toBeGreaterThan(0.16);
    expect(pool.find(e => e.id === "upgrade.spell.quarry")!.weight / total).toBeGreaterThan(0.05);
    expect(grants.every(e => !e.repeatable && e.weight > 0)).toBe(true);
  });

  it("开局三发各自独立；掉落杖按原型可直接使用，连锁杖总有载荷，蓝量足够完成首轮", () => {
    const starter = previewWandCycle({ build: { wandId: APPRENTICE_WAND.id, slots: STARTING_SLOTS }, wand: APPRENTICE_WAND, catalog: SPELLS });
    expect(starter.casts).toHaveLength(3);
    const sampled = new Set<string>();
    for (let seed = 0; seed < 90; seed++) {
      const recipe = { seed, locationId: "test." + seed, danger: seed % 4, kind: ["ore_vein", "elite_nest", "hidden_vault"][seed % 3] };
      const loot = generateWandLoot(recipe);
      const { wand, slots } = loot;
      expect(loot).toEqual(generateWandLoot(recipe));
      expect(slots).toHaveLength(wand.capacity);
      const build = { wandId: wand.id, slots };
      const cycle = previewWandCycle({ build, wand, catalog: SPELLS });
      expect(cycle.casts.at(-1)?.endsCycle, wand.name).toBe(true);
      expect(cycle.casts.every(c => c.projectiles.length > 0)).toBe(true);
      expect(cycle.manaPerCycle).toBeLessThanOrEqual(wand.manaMax);
      if (loot.archetype === "chain") {
        expect(cycle.casts[0].projectiles.some(p => p.trigger?.projectiles.length)).toBe(true);
      }
      for (const slot of slots) if (slot && WEAVE_SPELLS.some(s => s.id === slot)) sampled.add(slot);
    }
    expect(sampled.size).toBeGreaterThanOrEqual(10);
  });
});

it("旧档 17 个法术的费用、节奏、弹体基础值及原始装配保持稳定", () => {
  // 取自第 46 轮的本仓库基线。依次是法力、施法及装填修正、直击、速度、半径、寿命。
  const baseline: Record<string, number[]> = {
    quarry: [18, 0, 0.333, 18, 19, 0.56, 1.33],
    spark_bolt: [5, 0.05, 0, 10, 28, 0.3, 1.07],
    spitter: [5, -0.017, 0, 12, 39, 0.5, 0.8],
    rubber: [5, -0.167, 0, 6, 23, 0.2, 2],
    heavy: [30, 0.117, 0, 30, 22, 0.63, 1.33],
    fireball: [70, 0, 0.833, 30, 20, 0.5, 1.87],
    trigger: [15, 0.05, 0, 10, 28, 0.3, 1.07],
    icicle: [8, 0, 0, 11, 34, 0.35, 1.6],
    bolt: [15, 0, 0, 26, 30, 0.5, 1.8],
    spark: [7, 0, 0, 8, 46, 0.28, 1.2],
    thorn: [9, 0.033, 0, 9, 32, 0.34, 1.5],
    spore: [24, 0.1, 0.333, 14, 22, 0.6, 2.2],
    homing: [50, 0, 0],
    haste: [40, 0, 0],
    sharpen: [5, 0.083, 0],
    double: [0, 0, 0],
    triple: [2, 0, 0],
  };
  for (const [key, expected] of Object.entries(baseline)) {
    const s = SPELLS["spell." + key];
    const values = [s.manaCost, s.castDelayDelta, s.rechargeDelta];
    if (s.kind === "projectile" || s.kind === "trigger") values.push(s.damage, s.speed, s.radius, s.lifetime);
    expect(values, s.id).toEqual(expected);
  }
  expect(cast(["spell.rubber"]).plan.projectiles[0].weave).toEqual({ bounces: 2 });
  expect(STARTING_SLOTS).toEqual(["spell.spark_bolt", "spell.spitter", "spell.rubber", null, null]);
});

it("守背旋转整组，不会把超出半周的弹束挤到同一方向", () => {
  const result = cast(["spell.compass_back", "spell.cardinal_star", ...core.slice(0, 4)]);
  const angles = result.plan.projectiles.map(p => p.weave?.angleOffset);
  expect(angles).toEqual([Math.PI, -Math.PI / 2, 0, Math.PI / 2]);
});

it("叠加额外抽取后，超宽平行编队压缩至八格内，射线仍然分离", () => {
  const result = cast(["spell.triple", "spell.floodgate", ...core]);
  const offsets = result.plan.projectiles.map(p => p.weave!.lateralOffset!);
  expect(new Set(offsets).size).toBe(6);
  expect(Math.max(...offsets)).toBeCloseTo(4);
  expect(Math.min(...offsets)).toBeCloseTo(-4);
  expect(offsets[1] - offsets[0]).toBeCloseTo(offsets[3] - offsets[2]);
});
