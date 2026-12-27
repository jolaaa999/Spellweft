import { describe, expect, it } from "vitest";
import {
  applyUpgrade, buildOffer, canOffer, createCombatState, drainEvents, grantXp, pauseRun, resumeRun, skillReadyIn,
  spawnEnemy, vec3, type CombatState, type InputCommand, type SkillCastSpec, type UpgradeDefinition,
} from "@spellweft/combat-core";
import { previewWandCycle } from "@spellweft/spell-core";
import { SLIME, SPELLS, UPGRADE_POOL } from "@spellweft/game-data";
import { adopt, createRig, FIXED_DT, makeWeapon } from "./support";
import { attachAdventure, captureGifts, castAdventureSkill, restoreAdventure, stepAdventure, traitsFor }
  from "../src/game/draft/adventure";
import { isShot } from "../src/game/draft/evolution";
import { ADVENTURE_REWARDS, gifts, REWARD_BY_ID } from "../src/game/draft/gifts";
import { PLAY_SPELLS } from "../src/game/draft/pacedSpells";
import { adventureSpawn } from "../src/game/draft/waves";

const starter = ["spell.icicle", "spell.spark", "spell.spark_bolt"];
const idle = { moveX: 0, moveZ: 0, dash: false, cast: {
  mode: "manual", aimSource: "none", wantsToFire: false, aimDirection: null, targetId: null,
} } as const;
const fire: InputCommand = { ...idle, cast: { ...idle.cast, wantsToFire: true, aimSource: "manual", aimDirection: vec3(1,0,0) } };

function run(seed=46, slots=starter) {
  const state = createCombatState({
    weapon: makeWeapon(slots), arenaHalfSize: 40, playerPosition: vec3(),
    run: { seed, progressionEnabled: true }, upgradePool: ADVENTURE_REWARDS,
  });
  attachAdventure(state);
  return state;
}
function pick(s: CombatState, id: string) {
  // 为组合用例指定一张真实定义。阶段、重复校验、应用与记账仍走统一入口。
  grantXp(s, s.run.xpToNext-s.run.xp);
  s.run.offer = [REWARD_BY_ID.get(id)!];
  expect(applyUpgrade(s, id), id).toEqual({ok: true});
}
function step(s: CombatState, n=1, command: InputCommand=idle) {
  for (let i=0; i<n; i++) stepAdventure(s,command,FIXED_DT);
}

describe("R56 冒险成长和施法", () => {
  it("开局即有形态、动作与杖身三种路线，连升分配使用原随机序列", () => {
    const all = new Set<string>();
    const replay = (seed: number) => {
      const s = run(seed);
      const cards:string[][] = [];
      grantXp(s, 600);
      while (s.run.phase === "levelup") {
        const options = s.run.offer!;
        const families = options.map(u => gifts.get(u.id)?.face.family ??
          (u.effect.kind === "grant-spell" ? "spell" : "stat"));
        if (!cards.length) expect(families).toEqual(["evolution", "hero", "wand"]);
        expect(new Set(families).size).toBe(3);
        for (const family of families) all.add(family);
        cards.push(options.map(u => u.id));
        const chosen = options[(seed + cards.length) % options.length]!;
        expect(applyUpgrade(s, chosen.id).ok).toBe(true);
        if (!chosen.repeatable) expect(canOffer(s, chosen)).toBe(false);
      }
      return { cards, rng:s.run.rng, taken:s.run.takenUpgrades };
    };
    for (let seed=20; seed<32; seed++) expect(replay(seed)).toEqual(replay(seed));
    expect([...all].sort()).toEqual(["evolution","hero","potion","skill","spell","stat","talent","wand"]);
    expect(REWARD_BY_ID.size).toBe(ADVENTURE_REWARDS.length);
    const old = createCombatState({arenaHalfSize: 40, weapon: makeWeapon(starter), upgradePool: UPGRADE_POOL});
    expect(buildOffer(old)).toHaveLength(3);
    expect(canOffer(old, REWARD_BY_ID.get("gift.hero.dash")!)).toBe(false);
  });

  it("所有分支改变弹体行为，不能把已有投射物、图鉴或新局一起改了", () => {
    const branchSet = new Set<string>();
    for (const g of gifts.values()) {
      if (!g.evolution) continue;
      const {spellId, branch} = g.evolution;
      const primary = PLAY_SPELLS[spellId]!;
      if (!isShot(primary)) throw Error(spellId);
      branchSet.add(branch);
      const s = run(66,[spellId, "spell.bolt"]);
      s.weapon.wand.manaMax=1000;
      s.weapon.state.mana=1000;
      pick(s, g.definition.id);
      const next = s.weapon.catalog[spellId];
      if (!isShot(next)) throw Error(spellId);
      expect(next.weave, g.definition.id).not.toEqual(primary.weave);
      expect(next.damage).toBe(primary.damage);
      expect(next.speed).toBe(primary.speed);
    }
    expect(branchSet.size).toBe(10);
    const s = run(76,["spell.icicle"]);
    step(s,1,fire);
    const old = s.projectiles[0]!;
    pick(s,"gift.evolution.split.icicle");
    pick(s,"gift.evolution.frost.icicle");
    step(s,39);
    step(s,1,fire);
    expect(old.weave?.split).toBeUndefined();
    expect(s.projectiles.at(-1)?.weave).toMatchObject({split:6, field:"frost"});
    expect(previewWandCycle(s.weapon).casts[0]?.projectiles[0]?.weave).toMatchObject({split:6,field:"frost"});
    expect(PLAY_SPELLS["spell.icicle"]).toEqual(run().weapon.catalog["spell.icicle"]);
    expect(canOffer(s,REWARD_BY_ID.get("gift.evolution.pierce.icicle")!)).toBe(false);
  });

  it("按真实法杖排除改轨、耗尽和未装配目标，常驻和载荷仍可进化", () => {
    const rebound = REWARD_BY_ID.get("gift.wand.rebound")!;
    const split = REWARD_BY_ID.get("gift.evolution.split.icicle")!;
    const s = run(41,["spell.silk_wave","spell.glass_chisel"]);
    expect(previewWandCycle(s.weapon).casts[0]?.projectiles[0]?.weave?.motion).toBe("wave");
    expect(canOffer(s,rebound)).toBe(false);
    expect(canOffer(s,split)).toBe(false);
    s.weapon.build.slots[1]="spell.icicle";
    expect(canOffer(s,rebound)).toBe(true);
    expect(canOffer(s,split)).toBe(true);
    s.weapon.state.uses=[{slot:1,spellId:"spell.icicle",remaining:0}];
    expect(canOffer(s,split)).toBe(false);
    s.weapon.build.slots[1]="spell.bolt";
    s.weapon.wand.alwaysCast=["spell.icicle"];
    expect(canOffer(s,split)).toBe(true);
    const carrier=run(99,["spell.trigger","spell.icicle"]);
    expect(canOffer(carrier,split)).toBe(true);
    pick(carrier,split.id);
    expect(previewWandCycle(carrier.weapon).casts[0]?.projectiles[0]?.trigger?.projectiles[0]?.weave?.split).toBe(6);
  });

  it("玩家弹体仅放慢移动，直线射程保持，光束、驻留和轨道不变", () => {
    let changed=0;
    for (const [id, source] of Object.entries(SPELLS)) {
      const actual=PLAY_SPELLS[id];
      if (!isShot(source)) {
        expect(actual).toBe(source);
      } else if (["beam","orbit","mine","accelerate"].includes(source.weave?.motion??"")) {
        expect(actual).toMatchObject({ speed:source.speed, lifetime:source.lifetime });
      } else if (isShot(actual) && source.speed > 0) {
        expect(actual.speed).toBeCloseTo(source.speed*.75,7);
        expect(actual.speed*actual.lifetime).toBeCloseTo(source.speed*source.lifetime,7);
        changed++;
      }
    }
    expect(changed).toBeGreaterThan(50);
    for (const modifier of ["spell.tailwind","spell.nest_knot","spell.moon_guard"]) {
      const w=makeWeapon([modifier,"spell.kiln_pin"]);
      const view=previewWandCycle(w).casts[0]!.projectiles[0]!;
      const paced=previewWandCycle({...w,catalog:PLAY_SPELLS}).casts[0]!.projectiles[0]!;
      expect(paced.speed).toBe(view.speed);
      expect(paced.lifetime).toBe(view.lifetime);
    }
  });

  it("冲刺、法杖、受击和击杀可叠加，固定步多次推进不会重复消费同一个事件", () => {
    const s=run();
    for (const id of ["hero.dash","hero.counter","hero.ward","wand.echo","wand.prism","wand.rebound",
      "talent.bloom","talent.harvest","talent.arc","potion.flare"]) pick(s,"gift."+id);
    step(s,1,{...fire,moveX:1,dash:true});
    expect(s.projectiles.filter(p=>p.spellId==="gift.wand.prism")).toHaveLength(2);
    expect(s.projectiles.some(p=>p.spellId==="gift.potion.flare")).toBe(true);
    expect(s.projectiles.find(p=>p.spellId==="spell.icicle")?.weave?.bounces).toBe(2);
    step(s,10);
    expect(s.fields.filter(f=>f.kind==="burn")).toHaveLength(3);
    step(s,55,fire);
    expect(captureGifts(s)?.find(x=>x.id==="gift.wand.echo")?.count).toBe(s.weapon.state.castCount);
    expect(drainEvents(s).some(e=>e.type==="weave-beam")).toBe(true);
    s.player.hp=70;
    for (let j=0;j<8;j++) spawnEnemy(s,{...SLIME,maxHp:1},vec3(s.player.position.x+2,0,.15*j));
    const q:SkillCastSpec = { id:"test.folio",kind:"nova",slot:"Q",manaCost:0,damage:20,radius:6,count:1,speed:0,
      lifetime:1,cooldown:5,element:"fire",spread:0,falloff:.8 };
    expect(castAdventureSkill(s,q,{}).ok).toBe(true);
    expect(s.run.kills).toBe(8);
    expect(s.player.hp).toBe(76);
    expect(s.player.invulnerableTimer).toBe(1.2);
    expect(s.projectiles.filter(p=>p.spellId==="gift.talent.bloom")).toHaveLength(14);
    expect(s.projectiles.filter(p=>p.spellId==="gift.talent.arc")).toHaveLength(4);
    expect(s.pickups).toHaveLength(8);
    expect(s.pickups.slice(0, 6).every(o => o.magnet && o.position.x > s.player.position.x)).toBe(true);
    step(s);
    expect(captureGifts(s)?.find(x=>x.id==="gift.talent.arc")?.count).toBe(8);
    s.player.invulnerableTimer=0;
    s.projectiles.push({id:s.nextProjectileId++,position:{...s.player.position},owner:"enemy",spellId:"enemy",
      velocity:vec3(1,0,0),damage:5,element:"arcane",age:0,radius:.32,lifetime:1,alive:true,
      payload:null,triggered:false,explosion:null,chain:0,homing:false});
    step(s);
    expect(s.projectiles.filter(p=>p.spellId==="gift.hero.counter")).toHaveLength(10);
  });

  it("主动技只在成功时改变形态，药剂按模拟时间到期且不会因暂停或重新加载重发", () => {
    const s=run();
    for (const id of ["skill.twin","skill.nova","skill.wake","potion.vortex"]) pick(s,"gift."+id);
    const e:SkillCastSpec={id:"test.skill",kind:"projectile",slot:"E",manaCost:2,damage:20,
      radius:1,count:1,speed:14,lifetime:1,cooldown:6,element:"ice",spread:0,falloff:.6};
    const q:SkillCastSpec={...e,kind:"nova",slot:"Q"};
    expect(castAdventureSkill(s,e,{}).ok).toBe(true);
    expect(castAdventureSkill(s,e,{}).ok).toBe(false);
    expect(castAdventureSkill(s,q,{}).ok).toBe(true);
    expect(s.projectiles.filter(p=>p.spellId==="gift.skill.twin")).toHaveLength(2);
    expect(s.projectiles.filter(p=>p.spellId==="gift.skill.nova")).toHaveLength(12);
    expect(s.projectiles.filter(p=>p.spellId==="gift.skill.wake")).toHaveLength(4);
    pick(s,"gift.potion.dew");
    expect([skillReadyIn(s,"E"),skillReadyIn(s,"Q")]).toEqual([0,0]);
    step(s,65);
    expect(s.fields.some(f=>f.kind==="gravity")).toBe(true);
    const clock=traitsFor(s);
    pauseRun(s);
    step(s,1800);
    expect(traitsFor(s)).toEqual(clock);
    resumeRun(s);
    step(s,1500);
    expect(traitsFor(s).filter(x=>x.trait.family==="potion").every(x=>!x.active)).toBe(true);
    expect(s.fields).toHaveLength(0);
  });

  it("编排时指出未能触发的进化，换回可用编排后自动恢复", () => {
    const s=run();
    pick(s,"gift.evolution.frost.icicle");
    expect(traitsFor(s)[0]!.active).toBe(true);
    s.weapon.build.slots=["spell.kiln_dye","spell.icicle",null,null,null];
    expect(traitsFor(s)[0]).toMatchObject({active:false,status:"修正器覆盖"});
    s.weapon.build.slots.fill(null);
    s.weapon.wand.alwaysCast=["spell.icicle"];
    expect(traitsFor(s)[0]).toMatchObject({active:false,status:"未能施放"});
    s.weapon.build.slots[0]="spell.bolt";
    expect(traitsFor(s)[0]!.active).toBe(true);
  });

  it("正常回蓝后仍能施放的法术可继续进化，停驻弹命中仍可跳电", () => {
    const s = run(68,["spell.fireball","spell.fault_star"]);
    const id = "gift.evolution.split.fault_star";
    expect(canOffer(s,REWARD_BY_ID.get(id)!)).toBe(true);
    pick(s,id);
    expect(traitsFor(s)[0]!.active).toBe(true);
    step(s,1,fire);
    step(s,160);
    step(s,1,fire);
    expect(s.projectiles.some(p=>p.spellId==="spell.fault_star" && p.weave?.split===6)).toBe(true);
    const t = run(67,["spell.spark"]);
    pick(t,"gift.evolution.link.spark");
    t.weapon.build.slots=["spell.nest_knot","spell.spark",null,null,null];
    expect(traitsFor(t)[0]!.active).toBe(true);
    step(t,1,fire);
    expect(t.projectiles[0]?.weave).toMatchObject({motion:"mine",chain:3});
  });

  it("同局序列化和恢复保留待选、触发计数、冷却及地面场，继续不会重饮药剂", async () => {
    const rig=createRig({slots:starter});
    const first=rig.target.combat;
    first.upgradePool=ADVENTURE_REWARDS;
    first.spawn=adventureSpawn();
    attachAdventure(first);
    for (const id of ["evolution.split.icicle","wand.echo","potion.dew","potion.vortex"]) pick(first,"gift."+id);
    first.player.hp=55;
    step(first,1,fire);step(first,36);
    grantXp(first,first.run.xpToNext-first.run.xp);
    const savedHp=first.player.hp;
    expect(savedHp).toBeLessThan(first.player.maxHp);
    expect(first.run.phase).toBe("levelup");
    const before=captureGifts(first);
    const ids=first.run.offer!.map(u=>u.id);
    const savedRng=first.run.rng;
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    const restored=await rig.service.loadLatest();
    if (!restored.ok || !restored.restored) throw Error("未还原待选局");
    adopt(rig,restored.restored);
    const second=rig.target.combat;
    expect(second.run.offer?.map(u=>u.id)).toEqual(ids);
    expect(second.run.rng).toBe(savedRng);
    expect(second.player.hp).toBe(savedHp);
    expect(second.fields).toEqual(first.fields);
    expect(captureGifts(second)).toEqual(before);
    expect(traitsFor(second)).toEqual(traitsFor(first));
    function continueFrom(s:CombatState) {
      expect(applyUpgrade(s,ids[0]!).ok).toBe(true);
      drainEvents(s);
      step(s,68,fire);
      return {fields:s.fields, echo:captureGifts(s), state:s.weapon.state, shots:s.projectiles,events:drainEvents(s), rng:s.run.rng};
    }
    expect(continueFrom(second)).toEqual(continueFrom(first));
    expect(captureGifts(run())).toBeUndefined();
  });

  it("拒绝损坏的待选卡与时钟、旧池伪装，不读快照里的发奖参数", () => {
    const protectedRun = (bad: UpgradeDefinition[]) => {
      const s=run();
      grantXp(s,s.run.xpToNext);
      s.run.offer=bad;
      restoreAdventure(s);
      return s;
    };
    const foreign=REWARD_BY_ID.get("gift.evolution.split.fireball")!;
    const hero=REWARD_BY_ID.get("gift.hero.dash")!;
    for (const bad of [[],new Array<UpgradeDefinition>(3),[hero,hero],[foreign],[hero,hero,hero,hero]]) {
      expect(()=>protectedRun(bad)).toThrow();
    }
    const state=protectedRun([{ ...hero, effect:{kind:"wand-mana",amount:10000} }]);
    expect(state.run.offer?.[0]).toBe(hero);
    const initial=state.weapon.wand.manaMax;
    expect(applyUpgrade(state,hero.id).ok).toBe(true);
    expect(state.weapon.wand.manaMax).toBe(initial);
    expect(()=>restoreAdventure(state,[])).toThrow();
    expect(()=>restoreAdventure(state,[{id:hero.id,acquired:0,ready:0,count:3}])).toThrow();
    const old=run();
    old.upgradePool=UPGRADE_POOL;
    old.run.offer=[{...hero,effect:{kind:"wand-mana",amount:1}}];
    expect(()=>restoreAdventure(old)).toThrow();
  });
});
