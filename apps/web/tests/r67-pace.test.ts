import { describe, expect, it } from "vitest";
import { createCombatState, updateSpawner, applyUpgrade, drainEvents, stepCombat, vec3, type CombatState } from "@spellweft/combat-core";
import { adventureSpawn } from "../src/game/draft/waves";
import { ADVENTURE_REWARDS } from "../src/game/draft/gifts";
import { attachAdventure } from "../src/game/draft/adventure";
import { installCamp } from "../src/game/expedition/progress";
import { expeditionWaves } from "../src/game/expedition/waves";
import { crowdStage, crowdEnemy } from "../src/game/expedition/encounterPace";
import { FIXED_DT, makeWeapon } from "./support";

function setup(modern: boolean, seed: number) {
  const s = createCombatState({ critical:true, weapon:makeWeapon(["spell.spark_bolt","spell.spark","spell.icicle"]),
    arenaHalfSize:36, playerPosition:vec3(), spawn:adventureSpawn(), upgradePool:ADVENTURE_REWARDS,
    run:{seed,progressionEnabled:true} });
  attachAdventure(s);
  installCamp(s,{rank:1,biome:"forest",regionId:"probe",sites:[],landing:{x:0,z:0}},undefined,
    modern ? {tier:0,oath:null}:undefined);
  expeditionWaves(s,"forest",0);
  return s;
}

/** 隔离普通波次，固定起点、三张初级、相同走圆半径与瞄准策略。仅免受伤害，不改伤害输出或经验入账。 */
function sample(s: CombatState) {
  s.player.invulnerableTimer=90;
  const xpStart=s.run.xpToNext;
  let count=0, peak=0;
  const at:number[]=[];
  for(let i=0;i<3600;i++) {
    const p=s.player.position;
    const d=(x:number,z:number)=>(x-p.x)**2+(z-p.z)**2;
    const target=s.enemies.filter(e=>e.alive).sort((a,b)=>d(a.position.x,a.position.z)-d(b.position.x,b.position.z))[0];
    const angle=i/60*.94;
    const x=target ? target.position.x-p.x : 1;
    const z=target ? target.position.z-p.z : 0;
    const mag=Math.hypot(x,z)||1;
    stepCombat(s,{moveX:Math.cos(angle),moveZ:Math.sin(angle),dash:false,cast:{
      mode:"manual",aimSource:"manual",wantsToFire:!!target,targetId:null,aimDirection:vec3(x/mag,0,z/mag)}},FIXED_DT);
    const n=s.enemies.filter(e=>e.alive).length;
    count+=n;peak=Math.max(peak,n);
    while (s.run.phase==="levelup"&&s.run.offer?.length) {
      at.push(Math.round(s.run.elapsed*10)/10);
      if(!applyUpgrade(s,s.run.offer[0].id).ok)throw Error("upgrade");
    }
    drainEvents(s);
  }
  return {xpStart,elapsed:Math.round(s.run.elapsed),level:s.run.level,kills:s.run.kills,mean:+(count/3600).toFixed(2),peak,at};
}

describe("清晰施法与持续补员",()=>{
  it("普通远征起手人数与批次增加，补员晶体逐个结算，旧档、旧敌人和 Boss 不受改写",()=>{
    const old=setup(false,331),next=setup(true,331);
    expect(next.spawn!.stages.slice(0,2).map(w=>w.target)).toEqual([10,15]);
    expect(old.spawn!.stages.slice(0,2).map(w=>w.target)).toEqual([5,8]);
    const neutral = setup(true,331);
    expeditionWaves(neutral,"mine",0);
    expect(neutral.spawn!.stages.slice(0,2).map(w=>w.target)).toEqual([11,16]);
    const since = 5521/60;
    for (const from of [36,84]) {
      const v={...old.spawn!.stages[0],from:since+from};
      expect(crowdStage(v,"find",since,0)).toMatchObject({target:v.target+3,batch:v.batch});
    }
    expect(next.spawn!.stages[0].interval).toBeLessThan(old.spawn!.stages[0].interval);
    expect(next.spawn!.roster!.every((e,i)=>e.definition.xp!>0&&e.definition.xp!<old.spawn!.roster![i].definition.xp!)).toBe(true);
    const boss=next.spawn!.boss!.definition;
    expect(crowdEnemy(boss)).toBe(boss);
    expect(crowdStage(next.spawn!.stages[0],"final",0,6).target).toBe(11);
    for (const s of [old,next]) for(let i=0;i<360;i++) updateSpawner(s,FIXED_DT);
    expect(next.enemies.length).toBeGreaterThan(old.enemies.length);
    expect(next.enemies.length).toBeLessThanOrEqual(10);
    expect(next.boss.spawned).toBe(false);
  });
  it("同种子同操作的首分钟普通怪群与升级对照",()=>{
    const pair=[false,true].map(mode=>sample(setup(mode,331)));
    console.log("R67-FIRST",JSON.stringify(pair));
    expect(pair.every(p=>p.elapsed===60)).toBe(true);
    expect(pair[1].mean).toBeGreaterThan(pair[0].mean);
    expect(pair[1].level).toBeLessThan(pair[0].level);
  },25000);
});
