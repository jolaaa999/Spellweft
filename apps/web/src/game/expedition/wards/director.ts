import { bindSpellDefence, type CombatState, type EnemyState, type SpellDefence } from "@spellweft/combat-core";
import { copyChoice, type AscentChoice } from "../ascent";
import type { ExpeditionBiome as Biome } from "../types";
import { FORMS, conduit, empowered, homeOf } from "./forms";
import type { GuardCue,GuardPhase,GuardPoint,GuardReadout,WardFrame } from "./types";

export interface DefenceCycle {
  id:number;
  home:Biome;
  rotation:number;
  phase:GuardPhase|"idle";
  start:number;
  seconds:number;
  barrier:number;
  capacity:number;
  restored:number;
  totalRestored:number;
  anchor:GuardPoint|null;
  yaw:number;
  focus:number;
  boosted:boolean;
  retry:number;
}
export interface WardSave {version:1; route:Biome[]; cycles:DefenceCycle[]; ascent?:AscentChoice}
interface Ledger {route:Biome[]; cycles:Map<number,DefenceCycle>; ascent?:AscentChoice}
const books=new WeakMap<CombatState,Ledger>();
const bossId="enemy.guardian";
const shellAngle=Math.PI*.47;
export const hasWards=(s:CombatState)=>books.has(s);
/** 战斗实体早于远征恢复。先重建守卫招式，再和旅程中的出发选择交叉检查。 */
export const wardChoice = (s: CombatState) => books.get(s)?.ascent;
export const wardTier = (s: CombatState) => wardChoice(s)?.tier;
export const wardRoute=(s:CombatState):readonly Biome[]|undefined=>books.get(s)?.route;

function enter(c:DefenceCycle,s:CombatState,phase:DefenceCycle["phase"],duration:number){
  c.phase=phase;c.start=s.time;c.seconds=duration;
}
function broken(s:CombatState,e:EnemyState,c:DefenceCycle) {
  c.barrier=0;
  enter(c,s,"broken",1.8);
  // 已承诺的招式仍按预警落下，下一轮起手略延后。
  e.ai.recoveryLeft=Math.max(e.ai.recoveryLeft,.66);
}

/** 格挡先于暴击。受击处判断方向，不用出手之后角色的新位置替换实际飞弹方向。 */
function intercept(s:CombatState,ledger:Ledger):SpellDefence {
  return (e,base,element,origin,velocity)=>{
    const c=ledger.cycles.get(e.id);
    if(!c)return base;
    if(c.phase==="broken")return base*1.16;
    if(c.phase!=="active"||c.barrier<=0)return base;
    const f=FORMS[c.home];
    let flank=false;
    if(f.kind==="carapace"){
      const dx=velocity?-velocity.x:(origin?.x??s.player.position.x)-e.position.x;
      const dz=velocity?-velocity.z:(origin?.z??s.player.position.z)-e.position.z;
      const len=Math.hypot(dx,dz);
      flank=len<.001||dx*Math.sin(c.yaw)+dz*Math.cos(c.yaw)<len*Math.cos(shellAngle);
    }
    const weak=element===f.weak;
    const wear=flank?1.75:weak?1.85:f.block;
    const absorbed=flank?0:Math.min(c.barrier,base*(weak ? .27:f.block));
    c.barrier=Math.max(0,c.barrier-base*wear);
    if(c.barrier<=1e-6)broken(s,e,c);
    return base-absorbed;
  };
}

export function startWards(s:CombatState,route:readonly Biome[],records:readonly DefenceCycle[]=[],choice?:AscentChoice){
  const ledger:Ledger={route:[...route],cycles:new Map(records.map(c=>[c.id,c])),ascent:choice && copyChoice(choice)};
  books.set(s,ledger);
  bindSpellDefence(s,intercept(s,ledger));
}
export function changeRegion(s:CombatState,route:readonly Biome[]){
  const ledger=books.get(s);
  if(ledger)ledger.route=[...route];
}

function awaken(s:CombatState,e:EnemyState,c:DefenceCycle,route:Biome[]){
  const boss=e.definitionId===bossId;
  if(boss)c.home=route[c.rotation%route.length];
  const spec=FORMS[c.home];
  c.boosted=empowered(s,e,c.home);
  c.rotation++;
  c.anchor=conduit(s,e,c.home);
  c.yaw=Math.atan2(s.player.position.x-e.position.x,s.player.position.z-e.position.z);
  c.capacity=Math.ceil(e.maxHp*spec.reserve*(c.boosted?1.22:1)*(boss ? .83:1));
  c.barrier=0;
  c.focus=0;
  c.restored=0;
  enter(c,s,"windup",boss ? .9:.7);
}

function finish(s:CombatState,e:EnemyState,c:DefenceCycle) {
  const spec=FORMS[c.home];
  const max = e.ai.phase >= 3 ? e.maxHp * .24 :
    e.ai.phase >= 2 || e.hp <= e.maxHp * .5 ? e.maxHp * .5 : e.maxHp;
  const pool=e.maxHp*(e.isBoss ? .21:.18)-c.totalRestored;
  // 不回滚半血变招。每次恢复有上限，整场也有上限，绝不从死亡状态复活。
  const heal=Math.floor(Math.min(max-e.hp,pool,e.maxHp*spec.heal*(c.boosted?1.24:1)));
  c.barrier=0;
  if(heal>=1 && e.alive && e.hp>0) {
    e.hp+=heal;c.restored=heal;c.totalRestored+=heal;
    enter(c,s,"healed",1.1);
  } else enter(c,s,"faded",1.1);
}

function advance(s:CombatState,e:EnemyState,c:DefenceCycle,dt:number,route:Biome[]){
  const age=s.time-c.start;
  const boss=e.definitionId===bossId;
  const limit=boss?3:e.definitionId.startsWith("enemy.elite_")?2:1;
  if(c.phase==="idle"){
    if(c.rotation>=limit||s.time<c.retry||Math.hypot(e.position.x-s.player.position.x,e.position.z-s.player.position.z)>16)return;
    const threshold=c.rotation===0 ? .92:c.rotation===1 ? .61:.32;
    if(e.hp/e.maxHp<=threshold||age>=(c.rotation===0?2.35:7.4))awaken(s,e,c,route);
    return;
  }
  if(c.phase==="windup"&&age>=c.seconds){
    c.barrier=c.capacity;
    enter(c,s,"active",FORMS[c.home].window);
    return;
  }
  if(c.phase==="active") {
    if(c.anchor){
      const inside=Math.hypot(s.player.position.x-c.anchor.x,s.player.position.z-c.anchor.z)<=FORMS[c.home].radius;
      const correct=c.home==="abyss"?!inside:inside;
      c.focus=correct?Math.min(1,c.focus+dt/(c.home==="ruins" ? .58:.4)):0;
      if(c.focus>=1-1e-7){broken(s,e,c);return;}
    }
    if(age>=c.seconds)finish(s,e,c);
    return;
  }
  if(c.phase!=="windup"&&age>=c.seconds) {
    c.retry=s.time+(boss?1.95:2.25);
    enter(c,s,"idle",0);
  }
}

export function advanceWards(s:CombatState,dt:number) {
  const ledger=books.get(s);
  if(!ledger||s.run.phase!=="playing"||!s.player.alive||!(dt>0))return;
  for(const id of ledger.cycles.keys()){
    if(!s.enemies.some(e=>e.id===id&&e.alive))ledger.cycles.delete(id);
  }
  for(const e of s.enemies){
    if(!e.alive||e.hp<=0)continue;
    const home=e.definitionId===bossId?ledger.route[0]:homeOf(e.definitionId);
    if(!home)continue;
    let c=ledger.cycles.get(e.id);
    if(!c){
      c={id:e.id,home,phase:"idle",rotation:0,start:s.time,seconds:0,
        barrier:0,capacity:0,restored:0,totalRestored:0,anchor:null,yaw:0,focus:0,boosted:false,retry:s.time+.25};
      ledger.cycles.set(e.id,c);
    }
    advance(s,e,c,dt,ledger.route);
  }
}

function describe(s:CombatState,c:DefenceCycle):GuardReadout|undefined {
  if(c.phase==="idle")return;
  const spec=FORMS[c.home];
  const hint=c.phase==="broken"?"趁机追击 · 易伤 16%":c.phase==="healed"?"下一招将至":
    c.phase==="faded"?"护盾消散":spec.hint;
  return {enemyId:c.id,biome:c.home,name:spec.name,kind:spec.kind,phase:c.phase,hint,
    shield:Math.ceil(c.barrier),maxShield:c.capacity,remaining:Math.max(0,c.start+c.seconds-s.time),
    duration:c.seconds,healed:c.restored,boosted:c.boosted};
}
export function guardReadout(s:CombatState,id:number|undefined){
  if(id===undefined)return;
  const c=books.get(s)?.cycles.get(id);
  if(c)return describe(s,c);
}

export function wardFrame(s:CombatState):WardFrame {
  const cues:GuardCue[]=[];
  const p=s.player.position;
  const ledger=books.get(s);
  if(ledger)for(const c of ledger.cycles.values()){
    const brief=describe(s,c);
    if(!brief)continue;
    const e=s.enemies.find(v=>v.id===c.id&&v.alive);
    if(!e||Math.hypot(e.position.x-p.x,e.position.z-p.z)>28)continue;
    cues.push({...brief,center:e.position,radius:e.radius,boss:e.isBoss,anchor:c.anchor,
      anchorRadius:FORMS[c.home].radius,yaw:c.yaw,halfAngle:shellAngle,interference:c.focus});
  }
  if(cues.length>4)cues.sort((a,b)=>Number(b.boss)-Number(a.boss)||
    Math.hypot(a.center.x-p.x,a.center.z-p.z)-Math.hypot(b.center.x-p.x,b.center.z-p.z));
  return {time:s.time,player:p,cues:cues.slice(0,4)};
}
export function captureWards(s:CombatState):WardSave|undefined {
  const book=books.get(s);
  if(!book)return;
  const active=Array.from(book.cycles.values()).filter(c=>s.enemies.some(e=>e.id===c.id&&e.alive));
  return {version:1,route:[...book.route],cycles:structuredClone(active),
    ...(book.ascent && {ascent:copyChoice(book.ascent)})};
}
