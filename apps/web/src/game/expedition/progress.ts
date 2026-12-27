import { changeRegion, hasWards, startWards, wardChoice, wardRoute } from "./wards/director";
import { earnedBeats, vigilSite } from "./vigilJourney";
import { trailGoal, trailByTime, trailByDevice, validSealTime, validStop, type VigilStop } from "./vigilTime";
import { newVigil, readVigil, type VigilState } from "./vigil";
import { VIGIL_BEATS } from "./vigil/types";
import { captureGifts } from "../draft/adventure";
import { copyChoice, ordinary, validChoice, type AscentChoice, type EclipseTier, type VoyageFacts } from "./ascent";
import { newSalvage, readSalvage, type Salvage } from "./salvage";
import { newEclipse, readEclipse, type EclipseState } from "./eclipse";
import type { CombatState } from "@spellweft/combat-core";
import { SPAWN_CONFIG } from "@spellweft/game-data";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { isExpeditionElite } from "./elites";
import type { HuntPair } from "./duet/bond";
import { restoreHunts } from "./duet/snapshot";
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
  /** 未携带分支信息的对局属于旧版，保持旧敌群掉落和战斗。 */
  ascent?: AscentChoice;
  salvage?: Salvage;
  /** 已离开的站点只留完成凭据，本站仍取实际的机关状态。 */
  stops?: FinishedStop[];
  eclipse?: EclipseState;
  vigil?: VigilState;
  /** 本站最后一个必需的击杀事件实际入账的战斗秒。 */
  vigilSealAt?: number;
  route:Biome[];
  camp:Camp;
  tracker:string|null;
  since:number;
  enteredKills:number;
  eliteId:number|null;
  /** 顺序是本局三站的击杀顺序。只记真实的生成编号，不重复保存奖励。 */
  huntIds:number[];
  /** 双猎第 2、3 站各一份凭据，按开始顺序保留，不根据小怪击杀数推算。 */
  pairs?: HuntPair[];
  secured:boolean;
  summoned:boolean;
  devices:MechanismState[];
  /** 累计完成数含本站。只用于旅程回顾，不作为发放凭据。 */
  trials:number;
  opened:number;
  risks:number;
}

interface FinishedStop extends VigilStop {
  biome: Biome;
  huntId: number;
  trial: boolean;
  chest: "safe" | "risk" | null;
}

function lastStop(previous: Expedition, departedAt: number): FinishedStop {
  const trial = previous.devices.find(d => d.kind === "trial");
  const cache = previous.devices.find(d => d.kind === "cache");
  const huntId = previous.huntIds.at(-1);
  if (!previous.secured || !huntId || !trial || !cache) throw Error("中继门缺少上一站猎印");
  if (previous.ascent?.vigil && (previous.vigil?.beats !== VIGIL_BEATS || previous.vigilSealAt === undefined))
    throw Error("该站尚未完成守印");
  return { biome: previous.camp.biome, huntId,
    ...(previous.vigil && { vigilBeats: previous.vigil.beats, vigilSealAt: previous.vigilSealAt, departedAt }), trial: trial.done, chest: cache.done ? cache.choice : null };
}

const journeys=new WeakMap<CombatState,Expedition>();
export function expedition(s:CombatState) { return journeys.get(s); }
export function voyageFacts(s: CombatState): VoyageFacts | undefined {
  const j = journeys.get(s);
  if (!j?.ascent) return;
  return {
    ...copyChoice(j.ascent), route: [...j.route], seals: seals(j),
    ...(j.ascent.vigil && { vigilBeats: earnedBeats(j) }),
    ...(j.ascent.dual && { duets: j.pairs!.filter(p => p.primaryDown && p.echoDown).length }),
    opened: j.opened, risks: j.risks, trials: j.trials,
  };
}

/** 旧远征的战斗保持原样，凭实际站次与机关记录参加普通档结算。 */
export function recordedVoyage(s: CombatState): VoyageFacts | undefined {
  const j = expedition(s);
  if (!j) return;
  return voyageFacts(s) ?? {
    ...ordinary(), route: [...j.route], seals: seals(j),
    opened: j.opened, risks: j.risks, trials: j.trials,
  };
}

export function guardianHealth(tier: EclipseTier): number {
  return FINAL_HP + [0, 600, 1250, 2000, 2850, 3750, 4900][tier];
}

export function captureExpedition(s:CombatState) {
  const value=journeys.get(s);
  return value && structuredClone(value);
}
export function seals(j:Expedition) {return j.camp.rank-1+Number(j.secured);}
export function device(j:Expedition,site:Site) {return j.devices.find(d=>d.id===site.id);}
export function clueGoal(j:Expedition) {return trailGoal(j.camp.rank);}
function siteClues(j: Expedition) {
  let bonus = 0;
  for (const item of j.devices) if (item.done) bonus += trailByDevice(item.kind === "trial", item.kind === "cache" && item.choice === "risk");
  return bonus;
}
/** 时间负责基础进度。清群加快辨认足迹，机关和宝箱直接补足一段。 */
export function clues(s:CombatState,j:Expedition) {
  const seconds=Math.max(0,s.run.elapsed-j.since);
  const caught=Math.max(0,s.run.kills-j.enteredKills);
  const n=trailByTime(seconds,caught)+siteClues(j);
  return Math.min(clueGoal(j),Math.floor(n+1e-7));
}
export function ready(s:CombatState,j:Expedition){return clues(s,j)>=clueGoal(j);}
export function installCamp(s:CombatState,camp:Camp,prior?:Expedition,choice = prior?.ascent) {
  const j:Expedition={
    ...(choice && {
      ascent: copyChoice(choice), salvage: newSalvage(),
      ...(choice.dual && { pairs: prior?.pairs?.map(p => ({ ...p })) ?? [] }),
      stops: prior ? [...(prior.stops ?? []), lastStop(prior, s.run.elapsed)] : [],
    }),
    ...(choice && choice.tier > 0 && { eclipse: newEclipse() }),
    ...(choice?.vigil && { vigil: newVigil() }),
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
export function beginExpedition(s:CombatState,world:WorldRuntime,choice:AscentChoice=ordinary()) {
  if (!validChoice(choice) || (!s.critical && (choice.tier || choice.oath || choice.sigil))) {
    throw Error("本次远征选择无效");
  }
  if (choice.sigil && s.run.takenUpgrades[0] !== choice.sigil) throw Error("星印未正确装载");
  const first=firstCamp(world,s.player.position,s.run.seed);
  if(s.critical)startWards(s,[first.biome],[],choice);
  return installCamp(s,first,undefined,s.critical ? choice : undefined);
}
/** 只切换现有刷怪器的可入场时间。其余出生位置、阶段和击杀逻辑全部保持单入口。 */
export function configureGuardian(s:CombatState,j:Expedition) {
  const base=SPAWN_CONFIG.boss;
  if(!base || !s.spawn)throw Error("缺少最终守卫配置");
  s.spawn.boss={
    definition:{...base.definition,maxHp:hasWards(s)?guardianHealth(j.ascent?.tier ?? 0):ORIGINAL_HP},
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
  if(raw===undefined) {
    if(hasWards(s)||s.enemies.some(e=>e.alive&&isExpeditionElite(e.definitionId))||
      s.spawn?.boss?.atSeconds===LOCKED||s.spawn?.boss?.definition.maxHp===FINAL_HP||
      s.spawn?.boss?.definition.maxHp===ORIGINAL_HP)invalid();
    return;
  }
  if(!raw||raw.version!==1||!world||!s.spawn||!s.critical||
     !Array.isArray(raw.route)||raw.route.length<1||raw.route.length>REQUIRED||raw.route[0]!==firstBiome(world)||
     !Number.isFinite(raw.since)||raw.since<0||raw.since>s.run.elapsed||!count(raw.enteredKills,s.run.kills)||
     typeof raw.secured!=="boolean"||typeof raw.summoned!=="boolean"||!Array.isArray(raw.devices)||raw.devices.length!==2)return invalid();
  const route=raw.route,guard=wardRoute(s);
  const choice = raw.ascent;
  const frozen = wardChoice(s);
  const rankFields: Pick<Expedition, "ascent" | "eclipse" | "salvage" | "stops"> = {};
  if (choice !== undefined) {
    if (!validChoice(choice) || !guard || !frozen ||
        choice.tier !== frozen.tier || choice.sigil !== frozen.sigil || choice.oath !== frozen.oath ||
        choice.dual !== frozen.dual || choice.vigil !== frozen.vigil ||
        s.spawn.boss?.definition.maxHp !== guardianHealth(choice.tier) ||
        !Number.isFinite(s.run.elapsed) || Math.abs(s.time - s.run.elapsed) > 1e-6 ||
        !Array.isArray(raw.stops) || raw.stops.length !== route.length - 1) return invalid();
    const { sigil } = choice;
    const purchased = s.run.takenUpgrades.length - Number(!!sigil);
    if (purchased < 0 || purchased > s.run.level - 1 - s.run.pendingLevelUps) return invalid();
    if (sigil) {
      const first = captureGifts(s)?.[0];
      if (s.run.takenUpgrades[0] !== sigil || first?.id !== sigil || first.acquired !== 0) return invalid();
    }
    rankFields.ascent = copyChoice(choice);
    rankFields.salvage = readSalvage(raw.salvage);
    if (choice.tier > 0) {
      const record = readEclipse(raw.eclipse, s, choice.tier);
      if (record.pulse && record.pulse.rank !== route.length) return invalid();
      rankFields.eclipse = record;
    } else if (raw.eclipse !== undefined) return invalid();
  } else if (frozen || raw.salvage !== undefined || raw.eclipse !== undefined || raw.stops !== undefined) {
    return invalid();
  }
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
  if (choice) {
    let since = 0;
    const past = Array.from(raw.stops!, (stop, index): FinishedStop => {
      if (!stop || stop.biome !== route[index] || stop.huntId !== ids[index] ||
          !validStop(stop, (index + 1) as 1 | 2, stop.trial, stop.chest, since, !!choice.vigil) ||
          typeof stop.trial !== "boolean" ||
          (stop.chest !== null && stop.chest !== "safe" && stop.chest !== "risk")) return invalid();
      if (choice.vigil) since = stop.departedAt!;
      return { biome: stop.biome, huntId: stop.huntId, trial: stop.trial, chest: stop.chest,
        ...(choice.vigil && { vigilBeats: VIGIL_BEATS, vigilSealAt: stop.vigilSealAt, departedAt: stop.departedAt }) };
    });
    if (choice.vigil && since !== raw.since) return invalid();
    if (!trial || !chest ||
        raw.trials !== past.filter(r => r.trial).length + Number(trial.done) ||
        raw.opened !== past.filter(r => r.chest !== null).length + Number(chest.done) ||
        raw.risks !== past.filter(r => r.chest === "risk").length + Number(chest.done && chest.choice === "risk")) return invalid();
    rankFields.stops = past;
  }
  const j:Expedition={version:1,...rankFields,...(guard&&{tactics:1 as const}),route:[...route],huntIds:ids,camp:{rank:c.rank,biome:c.biome,
    landing:{x:c.landing.x,z:c.landing.z},regionId:c.regionId,sites},tracker:raw.tracker,
    since:raw.since,enteredKills:raw.enteredKills,eliteId:raw.eliteId,secured:raw.secured,
    summoned:raw.summoned,devices,trials:raw.trials,opened:raw.opened,risks:raw.risks};
  const final=s.boss.defeated&&s.boss.spawned&&s.run.bossDefeated;
  if ((s.run.phase==="victory")!==final || s.run.bossDefeated!==s.boss.defeated||
      s.boss.spawned&&!j.summoned||j.summoned&&seals(j)!==REQUIRED||
      j.secured&&(j.eliteId!==null||s.run.kills<=j.enteredKills)||
      (j.eliteId!==null||j.secured)&&!ready(s,j))invalid();
  if (choice?.vigil) {
    if (j.secured) {
      if (!validSealTime(raw.vigilSealAt, j.camp.rank, j.since, siteClues(j), s.run.kills - j.enteredKills) ||
          raw.vigilSealAt > s.run.elapsed) return invalid();
      j.vigilSealAt = raw.vigilSealAt;
    } else if (raw.vigilSealAt !== undefined) return invalid();
    const held = j.vigilSealAt === undefined ? 0 : s.run.elapsed - j.vigilSealAt;
    j.vigil = readVigil(raw.vigil, vigilSite(j), j.secured, held);
    if (j.summoned && j.vigil.beats !== VIGIL_BEATS) return invalid();
  } else if (raw.vigil !== undefined || raw.vigilSealAt !== undefined) return invalid();
  restoreHunts(s, j, raw.pairs, sightings);
  if(!reachableCamp(world,j.camp))throw Error("远征站点或机关道路无法通行");
  journeys.set(s,j);
  configureGuardian(s,j);
}
