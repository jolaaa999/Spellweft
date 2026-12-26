import { changeRegion, hasWards, startWards, wardRoute } from "./wards/director";
import type { CombatState } from "@spellweft/combat-core";
import { SPAWN_CONFIG } from "@spellweft/game-data";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { eliteBiome, isExpeditionElite } from "./elites";
import { areas, destinations, distance, firstBiome, firstCamp, outlines, reachableCamp, type Camp } from "./layout";
import { newMechanism, restoreMechanism, type MechanismState } from "./mechanisms";
import type { ExpeditionBiome as Biome, ExpeditionSite as Site, ExpeditionPoint as Point } from "./types";

const ORIGINAL_HP=7800;
export const FINAL_HP=10300;
const LOCKED=Number.MAX_SAFE_INTEGER;
export const REQUIRED=3;
export interface Expedition {
  version:1;
  tactics?:1;
  route:Biome[];
  camp:Camp;
  tracker:string|null;
  since:number;
  enteredKills:number;
  eliteId:number|null;
  /** 顺序是本局三站的击杀顺序。只记真实的生成编号，不重复保存奖励。 */
  huntIds:number[];
  secured:boolean;
  summoned:boolean;
  devices:MechanismState[];
  /** 累计完成数含本站。只用于旅程回顾，不作为发放凭据。 */
  trials:number;
  opened:number;
  risks:number;
}

const journeys=new WeakMap<CombatState,Expedition>();
export function expedition(s:CombatState) { return journeys.get(s); }
export function captureExpedition(s:CombatState) {
  const value=journeys.get(s);
  return value && structuredClone(value);
}
export function seals(j:Expedition) {return j.camp.rank-1+Number(j.secured);}
export function device(j:Expedition,site:Site) {return j.devices.find(d=>d.id===site.id);}
export function clueGoal(j:Expedition) {return 90+20*j.camp.rank;}
/** 时间负责基础进度。清群加快辨认足迹，机关和宝箱直接补足一段。 */
export function clues(s:CombatState,j:Expedition) {
  const seconds=Math.max(0,s.run.elapsed-j.since);
  const caught=Math.max(0,s.run.kills-j.enteredKills);
  let n=.65*seconds+Math.min(.72*seconds,.12*caught);
  for(const record of j.devices)if(record.done)n+=record.kind==="trial"?22:record.choice==="risk"?16:10;
  return Math.min(clueGoal(j),Math.floor(n+1e-7));
}
export function ready(s:CombatState,j:Expedition){return clues(s,j)>=clueGoal(j);}
export function installCamp(s:CombatState,camp:Camp,prior?:Expedition) {
  const j:Expedition={
    version:1,...(hasWards(s)&&{tactics:1 as const}),route:[...(prior?.route??[]),camp.biome],camp,tracker:null,
    since:s.run.elapsed,enteredKills:s.run.kills,eliteId:null,huntIds:[...(prior?.huntIds??[])],secured:false,summoned:false,
    devices:camp.sites.filter(k=>k.kind==="trial"||k.kind==="cache").map(newMechanism),
    trials:prior?.trials??0,opened:prior?.opened??0,risks:prior?.risks??0,
  };
  journeys.set(s,j);
  changeRegion(s,j.route);
  configureGuardian(s,j);
  return j;
}

/** 只有正式新局改变守卫入场条件。旧存档、训练房和显式开发样本均不走此分支。 */
export function beginExpedition(s:CombatState,world:WorldRuntime) {
  const first=firstCamp(world,s.player.position,s.run.seed);
  if(s.critical)startWards(s,[first.biome]);
  return installCamp(s,first);
}
/** 只切换现有刷怪器的可入场时间。其余出生位置、阶段和击杀逻辑全部保持单入口。 */
export function configureGuardian(s:CombatState,j:Expedition) {
  const base=SPAWN_CONFIG.boss;
  if(!base || !s.spawn)throw Error("缺少最终守卫配置");
  s.spawn.boss={
    definition:{...base.definition,maxHp:hasWards(s)?FINAL_HP:ORIGINAL_HP},
    atSeconds:j.summoned ? Math.min(s.run.elapsed,s.spawn.boss?.atSeconds??s.run.elapsed) : LOCKED,
    minDistance:8,
  };
}

function validPoint(p:Point,world:WorldRuntime) {
  return !!p&&Number.isFinite(p.x)&&Number.isFinite(p.z)&&Math.abs(p.x)<world.halfExtent()&&
    Math.abs(p.z)<world.halfExtent()&&Number.isInteger(p.x-.5)&&Number.isInteger(p.z-.5);
}
const count=(v:number,max:number)=>Number.isSafeInteger(v)&&v>=0&&v<=max;
const invalid=():never=>{throw Error("远征进度与当前地图、机关或狩猎目标不一致");};

/** 只恢复一处活动区域。上一站的战利品已在探索账本内，经过门不会重放。 */
export function restoreExpedition(s:CombatState,raw:Expedition|undefined,world?:WorldRuntime,
    sightings?:Readonly<Record<string,number>>) {
  const hunters=s.enemies.filter(e=>e.alive&&isExpeditionElite(e.definitionId));
  if(raw===undefined) {
    if(hasWards(s)||hunters.length||s.spawn?.boss?.atSeconds===LOCKED||s.spawn?.boss?.definition.maxHp===FINAL_HP||
      s.spawn?.boss?.definition.maxHp===ORIGINAL_HP)invalid();
    return;
  }
  if(!raw||raw.version!==1||!world||!s.spawn||!s.critical||
     !Array.isArray(raw.route)||raw.route.length<1||raw.route.length>REQUIRED||raw.route[0]!==firstBiome(world)||
     !Number.isFinite(raw.since)||raw.since<0||raw.since>s.run.elapsed||!count(raw.enteredKills,s.run.kills)||
     typeof raw.secured!=="boolean"||typeof raw.summoned!=="boolean"||!Array.isArray(raw.devices)||raw.devices.length!==2)return invalid();
  const route=raw.route,guard=wardRoute(s);
  if(raw.tactics!==undefined&&raw.tactics!==1 || !!guard!==(raw.tactics===1) ||
    guard&&(guard.length!==route.length||guard.some((key,i)=>key!==route[i])))invalid();
  for(let i=1;i<route.length;i++){
    if(!destinations(world,s.run.seed,route.slice(0,i)).includes(route[i]))invalid();
  }
  const c=raw.camp;
  if(!c||c.rank!==route.length||route[c.rank-1]!==c.biome||!(c.biome in areas)||
     !validPoint(c.landing,world)||!Array.isArray(c.sites) || !count(raw.trials,c.rank)||
     !count(raw.opened,c.rank)||!count(raw.risks,raw.opened))invalid();
  const region=world.world.regions.find(v=>v.id===c.regionId&&v.biomeId===c.biome);
  const inArea=(p:Point)=>{
    if(!region)return false;
    const b=region.chunkBounds,k=world.chunkOf(p.x,p.z);
    return b.minChunkX<=k.chunkX&&k.chunkX<=b.maxChunkX && b.minChunkZ<=k.chunkZ&&k.chunkZ<=b.maxChunkZ;
  };
  const template=outlines(world,s.run.seed,route);
  if(!inArea(c.landing)||template.length!==c.sites.length)invalid();
  const sites=template.map((tpl,index)=>{
    const old=c.sites[index];
    if(!validPoint(old,world)||old.id!==tpl.id||old.kind!==tpl.kind||old.biome!==tpl.biome||
       old.destination!==tpl.destination||old.rank!==tpl.rank||distance(old,c.landing)>30||
       distance(old,c.landing)<5 || !inArea(old) || c.sites.slice(0,index).some(k=>distance(k,old)<5.4))invalid();
    return {...tpl,x:old.x,z:old.z};
  });
  const devices=sites.filter(site=>site.kind==="trial"||site.kind==="cache")
    .map((site,i)=>restoreMechanism(site,raw.devices[i]));
  const trial=devices.find(d=>d.kind==="trial"),chest=devices.find(d=>d.kind==="cache");
  if(!trial||!chest||!count(raw.trials-Number(trial.done),c.rank-1)||
     !count(raw.opened-Number(chest.done),c.rank-1)||
     !count(raw.risks-Number(chest.done&&chest.choice==="risk"),raw.opened-Number(chest.done))||
     (raw.tracker!==null && !sites.some(t=>t.id===raw.tracker)))invalid();
  const stamped=route.length-1+Number(raw.secured);
  if(!Array.isArray(raw.huntIds)||raw.huntIds.length!==stamped||s.run.kills<stamped||
      raw.enteredKills<c.rank-1)return invalid();
  const ids=Array.from(raw.huntIds);
  for(const [i,id] of ids.entries()){
    if(!count(id,s.nextEnemyId-1)||id<=(ids[i-1]??0)||s.enemies.some(e=>e.alive&&e.id===id))invalid();
    const key="enemy.elite_"+route[i];
    const pending=s.events.filter(e=>e.type==="enemy-died"&&e.enemyId===id);
    if(pending.length>1||pending.some(e=>e.type!=="enemy-died"||e.definitionId!==key))invalid();
    if(sightings && (sightings[key]??0)+pending.length!==1)invalid();
  }
  if(sightings)for(const [name,n] of Object.entries(sightings)){
    if(n&&isExpeditionElite(name)&&!route.slice(0,stamped).some(b=>"enemy.elite_"+b===name))invalid();
  }
  const j:Expedition={version:1,...(guard&&{tactics:1 as const}),route:[...route],huntIds:ids,camp:{rank:c.rank,biome:c.biome,
    landing:{x:c.landing.x,z:c.landing.z},regionId:c.regionId,sites},tracker:raw.tracker,
    since:raw.since,enteredKills:raw.enteredKills,eliteId:raw.eliteId,secured:raw.secured,
    summoned:raw.summoned,devices,trials:raw.trials,opened:raw.opened,risks:raw.risks};
  const final=s.boss.defeated&&s.boss.spawned&&s.run.bossDefeated;
  if ((s.run.phase==="victory")!==final || s.run.bossDefeated!==s.boss.defeated||
      s.boss.spawned&&!j.summoned||j.summoned&&seals(j)!==REQUIRED||
      j.secured&&(j.eliteId!==null||s.run.kills<=j.enteredKills)||
      (j.eliteId!==null||j.secured)&&!ready(s,j))invalid();
  if(j.eliteId===null) {
    if(hunters.length)invalid();
  } else {
    if(!count(j.eliteId,s.nextEnemyId-1)||j.eliteId<=(ids.at(-1)??0))invalid();
    const deaths=s.events.filter(e=>e.type==="enemy-died"&&e.enemyId===j.eliteId);
    if(hunters.length===1) {
      const h=hunters[0];
      if(h.id!==j.eliteId||h.isBoss||eliteBiome(h.definitionId)!==c.biome||deaths.length)invalid();
    } else {
      const death=deaths[0];
      if(hunters.length||deaths.length!==1||death.type!=="enemy-died"||
        eliteBiome(death.definitionId)!==c.biome||s.run.kills<=j.enteredKills||
        s.enemies.some(e=>e.alive&&e.id===j.eliteId))invalid();
    }
  }
  if(!reachableCamp(world,j.camp))throw Error("远征站点或机关道路无法通行");
  journeys.set(s,j);
  configureGuardian(s,j);
}
