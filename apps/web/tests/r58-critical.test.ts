import { describe,expect,it } from "vitest";
import {
  applyUpgrade,spawnEnemy,canOffer,createCombatState,criticalProfile,drainEvents,grantXp,pauseRun,resumeRun,vec3,
  type CombatState,type InputCommand,
} from "@spellweft/combat-core";
import { attachAdventure, captureGifts, stepAdventure } from "../src/game/draft/adventure";
import { criticalAftermath } from "../src/game/draft/criticalGifts";
import { ADVENTURE_REWARDS, REWARD_BY_ID } from "../src/game/draft/gifts";
import { currentScore, forecastLinks, resonanceView } from "../src/game/draft/resonance/score";
import { adventureSpawn } from "../src/game/draft/waves";
import { freezeCharacter } from "../src/game/characterSnapshot";
import { PRACTICE_WAND, SpellTrial, trialSetup } from "../src/hub/trial/trial";
import { bundles } from "../src/hub/trial/ensembles";
import { adopt,createRig,FIXED_DT,makeWeapon } from "./support";

import type { SnapshotContext } from "@spellweft/save-core";
import { createCombatProvider } from "../src/game/save/providers/combatEntities";
import { shoot } from "../src/game/draft/shot";
import { trialDamageText } from "../src/hub/trial/damageLabels";
import { HitLabels } from "../src/game/critical/HitLabels";
import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";

const dummy={id:"test.stone",name:"石靶",maxHp:3000,speed:0,radius:.52,attackDamage:0,
  attackRange:0,attackCooldown:60,color:"#eee",attacks:[]};
const hero="character.frostbell";
const slots=["spell.icicle","spell.spark","spell.thorn"];
const rest:InputCommand={moveX:0,moveZ:0,dash:false,cast:{
  wantsToFire:false,aimDirection:vec3(1,0,0),targetId:null,mode:"manual",aimSource:"manual",
}};
const reward=(id:string)=>REWARD_BY_ID.get("gift."+id)!;
const links=(s:CombatState)=>resonanceView(s)?.links.map(l=>l.id)??[];
function pick(s:CombatState,id:string) {
  const gift=reward(id);
  grantXp(s,s.run.xpToNext-s.run.xp);
  s.run.offer=[gift];
  const before=links(s);
  const forecast=forecastLinks(s,gift).links?.map(l=>l.id)??[];
  expect(applyUpgrade(s,gift.id),id).toEqual({ok:true});
  expect(links(s).filter(l=>!before.includes(l)),id).toEqual(forecast);
}
function session(critical=true) {
  const s=createCombatState({critical,weapon:makeWeapon(slots),arenaHalfSize:30,spawn:null,
    run:{progressionEnabled:true,seed:3701},upgradePool:ADVENTURE_REWARDS});
  attachAdventure(s,[],hero);
  return s;
}
function idle(s:CombatState,n:number) {
  for(let i=0;i<n;i++) stepAdventure(s,rest,FIXED_DT);
}

describe("暴击加持与共鸣",()=>{
  it("前一版未启用暴击的对局不能抽到依赖它的卡",()=>{
    const legacy=session(false),active=session();
    for(const id of ["hero.focus","wand.gilt","talent.lattice","potion.luck","skill.sigil"]){
      expect(canOffer(legacy,reward(id)),id).toBe(false);
      expect(canOffer(active,reward(id)),id).toBe(true);
    }
  });
  it("杖芯和冲刺叠加，暂停不会消耗持续时间，蜜酒结束后恢复常态",()=>{
    const s=session();
    expect(criticalProfile(s).chance).toBe(.15);
    for(const id of ["wand.gilt","hero.focus","talent.lattice","hero.counter"])pick(s,id);
    expect(links(s)).toContain("parry");
    expect(criticalProfile(s)).toMatchObject({chance:.25,areas:true});
    stepAdventure(s,{...rest,dash:true,moveX:1},FIXED_DT);
    expect(criticalProfile(s).chance).toBeCloseTo(.6);
    pauseRun(s);idle(s,240);
    expect(criticalProfile(s).chance).toBeCloseTo(.6);
    resumeRun(s);idle(s,90);
    expect(criticalProfile(s).chance).toBe(.25);
    pick(s,"potion.luck");
    expect(criticalProfile(s).chance).toBe(1);
    expect(links(s)).toContain("eclipse");
    idle(s,481);
    expect(criticalProfile(s).chance).toBe(.25);
    expect(links(s)).not.toContain("eclipse");
  });
  it("实弹引发三枚带跳电和爆炸的金翎，技能蓄势引发一次六棱霜地",()=>{
    const kit=bundles.find(x=>x.name==="鎏金星爆")!;
    const setup=trialSetup({wand:PRACTICE_WAND,slots:kit.slots});
    const trial=new SpellTrial(kit.mode,setup.wand,setup.slots,
      [...kit.perks.filter(k=>!k.includes("evolution.")),"gift.talent.lattice"],kit.characterId);
    const s=trial.state;
    expect(links(s)).toEqual(expect.arrayContaining(["gilded","icefall","eclipse"]));
    const pens=new Map<number,number>(),shards=new Set<number>();
    let ground=false,critical=0;
    for(let i=0;i<195;i++){
      const events=trial.step(vec3(1,0,0),true,0,0,i===1?"E":undefined);
      critical+=events.filter(e=>e.type==="projectile-hit" && e.critical).length;
      for(const p of s.projectiles){
        if(p.spellId==="crit.quill"&&!pens.has(p.id)){
          pens.set(p.id,i);
          expect(p.weave?.chain).toBe(2);
          expect(p.explosion?.radius).toBe(1.74);
        }
        if(p.spellId==="crit.sigil")shards.add(p.id);
      }
      ground ||= s.fields.some(f=>f.kind==="frost" && f.spellId==="crit.icefall");
    }
    expect(ground).toBe(true);
    expect(shards.size).toBe(6);
    expect(pens.size).toBeGreaterThanOrEqual(3);
    const groups=[...new Set(pens.values())];
    expect(pens.size).toBe(groups.length*3);
    expect(groups.slice(1).every((tick,i)=>tick-groups[i]>=30)).toBe(true);
    expect(trial.read().critical?.outgoing).toBe(critical);
  });
  it("金翎和冰棱自己不能续杯，受暴击触发的逆刃只返还一次冲刺",()=>{
    const s=session();
    const ids=["hero.focus","hero.counter","wand.gilt","skill.sigil"];
    ids.forEach(id=>pick(s,id));
    const clocks=new Map(captureGifts(s)!.map(x=>[x.id,x]));
    const score=currentScore(s);
    drainEvents(s);
    for(const spellId of ["crit.quill","crit.sigil"])s.events.push({
      type:"projectile-hit",projectileId:19,enemyId:1,critical:true,position:vec3(),damage:55,
      spellId,source:"explosion",element:"lightning",
    });
    criticalAftermath(s,clocks,0,score,true);
    expect(s.projectiles).toHaveLength(0);
    expect(clocks.get("gift.skill.sigil")?.count).toBe(1);
    s.player.dashCooldown=3;
    s.events.push({type:"player-hit",sourceId:2,damage:10,sourceKind:"melee"});
    criticalAftermath(s,clocks,2,score);
    expect(s.player.dashCooldown).toBe(3);
    s.events.push({type:"player-hit",sourceId:2,damage:15,critical:true,sourceKind:"melee"});
    criticalAftermath(s,clocks,3,score);
    expect(s.player.dashCooldown).toBe(0);
    expect(clocks.get("gift.hero.focus")?.ready).toBeCloseTo(s.time+1.4);
  });
  it("暴击浮字区分敌我，同目标合并，重置后旧数字消失",()=>{
    const engine=new NullEngine({renderWidth:1440,renderHeight:850,textureSize:256,deterministicLockstep:false,lockstepMaxSteps:4});
    const scene=new Scene(engine);
    try {
      const cam=new FreeCamera("critical",new Vector3(0,14,-13),scene);
      cam.setTarget(Vector3.Zero());
      scene.activeCamera=cam;
      const hit=new HitLabels();
      const sample={type:"projectile-hit" as const,projectileId:2,enemyId:1,source:"direct" as const,
        spellId:"spell.icicle",element:"ice" as const,position:vec3(4,1,2),damage:5.5,critical:true};
      const injury={type:"player-hit" as const,sourceId:1,sourceKind:"melee" as const,damage:4.5,critical:true};
      hit.consume([sample,{...sample,damage:40,critical:false},{...sample,source:"explosion"},injury],vec3());
      const rows=hit.frame(cam,FIXED_DT,1440,850);
      expect(rows.map(x=>[x.incoming,x.damage,x.count])).toEqual([[true,4.5,1],[false,11,2]]);
      expect(rows.every(r=>r.x>0&&r.x<1440&&r.y>0&&r.y<850)).toBe(true);
      hit.reset();
      expect(hit.frame(cam,FIXED_DT,1440,850)).toEqual([]);
      hit.consume(Array.from({length:25},(_,i)=>({...sample,enemyId:i+1})),vec3());
      hit.consume([injury],vec3());
      const dense=hit.frame(cam,FIXED_DT,684,400);
      expect(dense.length).toBeLessThanOrEqual(3);
      expect(dense[0]?.incoming).toBe(true);
    } finally { scene.dispose(); engine.dispose(); }
  });
  it("高血量靶旁的金翎与冰棱飞向邻靶，不能在原靶身上原地再击",()=>{
    const s=session();
    ["wand.gilt","potion.luck","skill.sigil"].forEach(id=>pick(s,id));
    const active=new Map(captureGifts(s)!.map(x=>[x.id,x]));
    const source=spawnEnemy(s,dummy,vec3(4,0,0));
    const neighbour=spawnEnemy(s,dummy,vec3(8,0,0));
    const score=currentScore(s);
    drainEvents(s);
    criticalAftermath(s,active,0,score,true);
    shoot(s,"spell.icicle",source.position,Math.PI/2,{element:"ice",damage:10,radius:.1,speed:11,life:1});
    stepAdventure(s,rest,FIXED_DT,active);
    expect(drainEvents(s).filter(e=>e.type==="projectile-hit").map(e=>e.damage)).toEqual([20]);
    expect(s.projectiles.filter(p=>p.spellId==="crit.quill")).toHaveLength(3);
    expect(s.projectiles.filter(p=>p.spellId==="crit.sigil")).toHaveLength(6);
    stepAdventure(s,rest,FIXED_DT,active);
    expect(s.projectiles).toHaveLength(9);
    expect(drainEvents(s).some(e=>e.type==="projectile-hit")).toBe(false);
    expect(source.hp).toBe(2980);
    idle(s,28);
    const hits=drainEvents(s).filter(e=>e.type==="projectile-hit");
    for(const id of ["crit.quill","crit.sigil"]){
      expect(hits.some(e=>e.source==="direct"&&e.spellId===id&&e.enemyId===neighbour.id),id).toBe(true);
    }
    expect(hits.some(e=>e.source==="direct"&&e.enemyId===source.id)).toBe(false);
  });
  it("掠日步的增益覆盖起步同时命中的飞弹，冷却中的无效冲刺不触发",()=>{
    function dash(cooldown:number){
      const s=session();
      pick(s,"hero.focus");
      s.run.seed=2;
      s.player.dashCooldown=cooldown;
      const target=spawnEnemy(s,dummy,vec3(4,0,0));
      shoot(s,"spell.icicle",target.position,0,{element:"ice",damage:10,radius:.1,speed:11,life:1});
      stepAdventure(s,{...rest,moveZ:1,dash:true},FIXED_DT);
      const hit=drainEvents(s).find(e=>e.type==="projectile-hit");
      return [hit?.damage,criticalProfile(s).chance];
    }
    expect(dash(0)).toEqual([20,.5]);
    expect(dash(.5)).toEqual([10,.15]);
  });
  it("试法庭的逆刃回光使用真实敌方暴击，显示 4.5 并当步归还冲刺",()=>{
    const setup=trialSetup({wand:PRACTICE_WAND,slots:slots.slice(0,2)});
    const run=(focus:boolean)=>{
      const t=new SpellTrial("tide",setup.wand,setup.slots,focus?["gift.hero.focus","gift.hero.counter"]:
        ["gift.hero.counter"],"character.emberwright",5);
      for(let n=0;n<186;n++){
        const before=t.state.player.dashCooldown;
        const events=t.step(vec3(1,0,0),false,n<36||n===142?1:0,0,n===142?"dash":undefined);
        const hit=events.find(e=>e.type==="player-hit"&&e.critical);
        if(!hit || hit.type!=="player-hit")continue;
        expect(trialDamageText({critical:true,damage:hit.damage})).toBe("4.5");
        expect(before).toBeGreaterThan(.5);
        expect(t.read().critical?.incoming).toBe(1);
        return t.state.player.dashCooldown;
      }
      throw Error("应发生实际暴击");
    };
    expect(run(true)).toBe(0);
    expect(run(false)).toBeGreaterThan(.5);
    expect(trialDamageText({critical:true,damage:.4})).toBe("0.4");
    expect(trialDamageText({critical:true,damage:.038})).toBe("<0.1");
  });
  it("读取只带回三个统计字段，非法暴击事件不能流入 HUD",async()=>{
    const rig=createRig({slots}),s=rig.target.combat;
    s.critical=Object.assign({outgoing:0,incoming:0,peak:0},{labels:null});
    const provider=createCombatProvider(rig.target);
    const raw=provider.capture({} as SnapshotContext);
    for (const damage of [0,-1,NaN,Infinity]){
      const events=[{type:"player-hit",sourceId:2,sourceKind:"area",damage,critical:true}];
      expect(provider.validate!({...raw,events})).toMatchObject({ok:false});
    }
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    const data=await rig.service.loadLatest();
    if(!data.ok||!data.restored)throw Error("暴击统计无法恢复");
    expect(data.restored.combat.critical).toStrictEqual({outgoing:0,incoming:0,peak:0});
  });
  it("正式保存恢复暴击统计、杖芯、药效和临时冲刺时钟，过期后不重置",async()=>{
    const rig=createRig({slots}),s=rig.target.combat;
    rig.target.readKit=()=>({potions:1,mods:{},character:freezeCharacter(hero)});
    s.critical={outgoing:7,peak:88.25,incoming:2};
    s.upgradePool=ADVENTURE_REWARDS;
    s.spawn=adventureSpawn();
    attachAdventure(s,[],hero);
    for(const id of ["wand.gilt","hero.focus","talent.lattice","potion.luck"])pick(s,id);
    stepAdventure(s,{...rest,dash:true,moveZ:1},FIXED_DT);
    drainEvents(s);
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    const data=await rig.service.loadLatest();
    if(!data.ok||!data.restored)throw Error("暴击读档失败");
    adopt(rig,data.restored);
    const loaded=rig.target.combat;
    expect(loaded.critical).toEqual(s.critical);
    expect(loaded.critical).not.toBe(s.critical);
    expect(captureGifts(loaded)).toEqual(captureGifts(s));
    expect(criticalProfile(loaded)).toMatchObject({chance:1,areas:true});
    for(const x of [s,loaded]){ x.spawn=null;idle(x,481); }
    expect(criticalProfile(loaded).chance).toBe(.25);
    expect(captureGifts(loaded)).toEqual(captureGifts(s));
  });
});
