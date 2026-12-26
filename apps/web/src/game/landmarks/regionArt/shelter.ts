import type { Point } from "../../forestGrowth";

interface Sample { p: Point; shade: number }
const side = 24;
const grid = (x: number) => side * .5 + x * 6;

/**
 * 同一模板只扫一次顶部深度，交错的瓦檐、树冠、车斗会遮住下面的零件。
 * 只存每个顶点的遮蔽值，24×24 临时表随函数返回而释放。
 */
export function bakeShelter(points: Sample[], indices: number[]): void {
  const ceiling = new Float32Array(side * side);
  for (let i = 0; i < indices.length; i += 3) {
    const a = points[indices[i]].p, b = points[indices[i + 1]].p, c = points[indices[i + 2]].p;
    const ax = grid(a[0]), az = grid(a[2]), bx = grid(b[0]), bz = grid(b[2]), cx = grid(c[0]), cz = grid(c[2]);
    const dx = bx - ax, dz = bz - az, ex = cx - ax, ez = cz - az;
    const area = dx * ez - dz * ex;
    if (Math.abs(area) < .0001) continue;
    const left = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), right = Math.min(side - 1, Math.floor(Math.max(ax, bx, cx)));
    const north = Math.max(0, Math.ceil(Math.min(az, bz, cz))), south = Math.min(side - 1, Math.floor(Math.max(az, bz, cz)));
    for (let z = north; z <= south; z++) for (let x = left; x <= right; x++) {
      const u = ((x - ax) * ez - (z - az) * ex) / area, v = (dx * (z - az) - dz * (x - ax)) / area;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const k = x + z * side;
      ceiling[k] = Math.max(ceiling[k], a[1] + (b[1] - a[1]) * u + (c[1] - a[1]) * v);
    }
  }
  for (const sample of points) {
    const [x, y, z] = sample.p;
    const i = Math.round(grid(x)), j = Math.round(grid(z));
    if (i < 1 || i >= side - 1 || j < 1 || j >= side - 1) continue;
    const k = i + side * j;
    let covered = 0;
    for (const offset of [0, -1, 1, -side, side]) {
      const top = ceiling[k + offset];
      if (top > y + .115) covered += Math.min(.05, (top - y - .115) * .15);
    }
    sample.shade *= (1 - covered) * (.62 + .38 * Math.min(1, Math.max(0, (y + .1) * 1.25)));
  }
}
