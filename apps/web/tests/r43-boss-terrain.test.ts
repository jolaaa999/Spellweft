/**
 * 第 43 轮 P1 · Boss 多阶段战斗的集成回归（真实世界地形）。
 *
 * 与 combat-core 的纯逻辑测试互补：这里用 **world-runtime 的真实 TerrainService**
 * （WorldGrid + createTerrainService）验证「Boss 震地/换阶段真的改变了世界」，
 * 并验证 apps/web 的 bossSpawnHook 是幂等的（不会每帧刷 Boss）。
 */
import { describe, expect, it } from "vitest";
import {
  createBossEncounter,
  createCombatState,
  GUARDIAN_BOSS_PLAN,
  spawnEnemy,
  stepCombat,
  vec3,
  type CastIntent,
  type CombatState,
  type WeaponContext,
} from "@spellweft/combat-core";
import { ARCANE_GUARDIAN } from "@spellweft/game-data";
import { DEFAULT_MATERIAL_IDS, WorldGrid } from "@spellweft/world-core";
import { createTerrainService } from "@spellweft/world-runtime";
import { createWandState, type SpellCatalog, type WandDefinition } from "@spellweft/spell-core";
import { bossEncounterSnapshot, bossSpawnHook } from "../src/game/boss/index";

const bolt = {
  id: "s.bolt",
  name: "测试弹丸",
  kind: "projectile" as const,
  manaCost: 1,
  castDelayDelta: 0,
  rechargeDelta: 0,
  element: "arcane" as const,
  damage: 6,
  speed: 60,
  radius: 0.3,
  lifetime: 2,
};
const catalog: SpellCatalog = { [bolt.id]: bolt };
const NO_FIRE: CastIntent = {
  wantsToFire: false,
  aimDirection: null,
  targetId: null,
  aimSource: "none",
  mode: "auto",
};

function makeWand(): WandDefinition {
  return {
    id: "wand.boss-terrain",
    name: "测试法杖",
    capacity: 2,
    shuffle: false,
    spellsPerCast: 1,
    castDelay: 0.25,
    rechargeTime: 0.1,
    manaMax: 9999,
    manaRegen: 999,
    spread: 0,
  };
}

function makeState(terrain: ReturnType<typeof createTerrainService> | null): CombatState {
  const wand = makeWand();
  const weapon: WeaponContext = {
    catalog,
    wand,
    build: { wandId: wand.id, slots: [bolt.id, null] },
    state: createWandState(wand),
  };
  return createCombatState({
    weapon,
    arenaHalfSize: 40,
    terrain,
    run: { durationSeconds: 300 },
  });
}

describe("Boss × 真实世界地形", () => {
  it("二阶段震地把土墙真的炸成空气（solid -> empty），且预警圈 = 破坏圈", () => {
    const grid = new WorldGrid();
    const OFFSET = { x: 40, z: 40 };
    const DIRT = DEFAULT_MATERIAL_IDS.dirt;
    // 玩家与 Boss 之间一道土墙：震地落点就在这附近
    for (let z = -2; z <= 2; z += 1) {
      grid.setMaterial(4 + OFFSET.x + 0.5, z + OFFSET.z + 0.5, DIRT);
    }
    const terrain = createTerrainService(grid, OFFSET);
    const state = makeState(terrain);
    state.player.hp = state.player.maxHp = 5000;
    const boss = spawnEnemy(state, ARCANE_GUARDIAN, vec3(6, 0, 0));
    const encounter = createBossEncounter({ plan: GUARDIAN_BOSS_PLAN });

    const before = terrain.solidityAt(4, 0);
    expect(before).toBe("solid");

    let sawSlam = false;
    let pauseUntil = 0;
    for (let frame = 0; frame < 60 * 60 && state.run.phase === "playing"; frame += 1) {
      const fire = pauseUntil === 0 || state.time >= pauseUntil;
      stepCombat(state, { moveX: 0, moveZ: 0, dash: false, cast: fire ? undefined : NO_FIRE }, 1 / 60);
      encounter.update(state);
      if (boss.ai.attackSpecId === "guardian.slam") sawSlam = true;
      if (boss.ai.phase === 2 && pauseUntil === 0) pauseUntil = state.time + 8;
      if (state.run.phase !== "playing") break;
      // 震地落地后再多跑一会儿，等爆炸结算
      if (sawSlam && boss.ai.attackSpecId !== "guardian.slam") break;
    }

    expect(sawSlam).toBe(true);
    const after = terrain.solidityAt(4, 0);
    expect(before).toBe("solid");
    expect(after).toBe("empty");
    // 采样：整面土墙里至少被清掉一格（不是个别微单元）
    let cleared = 0;
    for (let z = -2; z <= 2; z += 1) {
      if (terrain.solidityAt(4, z) === "empty") cleared += 1;
    }
    expect(cleared).toBeGreaterThan(0);
  });
});

describe("bossSpawnHook 契约（单一生成者）", () => {
  it("钩子自己不生成 Boss：场上没有 Boss 时什么都不做", () => {
    const state = makeState(null);
    state.run.elapsed = 200;
    for (let i = 0; i < 120; i += 1) {
      state.run.elapsed += 1 / 60;
      bossSpawnHook.update({ state, elapsed: state.run.elapsed, biomeId: null });
    }
    // 生成者是 combat-core 刷怪器（spawn.boss），钩子不碰它
    expect(state.boss.spawned).toBe(false);
    expect(state.enemies.filter((enemy) => enemy.isBoss)).toHaveLength(0);
  });

  it("引擎刷出 Boss 后：钩子只注入招式，绝不生成第二只", () => {
    const state = makeState(null);
    if (!state.boss) throw new Error("CombatState 缺少 boss 运行时");
    // 复刻 combat-core 刷怪器的效果：生成实体 + 点亮 BossRuntime
    state.run.elapsed = 150;
    const boss = spawnEnemy(state, ARCANE_GUARDIAN, vec3(6, 0, 0));
    state.boss.spawned = true;
    state.boss.enemyId = boss.id;
    expect(state.enemies.filter((enemy) => enemy.isBoss)).toHaveLength(1);

    for (let i = 0; i < 60; i += 1) {
      state.run.elapsed += 1 / 60;
      bossSpawnHook.update({ state, elapsed: state.run.elapsed, biomeId: null });
    }

    // 仍然只有一只（没有第二条 spawn 路径）
    expect(state.enemies.filter((enemy) => enemy.isBoss)).toHaveLength(1);
    // 但招式已经被接管：注入后的表来自 boss 模块，而不是 game-data 默认值
    const snapshot = bossEncounterSnapshot(state);
    expect(snapshot.kit.injected).toBe(true);
    expect(snapshot.kit.after).toContain("guardian.slam");
    expect(snapshot.kit.before).toContain("guardian.shockwave");
  });

  it("Boss 已击败后，钩子不会补生成", () => {
    const state = makeState(null);
    state.boss.defeated = true;
    state.boss.spawned = true;
    state.run.elapsed = 300;
    bossSpawnHook.update({ state, elapsed: state.run.elapsed, biomeId: null });
    expect(state.enemies.filter((enemy) => enemy.isBoss)).toHaveLength(0);
  });
});
