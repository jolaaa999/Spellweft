import type { Facets } from "../ridgeModel";

export interface ShallowRoot {
  left: number;
  right: number;
  dx: number;
  dz: number;
  curl: number;
}

// 从裂隙向上走过岩肩，最后伏进苔层。每行三个点把向光的窄棱与背光的木质面分开。
const stems = [
  [1, 0.025, 0.008, 0.34],
  [2, 0.056, 0.014, 0.27],
  [3, 0.095, 0.027, -0.26],
  [4, 0.13, 0.033, 0.12],
  [6, 0.09, 0.015, 0.23],
] as const;

/** 只贴在仍然存在的两列岩壁间。先完成所有岩壁，再在同一批次末尾添加浅根。 */
export function drapeRoots(data: Facets, roots: ShallowRoot[]): void {
  const { positions, colors, uvs, indices } = data;
  for (const { left, right, dx, dz, curl } of roots) {
    if (positions.length / 3 + 3 * stems.length > 65535) break;
    const u = uvs[2 * left] + 0.013;
    for (const [row, width, relief, bend] of stems) {
      const a = 3 * (left + row), b = 3 * (right + row);
      const offset = positions.length / 3;
      for (let k = -1; k <= 1; k++) {
        const t = 0.5 + curl * bend + k * width;
        const at = (d: number) => positions[a + d] * (1 - t) + positions[b + d] * t;
        const lift = k ? -0.006 : relief;
        positions.push(at(0) + dz * lift, at(1) + lift * (row < 4 ? 0 : 0.8), at(2) - dx * lift);
        const tone = k === 0 ? 0.92 : (dz - dx) * k > 0 ? 0.62 : 0.37;
        colors.push(0.85 * tone, 0.67 * tone, 0.47 * tone, 1);
        uvs.push(u + 0.002 * k, 0.32 + row * 0.033);
      }
      if (row === 1) continue;
      for (let k = 0; k < 2; k++) {
        const hi = offset + k, lo = hi - 3;
        indices.push(lo, hi + 1, lo + 1, lo, hi, hi + 1);
      }
    }
  }
}
