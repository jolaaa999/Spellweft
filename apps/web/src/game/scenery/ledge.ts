import type { Paint } from "../landmarks/realmForm";
import type { Builder } from "../landmarks/realmScenery";
import { hash2, valueNoise } from "../noise";
import { conch, cornice, fanCoral, fiddlehead, foxglove, goblets, lanternPods, rime } from "./botany";
import { amber, amethyst, aquamarine, coral, lagoon, lilac, porcelain, shale, snow } from "./brush";
import { compass, dial, geode, tablet, timberLamp } from "./remnants";

type Pair = readonly [Builder, Builder];
type Placement = { build: Builder; yaw: number; scale: number };
const ledges = new Map<string, Pair>([
  ["ruins", [dial, tablet]],
  ["mine", [geode, timberLamp]],
  ["forest", [foxglove, fiddlehead]],
  ["fungal", [goblets, lanternPods]],
  ["ice", [rime, cornice]],
  ["abyss", [fanCoral, conch]],
]);

// 闭包只在模块载入时创建。每域的营地和撤离柱各有前、后排两种结构。
const caps = (stone: Paint, gem: Paint): Pair => [
  m => compass(m, stone, gem, false), m => compass(m, stone, gem, true),
];
const finials = new Map<string, Pair>([
  ["ruins", caps(porcelain, amber)],
  ["mine", caps(shale, amber)],
  ["fungal", caps(lilac, lagoon)],
  ["ice", caps(snow, aquamarine)],
  ["abyss", caps(amethyst, coral)],
]);

/** 仅在已判定四周净空的完整地点柱顶使用。林地保留原来的苔岩灯座。 */
export function finialAt(biome: string, beacon: boolean): Builder | undefined {
  return finials.get(biome)?.[beacon ? 1 : 0];
}

/**
 * 同一个世界格只会有一种细节。比较相邻八个坐标的优先级，区块边界、破坏重建和加载顺序都不能重排。
 * 排名不依赖实际邻块是否载入，也不查询区块。支撑、法阵留白和大地标避让由调用方检查。
 */
export function ledgeAt(biome: string, x: number, z: number, edgeX: number, edgeZ: number): Placement | undefined {
  const edge = edgeX !== 0 || edgeZ !== 0;
  if (!edge && biome === "forest") return;
  const pair = ledges.get(biome);
  if (!pair) return;
  const rank = hash2(x, z, 68431);
  if (rank > (edge ? .221 : .021)) return;
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    if (!dx && !dz) continue;
    const other = hash2(x + dx, z + dz, 68431);
    if (other < rank || (other === rank && (dx < 0 || (!dx && dz < 0)))) return;
  }
  const vein = valueNoise(x * .134 + z * .076, z * .173 - x * .054, 68437);
  const build = pair[hash2(x, z, 68439) < .13 + .7 * vein ? 0 : 1];
  // 造型正面为局部 -Z。立碑、星仪和灯架斜对开口，保留从南向北看时的宽面和刻纹。
  const plate = build === tablet || build === dial || build === timberLamp;
  const opening = edge ? Math.atan2(-edgeX, -edgeZ) : 0;
  const swivel = hash2(x, z, 68443) - .5;
  const yaw = plate ? .91 * swivel - edgeX * .66 : opening + swivel * (edge ? 1.22 : 4.71);
  const scale = (edge ? .806 : 1.078) + hash2(x, z, 68447) * (edge ? .163 : .267);
  return { build, yaw, scale };
}
