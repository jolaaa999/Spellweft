import { createWandState, type WandDefinition } from "@spellweft/spell-core";
import type { Clocks } from "./effects";
import { gifts, type Gift } from "./gifts";
import { PLAY_SPELLS } from "./pacedSpells";
import { eligible, restoreCatalog } from "./policy";
import { compose } from "./resonance/score";

const allCards = Array.from(gifts.values());
const practiceCards = allCards.filter(g => !!g.evolution || g.face.family === "wand");

/** 只给法杖的调用方保留原本的进化筛选。指定角色的试法庭可组合全部六类加持。
 * 与冒险共用筛选、施法和触发，时钟从本次试演开始，不创建奖励或永久记录。 */
export function practicePlan(wand: WandDefinition, slots: readonly (string|null)[], proposed: readonly string[],
    caster?: string, level=13, critical=!!caster) {
  const selected:string[] = [];
  const loadout = {
    ...(critical && {critical:{outgoing:0,incoming:0,peak:0}}),
    weapon: { catalog: PLAY_SPELLS, wand, build: { wandId: wand.id, slots: [...slots] }, state: createWandState(wand) },
    run: { takenUpgrades: selected },
  };
  const clocks: Clocks = new Map();
  const candidates = (caster ? allCards : practiceCards).filter(g => eligible(loadout,g.definition));
  const byId = new Map(candidates.map(g => [g.definition.id,g]));
  for (const id of proposed) {
    const gift = byId.get(id);
    if (!gift || selected.includes(id) || !eligible(loadout,gift.definition)) continue;
    selected.push(id);
    if (gift.evolution || gift.face.motif === "rebound") restoreCatalog(loadout);
    clocks.set(id,{ acquired:0, ready:0, count:0 });
  }
  const groups = new Map<string, { gift:Gift; chosen:boolean; enabled:boolean }[]>();
  for (const id of [...slots, ...(wand.alwaysCast ?? [])]) {
    if (id && byId.size && candidates.some(g=>g.evolution?.spellId===id) && !groups.has(id)) groups.set(id,[]);
  }
  for (const gift of candidates) {
    const id = gift.definition.id;
    const key = gift.evolution?.spellId ?? gift.face.family;
    const list = groups.get(key) ?? [];
    const chosen = selected.includes(id);
    list.push({ gift, chosen, enabled: chosen || eligible(loadout,gift.definition) });
    groups.set(key,list);
  }
  return { groups, selected, catalog: loadout.weapon.catalog, clocks,
    score:caster ? compose(loadout,clocks,0,caster,level) : undefined };
}
