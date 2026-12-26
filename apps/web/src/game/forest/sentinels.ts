import { hash2 } from "../noise";
import { hasOldTree } from "../forestGrowth";

/** 只保留局部第一名，确保无论哪一块先载入，同一处残址周围都有喘息空间。 */
export function relicAt(x: number, z: number): { variant: number; yaw: number; scale: number } | null {
  const priority = hash2(x, z, 16421);
  if (priority > .038 || hasOldTree(x, z)) return null;
  for (let dz = -3; dz <= 3; dz++) {
    for (let dx = -3; dx <= 3; dx++) {
      const r2 = dx * dx + dz * dz;
      if (!r2) continue;
      if (r2 <= 12 && hash2(x + dx, z + dz, 16421) < priority) return null;
      if (r2 <= 2 && hasOldTree(x + dx, z + dz)) return null;
    }
  }
  return {
    variant: Math.floor(hash2(x, z, 16433) * 4),
    yaw: (hash2(x, z, 16439) - .5) * .73,
    scale: .86 + .14 * hash2(x, z, 16447),
  };
}
