import { describe, expect, it } from "vitest";
import { createCombatState, vec3, type CombatState } from "@spellweft/combat-core";
import { afterStep, type Clocks } from "../src/game/draft/effects";
import { ADVENTURE_REWARDS } from "../src/game/draft/gifts";
import { captureGifts, attachAdventure, traitsFor } from "../src/game/draft/adventure";
import { startWards } from "../src/game/expedition/wards/director";
import { beforeJourneyStep, type JourneyPort } from "../src/game/expedition/runtime";
import { beginExpedition } from "../src/game/expedition/progress";
import { answerSeal } from "../src/game/expedition/reprisal";
import { eliteBiomes } from "../src/game/expedition/elites";
import { pattern } from "../src/game/expedition/eclipse/state";
import { project } from "../src/game/expedition/eclipse/patterns";
import type { EclipseTier } from "../src/game/expedition/ascent";
import { createRig, FIXED_DT, makeWeapon } from "./support";

function rig(tier: EclipseTier) {
  const s = createCombatState({
    weapon: makeWeapon(["spell.icicle"]), arenaHalfSize: 32, critical: true, spawn: null,
    run: { progressionEnabled: true }, upgradePool: ADVENTURE_REWARDS,
  });
  const clocks: Clocks = new Map([
    ["gift.hero.ward", {count:0, ready:0, acquired:0}],
    ["gift.talent.harvest", {count:0, ready:0, acquired:0}],
  ]);
  startWards(s, ["forest"], [], {tier, oath:null});
  s.run.level = 3;
  s.run.takenUpgrades = [...clocks.keys()];
  s.player.hp = 40;
  return { s, clocks };
}

function defeats(s: CombatState, c: Clocks, count: number) {
  const start = s.events.length;
  for(let i = 0; i < count; i++) {
    const enemyId = ++s.run.kills;
    s.events.push({ type: "enemy-died", enemyId, definitionId: "enemy.slime", position: vec3(3,0,2), xp:1 });
  }
  afterStep(s, c, start, s.nextProjectileId);
}

describe("连杀收益和青印", () => {
  it.each([0,1,2,3] as const)("%i 阶保留原来八杀护体与六杀治疗", tier => {
    const { s, clocks } = rig(tier);
    defeats(s, clocks, 24);
    expect(s.player.hp).toBe(64);
    expect(s.player.invulnerableTimer).toBe(1.2);
    expect(clocks.get("gift.hero.ward")?.ready).toBe(0);
    expect(clocks.get("gift.talent.harvest")?.ready).toBe(0);
  });

  it.each([[4, 2, 1], [5, 2.5, 1.5], [6, 3, 2]] as const)(
    "%i 阶连杀不刷新保护窗口，仍能吸经验和刷新冲刺，冷却随档恢复",
    (tier, shield, healing) => {
      const { s, clocks } = rig(tier);
      defeats(s, clocks, 24);
      expect(s.player.hp).toBe(46);
      expect(s.player.invulnerableTimer).toBe(1.2);
      expect(clocks.get("gift.hero.ward")?.ready).toBe(shield);
      expect(clocks.get("gift.talent.harvest")?.ready).toBe(healing);
      s.player.dashCooldown = 1.5;
      s.player.invulnerableTimer = .35;
      s.time = .85;
      defeats(s, clocks, 24);
      expect(s.player.hp).toBe(46);
      expect(s.player.invulnerableTimer).toBe(.35);
      expect(s.player.dashCooldown).toBe(0);
      const saved = Array.from(clocks, ([id, clock])=>({id,...clock}));
      attachAdventure(s, saved);
      expect(captureGifts(s)).toEqual(saved);
      expect(traitsFor(s).find(t=>t.id==="gift.hero.ward")?.status).toContain("护体");
      expect(traitsFor(s).find(t=>t.id==="gift.talent.harvest")?.status).toContain("回血");
      s.time = healing;
      s.player.invulnerableTimer = 0;
      defeats(s,clocks,24);
      expect(s.player.hp).toBe(52);
      expect(s.player.invulnerableTimer).toBe(0);
      s.time = shield;
      defeats(s,clocks,8);
      expect(s.player.invulnerableTimer).toBe(1.2);
    },
  );

  it("青印落地一拍反攻并恢复冲刺，余波不生第二轮飞弹", () => {
    const { target } = createRig({runSeed:20261027, radius:2});
    const { combat:s, world } = target;
    s.critical = {incoming:0,outgoing:0,peak:0};
    const j = beginExpedition(s,world,{tier:6,oath:null});
    const port: JourneyPort = {
      world, loot(){},message(){}, arrive:()=>false, ambush:()=>0, keepEnemies:()=>new Set(),
    };
    const record = j.eclipse!;
    record.delay = .01;
    beforeJourneyStep(s, FIXED_DT, port);
    const pulse = record.pulse!;
    const seal = project(pulse,pulse.turn,pattern(record.cycle,pulse)).seal;
    s.player.position = vec3(seal.x,0,seal.z);
    s.player.dashCooldown = 1.5;
    pulse.remaining = .01;
    beforeJourneyStep(s,FIXED_DT,port);
    expect(record.pulse?.phase).toBe("broken");
    expect(s.player.dashCooldown).toBe(0);
    expect(s.projectiles).toHaveLength(7);
    expect(s.run.kills).toBe(0);
    for(let i=0; i<49; i++) beforeJourneyStep(s,FIXED_DT,port);
    expect(record.pulse).toBeNull();
    expect(s.projectiles).toHaveLength(7);
    expect(s.projectiles.every(p=>p.spellId==="eclipse.seal.forest")).toBe(true);
  });

  it("六域反击有各自的形态，不能额外读取法杖或消耗法力", () => {
    const variants = new Set<string>();
    for(const biome of eliteBiomes) {
      const { s } = rig(6);
      const before = structuredClone(s.weapon.state);
      answerSeal(s, biome);
      expect(s.weapon.state).toEqual(before);
      const shot = s.projectiles[0];
      variants.add(JSON.stringify([shot.element,shot.weave,s.projectiles.length]));
      expect(shot.owner).toBe("player");
      expect(s.run.kills).toBe(0);
    }
    expect(variants.size).toBe(6);
  });
});
