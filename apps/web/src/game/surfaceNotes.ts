import type { SurfaceProduct } from "@spellweft/combat-core";

export const SURFACE_NOTES: Record<SurfaceProduct, { name: string; tone: string }> = {
  current: { name: "水面导电", tone: "#94f7ff" },
  rime: { name: "凝水成冰", tone: "#b6dfff" },
  steam: { name: "蒸汽升腾", tone: "#e3faff" },
  blaze: { name: "油面燃烧", tone: "#ffc979" },
  fume: { name: "毒焰蔓延", tone: "#f4b8ff" },
  crystal: { name: "树脂结晶", tone: "#ffd9ad" },
};
