import {
  MAX_WAND_CAPACITY, MIN_CAST_DELAY, type UpgradeDefinition, type WeaponContext,
} from "@spellweft/combat-core";
import type { SpellDefinition } from "@spellweft/spell-core";
import { SPELLS } from "@spellweft/game-data";
import type { HudOfferView, HudTraitView } from "../ui/hud";
import { manaLabel } from "./spellReadout";
import { spellIconUrl } from "./spellIcons";

/** 只读展示奖励定义，实装仍走 applyUpgrade。 */
export function upgradeForecast(weapon: WeaponContext, upgrade: UpgradeDefinition): string {
  const { wand, build } = weapon;
  const e = upgrade.effect;
  switch (e.kind) {
    case "run-trait":
      // 由战斗侧根据当前角色、技能或原法术提供具体变化。
      return "";
    case "grant-spell": {
      const empty = build.slots.indexOf(null);
      if (empty < 0) return "槽位已满 · 放入背包";
      const card = SPELLS[e.spellId];
      const where = "装入第 " + (empty + 1) + " 槽";
      if (wand.shuffle || !card || card.kind === "projectile") return where;
      const next = build.slots.slice(empty + 1).some(id => id &&
        (SPELLS[id]?.kind === "projectile" || SPELLS[id]?.kind === "trigger"));
      return next ? where : where + " · 建议移到弹体前";
    }
    case "wand-capacity":
      return wand.capacity + " → " + Math.min(MAX_WAND_CAPACITY, wand.capacity + e.amount) + " 槽";
    case "wand-mana":
      return wand.manaMax + " → " + (wand.manaMax + e.amount) + " 法力";
    case "wand-mana-regen":
      return wand.manaRegen + " → " + (wand.manaRegen + e.amount) + " / 秒";
    case "wand-cast-delay":
      return wand.castDelay.toFixed(2) + " → " + Math.max(MIN_CAST_DELAY, wand.castDelay - e.amount).toFixed(2) + " 秒";
  }
}

const gears: Record<string, readonly [string, string]> = {
  "upgrade.wand.capacity": ["anvil", "槽位"],
  "upgrade.wand.mana": ["arcane-well", "法力上限"],
  "upgrade.wand.regen": ["mana-potion", "法力回复"],
  "upgrade.wand.castDelay": ["speed", "施法间隔"],
};
const colors = {
  fire: ["火焰", "#ffad73"],
  ice: ["寒冰", "#8cffff"],
  lightning: ["雷电", "#ffda8f"],
  poison: ["剧毒", "#bbef79"],
  arcane: ["奥术", "#e4baff"],
  wand: ["法杖", "#f3ce86"],
  modifier: ["织法", "#77e8d0"],
  multicast: ["织法", "#ffc174"],
  trigger: ["触发", "#ff98c8"],
} as const;
const kinds = { projectile: "投射", modifier: "修正", trigger: "触发", multicast: "多重", material: "介质", utility: "辅助" };

function paletteOf(spell: SpellDefinition | undefined) {
  if (!spell) return colors.wand;
  if (spell.kind === "projectile") return colors[spell.element] ?? colors.arcane;
  if (spell.kind === "trigger") return [colors[spell.element][0], colors.trigger[1]] as const;
  if (spell.kind === "modifier" || spell.kind === "multicast") return colors[spell.kind];
  return colors.arcane;
}

const families = {
  hero: "角色祝福", wand: "法杖特性", potion: "局内药剂",
  talent: "局内天赋", skill: "技能强化", evolution: "法术进化",
} satisfies Record<HudTraitView["family"], string>;

export function traitCaption(trait: HudTraitView) {
  const [element, tone] = colors[trait.element];
  const source = trait.spellId ? SPELLS[trait.spellId] : undefined;
  return { type: families[trait.family], target: trait.subject || source?.name || element, tone, element };
}

export function describeReward(offer: HudOfferView) {
  const trait = offer.trait;
  if (trait) {
    const { type, target, tone, element } = traitCaption(trait);
    return {
      ...offer, trait, type, element, cost: target,
      icon: "", style: { "--ink": tone },
    };
  }
  const spell = offer.id.startsWith("upgrade.spell.") ? SPELLS[offer.id.slice(8)] : undefined;
  const [icon, label] = gears[offer.id] ?? ["rune", "强化"];
  const [affinity, tone] = paletteOf(spell);
  const name = spell?.name ?? offer.name;
  const description = spell?.description ?? offer.description.replace(/（(?:法力|回蓝) \d+）$/, "");
  const type = spell ? kinds[spell.kind] : label;
  const element = spell && (spell.kind === "modifier" || spell.kind === "multicast") ? "织法" : affinity;
  return {
    ...offer, name, description, type, element, trait,
    cost: spell ? manaLabel(spell.manaCost) : "本局强化",
    icon: spell ? spellIconUrl(spell.id, spell.kind) : "/assets/art/library/icons/" + icon + ".png",
    style: { "--ink": tone },
  };
}
