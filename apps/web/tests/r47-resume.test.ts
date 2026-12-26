import { describe, expect, it } from "vitest";
import {
  applyUpgrade, drainEvents, skillReadyIn, spawnEnemy, tryCastCharacterSkill, vec3,
  type CombatState, type SkillCastSpec,
} from "@spellweft/combat-core";
import { ARCANE_GUARDIAN } from "@spellweft/game-data";
import { adopt, createRig, tick, type Rig } from "./support";
import { createCombatProvider, type CombatSnapshot } from "../src/game/save/providers/combatEntities";
import { bossEncounterSnapshot, bossSpawnHook } from "../src/game/boss";

const cast = { wantsToFire: true, targetId: null, aimSource: "manual", mode: "manual",
  aimDirection: vec3(1, 0, 0) } as const;
const skill: SkillCastSpec = {
  id: "test.solar", slot: "Q", kind: "nova", damage: 1, radius: 1, speed: 0,
  count: 1, spread: 0, lifetime: 0, cooldown: 8, element: "fire", falloff: 0, manaCost: 0,
};
function hook(state: CombatState) {
  bossSpawnHook.update({ state, elapsed: state.run.elapsed, biomeId: null });
}
function setup() {
  const rig = createRig();
  const s = rig.target.combat;
  const guardian = spawnEnemy(s, ARCANE_GUARDIAN, vec3(s.player.position.x + 4, 0, s.player.position.z));
  hook(s);
  drainEvents(s);
  return { rig, s, guardian };
}
async function resume(rig: Rig) {
  const restored = await rig.service.loadLatest();
  if (!restored.ok || !restored.restored) throw Error("读档失败");
  adopt(rig, restored.restored);
  return rig.target.combat;
}
async function capture(rig: Rig) {
  const provider = createCombatProvider(rig.target);
  const data = await provider.capture({} as never) as CombatSnapshot;
  function restore(copy = data) {
    rig.target.scratch.world = rig.target.world;
    rig.target.scratch.weapon = rig.target.combat.weapon;
    provider.restore!({ data: copy } as never, { simulationTick: data.tick, warnings: [] } as never);
    return rig.target.scratch.combat!;
  }
  return { data, provider, restore };
}

describe("守卫战和技能的读档连续性", () => {
  function frame(rig: Rig, ambush = false) {
    const state = rig.target.combat;
    if (state.run.phase === "levelup") {
      if (!applyUpgrade(state, state.run.offer![0]!.id).ok) throw Error("升级失败");
    }
    if (state.run.phase !== "playing") throw Error("过早结束 " + state.run.phase);
    // 两条分支接受同一轮致命敌弹，重放不依赖某套法杖恰好在 150 秒前被击败。
    // 仍走真实碰撞、无敌帧、减伤和阵亡。未碰触 HP 或终局标记。
    if (ambush && state.run.tick >= 7200 && state.run.tick % 60 === 0) {
      state.projectiles.push({
        id: state.nextProjectileId++, owner: "enemy", spellId: "enemy.bolt", element: "arcane",
        position: { ...state.player.position, y: 1 }, velocity: vec3(0, 0, 14), radius: 0.35,
        lifetime: 3, age: 0, damage: 1000, alive: true, homing: false, payload: null,
        triggered: false, chain: 0, explosion: null,
      });
    }
    tick(rig, 1);
    hook(state);
    state.events.length = 0;
  }
  const signature = (s: CombatState) => ({
    tick: s.tick, runTick: s.run.tick, rng: s.run.rng, next: s.nextEnemyId, boss: { ...s.boss },
    hp: s.player.hp, kills: s.run.kills, phase: s.run.phase,
    ids: s.enemies.filter(e => e.isBoss && e.alive).map(e => e.id),
  });

  it("双法术站桩，存读后逐帧重现升级池扩充后的阵亡过程", async () => {
    const rig = createRig({ slots: ["spell.blood_briar", "spell.red_tithe"] });
    const state = rig.target.combat;
    while (state.run.tick < 4000) frame(rig);
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    const trace = [];
    while (state.run.phase !== "gameover" && state.run.tick < 9000) {
      frame(rig, true);
      trace.push(signature(state));
    }
    expect(trace.length).toBeGreaterThan(500);
    expect(trace.at(-1)).toMatchObject({ phase: "gameover", hp: 0, ids: [] });
    const loaded = await resume(rig);
    expect(loaded.run.tick).toBe(4000);
    for (const sample of trace) {
      frame(rig, true);
      expect(signature(loaded)).toEqual(sample);
    }
  }, 45000);

  it("实际出战至第 150 秒，读档后的时钟、守卫和随机序列等于直接再玩一步", async () => {
    const rig = createRig({ slots: ["spell.blood_briar"] });
    const state = rig.target.combat;
    // 本例测到时触发、存读与随机流。以限时保护隔离地形变化造成的站桩阵亡。
    state.player.invulnerableTimer = 151;
    while (!state.boss.spawned && state.run.tick < 9050) frame(rig);
    expect(state.run.tick).toBe(9000);
    expect(state.player.alive).toBe(true);
    expect(signature(state).ids).toEqual([state.boss.enemyId]);
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    frame(rig);
    const control = signature(state);
    const loaded = await resume(rig);
    frame(rig);
    expect(signature(loaded)).toEqual(control);
  }, 45000);

  it("旧档无局级守卫字段，从在场守卫恢复身份和阶段", async () => {
    const { rig, guardian } = setup();
    guardian.ai.phase = 2;
    guardian.hp *= 0.4;
    const { data, restore } = await capture(rig);
    Reflect.deleteProperty(data, "boss");
    Reflect.deleteProperty(data, "encounter");
    const s = restore();
    expect(s.boss).toEqual({ spawned: true, defeated: false, phase: 2, enemyId: guardian.id });
    hook(s);
    expect(s.events.filter(e => e.type === "terrain-explosion")).toHaveLength(0);
  });

  it("拍下的 AI、冷却和招式不被继续游玩改写，恢复的实例不改回快照", async () => {
    const { rig, guardian } = setup();
    const { data, restore } = await capture(rig);
    const original = structuredClone(data.enemies);
    guardian.ai.cooldowns[0] = 8;
    guardian.ai.targetX += 3;
    guardian.attacks[0]!.damage += 1;
    expect(data.enemies).toEqual(original);
    const loaded = restore();
    loaded.enemies[0]!.ai.cooldowns[0] = 3;
    expect(data.enemies).toEqual(original);
  });

  it("读入二阶段不重复塌方、换招式或重置招式冷却", async () => {
    const { rig, s, guardian } = setup();
    guardian.hp *= 0.4;
    guardian.ai.phase = s.boss.phase = 2;
    tick(rig, 5);
    hook(s);
    expect(bossEncounterSnapshot(s).phase).toBe(2);
    drainEvents(s);
    guardian.ai.cooldowns[0] = 2.625;
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    const loaded = await resume(rig);
    hook(loaded);
    tick(rig, 5);
    hook(loaded);
    expect(loaded.events.filter(e => e.type === "terrain-explosion")).toHaveLength(0);
    expect(loaded.enemies.find(e => e.isBoss)!.ai.cooldowns[0]).toBeGreaterThan(2.4);
    expect(bossEncounterSnapshot(loaded).phase).toBe(2);
  });

  it("存档中保留已使用技能的剩余冷却，不能利用重载连发", async () => {
    const rig = createRig();
    expect(tryCastCharacterSkill(rig.target.combat, skill).ok).toBe(true);
    tick(rig, 30);
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    const s = await resume(rig);
    expect(skillReadyIn(s, "Q")).toBeCloseTo(7.5);
    expect(tryCastCharacterSkill(s, skill).reason).toBe("cooldown");
    expect(skillReadyIn(s, "E")).toBe(0);
  });
});

describe("拒绝已损坏的战斗快照", () => {
  it("递归校验已展开的载荷，含暂停中的队列和子级 onHit", async () => {
    const rig = createRig({ slots: ["spell.bud_watch", "spell.bud_watch", "spell.star_purse"] });
    tick(rig, 1, { cast });
    const { provider, data, restore } = await capture(rig);
    const parent = data.projectiles[0]!;
    const inner = parent.payload!.projectiles[0]!.onHit!;
    expect(inner.projectiles[0]?.weave?.field).toBe("gravity");
    expect(provider.validate!(data)).toMatchObject({ ok: true });
    const queued = structuredClone(data);
    queued.projectiles.length = 0;
    queued.pendingTriggers.push({
      sourceProjectileId: parent.id, payload: structuredClone(parent.payload!),
      position: vec3(1, 0, 0), fallbackDirection: vec3(0, 0, 1),
    });
    expect(provider.validate!(queued)).toMatchObject({ ok: true });
    const bad = (s: CombatSnapshot) => {
      expect(provider.validate!(s)).toMatchObject({ ok: false });
      expect(() => restore(s)).toThrow();
    };
    const duplicate = structuredClone(queued);
    duplicate.pendingTriggers.push(structuredClone(duplicate.pendingTriggers[0]!));
    bad(duplicate);
    for (const id of [0, data.nextProjectileId, -1, 1.5]) {
      const wrong = structuredClone(queued);
      wrong.pendingTriggers[0]!.sourceProjectileId = id;
      bad(wrong);
    }
    const tooMany = structuredClone(queued);
    tooMany.nextProjectileId = 34;
    tooMany.pendingTriggers = Array.from({ length: 33 }, (_, i) =>
      ({ ...structuredClone(queued.pendingTriggers[0]!), sourceProjectileId: i + 1 }));
    bad(tooMany);
    const huge = structuredClone(queued);
    huge.pendingTriggers[0]!.payload.projectiles = Array(33).fill(inner.projectiles[0]);
    bad(huge);
    const direction = structuredClone(queued);
    direction.pendingTriggers[0]!.fallbackDirection.z = NaN;
    bad(direction);
    const invalid = structuredClone(queued);
    invalid.pendingTriggers[0]!.payload.conditions[0]!.kind = "missing" as never;
    bad(invalid);
    const cyclic = structuredClone(queued);
    cyclic.pendingTriggers[0]!.payload.projectiles[0]!.onHit = cyclic.pendingTriggers[0]!.payload;
    bad(cyclic);
    queued.pendingTriggers[0]!.payload.projectiles[0]!.weave!.motion = "bad" as never;
    bad(queued);
    inner.projectiles[0]!.weave!.field = "bad" as never;
    bad(data);
  });

  it("场的元素与类型一致，拒绝损坏的时间和空坐标，校验调用不抛出", async () => {
    const rig = createRig({ slots: ["spell.star_purse"] });
    tick(rig, 1, { cast });
    tick(rig, 27);
    const { provider, data } = await capture(rig);
    expect(data.fields![0]?.kind).toBe("gravity");
    for (const corrupt of [
      (d: CombatSnapshot) => { d.fields![0]!.element = "fire"; },
      (d: CombatSnapshot) => { d.time = NaN; },
      (d: CombatSnapshot) => { d.player.position = null as never; },
      (d: CombatSnapshot) => { d.projectiles[0]!.velocity.x = Infinity; },
      (d: CombatSnapshot) => { Object.assign(d, { skills: { Q: { readyAt: NaN } } }); },
    ]) {
      const broken = structuredClone(data);
      corrupt(broken);
      expect(provider.validate!(broken)).toMatchObject({ ok: false });
    }
  });
});
