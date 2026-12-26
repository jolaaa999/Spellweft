import { hash2, valueNoise } from "./noise";
import { surfaceFor } from "./biomeSurface";

export interface RidgeSite { variant: number; scale: number; yaw: number }

function motif(x: number, z: number, salt: number): number {
  const patch = valueNoise(x * .071, z * .084, salt + 37);
  return hash2(x, z, salt + 83) < .3 + patch * .4 ? 1 : 0;
}

/** 先在全图坐标选址，地形的完整性与净空由微格/粗格共用的落点检查决定。 */
export function ridgeSite(biome: string, x: number, z: number): RidgeSite | null {
  const region = surfaceFor(biome);
  if (!region) return null;
  const salt = 2207 + region.salt;
  const rank = hash2(x, z, salt);
  if (rank > .038) return null;
  const variant = motif(x, z, salt);
  const grown = biome === "fungal" || biome === "ice";
  const same = grown ? 6 : 8;
  // 大型建筑留出一片完整负形。相邻异款可组成一组，同款不靠在一起。
  for (let dx = -same; dx <= same; dx++) for (let dz = -same; dz <= same; dz++) {
    const distance = dx * dx + dz * dz;
    if (distance > same * same || !distance) continue;
    const other = hash2(x + dx, z + dz, salt);
    if (other > rank || (other === rank && (dx > 0 || (!dx && dz > 0)))) continue;
    if (distance <= 25 || motif(x + dx, z + dz, salt) === variant) return null;
  }
  const spin = biome === "fungal" || biome === "ice" || (biome === "frontier" && variant === 0);
  return {
    variant,
    scale: .79 + .27 * hash2(x, z, salt + 89),
    yaw: (hash2(x, z, salt + 97) - .5) * (spin ? 4.9 : .88),
  };
}

/** 立体地标和周围平面小景共用同一组坐标。直邻的剪影不能挤到立体物件上。 */
export function bordersRidgeSite(biome: string, x: number, z: number): boolean {
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    if (ridgeSite(biome, x + dx, z + dz)) return true;
  }
  return false;
}
