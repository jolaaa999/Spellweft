import { hash2 } from "../noise";
import type { Bank } from "./coast";

const TURN = Math.PI * 2;
type Slice = [height: number, radius: number, tint: number];

/** 从雾下的暗脊到斑驳的岩顶。上下截面共用一圈起伏，石棱和方向光在转角处仍然连续。 */
function stone(bank: Bank, u: number, d: number, rows: Slice[], seed: number, sides = 7, variation = .2): void {
  const side = bank.side;
  const start = bank.next;
  const phase = hash2(seed, side, 8189) * TURN;
  for (let i = 0; i < sides; i++) {
    const angle = phase + i * TURN / sides;
    const stretch = 1 + variation * (2 * hash2(seed, i, 8209) - 1);
    const dx = Math.cos(angle), dz = Math.sin(angle);
    const sun = Math.cos(angle - side * Math.PI / 2 - 2.47);
    const light = .82 + .21 * sun + .11 * hash2(seed, i, 8219);
    for (let j = 0; j < rows.length; j++) {
      const [y, r, tint] = rows[j];
      bank.point(u + r * stretch * dx, y, d + r * stretch * dz, tint, light);
    }
    const column = start + i * rows.length;
    if (i) bank.stitch(column - rows.length, column, rows.length, false);
  }
  bank.stitch(start + (sides - 1) * rows.length, start, rows.length, false);
  const [top, rim, rock] = rows[rows.length - 1];
  // 顶面收进一圈浅色石皮，避免横截面看起来像一根切平的柱子。
  const cap = bank.next;
  for (let i = 0; i < sides; i++) {
    const angle = phase + i * TURN / sides;
    bank.point(u + rim * .72 * Math.cos(angle), top + .035, d + rim * .72 * Math.sin(angle), rock, 1.06);
  }
  // 环的边缘沿上面同一条轮廓。顶盖独立取色，边缘保留明显倒角。
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    bank.quad(start + (i + 1) * rows.length - 1, start + (j + 1) * rows.length - 1, cap + j, cap + i);
  }
  bank.cap(cap, sides);
}

/** 搁浅的旧星门只剩一截残拱。分段的楔石、内影和铜底保留厚度。 */
function arch(bank: Bank, u: number, d: number, floor: number, scale: number, seed: number): void {
  const yaw = (bank.side % 2) * Math.PI / 2 + (hash2(seed, 4, 8231) - .5) * .94;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const cross = (angle: number, lower: number, tone: number) => {
    const first = bank.next;
    for (let i = 0; i < 4; i++) {
      const r = i === 0 || i === 3 ? .55 : .805;
      const x = Math.cos(angle) * r, z = i < 2 ? -.144 : .144;
      const y = .62 + Math.sin(angle) * r - lower;
      const tint = [0x30445b, 0x677c84, 0x829b9b, 0x465965][i];
      bank.point(u + scale * (x * c - z * s), floor + scale * y, d + scale * (x * s + z * c), tint, tone);
    }
    bank.cap(first, 4);
    return first;
  };
  for (const angle of [0, Math.PI]) {
    bank.stitch(cross(angle, .75, .42), cross(angle, 0, .97), 4);
  }
  const breakAt = 3 + Math.floor(hash2(seed, 1, 8233) * 4);
  for (let i = 0; i < 10; i++) {
    if (i === breakAt || i === breakAt + 1) continue;
    const k = .79 + hash2(seed, i, 8243) * .25;
    const a = cross((i + .013) * Math.PI / 10, 0, k);
    const b = cross((i + .987) * Math.PI / 10, 0, k * 1.08);
    bank.stitch(a, b, 4);
  }
}

/** 深处仅能看见古塔残存的几线窗灯。光源烘进顶点，不给战场添加点光。 */
function watchtower(bank: Bank, u: number, d: number, floor: number, scale: number, seed: number): void {
  const y = floor + scale * 1.09;
  const r = scale * .265;
  stone(bank, u, d, [
    [floor - .18, r * 1.6, 0x10263a], [floor + .19, r * 1.17, 0x3f5267],
    [y, r, 0x222c49], [y + .061, r * 1.34, 0x9c805e],
  ], seed, 7, 0);
  stone(bank, u, d, [
    [y + .025, r * 1.30, 0x173951], [y + .159, r, 0x467583], [y + .43 * scale, r * .11, 0x7e8b8b],
  ], seed, 7, 0);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + .23;
    const x = Math.cos(a), z = Math.sin(a);
    const start = bank.next;
    for (const [side, h] of [[-.115, -.42], [.115, -.42], [.115, -.15], [0, -.08], [-.115, -.15]]) {
      bank.point(u + (1.12 * x - z * side) * r, y + scale * h, d + (1.12 * z + x * side) * r,
        0xe2ab63, .82, 2, a + seed);
    }
    bank.cap(start, 5);
  }
}

const rows = [
  // 离岸距离、纵深变化、沿岸间距、岩顶半径基准。
  [5.6, 4.7, 16.5, 1.25],
  [15.8, 8.2, 23, 2.18],
  [31.5, 13, 31, 3.04],
  [55.6, 17, 39, 4.2],
] as const;

/** 固定世界坐标，各层具有真实深度。切镜头有视差，任何高点都低于战场。 */
export function islands(bank: Bank, from: number, to: number): void {
  for (const [row, [shore, spread, stride, size]] of rows.entries()) {
    const count = Math.floor(2 * (bank.half + shore) / stride);
    const begin = Math.floor(from * count), end = Math.floor(to * count);
    for (let i = begin; i < end; i++) {
      const seed = 137 * row + 8377 * bank.side + i;
      const pick = (salt: number) => hash2(seed, row, salt);
      if (pick(8311) < .17) continue;
      const d = shore + pick(8317) * spread;
      const u = ((i + .27 + .46 * pick(8329)) * 2 / count - 1) * (bank.half + d);
      const r = size * (.65 + .61 * pick(8353));
      const summit = -3.2 - 1.26 * pick(8363);
      const crust = pick(8369) < .55 ? 0x538584 : 0x607788;
      stone(bank, u, d, [
        [-7.86, r * .51, 0x1a243f], [summit - 1.4, r * .72, 0x263552],
        [summit - .4, r * 1.05, 0x1d3044], [summit - .12, r * 1.16, 0x436575],
        [summit, r, crust],
      ], seed, 9);
      for (let j = 0; j < 3; j++) {
        const a = j * 2.31 + pick(8387) * TURN;
        const column = r * (.18 + .23 * pick(8419 + j));
        const y = summit - .65 - pick(8431 + j) * 1.46;
        stone(bank, u + Math.cos(a) * r * 1.23, d + Math.sin(a) * r * 1.23, [
          [-7.8, column * .84, 0x172440], [y - .26, column * 1.14, 0x273450], [y, column, 0x47717a],
        ], seed + 1 + j, 5);
      }
      const scale = Math.min(r * .92, 1.68);
      const relic = pick(8443);
      if (relic < .27) arch(bank, u, d, summit, scale, seed);
      else if (relic < .50) watchtower(bank, u, d, summit, scale, seed);
      else {
        for (let j = 0; j < 3; j++) {
          const w = scale * (.34 - j * .045);
          const y = summit + scale * (.34 + pick(8501 + j) * 1.23);
          stone(bank, u + (1 - j) * w * 1.31, d + Math.sin(3.6 * j) * w, [
            [summit - .28, w * 1.24, 0x203348], [y - .2, w, 0x33425a], [y, w * .69, 0x62818b],
          ], seed + j + 5, 5);
        }
      }
    }
  }
}
