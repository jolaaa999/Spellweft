import { spellGlyph } from "./spellGlyph";

/** 旧观战快照保留小图集键，实际界面统一通过 spellIconUrl 读取完整绘制。 */

/** 图标 id → 文件名（与 manifest 里 icon-* 条目一致） */
export const ICON_IDS = [
  "arcane-swirl",
  "arcane-burst",
  "flame",
  "crystal",
  "lightning",
  "holy-light",
  "heal",
  "rune",
] as const;

export type IconId = (typeof ICON_IDS)[number];

/** 逐个法术挑最贴切的图标：火焰→flame、冰→crystal、电→lightning… */
const SPELL_ICONS: Record<string, IconId> = {
  "spell.fireball": "flame",
  "spell.quarry": "arcane-burst",
  "spell.icicle": "crystal",
  "spell.heavy": "crystal",
  "spell.sharpen": "crystal",
  "spell.bolt": "lightning",
  "spell.spark": "lightning",
  "spell.spark_bolt": "lightning",
  "spell.trigger": "rune",
  "spell.triple": "rune",
  "spell.spitter": "arcane-burst",
  "spell.homing": "arcane-burst",
  "spell.double": "arcane-burst",
  "spell.rubber": "arcane-swirl",
  "spell.haste": "arcane-swirl",
};

/** 兜底：按槽位类型给一个不至于难看的图标 */
const KIND_FALLBACK: Record<string, IconId> = {
  projectile: "arcane-swirl",
  modifier: "arcane-burst",
  trigger: "rune",
  multicast: "rune",
};

/**
 * 升级卡 → 图标。升级 id 形如 "upgrade.spell.bolt"，
 * 只有"给法术"的卡片有对应图标，法杖属性类升级返回 null（卡片不显示图标）。
 */
export function iconForUpgrade(upgradeId: string): IconId | null {
  const prefix = "upgrade.";
  if (!upgradeId.startsWith(prefix)) return null;
  return SPELL_ICONS[upgradeId.slice(prefix.length)] ?? null;
}

export function iconForSpell(spellId: string | null, kind: string): IconId | null {
  if (!spellId) return null;
  return SPELL_ICONS[spellId] ?? KIND_FALLBACK[kind] ?? null;
}

/** 图鉴、工坊、试法庭、装配和战斗栏共用同一张法术图。 */
export function spellIconUrl(id: string, kind: string): string {
  const known = spellGlyph(id);
  if (known) return known;
  const fallback = kind === "projectile" ? "spell.bolt" : kind === "multicast" ? "spell.double"
    : kind === "trigger" ? "spell.trigger" : "spell.sharpen";
  return spellGlyph(fallback)!;
}
