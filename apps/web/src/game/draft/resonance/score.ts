import { MAX_WAND_CAPACITY, type CombatState, type UpgradeDefinition, type Vec3 } from "@spellweft/combat-core";
import type { ElementId, ProjectileWeave } from "@spellweft/spell-core";
import { availableShots, wandBlock, type Loadout } from "../availability";
import { branchActive, catalogFor, evolutionShape, type Evolution } from "../evolution";
import type { Clocks } from "../effects";
import { bindBeat, fired, type WandRest } from "./beat";
import { gifts } from "../gifts";
import { book, finale, HERO_INK, labels, reprises, type Pattern, type LinkId, type Note } from "./patterns";
import type { LinkCue, LinkFrame, LinkHint, LinkTier, ResonanceView } from "./types";

export const durations: Readonly<Record<string, number>> = {
  "gift.potion.flare": 30, "gift.potion.vortex": 24, "gift.potion.dew": 4, "gift.potion.luck": 8,
};

type Shots = ReturnType<typeof availableShots>;
interface Projection { id:string; element:ElementId; weave:ProjectileWeave; branches:number }
export interface Score {
  tier: LinkTier;
  basic: number;
  level: number;
  element: ElementId;
  colors: ElementId[];
  forms: Projection[];
  active: Map<LinkId, Pattern>;
  links: LinkHint[];
  next: LinkHint[];
  expires: number;
  goal: number;
}

/** 只投影已经点亮的进化，不复制母弹载荷、爆炸、介质或有限次数。 */
function project(shots: Shots, evolutions: Evolution[]) {
  const forms: Projection[] = [];
  for (const {spellId} of evolutions) {
    if (forms.some(x=>x.id===spellId)) continue;
    let best: Projection | undefined;
    for (const shot of shots) {
      if (shot.id!==spellId) continue;
      const weave: ProjectileWeave = {};
      let n=0;
      for (const evo of evolutions) {
        if (evo.spellId!==spellId || !branchActive(shot,evo.branch)) continue;
        Object.assign(weave,evolutionShape[evo.branch]);
        n++;
      }
      if (n > (best?.branches ?? 0)) best = {id:spellId,element:shot.element,weave,branches:n};
    }
    if (best) forms.push(best);
  }
  return forms;
}

/** 实战、候选牌与试法庭共用唯一配方判定。只读输入，不重抽选项，不消耗施法次数。 */
export function compose(s: Loadout, c: Clocks, time: number, caster: string, level: number, shots=availableShots(s)): Score {
  const element = HERO_INK[caster] ?? "fire";
  const colors = [...new Set(shots.map(shot=>shot.element))];
  const notes = new Set<string>([caster,...colors]);
  const families = new Set<string>();
  const evos: Evolution[] = [];
  if (shots.some(x=>x.loaded)) notes.add("trigger");
  let expires = Infinity;
  for (const [id,clock] of c) {
    const gift = gifts.get(id);
    if (!gift) continue;
    if (gift.evolution) { evos.push(gift.evolution); continue; }
    const family = gift.face.family;
    if (family==="wand" && wandBlock(s,id)) continue;
    if (family==="potion") {
      const until=clock.acquired+durations[id];
      if (!(until > time) || (id==="gift.potion.flare" && !shots.length)) continue;
      expires=Math.min(until,expires);
    }
    families.add(family);
    notes.add(family);
    notes.add(family+"."+gift.face.motif);
  }
  const forms=project(shots,evos);
  if (forms.length) { notes.add("evolution"); families.add("evolution"); }
  if (forms.some(f=>f.branches===2)) notes.add("double");
  const active=new Map<LinkId,Pattern>();
  const links: LinkHint[]=[];
  const next: LinkHint[]=[];
  for (const pattern of book) {
    if ((pattern.id==="dew" || pattern.id==="gilded") && !shots.length) continue;
    if (!s.critical && pattern.notes.some(t=>gifts.get("gift."+t)?.requiresCritical)) continue;
    const missing: Note[]=pattern.notes.filter(k=>!notes.has(k));
    if (!missing.length) {
      active.set(pattern.id,pattern);
      links.push(pattern.hint);
    } else if (missing.length===1 && families.size) {
      const note = missing[0];
      if (note.startsWith("character.") || c.has("gift."+note)) continue;
      // 只提示与已有加持有关的组合，不用基础元素抢占搭配提示位置。
      if (!pattern.notes.some(k=>notes.has(k) && (families.has(k.split(".")[0]) || k==="double"))) continue;
      next.push({...pattern.hint,missing:"缺"+labels[note]});
    }
  }
  // 角色大招与演出分段开放。低级时实际二元/三元配方仍从第一次选择起生效。
  const enough=links.length>=4 && families.size>=3 && !!shots.length;
  const tier:LinkTier = level>=9 && enough ? 3 :
    level>=5 && links.length>=2 && families.size>=2 ? 2 : links.length ? 1 : 0;
  const goal=tier===3 ? 8 : 0;
  const basic=active.size - (!goal && active.has("overture") ? 1 : 0);
  if (goal) {
    const reprise=reprises[element==="ice" ? "ice" : element==="lightning" ? "lightning" : "fire"];
    const advanced={...reprise.hint,recipe:"13 级 ＋ 盛放 ＋ 六条基础共鸣"};
    if (links.length>=6 && level>=13) {
      active.set(reprise.id,reprise);
      links.unshift(advanced);
    } else if (links.length>=6 || (level>=13 && links.length===5)) {
      next.unshift({...advanced,missing:level<13 ? "升至 13 级":"基础共鸣 5 / 6"});
    }
    links.unshift({...finale,element,description:"本杖每八拍出弹，"+(element==="ice"
      ? "放出十二道折返穿透星芒。" : element==="lightning" ? "放出十二道追踪跳电星芒。" : "放出十二道螺旋穿透星芒。")});
  } else if (enough) next.unshift({...finale,missing:"升至 9 级"});
  else if (level>=9 && shots.length && (links.length>=4 && families.size===2 || families.size>=3 && links.length===3)) {
    next.unshift({...finale,missing:links.length>=4 ? "还需一类加持" : "还差一条共鸣"});
  }
  // 四季回廊是附在盛放上的招式，尚未开启时不列作已点亮。
  if (!goal && active.delete("overture")) {
    const i=links.findIndex(h=>h.id==="overture");
    if (i>=0) links.splice(i,1);
  }
  return {tier,level,basic,element,colors,forms,active,links,next,expires,goal};
}

interface Session {
  clocks: Clocks;
  caster: string;
  practiceLevel?: number;
  queue: LinkCue[];
  last?: {hint:LinkHint;at:number};
  cached?: { shots:Shots; count:number; score:Score; forecasts: Map<UpgradeDefinition, Forecast> };
}
interface Forecast { links?: LinkHint[]; hint?: string; future?: LinkHint }
const running=new WeakMap<CombatState,Session>();
/** 不把实时缓存、演出队列或反馈提示写入存档。判定完全取自本局原有的计数与实际装备。 */
export function bindResonance(s: CombatState, c: Clocks, caster?: string, practiceLevel?: number, rests?:WandRest[]) {
  bindBeat(s,rests);
  running.set(s,{clocks:c, practiceLevel, caster:caster && Object.hasOwn(HERO_INK,caster)?caster:"character.emberwright",queue:[]});
}

function read(s:CombatState, live:Session, time:number) {
  const shots=availableShots(s);
  const current=live.cached;
  const level=live.practiceLevel ?? s.run.level;
  if (current && current.score.level===level && current.shots===shots && current.count===live.clocks.size && time<current.score.expires) return current;
  return live.cached={shots,count:live.clocks.size,score:compose(s,live.clocks,time,live.caster,level,shots),
    forecasts:new Map<UpgradeDefinition,Forecast>()};
}

export function currentScore(s:CombatState, time=s.time) {
  const live=running.get(s);
  return live?.clocks.size ? read(s,live,time).score : undefined;
}

export function forecastLinks(s:CombatState, u:UpgradeDefinition): Forecast {
  const live=running.get(s);
  if (!live) return {};
  const now=read(s,live,s.time);
  const saved=now.forecasts.get(u);
  if (saved) return saved;
  const result:Forecast={};
  now.forecasts.set(u,result);
  const clocks=new Map(live.clocks);
  const weapon={...s.weapon};
  const effect=u.effect;
  if (effect.kind==="run-trait") {
    const g=gifts.get(u.id);
    if (!g) return result;
    clocks.set(u.id,{acquired:s.time,ready:s.time,count:0});
    if (g.evolution || u.id==="gift.wand.rebound") {
      const evos: Evolution[]=[];
      for (const id of clocks.keys()) {
        const evo=gifts.get(id)?.evolution;
        if (evo) evos.push(evo);
      }
      weapon.catalog=catalogFor(evos,clocks.has("gift.wand.rebound"));
    }
  } else if (effect.kind==="grant-spell") {
    const slots=weapon.build.slots.slice();
    const open=slots.indexOf(null);
    if (open<0) return result;
    slots[open]=effect.spellId;
    weapon.build={...weapon.build,slots};
  } else if (effect.kind==="wand-capacity") {
    const capacity=Math.min(MAX_WAND_CAPACITY,weapon.wand.capacity+effect.amount);
    const slots=weapon.build.slots.slice();
    while (slots.length<capacity) slots.push(null);
    weapon.wand={...weapon.wand,capacity};
    weapon.build={...weapon.build,slots};
  } else if (effect.kind==="wand-mana") {
    weapon.wand={...weapon.wand,manaMax:weapon.wand.manaMax+effect.amount};
  } else return result;
  const after=compose({weapon,run:s.run,critical:s.critical},clocks,s.time,live.caster,now.score.level);
  const added=after.links.filter(l=>!now.score.links.some(k=>k.id===l.id));
  if (added.length) result.links=added;
  // 同一选择可能立即点亮一个联动，同时打开另一条只缺一项的路线。
  const future=after.next.find(l=>!now.score.next.some(k=>k.id===l.id && k.missing===l.missing));
  if (future) {
    result.future=future;
    if (!added.length) result.hint=future.name+" · "+future.missing;
  }
  return result;
}

/** 触发动作可能在两次时钟刷新之间完成（如瞬时 Q）。用户提示使用对象身份，不回写模拟。 */
export function latestCue(s:CombatState):object|undefined { return running.get(s)?.last; }

export function resonanceView(s:CombatState): ResonanceView | undefined {
  const live=running.get(s);
  if (!live?.clocks.size) return;
  const {tier,basic,links,next,goal}=read(s,live,s.time).score;
  const view:ResonanceView={tier,basic,links,next,goal,beat:goal ? fired(s)%goal : 0};
  if (live.last && s.time-live.last.at<2) {
    const {id,name,element}=live.last.hint;
    view.last={id,name,element,age:s.time-live.last.at};
  }
  return view;
}

export function announce(s:CombatState, score:Score, id: LinkId | "finale", at:Vec3,
    radius:number, yaw=s.player.yaw, accent?:ElementId) {
  const live=running.get(s);
  if (!live) return;
  const pattern=id==="finale" ? undefined : score.active.get(id);
  if (!pattern && id!=="finale") return;
  const hint=pattern?.hint ?? finale;
  const element=id==="finale" ? score.element : hint.element;
  // 保留短时间内更稀有的提示。战斗逻辑不读取此队列，也不读当前画质。
  const previous=live.last;
  const refrain = id==="sunfall" || id==="floe" || id==="ripple";
  if (!previous || refrain || s.time-previous.at>(previous.hint.id==="finale"?1.25:.62) || id==="finale") {
    live.last={hint:{...hint,element},at:s.time};
  }
  const queue=live.queue;
  if (queue.length>=18) {
    const discard=queue.findIndex(cue=>cue.kind!=="finale");
    if (discard<0) return;
    queue.splice(discard,1);
  }
  queue.push({ kind:pattern?.kind ?? "finale", element, tier:score.tier,
    accent:accent && accent!==element ? accent : score.colors.find(x=>x!==element) ??
      (element==="arcane" ? "lightning" : "arcane"),
    at:{...at}, radius,yaw,seed:((s.run.tick*701 + s.nextProjectileId*47 + id.length*137)>>>0) });
}

export interface LinkSink {
  syncResonance(frame: LinkFrame|null, cues: readonly LinkCue[]):void;
}
export function paintResonance(s:CombatState, sink?:LinkSink|null) {
  const live=running.get(s);
  if (!live) { sink?.syncResonance(null,[]); return; }
  const score=currentScore(s);
  const frame:LinkFrame|null=score?.tier ? {
    tier:score.tier,at:s.player.position,yaw:s.player.yaw,element:score.element,
    accent:score.colors.find(c=>c!==score.element) ?? (score.element==="ice" ? "lightning" : "ice"),
    charge:score.goal ? (fired(s)%score.goal)/score.goal : 0,
  } : null;
  sink?.syncResonance(frame,live.queue);
  live.queue.length=0;
}
