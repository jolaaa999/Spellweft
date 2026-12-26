import { hash2 } from "./noise";
import { bridge, frond, type ForestBatch, type Point } from "./forest/canopyGeometry";

export type { ForestBatch, Point } from "./forest/canopyGeometry";
export { growTree } from "./forest/canopy";

const TAU = Math.PI * 2;

/** 邻域内最小哈希保留为主树，稀疏林隙和树间距均不依赖区块生成顺序。 */
export function hasOldTree(x: number, z: number): boolean {
  const priority = hash2(x, z, 2341);
  if (priority > 0.075) return false;
  for (let dz = -2; dz <= 2; dz++) {
    for (let dx = -2; dx <= 2; dx++) {
      if (dx * dx + dz * dz <= 5 && hash2(x + dx, z + dz, 2341) < priority) return false;
    }
  }
  return true;
}

/** 岩块采用错开的截面，加上湿润的暗面和长苔的上缘。 */
export function mossRock(b: ForestBatch, at: Point, r: number, a: number, outcrop = false): void {
  const [x, y, z] = at;
  const n = r < 0.25 ? 5 : r < 0.53 ? 6 : 7;
  const tilt = Math.sin(a) * 0.24, stretch = 0.84 + Math.cos(a * 3.4) * 0.29;
  const top: Point = [x + r * tilt, y + r * 0.69 * stretch, z];
  const edge = (i: number, level: number): Point => {
    const t = a + TAU * (i % n) / n + level * 0.08;
    const radius = r * (0.92 + Math.cos((i % n) * 4.38 + a) * 0.19 - (level === 2 ? 0.29 : 0));
    const h = level === 0 ? -0.45 : level === 1 ? 0.34 : 0.58;
    const slope = Math.cos(t) * tilt * 0.5 + Math.cos(t * 3.21) * 0.17;
    const low = level === 0 && outcrop;
    const reach = low ? Math.min(0.74, radius * (0.98 + 0.16 * Math.cos(t - a))) : radius;
    return [x + reach * Math.cos(t), low ? 0.028 : y + r * (h + slope) * stretch,
      z + reach * Math.sin(t) * (0.8 - tilt)];
  };
  // 每个石面独占顶点，岩石断层保留明暗折线。苔色只覆在向阳顶面。
  let p = edge(0, 0), q = edge(0, 1), t = edge(0, 2);
  const apex = b.vertex(...top, 0xbec8a9, 0.99);
  for (let i = 0; i < n; i++) {
    const u = edge(i + 1, 0), v = edge(i + 1, 1), w = edge(i + 1, 2);
    const light = 0.82 + 0.23 * Math.cos(a + TAU * (i + 0.5) / n) + 0.143 * Math.sin(i * 3.1 + a);
    const rim = i % 3 ? 0x929d99 : 0x798b77;
    const j = b.vertex(...p, 0x192b31, light);
    b.vertex(...u, 0x17212c, light);
    b.vertex(...q, 0x647890, light);
    b.vertex(...v, 0x727f94, light);
    b.vertex(...t, rim, light);
    b.vertex(...w, rim, light);
    b.indices.push(j, j + 1, j + 2, j + 1, j + 3, j + 2,
      j + 2, j + 3, j + 4, j + 4, j + 3, j + 5, j + 4, j + 5, apex);
    p = u; q = v; t = w;
  }
  // 顶面向外展开各个切面，纹理以散布角旋转。避免岩石受草木摆动影响。
  b.uvs[apex * 2] = 0.625;
  b.uvs[apex * 2 + 1] = 0.875;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 6; k++) {
      const t = a + (i + k % 2) * TAU / n;
      const d = k < 2 ? 0.113 : k < 4 ? 0.076 : 0.054;
      const j = (apex + i * 6 + k + 1) * 2;
      b.uvs[j] = 0.625 + d * Math.cos(t);
      b.uvs[j + 1] = 0.875 + d * Math.sin(t);
    }
  }
}

export function growFern(b: ForestBatch, x: number, y: number, z: number, scale: number, angle: number): void {
  const gold = Math.sin(angle) > 0.52;
  for (let i = 0; i < 6; i++) {
    const t = angle + i * 2.4;
    const lift = scale * (0.19 + 0.073 * i);
    frond(b, 7 + i % 2, x, y, z, t, scale * (0.8 - i * 0.07), lift, scale * 0.71,
      0x14635a, gold ? 0xc6dc72 : 0x73cf88);
  }
}

export function overhang(b: ForestBatch, at: Point, dx: number, dz: number, size: number, angle: number): void {
  const [x, y, z] = at;
  const slide = 0.31 * Math.sin(angle * 2.7);
  const rootX = x + dx * 0.36 - dz * slide, rootZ = z + dz * 0.36 + dx * slide;
  const slope = Math.atan2(dz, dx) + 0.54 * Math.cos(angle);
  frond(b, size < 0.5 ? 12 : 13, rootX, y + 0.18, rootZ, slope,
    0.35 + 0.42 * size, -Math.min(y + 0.04, 0.39 + 0.91 * size),
    0.63 + size * 1.13, 0xa9c861, 0x2e8563);
  growFern(b, rootX - dx * 0.14, y + 0.03, rootZ - dz * 0.14, 0.48 + size * 0.78, angle);
  if (size > 0.53) {
    for (let k = -1; k < 2; k++) {
      frond(b, 7, rootX, y + 0.12, rootZ, slope + k * 0.81, 0.52 + 0.39 * size,
        k * 0.14 + 0.12, 0.82, 0x316f45, 0xb2d868);
    }
  }
}

export function woodFloor(b: ForestBatch, x: number, z: number, scale: number, angle: number, flowers: boolean): void {
  const warm = Math.sin(angle) > 0;
  const lean = Math.cos(angle) * 0.54;
  frond(b, flowers ? 10 + Number(warm) : 9, x, 0.056, z, 1.57 + lean,
    scale * (0.63 - lean * 0.11), scale * (0.88 + lean * 0.16), scale * 1.52, 0x355e42,
    flowers ? 0xffffed : warm ? 0xcad986 : 0x87d89e);
  if (scale > 0.43) {
    frond(b, warm ? 8 : 9, x + lean * 0.28, 0.054, z - 0.08, 1.57 - lean * 1.26,
      scale * 0.62, scale * 0.53, scale * 1.13, 0x26523e, warm ? 0xbbd572 : 0x87d396);
  }
}

export function litter(b: ForestBatch, x: number, z: number, size: number, angle: number): void {
  frond(b, 15, x, 0.057, z, angle, 0.48 + size * 0.72, 0, 0.64 + size,
    0x9b793c, size < 0.72 ? 0xdd9a49 : 0xbfc664);
}

/** 短柄金盏菌，小簇偏生在石隙。菌盖从菌褶向外翻起，偏心收口。 */
export function toadstools(b: ForestBatch, x: number, z: number, a: number): void {
  for (let k = 0; k < 3; k++) {
    const t = a + k * 2.04, size = 0.174 - k * 0.037;
    const u = x + Math.cos(t) * 0.151, v = z + Math.sin(t) * 0.128;
    const base = b.vertex(u, 0.033, v, 0x68322c, 0.65);
    const y = size * 1.68;
    const tip = b.vertex(u + size * 0.26, y + size * 0.53, v, 0xffebb1, 1.05);
    for (let ring = 0; ring < 3; ring++) {
      const r = size * (ring === 2 ? 1 : ring ? 0.23 : 0.14);
      for (let j = 0; j < 6; j++) {
        const angle = t + j * TAU / 6;
        b.vertex(u + Math.cos(angle) * r, (ring === 0 ? 0.021 : y - size * 0.28) + Math.sin(angle) * r * 0.14,
          v + Math.sin(angle) * r * 0.85, ring === 0 ? 0x694648 : ring === 1 ? 0xffe2b0 : 0xf26d31,
          0.93 + Math.cos(angle) * 0.22);
      }
    }
    bridge(b, tip + 1, tip + 7, 6);
    bridge(b, tip + 7, tip + 13, 6);
    for (let i = 0; i < 6; i++) b.indices.push(base, tip + i + 1, tip + (i + 1) % 6 + 1,
      tip, tip + i + 13, tip + (i + 1) % 6 + 13);
  }
}

/** 光晕复用柔影的透明批次和白色图块，内部取样点在顶点着色器中标识萤火。 */
export function firefly(b: ForestBatch, x: number, y: number, z: number, size: number): void {
  const core = b.vertex(x, y, z, 0xfffeca, 1.32, 1);
  for (let j = 0; j < 2; j++) {
    const r = size * (j ? 1 : 0.16);
    for (let i = 0; i < 6; i++) {
      const a = TAU * i / 6;
      const dy = Math.sin(a) * r;
      b.vertex(x + Math.cos(a) * r, y + dy * 0.72, z + dy * 0.69, j ? 0xfaa729 : 0xffed7c, 1.1, j ? 0 : 0.72);
      if (!j) b.indices.push(core, core + 1 + i, core + 1 + (i + 1) % 6);
    }
  }
  bridge(b, core + 1, core + 7, 6);
  // 赋给同一只萤火的所有顶点完全相同的相位，光晕随内核一起浮动。
  const phase = 0.15 + hash2(x, z, 3181) * 0.045;
  for (let j = core; j < core + 13; j++) b.uvs[j * 2] = phase;
}
