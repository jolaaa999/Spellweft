import type { CombatState } from "@spellweft/combat-core";
import { FORMS,homeOf } from "./forms";
import { startWards, type WardSave } from "./director";
import type { GuardPhase } from "./types";
import { validChoice } from "../ascent";

const phases=new Set<GuardPhase| "idle">(["idle","windup","active","broken","healed","faded"]);
const invalid=():never=>{throw new Error("敌方防御与当前战斗进度不符");};
const number=(v:number,max:number)=>Number.isFinite(v)&&v>=0&&v<=max;

/** 战斗层恢复时先重接防御，再恢复使用三枚猎印配置的守卫。旧对局没有此记录。 */
export function restoreWards(s:CombatState,saved:WardSave|undefined) {
  if(saved===undefined)return;
  if(!s.critical||!saved||saved.version!==1||!Array.isArray(saved.cycles)||!Array.isArray(saved.route)||
    saved.route.length<1||saved.route.length>3||new Set(saved.route).size!==saved.route.length||
    Array.from(saved.route).some(key=>typeof key!=="string"||!Object.hasOwn(FORMS,key))||
    saved.cycles.length>s.enemies.length)invalid();
  if (saved.ascent !== undefined && !validChoice(saved.ascent)) invalid();
  const ids=new Set<number>();
  for(const c of saved.cycles){
    if(!c||!Number.isSafeInteger(c.id)||ids.has(c.id))invalid();
    ids.add(c.id);
    const actor=s.enemies.find(e=>e.id===c.id&&e.hp>0&&e.alive);
    if(!actor)return invalid();
    const boss=actor.isBoss&&actor.definitionId==="enemy.guardian";
    const expected=boss?saved.route[Math.max(0,c.rotation-1)]:homeOf(actor.definitionId);
    const max=boss?3:actor.definitionId.startsWith("enemy.elite_")?2:1;
    if(!expected||expected!==c.home||!phases.has(c.phase)||!number(c.start,s.time)||
      !Number.isSafeInteger(c.rotation)||!number(c.rotation,max)||(c.phase!=="idle"&&c.rotation===0)||
      !number(c.retry,s.time+2.251)||!number(c.focus,1)||!Number.isFinite(c.yaw)||
      typeof c.boosted!=="boolean"||!number(c.capacity,actor.maxHp*.3+1)||
      !number(c.barrier,c.capacity)||!number(c.totalRestored,actor.maxHp*.211)||
      !number(c.restored,c.totalRestored)||!Number.isSafeInteger(c.restored)||
      !Number.isSafeInteger(c.totalRestored))invalid();
    const f=FORMS[c.home];
    const duration=c.phase==="idle"?0:c.phase==="windup"?(boss ? .9:.7):
      c.phase==="active"?f.window:c.phase==="broken"?1.8:1.1;
    if(duration!==c.seconds||c.phase!=="idle"&&s.time-c.start>duration+.05||
      (c.phase==="active")!==(c.barrier>0)||(c.phase==="healed"&&c.restored<=0))invalid();
    if(c.anchor!==null&&(!c.anchor||!number(Math.abs(c.anchor.x),s.arenaHalfSize)||
          !number(Math.abs(c.anchor.z),s.arenaHalfSize)||typeof c.anchor.x!=="number"||typeof c.anchor.z!=="number"))invalid();
    if(c.rotation && ((f.radius>0)!==!!c.anchor||c.capacity!==Math.ceil(actor.maxHp*f.reserve*(c.boosted?1.22:1)*(boss ? .83:1))))invalid();
  }
  startWards(s,saved.route,structuredClone(saved.cycles),saved.ascent);
}
