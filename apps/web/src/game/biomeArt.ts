import { hash2, valueNoise } from "./noise";
import type { Scenery, SceneryPage, SceneryPiece } from "./propBiomes";
import crops from "./visual/assets/sceneryFrames.json";

type Rect = readonly [x: number, y: number, width: number, height: number];

/** 原图 1254 像素，无法四等分。按各自有效像素包围框外留四像素，避免采到邻格。 */
export const SCENERY_CROPS: Readonly<Record<SceneryPage, readonly Rect[]>> = {
  botanical: crops.botanical.map(([x, y, w, h]) => [x, y, w, h] as const),
  observatory: crops.observatory.map(([x, y, w, h]) => [x, y, w, h] as const),
  solstice: crops.solstice.map(([x, y, w, h]) => [x, y, w, h] as const),
};

export function sceneryAtlas(page: SceneryPage): string {
  const frames = Object.fromEntries(SCENERY_CROPS[page].map(([x, y, w, h], i) =>
    ["site" + i, { frame: { x, y, w, h } }]));
  return JSON.stringify({ frames });
}

type Ground = "crown" | "verge" | "trail";

/**
 * 同一地点只有局部最低的采样点可以长出一件景物。先选点再按地区选物件，
 * 从相反方向加载区块，或只重建区块的一部分，均不会引入相邻重叠。
 */
export function sceneryAt(palette: Scenery, x: number, z: number, place: Ground): SceneryPiece | null {
  const candidate = hash2(x, z, 4091);
  const forest = palette.page === "botanical";
  if (forest && place === "crown") return null;
  const cutoff = forest ? (place === "verge" ? .29 : .057)
    : place === "crown" ? .072 : place === "verge" ? .081 : .026;
  if (candidate > cutoff) return null;
  const patch = valueNoise(x * 0.129, z * 0.129, 4093);
  if (candidate > cutoff * (0.44 + patch * 0.96)) return null;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    if ((i || j) && hash2(x + i, z + j, 4091) < candidate) return null;
  }

  const options = place === "crown" ? palette.crowns : palette.verge;
  // 用相邻落点共享的色相选择大片花色，零星细节再按原权重抽取。
  if (forest && hash2(x, z, 14831) < (place === "verge" ? .36 : .72)) {
    const mix = valueNoise(x * .062, z * .062, 14843);
    const species = mix < .32 ? 2 : mix < .48 ? 1 : mix < .72 ? 0 : 5;
    return options[species];
  }
  const weight = options.reduce((sum, p) => sum + p.weight, 0);
  let pick = hash2(x, z, 4099) * weight;
  for (const piece of options) {
    pick -= piece.weight;
    if (pick < 0) return piece;
  }
  return null;
}

/**
 * 不让相同的大件挤在一起。比较的是世界坐标上的候选点，无需知道旁边区块是否驻留。
 * 多留空隙给立体枝干、石床和遗迹。矮草、蘑菇、花丛仍可成片。
 */
export function spacedCrown(palette: Scenery, piece: SceneryPiece, x: number, z: number): boolean {
  const structure = piece.id.startsWith("ruins.") || piece.id === "mine.shoring" ||
    piece.id === "mine.cart" || piece.id === "frontier.sign" || piece.id === "abyss.sentinel";
  const radius = structure ? 7 : piece.height > 1.4 ? 4 : 3;
  const rank = hash2(x, z, 4091);
  for (let i = -radius; i <= radius; i++) for (let j = -radius; j <= radius; j++) {
    if (i*i+j*j > radius*radius || hash2(x+i, z+j, 4091) >= rank) continue;
    const other = sceneryAt(palette, x+i, z+j, "crown");
    if (other?.id === piece.id) return false;
  }
  return true;
}
