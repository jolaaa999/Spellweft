import { MAX_STASHED_WANDS, type CombatState } from "@spellweft/combat-core";
import type { WandDefinition } from "@spellweft/spell-core";

/** 求值器的 castCount 还包括读空的修正和由于容量没有发出弹体的施法。
 * 共鸣独立减去这部分，不改法杖牌序或冷却。持有和换出时都沿用同一把杖的对象。 */
export interface WandRest { wandId: string; count: number }
const rests=new WeakMap<CombatState,WeakMap<WandDefinition,number>>();

export function bindBeat(s:CombatState, saved?:readonly WandRest[]) {
  const table=new WeakMap<WandDefinition,number>();
  if (saved!==undefined) {
    if (!Array.isArray(saved) || saved.length>1+MAX_STASHED_WANDS) throw Error("法杖空拍记录非法");
    const wands=[s.weapon,...(s.wandStash??[])];
    for (const row of saved) {
      const held=wands.find(w=>w.wand.id===row?.wandId);
      if (!held || typeof row.wandId!=="string" || table.has(held.wand) ||
          !Number.isSafeInteger(row.count) || row.count<=0 || row.count>held.state.castCount) {
        throw Error("法杖空拍无法与本局施法次数对应");
      }
      table.set(held.wand,row.count);
    }
  }
  rests.set(s,table);
}

export function savedRests(s:CombatState):WandRest[]|undefined {
  const table=rests.get(s);
  if (!table) return;
  const entries:WandRest[]=[];
  for (const held of [s.weapon,...(s.wandStash??[])]) {
    const count=table.get(held.wand);
    if (count) entries.push({wandId:held.wand.id,count});
  }
  if (entries.length) return entries;
}

/** 每个固定步至多一次法杖出手。排除步进前的 E、Q，也不把触发子载荷当作第二次开火。 */
export function recordBeat(s:CombatState,from:number,previous:number) {
  const {wand,state}=s.weapon;
  if (state.castCount===previous) return;
  const table=rests.get(s);
  if (!table) return;
  for(let i=from;i<s.events.length;i++) {
    const e=s.events[i];
    if (e.type==="cast" && e.projectileCount>0) return;
  }
  table.set(wand,(table.get(wand)??0)+1);
}
export function fired(s:CombatState) {
  return Math.max(0,s.weapon.state.castCount-(rests.get(s)?.get(s.weapon.wand)??0));
}
