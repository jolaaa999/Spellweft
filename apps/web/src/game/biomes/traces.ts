import { seam, type RGB, type Surface } from "../biomeSurface";
import type { MarkerClearance } from "../forestLantern";
import { hash2, valueNoise } from "../noise";
import { groundShade, type Facets } from "../ridgeModel";

/**
 * 断续的路迹沿同一条地层线走，避开实心格、地点和狭道内的强阴影。
 * 所有碎片合入地板，逐片在自身格内收尖，不占地物或预警的高度层。
 */
export function trailFragments(
  floor: Facets, style: Surface | undefined, originX: number, originZ: number, span: number,
  solid: (i: number, j: number) => boolean, clear?: MarkerClearance,
  soilAt?: (x: number, z: number) => Surface | undefined,
): void {
  const { positions, colors, uvs, indices } = floor;
  // 地板先于刻线生成。沿同一三角形插值 UV 和底色，石片不会从另一段纹理切出黑斑。
  const scale = positions.length > 3 ? 1 / (positions[3] - positions[0]) : 0;
  const stride = Math.round(span * scale) + 1;
  const anchored = scale > 0 && Number.isFinite(scale) && stride * stride * 3 <= positions.length;
  for (let i = 0; i < span; i++) for (let j = 0; j < span; j++) {
    if (solid(i, j)) continue;
    const x = originX + i + 0.5, z = originZ + j + 0.5;
    const s = soilAt ? soilAt(x, z) : style;
    if (!s) continue;
    const r = (k: number) => hash2(x, z, s.salt + 1211 + k);
    const bank = valueNoise(x * 0.33, z * 0.33, s.salt + 1151);
    if (r(0) > 0.2 + bank * 0.47 || clear?.(x, z)) continue;
    const d = seam(s, x, z);
    if (Math.abs(d) > 0.068 + r(1) * 0.053) continue;
    const shade = groundShade(i + 0.5, j + 0.5, solid);
    if (shade > 0.47) continue;
    const dx = seam(s, x + 0.3, z) - seam(s, x - 0.3, z);
    const dz = seam(s, x, z + 0.3) - seam(s, x, z - 0.3);
    const angle = Math.atan2(-dx, dz) + (r(2) - 0.5) * (s.id === "ruins" ? 0.22 : 0.78);
    const size = 0.66 + r(3) * 0.31;
    const a = Math.cos(angle) * size, b = Math.sin(angle) * size;
    const glow = (1 - shade) * (0.83 + r(4) * 0.21);
    const offset = (r(5) - 0.5) * 0.05;
    const vertex = (u: number, v: number, y: number, pigment: RGB, brightness: number) => {
      const k = positions.length / 3;
      const px = x + a * u - b * (v + offset), pz = z + b * u + a * (v + offset);
      positions.push(px, y, pz);
      if (anchored) {
        const sx = (px - originX) * scale, sz = (pz - originZ) * scale;
        const ix = Math.floor(sx), iz = Math.floor(sz), tx = sx - ix, tz = sz - iz;
        const start = ix + iz * stride, mid = start + (tx > tz ? 1 : stride), end = start + stride + 1;
        const at = (data: number[], step: number, c: number) =>
          data[step * start + c] * (1 - Math.max(tx, tz)) + data[step * mid + c] * Math.abs(tx - tz)
            + data[step * end + c] * Math.min(tx, tz);
        uvs.push(at(uvs, 2, 0), at(uvs, 2, 1));
        const strength = pigment === s.vein ? .67 : pigment === s.dark ? .26 : .46;
        for (let i = 0; i < 3; i++) {
          const old = at(colors, 4, i);
          colors.push(old + (pigment[i] * glow * brightness - old) * strength);
        }
      } else {
        uvs.push((px + pz) * .083, (pz - px) * .083);
        for (const c of pigment) colors.push(c * glow * brightness);
      }
      colors.push(1);
      return k;
    };
    // 薄而尖的一笔。亮边向阳，尾端退回地面色。
    const stroke = (u: number, v: number, du: number, dv: number, width: number, ink: RGB, y = 0.035) => {
      const n = width / Math.hypot(du, dv);
      const k = vertex(u, v, y, ink, 0.76);
      vertex(u + du * 0.33 - n * dv, v + dv * 0.33 + n * du, y, ink, 1.34);
      vertex(u + du, v + dv, y, ink, 0.91);
      vertex(u + du * 0.6 + n * dv, v + dv * 0.6 - n * du, y, ink, 0.84);
      indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
    };
    // 大块剥片以周边受光控制方向，每个面只收一次边，避免小片上再套一圈锯齿。
    const chip = (u: number, v: number, rx: number, rz: number, n: number, ink: RGB) => {
      const center = vertex(u, v, 0.031, ink, 1);
      for (let k = 0; k < n; k++) {
        const t = -Math.PI * 2 * (k + 0.43 + r(k + 7) * 0.19) / n;
        const w = Math.cos(t) * rx * (0.69 + r(k + 19) * 0.31);
        const h = Math.sin(t) * rz * (0.74 + r(k + 27) * 0.26);
        const bright = (a - b) * w - (a + b) * h > 0;
        const outer = vertex(u + w, v + h, 0.031, ink, bright ? 1.26 : .67);
        vertex(u + 0.79 * w, v + 0.76 * h, 0.031, ink, bright ? 1.03 : .86);
        const next = center + 1 + (k + 1) % n * 2;
        indices.push(outer, next, outer + 1, outer + 1, next, next + 1, center, outer + 1, next + 1);
      }
    };
    switch (s.id) {
      case "ruins":
        chip(0, 0, 0.43, 0.28, r(6) > 0.37 ? 6 : 5, s.trail);
        if (bank > 0.42) {
          stroke(-0.21, -0.06, 0.45, 0.01, 0.024, s.vein);
          stroke(-0.14, 0.02, 0.28, -0.01, 0.012, s.vein);
        }
        break;
      case "mine":
        // 铜痕压在断面上，避免旧版三条同高刻线交叠成黑栅栏。
        chip(-.076, -.04, .22 + .083 * r(8), .093 + .046 * bank, 5, s.light);
        stroke(-.26, -.048, .33 + r(9) * .17, -.09, .039, s.side, .033);
        if (r(10) > .28) stroke(-.129, .044, .187 + .17 * bank, -.114, .028, s.vein);
        break;
      case "fungal":
        stroke(-0.34, 0.04, 0.62, -0.15, 0.024, s.vein, 0.032);
        stroke(-0.13, -0.01, 0.21, 0.22, 0.018, s.vein);
        stroke(0.06, -0.055, 0.11, -0.21, 0.014, s.vein);
        chip(0.12, 0.23, 0.08 + bank * 0.037, 0.064, 6, s.crest);
        break;
      case "ice":
        chip(0, 0, 0.41, 0.19, 5, s.light);
        stroke(-0.3, -0.19, 0.65, 0.29, 0.023, s.vein);
        stroke(-0.18, -0.26, 0.31, 0.15, 0.012, s.vein);
        break;
      case "abyss":
        chip(-.09, .06, .204 + .12 * bank, .143, r(6) > .51 ? 5 : 6, s.trail);
        stroke(-.32, .17, .36, -.26, .023, s.vein, .033);
        stroke(0.04, -0.085, 0.23, 0.03, 0.014, s.vein);
        break;
      case "frontier":
        chip(-0.07, -0.02, 0.32, 0.13, 6, s.crest);
        stroke(-0.37, 0.11, 0.54, 0.037, 0.041, s.vein);
        stroke(-0.15, 0.21, 0.44, 0.026, 0.019, s.vein);
        stroke(0.06, -0.24, 0.31, 0.05, 0.046, s.dark);
        break;
    }
  }
}
