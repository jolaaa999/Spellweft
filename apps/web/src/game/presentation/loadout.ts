import type { CombatState } from "@spellweft/combat-core";
import { SPELLS } from "@spellweft/game-data";
import { MAX_ALWAYS_CAST_SLOTS, type WandPreview } from "@spellweft/spell-core";
import type { HudPreview, HudSlotView, HudSpellView } from "../../ui/hud";
import { triggerLabel, weaveNotes } from "../spellReadout";
import { iconForSpell } from "../spellIcons";

function describeWandTags(wand: { shuffle: boolean; alwaysCast?: (string | null)[] }): string[] {
  const tags: string[] = [];
  if (wand.shuffle) tags.push("洗牌");
  const alwaysCastCount = (wand.alwaysCast ?? []).filter((id) => id !== null).length;
  if (alwaysCastCount > 0) tags.push("Always Cast ×" + String(alwaysCastCount));
  return tags;
}

/** 全部只读，常驻与背包使用相同的名字、图标、法力和类别。 */
function spell(id:string):HudSpellView|undefined {
  const def=SPELLS[id];
  return def?{spellId:id,name:def.name,manaCost:def.manaCost,kind:def.kind,
    icon:iconForSpell(id,def.kind)??undefined}:undefined;
}

export function spellViews(ids:readonly (string|null)[]):HudSpellView[] {
  const items:HudSpellView[]=[];
  for(const key of ids) {
    const view=key&&spell(key);
    if(view)items.push(view);
  }
  return items;
}

export function slotViews(slots:readonly (string|null)[],capacity:number,always=false):HudSlotView[] {
  return Array.from({length:always?MAX_ALWAYS_CAST_SLOTS:Math.max(slots.length,capacity)},(_,index)=>{
    const id=slots[index]??null;
    const view=id&&spell(id);
    if(view)return {index,...view};
    if(always)return {index,spellId:null,name:"空常驻槽",kind:"empty",manaCost:0};
    return {index,spellId:id,name:"空槽位",kind:"empty",manaCost:0,icon:iconForSpell(id,"empty")??undefined};
  });
}

interface Equipment {
  capacity:number;
  shuffle:boolean;
  slots:(string|null)[];
  always:(string|null)[];
  inventory:string[];
  display:{
    wandTags:string[];
    slots:HudSlotView[];
    alwaysCastSlots:HudSlotView[];
    alwaysCast:HudSpellView[];
    inventory:HudSpellView[];
  };
}
const displays=new WeakMap<CombatState,Equipment>();
const same=(a:readonly (string|null)[],b:readonly (string|null)[])=>
  a.length===b.length&&a.every((id,i)=>id===b[i]);

/** 装配允许就地交换。按内容比较而非只比较引用，空闲帧无需重建可见数组和全部图标。 */
export function equipmentDisplay(s:CombatState){
  const {wand,build}=s.weapon,always=wand.alwaysCast??[];
  const last=displays.get(s);
  if(last&&last.capacity===wand.capacity&&last.shuffle===wand.shuffle&&
     same(last.slots,build.slots)&&same(last.always,always)&&same(last.inventory,s.run.inventory))
    return last.display;
  const display={
    wandTags:describeWandTags(wand),slots:slotViews(build.slots,wand.capacity),
    alwaysCastSlots:slotViews(always,MAX_ALWAYS_CAST_SLOTS,true),
    alwaysCast:spellViews(always),inventory:spellViews(s.run.inventory),
  };
  displays.set(s,{capacity:wand.capacity,shuffle:wand.shuffle,slots:[...build.slots],
    always:[...always],inventory:[...s.run.inventory],display});
  return display;
}

export function previewDisplay(preview:WandPreview):HudPreview {
  const slotLabel = (index: number) => index < 0 ? "常驻 " + -index : "槽 " + (index + 1);
  type PreviewProjectileView = (typeof preview.casts)[number]["projectiles"][number];
  const toProjectile = (projectile: PreviewProjectileView): HudPreview["casts"][number]["projectiles"][number] => ({
    spellId: projectile.spellId,
    effects: weaveNotes(projectile.weave),
    name: projectile.name,
    element: projectile.element,
    damage: projectile.damage,
    speed: projectile.speed,
    homing: projectile.homing,
    modifiers: projectile.modifiers.map((modifier) => modifier.name),
    trigger: projectile.trigger
      ? {
          condition: triggerLabel(projectile.trigger.conditions),
          depth: projectile.trigger.depth,
          manaCost: projectile.trigger.manaCost,
          projectiles: projectile.trigger.projectiles.map(toProjectile),
          wasted: projectile.trigger.wastedModifiers.map((modifier) => modifier.name),
        }
      : null,
    explosion: projectile.explosion
      ? { radius: projectile.explosion.radius, damage: projectile.explosion.damage }
      : null,
  });

  const BUDGET_TEXT: Record<string, string> = {
    reads: "法术读取数达到上限",
    projectiles: "投射物数量达到上限",
    depth: "嵌套深度达到上限（载荷被丢弃）",
    chains: "连锁触发次数达到上限（载荷被丢弃）",
  };

  return {
    casts: preview.casts.map((cast) => {
      const notes: string[] = [];
      for (const modifier of cast.modifiers) {
        if (modifier.wasted) notes.push(modifier.name + " 没有可作用的投射物（浪费）");
      }
      if (cast.projectiles.length === 0) notes.push("这次施法没有投射物");
      return {
        index: cast.index,
        manaCost: cast.manaCost,
        castDelay: cast.castDelay,
        notes,
        projectiles: cast.projectiles.map(toProjectile),
        multicasts: cast.multicasts.map(
          (multicast) =>
            multicast.name +
            "（" +
            slotLabel(multicast.slotIndex) +
            "，抽取 +" +
            String(multicast.extraDraws) +
            "）",
        ),
        drawTotal: cast.drawTotal,
        skipped: [...cast.skipped, ...cast.depleted].map((s) => slotLabel(s.slotIndex) + " · " + s.reason),
        budget: cast.budget.exhausted ? BUDGET_TEXT[cast.budget.exhausted] ?? cast.budget.exhausted : null,
        // 账单直接用解释器给的逐项记录：槽位 + 法术名 + 法力 + 层级
        bill: cast.manaBill.map((entry) => ({
          slotIndex: entry.slotIndex,
          slotLabel: slotLabel(entry.slotIndex),
          name: SPELLS[entry.spellId]?.name ?? entry.spellId,
          manaCost: entry.manaCost,
          depth: entry.depth,
        })),
      };
    }),
    cycleSeconds: preview.cycleSeconds,
    manaPerCycle: preview.manaPerCycle,
    warnings: preview.warnings,
  };
}
