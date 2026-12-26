import type { ElementId } from "@spellweft/spell-core";
import type { SurfaceCell, SurfaceKind, SurfaceProduct } from "./types";

/** 与一米整格和四分之一米可破坏微格共用原点。 */
export const SURFACE_SIZE = 0.5;
export const MAX_SURFACE_CELLS = 256;
export const MAX_SURFACE_VOLUME = 12;
export const MAX_SURFACE_POWER = 3;
export const surfaceKey = (x: number, z: number): string => x + "," + z;
export const surfaceCenter = (index: number): number => (index + 0.5) * SURFACE_SIZE;

interface Profile {
  lifetime: number;
  /** 接触伤害每 0.25 秒结算一次，power 来源于原弹。 */
  damage: number;
  element: ElementId;
  speed: number;
  /** 转移到相邻浅格时保留的体积。 */
  hold: number;
  /** 只在介质接壤时传递，不能在空气里凭空产生新液体。 */
  transfers?: ElementId;
}
export const SURFACE_PROFILES: Readonly<Record<SurfaceKind, Readonly<Profile>>> = {
  water:   { lifetime: 5.2,  damage: 0,    element: "arcane",    speed: 1,    hold: 1 },
  oil:     { lifetime: 6.4,  damage: 0,    element: "arcane",    speed: 1,    hold: 1 },
  venom:   { lifetime: 4.8,  damage: 0.68, element: "poison",    speed: 1,    hold: 1 },
  resin:   { lifetime: 5.6,  damage: 0,    element: "arcane",    speed: 0.58, hold: 2 },
  current: { lifetime: 1.75, damage: 1.68, element: "lightning", speed: 0.82, hold: 1, transfers: "lightning" },
  rime:    { lifetime: 3.8,  damage: 0.52, element: "ice",       speed: 0.36, hold: 2, transfers: "ice" },
  steam:   { lifetime: 1.1,  damage: 1.75, element: "arcane",    speed: 0.72, hold: 1 },
  blaze:   { lifetime: 2.9,  damage: 1.18, element: "fire",      speed: 1,    hold: 1, transfers: "fire" },
  fume:    { lifetime: 2.5,  damage: 1.65, element: "poison",    speed: 0.8,  hold: 1, transfers: "fire" },
  crystal: { lifetime: 3.6,  damage: 0.96, element: "ice",       speed: 0.45, hold: 2, transfers: "ice" },
};

export function surfaceProduct(kind: SurfaceKind, element: ElementId): SurfaceProduct | undefined {
  if (element === "fire") {
    if (kind === "water" || kind === "rime") return "steam";
    if (kind === "oil") return "blaze";
    if (kind === "venom") return "fume";
  }
  if (element === "ice") {
    if (kind === "water") return "rime";
    if (kind === "resin") return "crystal";
  }
  if (element === "lightning" && kind === "water") return "current";
  return undefined;
}

/** runtime 与 save 都按插入顺序恢复，以保证容量淘汰、混合和扩散顺序相同。 */
export function restoreSurfaces(cells: readonly SurfaceCell[]): Map<string, SurfaceCell> {
  const map = new Map<string, SurfaceCell>();
  for (const cell of cells) map.set(surfaceKey(cell.x, cell.z), { ...cell });
  return map;
}
