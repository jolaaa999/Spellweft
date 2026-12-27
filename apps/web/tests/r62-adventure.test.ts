import { describe, expect, it } from "vitest";
import {
  applyUpgrade, createCombatState, detonatePlayerArea, grantXp, pauseRun, resumeRun, spawnEnemy, vec3,
  type CombatState, type InputCommand, type WandInstance,
} from "@spellweft/combat-core";
import { generateWandLoot, SLIME, SPELLS, WANDS } from "@spellweft/game-data";
import { createRig, FIXED_DT, makeWeapon } from "./support";
import { attachAdventure, stepAdventure } from "../src/game/draft/adventure";
import { ADVENTURE_REWARDS, gifts, REWARD_BY_ID } from "../src/game/draft/gifts";
import { adventureRewards, limitOldRun, savedRewards } from "../src/game/draft/library";
import { knownSpells, licensedLoot, STARTER_SPELL_IDS } from "../src/game/draft/known";
import { battleRecord, captureLedger, liveCombo, recordLoot, recordStep, startLedger } from "../src/game/records/ledger";
import { createInitialProfile, grantRunWands, wandById } from "../src/hub/data/content";
import { freezeWandBoot, type WandRun } from "../src/hub/data/wandCollection";
import { completeResearch, settleAdventure } from "../src/hub/adapters/progressionAdapter";
import { recordsOf } from "../src/hub/records";
import { dayKey } from "../src/hub/daily/tasks";

const idle: InputCommand = { moveX:0, moveZ:0, dash:false, cast: {
  mode:"manual", aimSource:"none", wantsToFire:false, aimDirection:null, targetId:null,
} };
const fire: InputCommand = { ...idle, cast: {
  mode:"manual", aimSource:"manual", wantsToFire:true, aimDirection:vec3(1,0,0), targetId:null,
} };
const fresh = () => createInitialProfile("临溪", null, "local");
const seedDate = new Date(2026,11,27,23,59,58).getTime();

function trial(slots = ["spell.spark_bolt"], now = () => seedDate) {
  const p = fresh();
  const starting = p.wandCollection!.instances[0];
  const run: WandRun = { runId: "run.62.test", pickups: [], library: knownSpells(slots),
    start: freezeWandBoot(starting, wandById(starting.templateId, p)) };
  const s = createCombatState({ weapon: makeWeapon(slots), arenaHalfSize: 40, spawn: null, playerPosition: vec3(),
    run: { seed:62, progressionEnabled:true }, upgradePool: adventureRewards(run.library!) });
  attachAdventure(s);
  startLedger(s, run, undefined, now);
  return { s, run, p, id:starting.instanceId };
}
function step(s: CombatState, count = 1, input = idle) {
  for (let i=0; i<count; i++) {
    stepAdventure(s,input,FIXED_DT);
    recordStep(s);
  }
}
function choose(s: CombatState, id: string) {
  grantXp(s, s.run.xpToNext - s.run.xp);
  s.run.offer = [REWARD_BY_ID.get(id)!];
  expect(applyUpgrade(s,id)).toEqual({ok:true});
}
function monster(s: CombatState, hp: number, x = 4) {
  return spawnEnemy(s, { ...SLIME, maxHp:hp, xp:1 }, vec3(x,0,0));
}

describe("永久库决定实际发牌", () => {
  it("三个基础法术全部可回到牌池，仅它们可以进化；工坊研究从下局开始", () => {
    const p = fresh();
    const ids = knownSpells(p.meta.library.unlocked);
    const initial = adventureRewards(ids);
    const cards = initial.flatMap(u => u.effect.kind === "grant-spell" ? [u.effect.spellId] : []);
    expect(cards.sort()).toEqual([...STARTER_SPELL_IDS].sort());
    const forms = initial.flatMap(u => gifts.get(u.id)?.evolution?.spellId ?? []);
    expect([...new Set(forms)].sort()).toEqual(cards);
    const bought = completeResearch(p, "research.spell.spitter");
    expect(bought.ok).toBe(true);
    const updated = adventureRewards(knownSpells(bought.profile!.meta.library.unlocked));
    expect(updated.some(u=>u.id==="upgrade.spell.spitter")).toBe(true);
    expect(updated.some(u=>gifts.get(u.id)?.evolution?.spellId==="spell.spitter")).toBe(true);
    expect(initial.some(u=>u.id==="upgrade.spell.spitter")).toBe(false);
    expect(p.meta.library.unlocked).toHaveLength(3);
    const all = adventureRewards(knownSpells(Object.keys(SPELLS)));
    expect(all.filter(u=>u.effect.kind==="grant-spell")).toHaveLength(Object.keys(SPELLS).length);
  });

  it("所有初装、常驻、稀有法杖和 128 次多群系掉落都不借出锁定卡，模板不变", () => {
    const p = fresh();
    for (const id of p.ownedWandIds!) {
      for (const spell of wandById(id,p).alwaysCast ?? []) if (spell) expect(STARTER_SPELL_IDS).toContain(spell);
    }
    const ids = knownSpells();
    for (let seed=0;seed<128;seed++) {
      const loot = generateWandLoot({seed,locationId:"forest"+seed,kind:"elite_nest",danger:3,
        biome:["forest","ice","mine","ruins"][seed%4]});
      const original = structuredClone(loot);
      const next = licensedLoot(loot,ids);
      expect(next).toEqual(licensedLoot(loot,ids));
      expect(loot).toEqual(original);
      expect(next.wand.alwaysCast?.length).toBe(original.wand.alwaysCast?.length);
      expect(next.slots.filter(Boolean)).toHaveLength(loot.slots.filter(Boolean).length);
      expect(next.slots.some(id=>id && SPELLS[id].kind==="projectile")).toBe(true);
      for (const spell of [...next.slots,...next.wand.alwaysCast ?? []]) if (spell) expect(ids).toContain(spell);
      expect(licensedLoot(loot,knownSpells(Object.keys(SPELLS)))).toEqual(original);
    }
  });

  it.each([true,false])("旧档三选一保留在眼前，并且不进入下一轮连升，选旧牌=%s", take => {
    const {s} = trial();
    s.upgradePool = [...ADVENTURE_REWARDS];
    grantXp(s,1000);
    const old = "upgrade.spell.fireball";
    const another = "upgrade.wand.mana";
    s.run.offer = [REWARD_BY_ID.get(old)!,REWARD_BY_ID.get(another)!];
    limitOldRun(s,knownSpells());
    expect(savedRewards(s)).toContain(old);
    expect(s.upgradePool.map(u=>u.id)).not.toContain(old);
    expect(applyUpgrade(s,take?old:another).ok).toBe(true);
    expect(savedRewards(s).includes(old)).toBe(take);
    while (s.run.phase === "levelup") {
      expect(s.run.offer!.map(u=>u.id)).not.toContain(old);
      expect(applyUpgrade(s,s.run.offer![0].id).ok).toBe(true);
    }
  });
});

describe("战斗来源、档案和实际时间", () => {
  it("发射时绑定出发实例，飞行中换杖，1 血只计 1 伤害。角色技只进总计", () => {
    const {s,id} = trial();
    monster(s,1);
    step(s,1,fire);
    expect(s.projectiles).toHaveLength(1);
    s.weapon = makeWeapon(["spell.spark"],"wand.gambler");
    step(s,22);
    expect(s.run.kills).toBe(1);
    monster(s,2);
    detonatePlayerArea(s,vec3(),{damage:999,radius:10,falloff:1},"skill.nova");
    const r = battleRecord(s)!;
    expect(r).toMatchObject({ damage:3, hits:2, casts:1, bestCombo:2, obtained:0 });
    expect(Object.keys(r.wands)).toEqual([id]);
    expect(r.wands[id]).toMatchObject({damage:1,hits:1,kills:1,casts:1});
    expect(r.spells["spell.spark_bolt"]).toMatchObject({damage:1,hits:1,kills:1,casts:1,obtained:0});
    expect(s.run.kills).toBe(2);
    expect(liveCombo(s)?.streak).toBe(2);
  });

  it("燃烧同步扣血但不增加命中，旧母弹的持续伤害由原杖承担", () => {
    const {s,id} = trial(["spell.fireball"]);
    const enemy = monster(s,120);
    step(s,1,fire);
    const ball = s.projectiles[0];
    ball.damage = 20; ball.explosion = null; ball.weave = undefined;
    s.weapon = makeWeapon(["spell.spark"],"wand.gambler");
    for(let i=0;i<150 && !enemy.status?.burnSeconds;i++)step(s);
    expect(enemy.status?.burnSeconds).toBeGreaterThan(0);
    const initial = battleRecord(s)!;
    step(s,70);
    const r = battleRecord(s)!;
    expect(r.damage).toBeCloseTo(120-enemy.hp,6);
    expect(r.damage).toBeGreaterThan(initial.damage);
    expect(r.wands[id].damage).toBeCloseTo(r.damage);
    expect(r.spells["spell.fireball"].hits).toBe(1);
  });

  it("触发载荷跨换杖，法力账单只计一次，实际子弹按自己的法术计伤", () => {
    const {s,id} = trial(["spell.trigger","spell.icicle"]);
    monster(s,400);
    step(s,1,fire);
    s.weapon=makeWeapon(["spell.spark"],"wand.gambler");
    step(s,80);
    const r=battleRecord(s)!;
    expect(r.casts).toBe(1);
    expect(r.spells["spell.trigger"].casts).toBe(1);
    expect(r.spells["spell.icicle"].casts).toBe(1);
    expect(r.spells["spell.icicle"].damage).toBeGreaterThan(0);
    expect(r.wands[id].damage).toBeCloseTo(r.damage);
  });

  it("暂停、跨日、选牌、进化、拾杖和再次读取摘要都不重复", () => {
    let now=seedDate;
    const {s} = trial(undefined,()=>now);
    step(s,60);
    pauseRun(s);
    now+=5000;
    step(s,300);
    expect(s.run.elapsed).toBeCloseTo(1);
    resumeRun(s);
    choose(s,"upgrade.spell.icicle");
    const evo=s.upgradePool.find(u=>gifts.get(u.id)?.evolution?.spellId==="spell.icicle")!;
    choose(s,evo.id);
    const {wand,build,state}=makeWeapon(["spell.spark","spell.icicle"]);
    const item:WandInstance={id:wand.id,wand,build,state};
    recordLoot(s,item);
    step(s,90);
    const r=battleRecord(s)!;
    expect(battleRecord(s)).toEqual(r);
    expect(r.spells["spell.icicle"]).toMatchObject({obtained:2,evolutions:1});
    expect(r).toMatchObject({obtained:3,evolutions:1});
    expect(r.days[dayKey(seedDate)].seconds).toBeCloseTo(1);
    expect(r.days[dayKey(now)].seconds).toBeCloseTo(1.5);
    expect(r.days[dayKey(now)].obtained).toBe(3);
    expect(r.days[dayKey(now)].xp).toBeGreaterThan(0);
    expect(r.days[dayKey(seedDate)].xp).toBe(0);
  });

  it("战斗存档携带未命中弹体、选牌和连杀，2 次冷读取后旧弹仍按原实例记账", async () => {
    const {p,run,id}=trial();
    const rig = createRig({ slots: ["spell.spark_bolt"] });
    const s=rig.target.combat;
    rig.target.wandRun=run;
    s.upgradePool=adventureRewards(run.library!);
    attachAdventure(s);
    startLedger(s,run);
    const start=s.player.position;
    const foe=spawnEnemy(s,{...SLIME,maxHp:1,xp:1},vec3(start.x+1.2,0,start.z));
    detonatePlayerArea(s,foe.position,{radius:1.2,damage:10,falloff:1},"skill.nova");
    step(s,1,fire);
    expect(captureLedger(s)?.flights.length).toBeGreaterThan(0);
    const before=captureLedger(s)!;
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    for(let i=0;i<2;i++){
      const result=await rig.service.loadLatest();
      if (!result.ok || !result.restored) throw Error(JSON.stringify(result));
      const t=result.restored.combat;
      expect(captureLedger(t)).toEqual(before);
      expect(result.restored.wandRun?.library).toEqual(run.library);
      expect(liveCombo(t)?.streak).toBe(1);
      const q=t.projectiles.find(x=>x.owner==="player")!;
      spawnEnemy(t,{...SLIME,maxHp:1,xp:1},{...q.position,y:0});
      step(t,1);
      expect(battleRecord(t)?.wands[id].damage).toBe(1);
      expect(battleRecord(t)?.bestCombo).toBe(2);
    }
    expect(recordsOf(p).seconds).toBe(0);
  },30000);

  it("坏战绩不能伪造已完成的委托或挪用来源", () => {
    const {s,run}=trial();
    step(s,1,fire);
    const save=captureLedger(s)!;
    const copy=()=>{
      const target=createCombatState({arenaHalfSize:40,weapon:makeWeapon(["spell.spark_bolt"]),run:{progressionEnabled:true}});
      target.time=s.time;
      target.tick=s.tick;
      target.run.elapsed=s.run.elapsed;
      target.run.tick=s.run.tick;
      target.nextProjectileId=s.nextProjectileId;
      target.projectiles=structuredClone(s.projectiles);
      return target;
    };
    const same=copy();
    startLedger(same,run,save);
    expect(captureLedger(same)).toEqual(save);
    save.flights[0][1].wand="wins.ghost";
    expect(()=>startLedger(copy(),run,save)).toThrow("战绩来源不合法");
    const invalid=captureLedger(s)!;
    invalid.book.days[dayKey(seedDate)].damage+=999;
    expect(()=>startLedger(copy(),run,invalid)).toThrow("本局战绩与每日明细不符");
    const practice=createCombatState({arenaHalfSize:40,weapon:makeWeapon(["spell.spark"]),run:{progressionEnabled:false}});
    startLedger(practice,run);
    step(practice,4,fire);
    expect(battleRecord(practice)).toBeUndefined();
  });

  it("掉落杖撤离后带回准确的伤害，战绩跨过 50 局历史裁剪仍去重", () => {
    const {s,p,run}=trial();
    const recipe={seed:22,locationId:"s",kind:"elite_nest",danger:3};
    const loot=generateWandLoot(recipe);
    const pickup={runWandId:run.runId+":"+loot.id,templateId:loot.id,recipe};
    run.pickups.push(pickup);
    s.weapon.wand={...WANDS["wand.apprentice"],id:pickup.runWandId,name:loot.name};
    s.weapon.build.wandId=pickup.runWandId;
    monster(s,1);
    step(s,1,fire); step(s,40);
    const report={runId:run.runId,characterId:p.selectedCharacterId,outcome:"victory" as const,
      battle:battleRecord(s),survivedSeconds:s.run.elapsed,kills:s.run.kills,unusedPotions:0,level:1,startedAt:0,
      sightings:{[SLIME.id]:s.run.kills}};
    const settled=settleAdventure(p,report).profile;
    const reward={...pickup,slots:["spell.spark"]};
    let career=grantRunWands(settled,run.runId,[reward]);
    const item=career.wandCollection!.instances.find(w=>w.templateId===loot.id)!;
    expect(recordsOf(career).wands[item.instanceId]).toMatchObject({damage:1,kills:1,bestRun:1});
    expect(recordsOf(career).wands[pickup.runWandId]).toBeUndefined();
    expect(grantRunWands(career,run.runId,[reward])).toBe(career);
    expect(career.bestiary?.[SLIME.id].kills).toBe(1);
    for (let i=0;i<52;i++) career=settleAdventure(career,{...report,runId:"run.more."+i,
      outcome:"abandoned",battle:undefined,sightings:undefined,survivedSeconds:1,kills:0}).profile;
    expect(career.history).toHaveLength(50);
    expect(settleAdventure(career,report).profile).toBe(career);
    expect(recordsOf(career).seconds).toBeCloseTo(52+s.run.elapsed);
    expect(recordsOf(career).heroes[p.selectedCharacterId].runs).toBe(53);
    expect(career.stats.runs).toBe(1);
  });

  it("只用历史里确有的游玩时长补旧档，不从墙钟或旧装备捏造伤害", () => {
    const p=fresh();
    const input={runId:"run.old",characterId:p.selectedCharacterId,outcome:"gameover" as const,
      survivedSeconds:22,kills:5,level:2,unusedPotions:0,startedAt:1};
    const old=settleAdventure(p,input).profile;
    delete old.records;
    old.history.push({...old.history[0]});
    expect(recordsOf(old)).toMatchObject({partial:true,seconds:22,damage:0,wands:{},spells:{}});
    expect(recordsOf(settleAdventure(old,{...input,runId:"run.next"}).profile).seconds).toBe(44);
  });
});
