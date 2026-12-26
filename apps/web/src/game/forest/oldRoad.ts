import { canopyLight, groundShade, type Facets } from "../ridgeModel";
import type { MarkerClearance } from "../forestLantern";
import { hash2, valueNoise } from "../noise";
import { trailAt } from "../forestFloor";

type Solid = (x: number, z: number) => boolean;

/** 只在野径内嵌残存的旧铺道。贴地石片并入地板批次，低于阴影、积液和战斗预警。 */
export function inlayTrail(
  ground: Facets, worldX: number, worldZ: number, span: number, blocked: Solid, reserved?: MarkerClearance, wear = trailAt,
): void {
  const { colors, indices, positions, uvs } = ground;
  for (let j = 0; j < span; j++) for (let i = 0; i < span; i++) {
    const x0 = worldX + i + 0.5, z0 = worldZ + j + 0.5;
    if (blocked(i, j) || hash2(x0, z0, 5003) > .55 || reserved?.(x0, z0)) continue;
    const path = wear(x0, z0);
    if (path < 0.6 || valueNoise(x0 * 0.29, z0 * 0.3, 5009) + 0.3 * path < .68) continue;

    const tilt = hash2(x0, z0, 5011) - 0.5;
    const scatter = hash2(x0, z0, 5017);
    const broad = scatter > .52;
    const spread = broad ? .085 : .4;
    const x = x0 + tilt * spread, z = z0 + (hash2(x0, z0, 5021) - .5) * spread;
    // 沿土带的梯度对齐石板。原道路上没有实心格，带有净空要求的地点也不绘制。
    const dx = wear(x + 0.75, z) - wear(x - 0.75, z);
    const dz = wear(x, z + 0.75) - wear(x, z - 0.75);
    const angle = Math.atan2(dz, dx) + tilt * (broad ? .36 : 1.27);
    const a = Math.cos(angle), b = Math.sin(angle);
    const rx = (broad ? .43 : .165) + .075 * hash2(x0, z0, 5023);
    const rz = (broad ? .29 : .109) + .08 * hash2(x0, z0, 5039);
    const glow = (0.72 + 0.37 * canopyLight(x, z)) * (1 - 0.87 * groundShade(i + 0.5, j + 0.5, blocked));
    const blue = 1.32 + hash2(x0, z0, 5051) * 0.28;
    const hue = 1.41 + hash2(x0, z0, 5059) * 0.32;

    const point = (u: number, v: number, y: number, value: number) => {
      const k = positions.length / 3;
      const px = Math.min(x0 + .49, Math.max(x0 - .49, x + a * u - b * v));
      const pz = Math.min(z0 + .49, Math.max(z0 - .49, z + b * u + a * v));
      positions.push(px, y, pz);
      const t = glow * value;
      colors.push(hue * t, .95 * t, blue * t, 1);
      uvs.push((px + pz) * 0.047, (pz - px) * 0.047);
      return k;
    };
    // 碾碎的旧石路。石板保留切角，细砾旁边留下一片断屑，石缝不围成完整的黑框。
    const slab = (side: number, radius: number, count: number) => {
      const center = point(0, side, 0.059, 0.91);
      const phase = broad ? Math.PI * .12 : hash2(x0, z0, 5077) * 2.1;
      for (let k = 0; k < count; k++) {
        const offset = hash2(x0, z0, 5069 + k);
        const reach = radius * (broad ? .82 + .16 * offset : 0.69 + 0.29 * offset - (k === 1 ? 0.21 : 0));
        const azimuth = phase + (k + (broad ? .16 : .49) * offset) * Math.PI * 2 / count;
        const sx = Math.cos(azimuth), sz = Math.sin(azimuth);
        const gain = broad ? 1 / Math.max(Math.abs(sx), Math.abs(sz)) : 1;
        const u = rx * reach * sx * gain, v = rz * reach * sz * gain;
        const bright = (a + b) * u + (a - b) * v;
        const n = point(u, side + v, 0.052, 0.62 + 0.07 * offset);
        point(u * 0.84, side + v * 0.84, 0.056, bright < 0 ? 1.07 : 0.63);
        point(u * 0.73, side + v * 0.73, 0.059, 0.79 + 0.12 * offset);
        const next = center + 1 + ((k + 1) % count) * 3;
        indices.push(n, n + 1, next, next, n + 1, next + 1,
          n + 1, n + 2, next + 1, next + 1, n + 2, next + 2, n + 2, center, next + 2);
      }
    };
    if (broad) {
      slab(0, 1, 8);
    } else if (hash2(x0, z0, 5081) > 0.46) {
      slab(-0.086, 0.85, 7);
      slab(0.182, 0.34, 5);
    } else {
      slab(0, 1.0, 7);
    }
  }
}
