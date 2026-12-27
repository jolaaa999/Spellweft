import type { WandDefinition } from "@spellweft/spell-core";
import type { WandLoot } from "@spellweft/game-data";
import { PLAY_SPELLS } from "./pacedSpells";

export const STARTER_SPELL_IDS = ["spell.spark_bolt", "spell.spark", "spell.icicle"] as const;

/** 出发时冻结，途中解锁从下一次新冒险生效。顺序与研究顺序无关。 */
export function knownSpells(unlocked: readonly string[] = []): string[] {
  const known = new Set<string>([...STARTER_SPELL_IDS, ...unlocked]);
  return Object.keys(PLAY_SPELLS).filter(id => known.has(id));
}

/** 常驻槽可以卸到背包，因此也必须受永久库约束。保留稀有杖的常驻数量。 */
export function licensedWand(wand: WandDefinition, library: readonly string[]): WandDefinition {
  if (!wand.alwaysCast?.some(id => id && !library.includes(id))) return wand;
  const used = new Set(wand.alwaysCast);
  const alwaysCast = wand.alwaysCast.map(id => {
    if (!id || library.includes(id)) return id;
    const next = STARTER_SPELL_IDS.find(k => !used.has(k)) ?? STARTER_SPELL_IDS[0];
    used.add(next);
    return next;
  });
  return { ...wand, alwaysCast };
}

/** 沿用地图的掉落种子、品质、容量与初装数量。缺卡时只补能负担的射击牌。
 * 优先相同元素与未重复的法术。保留空槽，不重新抽随机数或把锁定卡转进背包。 */
export function licensedLoot(loot: WandLoot, library: readonly string[]): WandLoot {
  const wand = licensedWand(loot.wand, library);
  const shots = library.filter(id => PLAY_SPELLS[id]?.kind === "projectile" && PLAY_SPELLS[id].manaCost <= wand.manaMax);
  const elementOf = (id: string) => {
    const spell = PLAY_SPELLS[id];
    return spell && "element" in spell ? spell.element : undefined;
  };
  const used = new Set(loot.slots.filter(id => id && library.includes(id)));
  const slots = loot.slots.map((id, index) => {
    if (!id || library.includes(id)) return id;
    const element = elementOf(id);
    const matches = shots.filter(k => elementOf(k) === element);
    const replacement = matches.find(k => !used.has(k)) ?? shots.find(k => !used.has(k)) ??
      shots[index % shots.length] ?? STARTER_SPELL_IDS[0];
    used.add(replacement);
    return replacement;
  });
  return { ...loot, wand, slots };
}
