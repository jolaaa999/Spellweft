import {
  BUILD_PRESETS,
  SPELLS,
  SPELL_ENGINE_BUILDS,
  WANDS,
  WAND_PRESETS,
  presetWand,
} from "@spellweft/game-data";
import {
  createWandState,
  previewWandCycle,
  type SpellCatalog,
  type WandBuild,
  type WandDefinition,
} from "@spellweft/spell-core";
import {
  createCombatState,
  drainEvents,
  spawnEnemy,
  stepCombat,
  vec3,
  type CombatEvent,
  type CombatState,
  type EnemyDefinition,
} from "@spellweft/combat-core";
import { describe, expect, it } from "vitest";

/**
 * 「预览 = 实际」的跨层契约（第 43 轮 B2 审核重点）。
 *
 * 为什么必须跨层：预览（preview.ts）与真实战斗（combat-core/combat.ts 的 tryCast）
 * 各自持有一次 evaluateCast 的调用现场。只要两边传进去的 (build, wand, state, time)
 * 有任何一处不一致，玩家在法杖编辑器里看到的展开结果就会和实际打出来的不同。
 * 这里用真实战斗事件流断言两者一致，而不是各测一遍。
 */

const catalog: SpellCatalog = SPELLS;

/** 血厚到打不死的木桩：只为读伤害与元素反应，不关心击杀 */
const dummy: EnemyDefinition = {
  id: "enemy.parity-dummy",
  name: "契约木桩",
  maxHp: 1000000,
  radius: 0.9,
  speed: 0,
  attackDamage: 0,
  attackRange: 0,
  attackCooldown: 99,
  behavior: "melee",
  xp: 1,
  color: "#ffffff",
};

interface Case {
  id: string;
  wand: WandDefinition;
  slots: (string | null)[];
}

/** 把注册表里所有「玩家真能装出来」的构筑都拉进来，避免只测一帆风顺的那一组 */
function allCases(): Case[] {
  const cases: Case[] = [];
  for (const preset of BUILD_PRESETS) {
    cases.push({ id: "preset:" + preset.id, wand: presetWand(preset), slots: preset.slots });
  }
  for (const build of SPELL_ENGINE_BUILDS) {
    const wand = WANDS[build.wandId];
    if (!wand) continue;
    cases.push({ id: "engine:" + build.id, wand, slots: build.slots });
  }
  for (const preset of WAND_PRESETS) {
    const wand = WANDS[preset.build.wandId];
    if (!wand) continue;
    cases.push({ id: "wandpreset:" + preset.id, wand, slots: preset.build.slots });
  }
  // 每根法杖都必须能装出可运行的构筑（含 Always Cast 的 chantry / croupier）
  for (const [wandId, wand] of Object.entries(WANDS)) {
    cases.push({
      id: "wand:" + wandId,
      wand,
      slots: ["spell.spark_bolt", "spell.icicle", "spell.double", "spell.fireball", "spell.trigger"],
    });
  }
  return cases;
}

interface CombatSample {
  manaCost: number;
  projectileCount: number;
  element: string | null;
  damage: number;
  reactions: string[];
}

function makeState(item: Case): CombatState {
  const build: WandBuild = { wandId: item.wand.id, slots: item.slots };
  const state = createCombatState({
    weapon: { catalog, wand: item.wand, build, state: createWandState(item.wand) },
    arenaHalfSize: 20,
  });
  spawnEnemy(state, dummy, vec3(6, 0, 0));
  return state;
}

/** 对准 +X 方向的木桩持续开火，收集真实战斗事件（不读任何预览侧数据） */
function runCombat(state: CombatState, steps: number): CombatEvent[] {
  const collected: CombatEvent[] = [];
  for (let i = 0; i < steps; i += 1) {
    stepCombat(
      state,
      {
        moveX: 0,
        moveZ: 0,
        dash: false,
        cast: {
          wantsToFire: true,
          aimDirection: vec3(1, 0, 0),
          targetId: null,
          aimSource: "manual",
          mode: "manual",
        },
      },
      1 / 60,
    );
    collected.push(...drainEvents(state));
  }
  return collected;
}

function samplesOf(events: CombatEvent[]): CombatSample[] {
  const casts: CombatSample[] = [];
  for (const event of events) {
    if (event.type === "cast") {
      casts.push({
        manaCost: event.manaCost,
        projectileCount: event.projectileCount,
        element: event.element,
        damage: 0,
        reactions: [],
      });
      continue;
    }
    const current = casts[casts.length - 1];
    if (!current) continue;
    if (event.type === "element-reaction") {
      current.reactions.push(event.kind);
      current.damage += event.damage;
    } else if (event.type === "projectile-hit") {
      current.damage += event.damage;
    }
  }
  return casts;
}

function previewOf(item: Case) {
  return previewWandCycle({
    wand: item.wand,
    build: { wandId: item.wand.id, slots: item.slots },
    catalog,
  });
}

describe("预览 = 实际：真实战斗事件流与预览展开逐次对齐", () => {
  for (const item of allCases()) {
    it(item.id + " 每次施法的法力 / 投射物数 / 首元素与预览一致", () => {
      const preview = previewOf(item);
      const casts = samplesOf(runCombat(makeState(item), 420));

      expect(preview.casts.length).toBeGreaterThan(0);
      expect(casts.length).toBeGreaterThan(0);

      const pairs = Math.min(preview.casts.length, casts.length);
      for (let i = 0; i < pairs; i += 1) {
        const shown = preview.casts[i];
        const real = casts[i];
        expect(real.projectileCount, item.id + " 第 " + (i + 1) + " 次施法投射物数").toBe(
          shown.projectiles.length,
        );
        expect(Math.abs(real.manaCost - shown.manaCost)).toBeLessThan(0.01);
        expect(real.element).toBe(shown.projectiles[0]?.element ?? null);
      }
    });
  }
});

/** 三套可获得构筑在真实战斗里的差异（不是单测里的数字，是事件流里打出来的） */
describe("构筑差异：真实战斗里必须打得出差别", () => {
  const summary = BUILD_PRESETS.map((preset) => {
    const item: Case = { id: preset.id, wand: presetWand(preset), slots: preset.slots };
    const casts = samplesOf(runCombat(makeState(item), 600));
    const damage = casts.reduce((sum, cast) => sum + cast.damage, 0);
    const reactions = casts.flatMap((cast) => cast.reactions);
    return {
      id: preset.id,
      casts: casts.length,
      damage: Math.round(damage * 10) / 10,
      reactions,
      manaPerCast: casts.length === 0 ? 0 : casts.reduce((s, c) => s + c.manaCost, 0) / casts.length,
      projectilesPerCast:
        casts.length === 0 ? 0 : casts.reduce((s, c) => s + c.projectileCount, 0) / casts.length,
    };
  });

  it("三套构筑的伤害 / 出手数 / 元素反应不全相同", () => {
    const signatures = summary.map(
      (item) => item.id + "|" + item.damage + "|" + item.casts + "|" + item.reactions.join(","),
    );
    expect(new Set(signatures).size).toBe(summary.length);
  });

  it("至少一套构筑在真实战斗里打出元素反应", () => {
    const total = summary.reduce((sum, item) => sum + item.reactions.length, 0);
    expect(total).toBeGreaterThan(0);
  });
});
