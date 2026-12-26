import {describe,it,expect} from "vitest";
import { applyUpgrade,drainEvents,pauseRun,resumeRun,spawnSkillProjectile,vec3,triggerTrap,updateSpawner,
  type CombatState,type InputCommand } from "@spellweft/combat-core";
import { WorldRuntime } from "@spellweft/world-runtime";
import { attachAdventure,stepAdventure } from "../src/game/draft/adventure";
import { adventureSpawn } from "../src/game/draft/waves";
import { ADVENTURE_REWARDS } from "../src/game/draft/gifts";
import { firstCamp,surveyDestination,walkingMap,destinations } from "../src/game/expedition/layout";
import { trialPlan } from "../src/game/expedition/mechanisms";
import { beforeJourneyStep,useSite,recordHunt,type JourneyPort } from "../src/game/expedition/runtime";
import { readJourney,routePois } from "../src/game/expedition/readout";
import { beginExpedition,expedition,seals,clues,restoreExpedition,captureExpedition,FINAL_HP } from "../src/game/expedition/progress";
import { expeditionWaves } from "../src/game/expedition/waves";
import { createCombatProvider } from "../src/game/save/providers/combatEntities";
import type {SnapshotContext} from "@spellweft/save-core";
import { createRig,adopt,FIXED_DT } from "./support";

const idle:InputCommand={dash:false,moveX:0,moveZ:0,cast:{
  mode:"manual",wantsToFire:false,aimSource:"none",targetId:null,aimDirection:null,
}};
const earth=(s:CombatState,p:{x:number;z:number})=>{s.player.position=vec3(p.x,0,p.z);};
function rigForRoute() {
  const rig=createRig({radius:2,runSeed:20261027});
  const {combat:s,world}=rig.target;
  s.spawn=adventureSpawn();
  s.critical={outgoing:0,incoming:0,peak:0};
  s.upgradePool=ADVENTURE_REWARDS;
  attachAdventure(s,[],"character.emberwright");
  const j=beginExpedition(s,world);
  const messages:string[]=[],loot:unknown[]=[],trail:string[]=[];
  const port:JourneyPort={world,loot:items=>loot.push(items),message:m=>messages.push(m),
    ambush:n=>n,keepEnemies:()=>new Set<number>(),effect:k=>trail.push(k),
    arrive:c=>{world.ensureAround(c.landing.x,c.landing.z,2);earth(s,c.landing);return true}};
  return {rig,s,j,port,world,loot,messages,trail};
}
function waitForSigns(s:CombatState){
  // 只调整到达时刻，后面的按钮、刷怪、飞行和生死流程均走正式入口。
  s.time+=240;s.run.elapsed+=240;
  s.run.tick+=14400;s.tick+=14400;
}
function shot(s:CombatState,id:number){
  const e=s.enemies.find(e=>e.id===id)!;
  const at=vec3(e.position.x,.75,e.position.z);
  spawnSkillProjectile(s,{spellId:"spell.icicle",element:"ice",origin:at,direction:vec3(1,0,0),
    speed:16,radius:.18,damage:e.maxHp+1,lifetime:1,explosion:null});
  stepAdventure(s,idle,FIXED_DT);
  return drainEvents(s);
}
function advanceChoices(s:CombatState){
  for(let i=0;i<20 && s.run.phase==="levelup";i++) {
    const first=s.run.offer?.[0];
    if(!first || !applyUpgrade(s,first.id).ok)throw Error("未能领取本次升级");
  }
}
describe("三枚猎印和终战仍由实际命中结算",()=>{
  it("首站跟随世界出生地，各分支的门、宝箱及全部踏盘均可以沿格心抵达",()=>{
    for(const seed of [20261027,20276865]){
      const w=new WorldRuntime({seedInput:"spellweft-"+seed}),p=w.findSpawnPoint();
      w.ensureAround(p.x,p.z,2);
      const camp=firstCamp(w,p,seed);
      expect(camp.biome).toBe(seed===20261027?"forest":"ruins");
      expect(firstCamp(w,p,seed)).toEqual(camp);
      function check(c:typeof camp) {
        const {cost}=walkingMap(w,c.landing);
        for(const site of c.sites){
          expect(cost(site.x,site.z)).toBeGreaterThan(0);
          if(site.kind==="trial")for(const pad of trialPlan(site))expect(cost(pad.x,pad.z)).toBeGreaterThan(0);
          if(site.kind==="gate")for(const dx of [-1,1])expect(cost(site.x+dx,site.z+1)).toBeGreaterThanOrEqual(0);
        }
        expect(c.sites.filter(site=>site.kind==="gate")).toHaveLength(c.rank===3?1:2);
      }
      check(camp);
      for (const area of destinations(w,seed,[camp.biome])) {
        const second=surveyDestination(w,seed,[camp.biome,area])!;
        check(second);
        for(const end of destinations(w,seed,[camp.biome,area])){
          expect(new Set([area,camp.biome,end]).size).toBe(3);
          check(surveyDestination(w,seed,[camp.biome,area,end])!);
        }
      }
    }
  },30000);
  it("等待与误触不会开终战。每次精英真死只算一枚猎印，过门不加击杀，最后击败守卫才通关",()=>{
    const {s,port,loot,trail}=rigForRoute();
    for(let rank=1;rank<=3;rank++){
      const j=expedition(s)!;
      const hunt=j.camp.sites.find(t=>t.kind==="hunt")!,gate=j.camp.sites.find(t=>t.kind==="gate")!;
      expect(j.camp.rank).toBe(rank);
      earth(s,gate);
      expect(useSite(s,"use",port)).toBe(true);
      expect(j.summoned).toBe(false);
      earth(s,hunt);
      expect(useSite(s,"use",port)).toBe(true);
      expect(j.eliteId).toBeNull();
      waitForSigns(s);
      expeditionWaves(s,j.camp.biome,2);
      updateSpawner(s,FIXED_DT);
      expect(s.boss.spawned).toBe(false);
      useSite(s,"use",port);
      const id=j.eliteId!;
      expect(id).toBeGreaterThan(0);
      expect(s.enemies.find(e=>e.id===id)?.isBoss).toBe(false);
      expect(s.enemies.filter(e=>e.isBoss)).toHaveLength(0);
      const event=shot(s,id).find(e=>e.type==="enemy-died"&&e.enemyId===id);
      if(!event || event.type!=="enemy-died")throw Error("精英没有真实死亡");
      expect(recordHunt(s,{...event,enemyId:id+1},port)).toBe(false);
      expect(recordHunt(s,event,port)).toBe(true);
      expect(recordHunt(s,event,port)).toBe(false);
      expect(s.run.bossDefeated).toBe(false);
      expect(seals(j)).toBe(rank);
      expect(loot).toHaveLength(rank);
      advanceChoices(s);expect(s.run.phase).toBe("playing");
      earth(s,gate);
      const kills=s.run.kills;
      if(rank!==3) {
        useSite(s,"use",{...port,arrive:()=>false});
        expect(expedition(s)).toBe(j);
        expect(trail.at(-1)).toBe("seal");
      }
      useSite(s,"use",port);
      expect(s.run.kills).toBe(kills);
      if(rank!==3)expect(trail.slice(-2)).toEqual(["gate","arrive"]);
      else expect(j.summoned).toBe(true);
      updateSpawner(s,FIXED_DT);
      expect(s.boss.spawned).toBe(rank===3);
    }
    const boss=s.enemies.find(e=>e.isBoss)!;
    expect(boss.definitionId).toBe("enemy.guardian");
    expect(boss.maxHp).toBe(FINAL_HP);
    expect(shot(s,boss.id).filter(e=>e.type==="victory")).toHaveLength(1);
    expect(s.run.phase).toBe("victory");
  },20000);
  it("开箱选择可取消，圈内受罚，奖励一次，暂停时停表，按风险长短增加寻踪",()=>{
    const {s,port,loot,j,world,trail}=rigForRoute(),site=j.camp.sites.find(t=>t.kind==="cache")!;
    earth(s,site);
    useSite(s,"use",port);expect(readJourney(s,world)?.choosing).toBe(true);
    earth(s,j.camp.landing);beforeJourneyStep(s,FIXED_DT,port);
    expect(useSite(s,"risk",port)).toBe(false);expect(loot).toHaveLength(0);
    earth(s,site);useSite(s,"use",port);useSite(s,"risk",port);
    const before=captureExpedition(s),hp=s.player.hp;
    pauseRun(s);
    for(let i=0;i<200;i++)beforeJourneyStep(s,FIXED_DT,port);
    expect(captureExpedition(s)).toEqual(before);
    resumeRun(s);
    for(let i=0;i<180;i++)beforeJourneyStep(s,FIXED_DT,port);
    expect(s.player.hp).toBe(hp-14);
    expect(triggerTrap(s,30)).toBe(0);
    expect(clues(s,j)).toBe(16);
    expect(loot).toHaveLength(1);
    expect(useSite(s,"use",port)).toBe(false);
    expect(trail).toEqual(["cache","cache","mistake","reward"]);
    expect(routePois(s,world).find(p=>p.id===site.id)?.done).toBe(true);
  });
  it("活体与同号死亡事件不能共存，不能在守卫仍未登场时把相位写成胜利",()=>{
    const {j,s,world,port,loot}=rigForRoute();
    waitForSigns(s);
    earth(s,j.camp.sites.find(k=>k.kind==="hunt")!);
    useSite(s,"use",port);
    const active=s.enemies.find(e=>e.id===j.eliteId)!;
    const fake={type:"enemy-died" as const,enemyId:active.id,definitionId:active.definitionId,xp:1,position:vec3()};
    s.run.kills++;
    expect(recordHunt(s,fake,port)).toBe(false);
    s.events.push(fake);
    const saved=captureExpedition(s)!;
    expect(()=>restoreExpedition(s,saved,world)).toThrow();
    expect(loot).toHaveLength(0);
    drainEvents(s);s.run.phase="victory";
    expect(()=>restoreExpedition(s,saved,world)).toThrow();
    s.run.phase="playing";
    const actual=shot(s,active.id).find(e=>e.type==="enemy-died"&&e.enemyId===active.id)!;
    s.events.push(actual);
    expect(()=>restoreExpedition(s,saved,world)).not.toThrow();
    s.events.push(actual);
    expect(()=>restoreExpedition(s,saved,world)).toThrow();
  });
  it("一枚猎印须有对应精英的真实编号与记录，常规击杀不能冒充猎印",async()=>{
    const {s,port,world,j,rig}=rigForRoute();
    waitForSigns(s);earth(s,j.camp.sites.find(t=>t.kind==="hunt")!);
    useSite(s,"use",port);
    const id=j.eliteId!;
    const hit=shot(s,id).find(e=>e.type==="enemy-died"&&e.enemyId===id);
    if(!hit||hit.type!=="enemy-died")throw Error("缺少精英死亡");
    expect(recordHunt(s,hit,port)).toBe(true);
    const saved=captureExpedition(s)!;
    expect(saved.huntIds).toEqual([id]);
    expect(()=>restoreExpedition(s,{...saved,huntIds:[]},world)).toThrow();
    expect(()=>restoreExpedition(s,saved,world,{"enemy.slime":1})).toThrow();
    const sightings={[hit.definitionId]:1};
    expect(()=>restoreExpedition(s,saved,world,sightings)).not.toThrow();
    rig.target.readKit=()=>({sightings,mods:{},potions:0});
    drainEvents(s);
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    const data=await rig.service.loadLatest();
    if(!data.ok||!data.restored)throw Error("取得猎印后无法读档");
    expect(expedition(data.restored.combat)?.huntIds).toEqual([id]);
  });
  it("缺少定义标识的死亡事件不能进入目击和发奖处理",()=>{
    const {rig}=rigForRoute();
    const provider=createCombatProvider(rig.target);
    const snap=provider.capture({} as SnapshotContext);
    const receipt={type:"enemy-died",enemyId:1,xp:0,position:vec3()};
    expect(provider.validate!({...snap,events:[receipt]})).toMatchObject({ok:false});
    expect(provider.validate!({...snap,events:[{...receipt,definitionId:"enemy.slime"}]})).toMatchObject({ok:true});
  });
  it("不接受同一区域实墙内的猎场，可行走的原存档继续保留",()=>{
    const {s,world}=rigForRoute(),saved=captureExpedition(s)!;
    const location=saved.camp.sites.find(k=>k.kind==="hunt")!;
    location.x=-11.5;location.z=18.5;
    const cell=world.worldToCell(location.x,location.z);
    expect(world.isTileStandable(cell.cellX,cell.cellZ)).toBe(false);
    expect(()=>restoreExpedition(s,saved,world)).toThrow();
    expect(()=>restoreExpedition(s,captureExpedition(s),world)).not.toThrow();
  });
  it("读档只恢复已存在的危险，不重放选择，严格拒绝提前开祭坛及跨区域伪造站点",async()=>{
    const {s,port,rig,j,world}=rigForRoute(),site=j.camp.sites.find(t=>t.kind==="cache")!;
    earth(s,site);useSite(s,"use",port);useSite(s,"risk",port);
    for(let n=0;n<34;n++){beforeJourneyStep(s,FIXED_DT,port);stepAdventure(s,idle,FIXED_DT);drainEvents(s)}
    const before=captureExpedition(s)!;
    expect(()=>restoreExpedition(s,{...before,summoned:true},world)).toThrow();
    const tampered=structuredClone(before);tampered.camp.sites[0].x+=201;
    expect(()=>restoreExpedition(s,tampered,world)).toThrow();
    expect(()=>restoreExpedition(s,undefined,world)).toThrow();
    expect((await rig.service.saveNow("manual")).ok).toBe(true);
    const loaded=await rig.service.loadLatest();
    if(!loaded.ok||!loaded.restored)throw Error("未能恢复机关中的远征");
    adopt(rig,loaded.restored);
    expect(captureExpedition(rig.target.combat)).toEqual(before);
    expect(expedition(rig.target.combat)).not.toBe(j);
    expect(rig.target.combat.spawn?.boss?.atSeconds).toBeGreaterThan(36000);
  });
});
