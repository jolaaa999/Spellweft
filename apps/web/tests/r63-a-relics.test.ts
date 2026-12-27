import { describe, expect, it } from "vitest";
import {
  createCombatState, drainEvents, MAX_ACTIVE_PROJECTILES, MAX_SPELL_FIELDS, pauseRun, registerCriticalBonus,
  resumeRun, spawnEnemy, spawnSkillProjectile, stepCombat, tryCastCharacterSkill, vec3,
  type CombatEvent, type CombatState, type InputCommand, type SkillCastSpec,
} from "@spellweft/combat-core";
import { SLIME, UPGRADE_POOL } from "@spellweft/game-data";
import { afterRelicSkill, afterRelicStep, attachRelic, captureRelic, clearRelicScene, readRelic, restoreRelic,
  type RelicKey, type RelicRank } from "../src/game/relics";
import { battleRecord, startLedger } from "../src/game/records/ledger";
import { field } from "../src/game/draft/shot";
import { FIXED_DT, makeWeapon } from "./support";

const idle: InputCommand = { moveX: 0, moveZ: 0, dash: false, cast: {
  mode: "manual", wantsToFire: false, aimSource: "none", targetId: null, aimDirection: null,
} };
const dash: InputCommand = { ...idle, moveX: 1, dash: true };
const fire: InputCommand = { ...idle, cast: {
  mode: "manual", wantsToFire: true, aimSource: "manual", targetId: null, aimDirection: vec3(1, 0, 0),
} };

function state(progressionEnabled = true) {
  return createCombatState({
    weapon: makeWeapon(["spell.spark_bolt"]), arenaHalfSize: 80, critical: true, spawn: null,
    run: { progressionEnabled, seed: 63 }, upgradePool: UPGRADE_POOL,
  });
}

function equipped(id: RelicKey, rank: RelicRank = 3) {
  const s = state();
  attachRelic(s, { id, rank });
  return s;
}

function step(s: CombatState, steps = 1, input = idle) {
  for (let i = 0; i < steps; i++) {
    const first = s.events.length;
    stepCombat(s, input, FIXED_DT);
    afterRelicStep(s, first);
  }
}

function ability(s: CombatState, slot: "E" | "Q") {
  const spec: SkillCastSpec = {
    slot, id: "skill." + slot, kind: slot === "E" ? "projectile" : "nova", speed: 18, damage: 12,
    radius: 6, count: 1, spread: 0, lifetime: 1, cooldown: 4, element: "arcane", falloff: .9, manaCost: 1,
  };
  const start = s.events.length;
  const result = tryCastCharacterSkill(s, spec);
  if (result.ok) afterRelicSkill(s, slot, start);
  return result.ok;
}

function addOrb(s: CombatState, value = 1) {
  s.pickups.push({ position: vec3(0, .75, 0), id: s.nextOrbId++, value, age: 0, alive: true });
}

function reaction(): CombatEvent {
  return { type: "element-reaction", kind: "thermal-shock", damage: 10, radius: 0,
    element: "ice", position: vec3(2, 0, 1), enemyIds: [1] };
}

describe("六域遗物的发射入口", () => {
  it.each([1, 2, 3] as const)("花灯 %i 阶，真实冲刺后延时绽放并错开两簇荆棘", rank => {
    const s = equipped("forest", rank);
    const seed = s.run.rng;
    step(s, 1, dash);
    expect(readRelic(s)).toMatchObject({ count: 1, hint: "花种待放" });
    expect(captureRelic(s)?.pending?.x).toBe(0);
    step(s, 29);
    expect(s.projectiles).toHaveLength(0);
    step(s);
    const dual = rank === 3;
    expect(s.projectiles).toHaveLength(dual ? 12 : 6);
    expect(s.fields).toHaveLength(rank - 1);
    expect(s.fields.every(f => f.kind === "venom")).toBe(true);
    expect(s.projectiles.every(p => p.spellId === "relic.forest" && p.owner === "player")).toBe(true);
    if (dual) {
      expect(s.projectiles[6].position.x).toBeCloseTo(3.12);
      expect(s.projectiles[6].velocity.z).not.toBeCloseTo(s.projectiles[0].velocity.z);
    }
    expect(s.run.rng).toBe(seed);
    expect(captureRelic(s)?.pending).toBeUndefined();
    expect(readRelic(s)?.count).toBe(1);
  });

  it("花种靠墙提前落下，出场后未释放的花种取消但不会返还整次冷却", () => {
    const s = equipped("forest");
    step(s, 1, dash);
    s.terrain = {
      solidityAt: () => "empty", queryCircle: () => ({ blocked: false, contacts: [], touchesUnloaded: false }),
      castRay: () => ({ x: 1.5, z: 0, normalX: -1, normalZ: 0, crossedUnloaded: false, distance: 1.5 }),
      damageCell: () => ({ remaining: 100, removed: false }), explode: () => ({ cellsRemoved: 0, incomplete: false }),
    };
    s.time += .5;
    afterRelicStep(s, s.events.length);
    expect(s.projectiles[6].position.x).toBeCloseTo(1.26);
    const cancelled = equipped("forest");
    step(cancelled, 1, dash);
    clearRelicScene(cancelled);
    step(cancelled, 32);
    expect(cancelled.projectiles).toHaveLength(0);
    expect(readRelic(cancelled)?.readyIn).toBeGreaterThan(2);
    expect(readRelic(cancelled)?.count).toBe(1);
  });

  it("熔心钻只吃直击暴击，贯穿终止按弹体预算分裂，自己击中不能再次拉起", () => {
    const s = equipped("mine");
    registerCriticalBonus(s, () => ({ chance: 1, multiplier: 0, areas: true }));
    const enemy = spawnEnemy(s, { ...SLIME, maxHp: 1000 }, vec3(2.1, 0, 0));
    const spec = { spellId: "skill.fixture", element: "arcane" as const, origin: { ...enemy.position, y: .75 },
      direction: vec3(1, 0, 0), speed: 8, damage: 12, radius: .2, lifetime: 1, explosion: null };
    spawnSkillProjectile(s, spec);
    step(s);
    const drill = s.projectiles.find(p => p.spellId === "relic.mine");
    expect(drill?.weave).toMatchObject({ pierce: 4, split: 6 });
    expect(s.fields[0].kind).toBe("burn");
    step(s, 25);
    expect(s.projectiles.filter(p => p.spellId === "relic.mine")).toHaveLength(6);
    expect(readRelic(s)?.count).toBe(1);
    const other = equipped("mine");
    for (const [id, source] of [["relic.mine", "direct"], ["spell.spark", "field"], ["spell.spark", "explosion"]] as const) {
      other.events.push({ type: "projectile-hit", source, critical: true, damage: 30, element: "fire",
        projectileId: 1, spellId: id, enemyId: 1, position: vec3(2, 0, 0) });
    }
    afterRelicStep(other, 0);
    expect(readRelic(other)?.count).toBe(0);
  });

  it("月蛾按实收颗数蓄势，第六颗恰好升级依然出弹，重复事件不能另攒一轮", () => {
    const s = equipped("fungal");
    spawnEnemy(s, { ...SLIME, maxHp: 500 }, vec3(4, 0, 0));
    s.run.xp = s.run.xpToNext - 6;
    for (let i = 0; i < 5; i++) addOrb(s);
    step(s);
    expect(readRelic(s)).toMatchObject({ pips: 5, count: 0, goal: 6 });
    const before = s.events.length;
    addOrb(s);
    step(s);
    expect(s.run.phase).toBe("levelup");
    expect(s.projectiles.filter(p => p.homing && p.weave?.pierce)).toHaveLength(3);
    expect(s.fields.some(f => f.kind === "venom")).toBe(true);
    afterRelicStep(s, before);
    afterRelicStep(s, 0);
    expect(readRelic(s)).toMatchObject({ count: 1, pips: 0 });
  });

  it.each(["E", "Q"] as const)("技能 %s 成功时才喷出五枚冰羽，同帧双键共用冷却", first => {
    const s = equipped("ice");
    spawnEnemy(s, { ...SLIME, maxHp: 300 }, vec3(3, 0, 0));
    expect(ability(s, first)).toBe(true);
    expect(ability(s, first)).toBe(false);
    expect(ability(s, first === "E" ? "Q" : "E")).toBe(true);
    const feathers = s.projectiles.filter(p => p.spellId === "relic.ice");
    expect(feathers).toHaveLength(5);
    expect(feathers.every(p => p.weave?.motion === "return" && p.weave.pierce === 3)).toBe(true);
    expect(s.fields.filter(f => f.kind === "frost")).toHaveLength(1);
    expect(readRelic(s)?.count).toBe(1);
  });

  it("第九次实际开火触发回声钟，主动技不计拍，回声再取目标并追加雷阵", () => {
    const s = equipped("ruins");
    expect(ability(s, "E")).toBe(true);
    expect(readRelic(s)?.pips).toBe(0);
    for (let i = 0; i < 600 && s.weapon.state.castCount < 9; i++) step(s, 1, fire);
    expect(s.weapon.state.castCount).toBe(9);
    expect(s.projectiles.filter(p => p.spellId === "relic.ruins")).toHaveLength(1);
    expect(captureRelic(s)?.pending).toBeDefined();
    spawnEnemy(s, { ...SLIME, maxHp: 400 }, vec3(0, 0, -4));
    step(s, 19);
    expect(s.fields.some(f => f.kind === "storm")).toBe(false);
    step(s);
    const pulses = s.projectiles.filter(p => p.spellId === "relic.ruins");
    expect(pulses).toHaveLength(2);
    expect(pulses[1].velocity.z).toBeLessThan(0);
    expect(s.fields.some(f => f.kind === "storm")).toBe(true);
    expect(readRelic(s)?.count).toBe(1);
  });

  it("星螺响应元素反应或第十次真实击杀，总共一次引力井，释放不回灌法杖", () => {
    const s = equipped("abyss");
    startLedger(s, { runId: "run.relic", pickups: [] });
    for (let i = 0; i < 10; i++) spawnEnemy(s, { ...SLIME, maxHp: 1, xp: 1 }, vec3(1.7, 0, .25 * i));
    expect(ability(s, "Q")).toBe(true);
    expect(s.run.kills).toBe(10);
    expect(s.fields[0].kind).toBe("gravity");
    const stars = s.projectiles.filter(p => p.spellId === "relic.abyss");
    expect(stars).toHaveLength(8);
    expect(stars.every(p => p.weave?.motion === "return")).toBe(true);
    afterRelicSkill(s, "Q", 0);
    expect(readRelic(s)?.count).toBe(1);
    expect(readRelic(s)?.pips).toBe(0);
    const other = equipped("abyss", 1);
    other.events.push(reaction());
    afterRelicStep(other, 0);
    expect(other.fields).toHaveLength(1);
    expect(other.projectiles).toHaveLength(0);
    expect(battleRecord(s)?.damage).toBe(10);
    expect(battleRecord(s)?.wands).toEqual({});
  });

  it("毒刺真实击杀仍走战斗和战绩计数，不虚构投射物属于出发杖", () => {
    const s = equipped("forest", 1);
    startLedger(s, { runId: "run.flower", pickups: [] });
    step(s, 1, dash);
    step(s, 30);
    spawnEnemy(s, { ...SLIME, maxHp: 1 }, vec3(.73, 0, 0));
    step(s, 4);
    const book = battleRecord(s)!;
    expect(book.damage).toBe(1);
    expect(book.wands).toEqual({});
    expect(book.spells).toEqual({});
    expect(s.run.kills).toBe(1);
    expect(drainEvents(s).filter(e => e.type === "enemy-died")).toHaveLength(1);
  });

  it("预算已满时不挤占普通投射物或覆盖现有法阵", () => {
    const s = equipped("abyss");
    for (let i = 0; i < MAX_SPELL_FIELDS; i++) field(s, "fixture", vec3(), "storm");
    const original = s.fields[0];
    s.events.push(reaction());
    afterRelicStep(s, 0);
    expect(s.fields).toHaveLength(MAX_SPELL_FIELDS);
    expect(s.fields[0]).toBe(original);
    expect(readRelic(s)?.count).toBe(0);
    const blocked = equipped("fungal");
    for (let i = 0; i < MAX_ACTIVE_PROJECTILES; i++) {
      spawnSkillProjectile(blocked, { spellId: "fixture", element: "arcane", origin: vec3(0, 1, 0),
        direction: vec3(1, 0, 0), speed: 8, damage: 1, radius: .2, lifetime: 1, explosion: null });
    }
    for (let i = 0; i < 6; i++) addOrb(blocked);
    step(blocked);
    expect(blocked.projectiles).toHaveLength(MAX_ACTIVE_PROJECTILES);
    expect(readRelic(blocked)).toMatchObject({ pips: 5, count: 0 });
  });

  it("旧档、未装配、试法、终局和暂停不自发触发", () => {
    const old = state();
    restoreRelic(old, undefined);
    expect(captureRelic(old)).toBeUndefined();
    const practice = state(false);
    attachRelic(practice, { id: "ice", rank: 1 });
    expect(ability(practice, "Q")).toBe(true);
    expect(readRelic(practice)).toBeUndefined();
    const s = equipped("abyss");
    pauseRun(s);
    s.events.push(reaction());
    afterRelicStep(s, 0);
    expect(readRelic(s)?.count).toBe(0);
    resumeRun(s);
    s.run.phase = "gameover";
    s.events.push(reaction());
    afterRelicStep(s, 0);
    expect(readRelic(s)?.count).toBe(0);
    expect(s.fields).toHaveLength(0);
    expect(() => attachRelic(s, { id: "ice", rank: 2 })).toThrow();
  });
});
