import type { ElementId } from "@spellweft/spell-core";
import type { CombatState, EnemyState } from "./types";

type Direction = {x:number;z:number};
/** 新对局可提供防御响应。直接、连锁、法阵和爆心按基础值进入，燃烧与元素反应不重复经过。 */
export type SpellDefence = (enemy:EnemyState, damage:number, element:ElementId,
    from:Direction|undefined, incoming:Direction|undefined)=>number;
const readers=new WeakMap<CombatState,SpellDefence>();

export function bindSpellDefence(state:CombatState,resolve:SpellDefence) {
  readers.set(state,resolve);
}

/** 只修正这一段的伤害，不代替命中、暴击、吸血、死亡或战斗事件。 */
export function guardedDamage(state:CombatState,enemy:EnemyState,base:number,element:ElementId,
  from?:Direction,incoming?:Direction):number {
  if(!(base>0))return base;
  const fn=readers.get(state);
  if(!fn)return base;
  const amount=fn(enemy,base,element,from,incoming);
  return Number.isFinite(amount)?Math.max(0,Math.min(base*1.25,amount)):base;
}
