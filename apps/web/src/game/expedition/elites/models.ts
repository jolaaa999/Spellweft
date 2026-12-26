import type { Animate, Tool } from "../../visual/folio/sculpt";
import type { ExpeditionBiome } from "../types";
import { stag } from "./stag";
import { auger } from "./auger";
import { moth } from "./moth";
import { owl } from "./owl";
import { bell } from "./bell";
import { ray } from "./ray";

// 和普通生灵共用 Workshop 的网格缓存、关节、接触影与消散着色。
const shapes: Record<ExpeditionBiome, (t: Tool) => Animate> = {
  forest: stag, mine: auger, fungal: moth, ice: owl, ruins: bell, abyss: ray,
};

export function sculptElite(t: Tool, biome: ExpeditionBiome): Animate {
  return shapes[biome](t);
}
