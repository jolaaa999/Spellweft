/** 制作台手绘图集，按从左至右、从上至下的阅读顺序排列。 */
export const ATELIER_ITEMS = [
  "open-grimoire", "potion-vial", "astrolabe-large", "wand-rack",
  "magic-cards", "hourglass", "rune-slab", "celestial-model",
  "quill-ink", "sealed-scroll", "rune-chest", "purple-furnace",
  "arcane-chest", "mana-shard", "gold-ore", "leather-pouch",
] as const;
export type AtelierItem = typeof ATELIER_ITEMS[number];
export const ATLAS_SIZE = 1254;
const SIZE = ATLAS_SIZE / 4;

export function atelierBox(item: AtelierItem): string {
  const i = ATELIER_ITEMS.indexOf(item);
  return [i % 4 * SIZE, Math.floor(i / 4) * SIZE, SIZE, SIZE].join(" ");
}
