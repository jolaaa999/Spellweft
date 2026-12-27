import { describe, expect, it } from "vitest";
import {
  applyUpgrade, canOffer, createCombatState, drainEvents, grantXp, spawnEnemy,
  spawnSkillProjectile, updateSpawner, vec3, type CombatState, type InputCommand,
} from "@spellweft/combat-core";
import { ENEMY_ROSTER } from "@spellweft/game-data";
import { createRig, adopt, FIXED_DT, makeWeapon } from "./support";
import { adventureSpawn } from "../src/game/draft/waves";
import { ADVENTURE_REWARDS, gifts } from "../src/game/draft/gifts";
import { captureGifts, onRewardInterruption, stepAdventure } from "../src/game/draft/adventure";
import { bossSpawnHook, captureGuardian } from "../src/game/boss";
import { SIGILS, type AscentChoice, type EclipseTier } from "../src/game/expedition/ascent";
import { startSigil } from "../src/game/expedition/startSigil";
import {
  beginExpedition, captureExpedition, expedition, guardianHealth, restoreExpedition,
  voyageFacts, recordedVoyage,
} from "../src/game/expedition/progress";
import { beforeJourneyStep, recordHunt, useSite, type JourneyPort } from "../src/game/expedition/runtime";
import { expeditionWaves } from "../src/game/expedition/waves";
import { challenger, scoutOf } from "../src/game/expedition/opposition";
import { preparePack } from "../src/game/expedition/roster";
import { captureWards, wardChoice, startWards } from "../src/game/expedition/wards/director";
import { restoreWards } from "../src/game/expedition/wards/snapshot";
import { guardianKit } from "../src/game/expedition/wards/guardian";
import { readBoss } from "../src/game/save/providers/combatChecks";
import { createCombatProvider } from "../src/game/save/providers/combatEntities";
import type { SnapshotContext } from "@spellweft/save-core";

const idle: InputCommand = { dash: false, moveX: 0, moveZ: 0, cast: {
  mode: "manual", wantsToFire: false, aimSource: "none", targetId: null, aimDirection: null,
} };
const hero = "character.emberwright";
const x = {tier: 6, oath: "runes", sigil: "gift.wand.gilt"} as const;
function scenario(choice: AscentChoice = x) {
  const rig = createRig({ runSeed: 20261027, radius: 2 });
  const { combat: s, world } = rig.target;
  s.spawn = adventureSpawn();
  s.upgradePool = ADVENTURE_REWARDS;
  s.critical = { outgoing: 0, incoming: 0, peak: 0 };
  startSigil(s, hero, choice);
  const current = beginExpedition(s, world, choice);
  const port: JourneyPort = {
    world, loot() {}, message() {}, keepEnemies: () => new Set(), ambush: n => n,
    arrive(camp) {
      world.ensureAround(camp.landing.x, camp.landing.z, 2);
      s.player.position = vec3(camp.landing.x, 0, camp.landing.z);
      return true;
    },
  };
  return { rig, current, world, port, s };
}
function choose(s: CombatState) {
  for (let i=0; i<16 && s.run.phase === "levelup"; i++) {
    if (!applyUpgrade(s,s.run.offer![0].id).ok) throw Error("无法选牌");
  }
  drainEvents(s);
}
function finish(s: CombatState, id: number) {
  const e = s.enemies.find(a => a.id === id)!;
  spawnSkillProjectile(s, {spellId: "spell.icicle", element: "ice", origin: {...e.position, y: .74},
    direction: vec3(1,0,0), speed: 13, radius: .22, damage: e.maxHp * 3,
    lifetime: 1, explosion: null });
  stepAdventure(s, idle, FIXED_DT);
  return drainEvents(s);
}
function bossStep(s: CombatState) {
  bossSpawnHook.update({ state: s, elapsed: s.run.elapsed, biomeId: expedition(s)!.camp.biome });
}
function goFinal(tier: EclipseTier) {
  const result = scenario({tier, oath:"risk"});
  const {s,port} = result;
  for (let i=0; i<3; i++) {
    const j = expedition(s)!;
    const site = j.camp.sites.find(t => t.kind === "hunt")!;
    const gate = j.camp.sites.find(t => t.kind === "gate")!;
    // 通过时钟省略清群准备，不改实际敌人编号、命中、击杀和猎印条件。
    s.time += 240; s.run.elapsed += 240;
    s.tick += 14400; s.run.tick += 14400;
    s.player.position = vec3(site.x, 0, site.z);
    useSite(s,"use",port);
    const enemy = s.enemies.find(e => e.id === j.eliteId)!;
    const hit = finish(s, enemy.id).find(e => e.type === "enemy-died" && e.enemyId === enemy.id);
    if (!hit || hit.type !== "enemy-died") throw Error("精英未死");
    expect(recordHunt(s, hit, port)).toBe(true);
    choose(s);
    s.player.position = vec3(gate.x, 0, gate.z);
    useSite(s,"use",port);
    expect(s.run.phase).toBe("playing");
  }
  updateSpawner(s, FIXED_DT);
  bossStep(s);
  const boss = s.enemies.find(e => e.isBoss)!;
  expect(boss.maxHp).toBe(guardianHealth(tier));
  return { ...result, boss };
}

describe("开局星印与出发记录", () => {
  it.each(SIGILS)("$name 与选牌使用同一加持时钟，不占用本局升级名额", ({ id, name }) => {
    const s = createCombatState({ weapon: makeWeapon(["spell.icicle"]), arenaHalfSize: 18, critical: true,
      upgradePool: ADVENTURE_REWARDS, spawn: null, run: { progressionEnabled: true } });
    startSigil(s, hero, { tier: 0, oath: null, sigil: id });
    expect(gifts.get(id)?.definition.name).toBe(name);
    expect(s.run.takenUpgrades).toEqual([id]);
    expect(captureGifts(s)).toEqual([{ id, acquired: 0, ready: 0, count: 0 }]);
    expect(canOffer(s, gifts.get(id)!.definition)).toBe(false);
    grantXp(s, s.run.xpToNext);
    expect(s.run.pendingLevelUps).toBe(1);
    expect(s.run.offer).toHaveLength(3);
    expect(s.run.offer!.some(u => u.id === id)).toBe(false);
    choose(s);
    expect(s.run.takenUpgrades).toHaveLength(2);
    expect(() => startSigil(s, hero, { tier: 1, oath: null, sigil: id })).toThrow();
  });

  it("遭到地貌打击时冬棘斗篷按本固定步命中反击，不能在下一步重放", () => {
    const {s,port} = scenario({ tier: 1, oath: null, sigil: "gift.hero.counter" });
    s.spawn = null;
    let triggered = false;
    for(let i=0; i<700; i++) {
      const start = s.events.length;
      beforeJourneyStep(s, FIXED_DT, port);
      const hit = s.events.slice(start).find(e => e.type === "player-hit" && e.sourceId === 0);
      stepAdventure(s, idle, FIXED_DT, undefined, start);
      if (!hit) continue;
      triggered = true;
      expect(s.player.hp).toBe(s.player.maxHp - 12);
      const projectiles = s.projectiles.filter(p => p.spellId === "gift.hero.counter");
      expect(projectiles).toHaveLength(10);
      expect(captureGifts(s)?.[0].ready).toBeCloseTo(s.time + 2);
      // 保留队列不 drain，验证后一帧不会重吃之前的命中。
      const id = s.nextProjectileId;
      stepAdventure(s, idle, FIXED_DT);
      expect(s.nextProjectileId).toBe(id);
      break;
    }
    expect(triggered).toBe(true);
  });

  it("冒险宝箱在命中同一刻升级，冬棘会反击一次且不推进选牌时钟", () => {
    const { s, port, current } = scenario({tier: 1, oath: null, sigil: "gift.hero.counter"});
    const chest = current.camp.sites.find(site => site.kind === "cache")!;
    s.player.position = vec3(chest.x, 0, chest.z);
    s.run.xp = s.run.xpToNext - 1;
    useSite(s, "use", port);
    useSite(s, "risk", port);
    let start = 0;
    for (let i = 0; i < 200 && s.run.phase === "playing"; i++) {
      start = s.events.length;
      beforeJourneyStep(s,FIXED_DT,port);
    }
    expect(s.run.phase).toBe("levelup");
    expect(s.events.slice(start).some(e => e.type === "player-hit")).toBe(true);
    const tick = s.run.tick;
    onRewardInterruption(s,start);
    onRewardInterruption(s,start);
    expect(s.projectiles.filter(p=>p.spellId==="gift.hero.counter")).toHaveLength(10);
    expect(s.run.tick).toBe(tick);
    expect(s.run.offer).toHaveLength(3);
    choose(s);
    expect(s.projectiles.filter(p=>p.spellId==="gift.hero.counter")).toHaveLength(10);
  });

  it("合法的高阶选卡与地貌攻击中途存读，首次星印和当前冷却均保持", async () => {
    const { s, rig, current: j, port } = scenario();
    for (let i = 0; i < 525; i++) {
      beforeJourneyStep(s,FIXED_DT,port);
      stepAdventure(s,idle,FIXED_DT);
      drainEvents(s);
      choose(s);
    }
    expect(j.eclipse?.pulse?.phase).toBe("warning");
    j.salvage!.ore = 3;
    grantXp(s,s.run.xpToNext);
    const before = captureExpedition(s);
    const clocks = captureGifts(s);
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    const load = await rig.service.loadLatest();
    if (!load.ok || !load.restored) throw Error("读档失败");
    const copy = load.restored.combat;
    expect(captureExpedition(copy)).toEqual(before);
    expect(captureGifts(copy)).toEqual(clocks);
    expect(wardChoice(copy)).toEqual(x);
    expect(copy.run.offer?.map(u=>u.id)).toEqual(s.run.offer?.map(u=>u.id));
    expect(copy.run.takenUpgrades.filter(id => id === x.sigil)).toHaveLength(1);
    choose(copy);
    expect(copy.run.phase).toBe("playing");
    expect(copy.run.takenUpgrades.filter(id => id === x.sigil)).toHaveLength(1);
  }, 30000);

  it("拒绝单独移除星印、篡改誓约、删减等级记录、伪造时钟或非法升阶", () => {
    const {s,world} = scenario();
    const saved = captureExpedition(s)!;
    const choice = saved.ascent!;
    expect(() => restoreExpedition(s,{...saved, ascent: {tier: choice.tier, oath: choice.oath}},world)).toThrow();
    expect(() => restoreExpedition(s,{...saved, ascent: {...choice, oath:"risk"}},world)).toThrow();
    expect(() => restoreExpedition(s,{...saved, ascent: {...choice, tier:5}},world)).toThrow();
    s.run.elapsed += 60;
    expect(() => restoreExpedition(s,saved,world)).toThrow();
    s.run.elapsed = s.time;
    s.run.takenUpgrades.push("gift.talent.bloom");
    expect(() => restoreExpedition(s,saved,world)).toThrow();
    s.run.takenUpgrades.pop();
    expect(() => restoreExpedition(s,saved,world)).not.toThrow();
  });

  it("RC18 旧远征没有进阶字段，温和回退后仍沿用常规波次", () => {
    const {s, world} = scenario({tier:0, oath:null});
    const old = captureExpedition(s)!;
    delete old.stops;delete old.ascent;delete old.salvage;
    const defense = captureWards(s)!;
    delete defense.ascent;
    restoreWards(s,defense);
    restoreExpedition(s,old,world);
    expect(voyageFacts(s)).toBeUndefined();
    expect(recordedVoyage(s)).toMatchObject({tier:0,oath:null,route:old.route,seals:0});
    const legacy=expedition(s)!;
    legacy.secured=true;
    legacy.trials=legacy.opened=1;
    expect(recordedVoyage(s)).toMatchObject({seals:1,opened:1,trials:1});
    legacy.secured=false;
    legacy.trials=legacy.opened=0;
    expect(captureExpedition(s)).toEqual(old);
    const round = expedition(s)!;
    round.camp.rank = 3;
    s.run.elapsed = 94;
    s.run.kills = 310;
    expeditionWaves(s,"ruins",3);
    expect(Math.max(...s.spawn!.stages.map(stage => stage.target))).toBe(30);
  });
});

describe("星蚀战术与进阶终战", () => {
  it("高阶斥候同屏有限，技能与血量不重复强化，四阶起精英借用上一站末式", () => {
    const s = createCombatState({ weapon: makeWeapon(["spell.spark"]), arenaHalfSize: 30, spawn: null });
    for (let i = 0; i < 4; i++) spawnEnemy(s, {...ENEMY_ROSTER["enemy.archer"],id:"enemy.archer.elite"},vec3(9,0,i));
    s.enemies[0].hp *= .5;
    preparePack(s,"forest",2,false,5);
    const first = s.enemies.map(e => [e.maxHp,e.attacks.length]);
    expect(s.enemies.filter(scoutOf)).toHaveLength(2);
    expect(s.enemies[0].hp).toBeCloseTo(s.enemies[0].maxHp * .5);
    for (let i = 0; i < 5; i++) preparePack(s,"forest",2,false,5);
    expect(s.enemies.map(e => [e.maxHp,e.attacks.length])).toEqual(first);
    const native = challenger("mine",2,true,3,"ice");
    const guest = challenger("mine",2,true,4,"ice");
    expect(guest.attacks!.length).toBe(native.attacks!.length+1);
    expect(guest.attacks!.at(-1)).toMatchObject({ id:"owl.hail",minPhase:2 });
  });

  it("终战的两次中继记录与开箱相符，不能凭汇总伪造跨站誓约", () => {
    const {s,world} = goFinal(4);
    const raw = captureExpedition(s)!;
    expect(raw.stops).toHaveLength(2);
    expect(() => restoreExpedition(s,{...raw,opened:2,risks:2},world)).toThrow();
    expect(() => restoreExpedition(s,{...raw,trials:2},world)).toThrow();
    const wrong = structuredClone(raw);
    wrong.stops![0].huntId++;
    expect(() => restoreExpedition(s,wrong,world)).toThrow();
    expect(() => restoreExpedition(s,raw,world)).not.toThrow();
  }, 30000);

  it("只有第六阶有星冠招式，进入第三阶段后按计划持续，不反复改写或触发事件", async () => {
    const {s,boss,rig} = goFinal(6);
    expect(guardianKit(s).phases).toHaveLength(3);
    boss.hp = Math.floor(boss.maxHp * .22);
    s.time += .1;s.run.elapsed += .1;s.tick += 6;s.run.tick += 6;
    bossStep(s);
    const first = drainEvents(s);
    expect(first.filter(e => e.type === "boss-phase" && e.phase === 3)).toHaveLength(1);
    const recorded = structuredClone(boss.attacks);
    for(let i = 0; i < 30; i++) { stepAdventure(s,idle,FIXED_DT);bossStep(s); }
    expect(boss.attacks).toEqual(recorded);
    expect(boss.ai.phase).toBe(3);
    expect(s.boss.phase).toBe(3);
    expect(captureGuardian(s)?.phase).toBe(3);
    expect(drainEvents(s).some(e => e.type === "boss-phase")).toBe(false);
    const provider = createCombatProvider(rig.target);
    const data = await provider.capture({} as SnapshotContext);
    const invalid = structuredClone(data);
    invalid.wards!.ascent!.tier = 5;
    expect(() => readBoss(invalid)).toThrow();
    const shot = finish(s,boss.id);
    expect(shot.filter(e=>e.type === "victory")).toHaveLength(1);
    expect(s.run.phase).toBe("victory");
    for (let i = 0; i < 2; i++) {
      expect((await rig.service.saveNow("manual")).ok).toBe(true);
      const restored = await rig.service.loadLatest();
      if (!restored.ok || !restored.restored) throw Error("终态恢复失败");
      adopt(rig,restored.restored);
      expect(captureGuardian(rig.target.combat)?.phase).toBe(3);
      expect(drainEvents(rig.target.combat)).toHaveLength(0);
    }
  },30000);

  it.each([0,1,2,3,4,5] as const)("%i 阶守卫沿用两阶段并隔离各自的招式", tier => {
    const s = createCombatState({ weapon: makeWeapon(["spell.icicle"]), arenaHalfSize: 30, spawn: null });
    startWards(s,["forest","ice","mine"],[],{tier,oath:null});
    expect(guardianKit(s).phases).toHaveLength(2);
    expect(guardianKit(s).attacks.some(a=>a.minPhase === 3)).toBe(false);
  });
});
