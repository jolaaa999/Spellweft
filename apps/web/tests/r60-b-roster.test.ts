import { describe, expect, it } from "vitest";
import {
  createCombatState, drainEvents, pauseRun, pendingTelegraphs, resumeRun, spawnEnemy, stepCombat,
  surfaceKey, SURFACE_SIZE, vec3, type CombatState, type EnemyState, type InputCommand, type SurfaceKind,
} from "@spellweft/combat-core";
import { ENEMY_ROSTER } from "@spellweft/game-data";
import { preparePack, regularHint, regularTechnique } from "../src/game/expedition/roster";
import { assertEnemy } from "../src/game/save/providers/combatActors";
import { createCombatProvider } from "../src/game/save/providers/combatEntities";
import { createRig, FIXED_DT, makeWeapon } from "./support";

const roster = ["enemy.chaser", "enemy.slime", "enemy.hexer", "enemy.archer", "enemy.mage"];
const idle: InputCommand = { moveX: 0, moveZ: 0, dash: false, cast: {
  mode: "manual", wantsToFire: false, aimSource: "manual", aimDirection: vec3(1, 0, 0), targetId: null,
} };
function arena(arenaHalfSize = 32) {
  return createCombatState({ weapon: makeWeapon(["spell.spark_bolt"]), arenaHalfSize,
    run: { seed: 60, progressionEnabled: true }, spawn: null });
}
function floor(s: CombatState, p: { x: number; z: number }, kind: SurfaceKind) {
  const x = Math.floor(p.x / SURFACE_SIZE), z = Math.floor(p.z / SURFACE_SIZE);
  s.surfaces.set(surfaceKey(x, z), { kind, x, z, volume: 1, power: 1, id: 1,
    bornAt: s.time, expiresAt: s.time + 3, spellId: "spell.fireball" });
}
function prime(e: EnemyState) {
  // 普通招尚在冷却末尾，新招刚好就绪。出手和落点仍交给真实固定步。
  e.ai.cooldowns.fill(.2);
  e.ai.cooldowns[e.attacks.length - 1] = 0;
  e.ai.comboStep = 1;
}
function advance(s: CombatState, biome: string, frames: number, command = idle) {
  for (let i = 0; i < frames; i++) {
    preparePack(s, biome, 1, false);
    stepCombat(s, command, FIXED_DT);
  }
}

describe("实战普通敌人的环境招式", () => {
  it.each(roster)("%s 与同类精英仅强化自身一次，保留真实基础招式、冷却和血量比例", id => {
    for (const suffix of ["", ".elite"]) {
      const s = arena();
      const source = { ...ENEMY_ROSTER[id], id: id + suffix };
      const e = spawnEnemy(s, source, vec3(9, 0, 0));
      const peer = spawnEnemy(arena(), source, vec3(8, 0, 0));
      const before = structuredClone(e);
      const original = structuredClone(ENEMY_ROSTER[id]);
      e.hp *= .45;
      preparePack(s, "mine", 3, false);
      expect(e.maxHp / before.maxHp).toBeGreaterThanOrEqual(1.1);
      expect(e.maxHp / before.maxHp).toBeLessThanOrEqual(1.25);
      expect(e.hp / e.maxHp).toBeCloseTo(.45);
      expect(e.speed / before.speed).toBeCloseTo(1.1);
      expect(e.params).not.toBe(peer.params);
      expect(peer.params).toEqual(before.params);
      expect(e.attacks.slice(0, -1)).toEqual(before.attacks);
      expect(e.ai.cooldowns.slice(0, -1)).toEqual(before.ai.cooldowns);
      const next = e.attacks.at(-1)!;
      expect(next.id.startsWith("pack.")).toBe(true);
      expect(next.windup).toBeGreaterThan(.7);
      expect(regularTechnique(source.id)).toMatchObject({ id: next.id, seconds: next.windup, shape: next.shape });
      expect(regularHint(source.id)).toBeTruthy();
      if (next.projectile) expect(next.projectile.damage).toBe(next.damage);
      if (next.kind === "rush") expect(next.telegraphRadius).toBeCloseTo(next.dashDuration! * next.dashSpeed!);
      assertEnemy(e);
      const stamp = structuredClone(e);
      preparePack(s, "ice", 1, true);
      expect(e).toEqual(stamp);
      expect(ENEMY_ROSTER[id]).toEqual(original);
    }
  });

  it("不接管守卫、队长、猎物、未知敌人、死亡或正在攻击的单位；暂停时不改实体", () => {
    const s = arena();
    for (const id of ["enemy.crystal_brute", "enemy.fungal_queen", "enemy.guardian"]) {
      spawnEnemy(s, ENEMY_ROSTER[id], vec3(10, 0, 0));
    }
    for (const id of ["enemy.elite_forest", "enemy.chaser.elite.elite", "toString"]) {
      spawnEnemy(s, { ...ENEMY_ROSTER["enemy.chaser"], id }, vec3(7, 0, 0));
      expect(regularHint(id)).toBeUndefined();
    }
    const dead = spawnEnemy(s, ENEMY_ROSTER["enemy.slime"], vec3(8, 0, 0));
    dead.alive = false;
    const charging = spawnEnemy(s, ENEMY_ROSTER["enemy.hexer"], vec3(9, 0, 0));
    charging.windupTimer = .3;
    const before = structuredClone(s.enemies);
    preparePack(s, "ice", 2, false);
    expect(s.enemies).toEqual(before);
    charging.windupTimer = 0;
    pauseRun(s);
    const count = charging.attacks.length;
    preparePack(s, "forest", 3, true);
    expect(charging.attacks).toHaveLength(count);
    resumeRun(s);
    preparePack(s, "forest", 3, true);
    expect(charging.attacks).toHaveLength(count + 1);
  });

  it.each([
    ["enemy.chaser", 3.4, "oil", "line"],
    ["enemy.slime", 7.9, "water", "line"],
    ["enemy.hexer", 8, "rime", "ring"],
    ["enemy.mage", 8, "fume", "fan"],
  ] as const)("%s 只在有条件的地表触发，清掉地表不取消既有预警", (id, range, kind, shape) => {
    const s = arena();
    const e = spawnEnemy(s, ENEMY_ROSTER[id], vec3(range, 0, 0));
    preparePack(s, "frontier", 1, false);
    prime(e);
    preparePack(s, "frontier", 1, false);
    expect(e.ai.cooldowns.at(-1)).toBeGreaterThan(0);
    prime(e);
    floor(s, id === "enemy.hexer" ? s.player.position : e.position, kind);
    advance(s, "frontier", 1);
    expect(e.ai.attackSpecId).toBe(regularTechnique(id)?.id);
    expect(s.events.find(event => event.type === "enemy-telegraph")).toMatchObject({ shape });
    s.surfaces.clear();
    advance(s, "frontier", 9);
    expect(e.windupTimer).toBeGreaterThan(0);
    expect(e.ai.attackSpecId).toBe(regularTechnique(id)?.id);
  });

  it("群系、同伴与地形共同决定出招，未知区域不能充当掩体", () => {
    const s = arena();
    const archer = spawnEnemy(s, ENEMY_ROSTER["enemy.archer"], vec3(10, 0, 0));
    preparePack(s, "mine", 1, false);
    let solid = false;
    s.terrain = {
      solidityAt: () => solid ? "solid" : "unloaded",
      castRay: () => null,
      queryCircle: () => ({ blocked: false, touchesUnloaded: false, contacts: [] }),
      damageCell: () => ({ remaining: 0, removed: false }),
      explode: () => ({ cellsRemoved: 0, incomplete: false }),
    };
    prime(archer);
    preparePack(s, "mine", 1, false);
    expect(archer.ai.cooldowns.at(-1)).toBeGreaterThan(0);
    solid = true;
    prime(archer);
    advance(s, "mine", 1);
    expect(s.events.find(event => event.type === "enemy-telegraph")).toMatchObject({ shape: "fan", count: 2 });
    s.terrain = null;
    const mage = spawnEnemy(s, ENEMY_ROSTER["enemy.mage"], vec3(8, 0, 0));
    preparePack(s, "ruins", 1, false);
    prime(mage);
    advance(s, "ruins", 1);
    expect(mage.ai.attackSpecId).toBe("pack.mage.cluster");
  });

  it("普通怪群的新招蓄力上限为两个，遭遇战为一个，常规招不受此上限影响", () => {
    for (const encounter of [false, true]) {
      const s = arena();
      for (let n = 0; n < 5; n++) spawnEnemy(s, ENEMY_ROSTER["enemy.archer"], vec3(10, 0, n));
      preparePack(s, "ice", 1, encounter);
      s.enemies.forEach(prime);
      preparePack(s, "ice", 1, encounter);
      stepCombat(s, idle, FIXED_DT);
      expect(s.enemies.filter(e => e.ai.attackSpecId === "pack.archer.fork")).toHaveLength(encounter ? 1 : 2);
      expect(s.enemies[4].ai.cooldowns[0]).toBeCloseTo(.2 - FIXED_DT);
    }
  });

  it("自然接敌产生长冲预警，原地停留受伤，沿侧面移动可以避开", () => {
    for (const evade of [false, true]) {
      const s = arena();
      const e = spawnEnemy(s, ENEMY_ROSTER["enemy.slime"], vec3(11.2, 0, 0));
      for (let i = 0; i < 180 && !e.windupTimer; i++) advance(s, "forest", 1);
      expect(e.ai.attackSpecId).toBe("pack.slime.slide");
      expect(s.player.hp).toBe(s.player.maxHp);
      advance(s, "forest", Math.ceil(1.8 / FIXED_DT), { ...idle, moveZ: evade ? 1 : 0 });
      expect(s.player.hp < s.player.maxHp).toBe(!evade);
    }
  });

  it("存读恢复既有专招、预警锁定、生命和冷却，不重复强化", async () => {
    const { target } = createRig();
    const s = target.combat = arena(target.world.halfExtent());
    const e = spawnEnemy(s, ENEMY_ROSTER["enemy.hexer"], vec3(8, 0, 0));
    preparePack(s, "abyss", 2, false);
    prime(e);
    advance(s, "abyss", 6);
    drainEvents(s);
    const warning = pendingTelegraphs(s);
    expect(warning).toHaveLength(1);
    expect(e.ai.attackSpecId).toBe("pack.hexer.sigil");
    const provider = createCombatProvider(target);
    const ctx = { runId: target.runId, simulationTick: s.tick };
    const data = await provider.capture({ ...ctx, captureId: "pack", startedAt: 0 });
    expect(provider.validate!(data).ok).toBe(true);
    target.scratch.world = target.world;
    target.scratch.weapon = s.weapon;
    await provider.restore!({ data, providerId: provider.id, providerVersion: provider.version, simulationTick: s.tick },
      { ...ctx, revision: 1, warnings: [] });
    const loaded = target.scratch.combat!;
    preparePack(loaded, "forest", 3, true);
    expect(pendingTelegraphs(loaded)).toEqual(warning);
    expect(loaded.enemies[0]).toEqual(e);
    expect(loaded.enemies[0].attacks).not.toBe(e.attacks);
    // 恢复后的第一次空闲帧也要识别持久标记。
    advance(loaded, "forest", Math.ceil(1.15 / FIXED_DT));
    const after = loaded.enemies[0];
    expect(after.maxHp).toBe(e.maxHp);
    expect(after.attacks).toEqual(e.attacks);
    expect(after.ai.cooldowns).toHaveLength(e.attacks.length);
  });
});
