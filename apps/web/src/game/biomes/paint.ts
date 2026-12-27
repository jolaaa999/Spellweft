import type { Region, Surface } from "../biomeSurface";
import { hash2 } from "../noise";

type Point = [number, number];
export type Layer = "ground" | "crest" | "wall";
type Brush = (color: string, alpha: number, points: Point[]) => void;
const turn = Math.PI * 2;

/** 左右平铺，除立面外上下也平铺。画笔用同一批多边形补齐跨边的部分，不裁掉缝外的半块石头。 */
class Tile {
  readonly width = 512;
  readonly height: number;
  readonly wall: boolean;
  readonly ground: boolean;
  private readonly salt: number;
  constructor(style: Surface, layer: Layer, private readonly brush: Brush) {
    this.wall = layer === "wall";
    this.ground = layer === "ground";
    this.height = this.wall ? 128 : 512;
    this.salt = style.salt + (this.wall ? 2021 : this.ground ? 2027 : 2029);
  }

  roll(i: number, k: number): number {
    return hash2(i, k, this.salt);
  }

  fill(color: string, alpha: number, points: Point[]): void {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const [x, y] of points) {
      l = Math.min(l, x);
      t = Math.min(t, y);
      r = Math.max(r, x);
      b = Math.max(b, y);
    }
    const w = this.width, h = this.height;
    for (let i = Math.ceil(-r / w); i <= Math.floor((w - l) / w); i++) {
      const end = this.wall ? 0 : Math.floor((h - t) / h);
      for (let j = this.wall ? 0 : Math.ceil(-b / h); j <= end; j++) {
        this.brush(color, alpha, !i && !j ? points : points.map(([x, y]) => [x + i * w, y + j * h]));
      }
    }
  }

  /** 头重尾轻的枯笔。切线法向同时控制双侧，转折处不断线。 */
  stroke(color: string, alpha: number, radius: number, points: Point[], taper = 0.8, tip = false): void {
    const a: Point[] = [], b: Point[] = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[Math.max(0, i - 1)], q = points[Math.min(points.length - 1, i + 1)];
      const u = q[0] - p[0], v = q[1] - p[1];
      const f = i / (points.length - 1);
      const width = radius * (tip ? 0.13 + Math.sin(f * Math.PI) : 1 - taper * f) / Math.max(0.01, Math.hypot(u, v));
      const [x, y] = points[i];
      a.push([x + v * width, y - u * width]);
      b.push([x - v * width, y + u * width]);
    }
    this.fill(color, alpha, a.concat(b.reverse()));
  }

  fleck(x: number, y: number, w: number, h: number, color: string, alpha: number): void {
    this.fill(color, alpha, [[x - w, y], [x - 0.4 * w, y + h], [x + 0.5 * w, y + 0.72 * h],
      [x + w, y - 0.26 * h], [x + w * 0.26, y - h], [x - 0.64 * w, y - 0.77 * h]]);
  }
}

/** 旧观星台的拱形浅龛。上下错开的两笔把坐落在砖里的凹槽与受光的外唇分开。 */
function alcove(g: Tile, cx: number, y: number, width: number, h: number): void {
  const w = Math.min(width * .33, 23);
  const arch: Point[] = [[cx - w, y + .136 * h], [cx - w * .96, y + .526 * h],
    [cx - w * .62, y + .688 * h], [cx, y + .861 * h], [cx + w * .62, y + .688 * h],
    [cx + w * .96, y + .526 * h], [cx + w, y + .136 * h]];
  g.fill("#344451", .76, arch);
  g.stroke("#d4bd8f", .51, 2.46, arch.map(([x, z]): Point => [x + 1, z + 2]), .17);
  g.stroke("#40354a", .86, 1.97, arch, .12);
  g.stroke("#8f7355", .89, 1.48, [arch[0], arch[6]], .06);
  g.fill("#548475", .76, [[cx - .66 * w, y + .22 * h], [cx, y + .68 * h],
    [cx + .51 * w, y + .21 * h], [cx - .037 * w, y + .365 * h]]);
  g.fleck(cx, y + .51 * h, 2.64, 4.19, "#ebc88e", .79);
}

/** 砌石错缝，旧金从砖角断开。地面仅保留一部分星盘的弧度和象限刻痕。 */
function limestone(g: Tile): void {
  const cols = g.wall ? 7 : g.ground ? 9 : 6, rows = g.wall ? 3 : g.ground ? 13 : 8;
  const w = g.width / cols, h = (g.wall ? 112 : g.height) / rows;
  for (let j = 0; j < rows; j++) {
    const shift = (0.52 * (j % 2) + 0.21 * g.roll(j, 1)) * w;
    const at = (i: number) => shift + w * (i + 0.31 * g.roll(i % cols, j + 11));
    for (let i = 0; i < cols; i++) {
      const seed = i + j * cols, x = at(i), y = j * h + (g.wall ? 4 : 0);
      const width = at(i + 1) - x;
      const chip = 1 + 5.1 * g.roll(seed, 32);
      const shape: Point[] = [[x + 1, y + chip], [x + chip, y + 0.9], [x + width - 2, y + 1],
        [x + width, y + h - 4], [x + width - 6, y + h - 0.5], [x + 3, y + h - 0.5], [x, y + h - 4]];
      const face: Point[] = shape.map(([a, b]) => [a * 0.89 + (x + width / 2) * 0.11, b * 0.81 + (y + h / 2) * 0.19]);
      g.fill(["#898890", "#89868b", "#989494", "#9b9488", "#938d8b"][Math.floor(5 * g.roll(seed, 33))], g.ground ? 0.57 : 0.84, shape);
      for (let k = 0; k < shape.length; k++) {
        const n = (k + 1) % shape.length;
        g.fill(k === 3 || k === 4 || k === 5 ? "#e7d9bd" : "#383344",
          g.ground ? 0.16 : 0.34, [face[k], shape[k], shape[n], face[n]]);
      }
      if (g.roll(seed, 35) < 0.42) {
        const u = x + width * (0.2 + 0.47 * g.roll(seed, 36));
        g.stroke("#473f53", 0.57, 1.28, [[u, y + 0.5], [u + 7, y + h * 0.23], [u + 4, y + h * 0.33], [u + 15, y + h * 0.64]]);
      }
      if (g.wall && j === 1 && (i === 0 || i === 4)) alcove(g, x + .5 * width, y, width, h);
      if (g.wall && j === 2 && i !== 1) {
        if (i % 2 === 0) {
          const u = x + .22 * width, foot = y - h * (.22 + .58 * g.roll(seed, 38));
          g.stroke("#376059", .52, 4.19, [[u, y + 9], [u + 2, y - 1], [u - 3, foot]]);
          g.stroke("#779e80", .52, 1.58, [[u - 2, y + 11], [u - 2, y], [u - 1, foot]]);
        }
        g.stroke("#705138", 0.85, 4, [[x + 2, y + 10], [x + width - 4, y + 10]], 0.15);
        g.stroke("#e9c16d", 0.87, 1.65, [[x + 5, y + 12], [x + width - chip, y + 12]], 0.12);
        const cx = x + width / 2;
        g.fill("#f1d690", 0.76, [[cx - 5, y + 10], [cx, y + 17], [cx + 5, y + 10], [cx, y + 4]]);
      }
    }
  }
  if (g.wall) return;
  for (let i = 0; i < 3; i++) {
    const x = g.roll(i, 51) * 512, y = g.roll(i, 52) * 512;
    const a = g.roll(i, 53) * turn;
    const radius = 51 + g.roll(i, 56) * 65;
    const at = (k: number, d: number): Point => [x + Math.cos(a + k * 0.098) * d, y + Math.sin(a + k * 0.098) * d];
    for (const r of [radius, radius + 9]) {
      const arc = Array.from({ length: 23 }, (_, k) => at(k, r));
      g.stroke("#564558", 0.58, 2.55, arc, 0.14);
      g.stroke("#e6c179", g.ground ? 0.47 : 0.76, 1.32, arc, 0.36);
    }
    for (let k = 1; k < 22; k += 2) g.stroke("#ddbc78", 0.62, 1.54,
      [at(k, radius - 4), at(k, radius - (k % 5 ? 10 : 21))]);
    // 缺损的星表只留下小半组星记，保持法阵中央的图案更醒目。
    for (const k of [3, 9, 17]) {
      const [u, v] = at(k, radius - 19 - g.roll(i, k + 91) * 23);
      const r = 3 + 6 * g.roll(i, k + 107);
      const star: Point[] = Array.from({ length: 8 }, (_, j) => {
        const angle = j * turn / 8 + i * 0.43, size = j % 2 ? 0.27 * r : r;
        return [u + size * Math.cos(angle), v + size * Math.sin(angle)];
      });
      g.fill("#edd99e", g.ground ? 0.46 : 0.58, star);
    }
  }
}

/** 顺倾角开采的板岩。矿物夹层与凿痕沿互相交叉的方向走。 */
function slate(g: Tile): void {
  for (let i = 0; i < (g.wall ? 105 : 320); i++) {
    const x = g.roll(i, 1) * 512, y = g.roll(i, 2) * g.height;
    const u = 18 + g.roll(i, 3) * 65, v = u * (g.wall ? 0.52 : 0.27);
    const h = 4 + g.roll(i, 4) * 17;
    const slab: Point[] = [[x - 8, y - h], [x + u * 0.59, y + v * 0.4 - h], [x + u, y + v - 2],
      [x + u * 0.74, y + v * 0.83], [x + 2, y + 2]];
    g.fill(g.roll(i, 5) > 0.59 ? "#434854" : "#a3acb8", g.ground ? 0.17 : 0.32, slab);
    g.stroke("#ced3d1", 0.36, 1.7, slab.slice(2));
    g.stroke("#242c3a", 0.54, 2.6, slab.slice(0, 3));
  }
  for (let i = 0; i < (g.wall ? 8 : 14); i++) {
    const x = g.roll(i, 11) * 512, y = g.roll(i, 12) * g.height;
    const scale = 0.5 + g.roll(i, 13) * 0.93;
    const joint: Point[] = [[x - 21 * scale, y - 8], [x, y], [x + 11, y - 3 * scale],
      [x + 21 + 19 * scale, y + 13], [x + 38 + 21 * scale, y + 6 + 8 * scale]];
    g.stroke("#4a3235", 0.78, 3.9 * scale, joint, 0, true);
    g.stroke("#c97445", 0.9, 2.9 * scale, joint, 0, true);
    g.stroke("#ffc77c", 0.79, 1.2 * scale, joint.slice(1), 0, true);
    for (let k = 0; k < Math.floor(g.roll(i, 15) * 7); k++) {
      const u = x + 4 * k, v = y + 9 + k * 1.7;
      g.stroke("#352e35", 0.62, 1.52, [[u, v], [u - 6, v + 12]]);
    }
  }
}

/** 淤泥与苔毯以偏心鳞片堆叠。菌丝从同一束线中分出较细的支线。 */
function mycelium(g: Tile): void {
  // 地面保留少量湿亮水波，侧壁用纵向冲刷的深浅沉积替代。
  for (let i = 0; i < (g.wall ? 65 : 49); i++) {
    const x = g.roll(i, 111) * 512;
    if (g.wall) {
      const y = 54 + g.roll(i, 112) * 61, end = g.roll(i, 113) * 22;
      const line: Point[] = [[x + 4, y], [x - 3, y * 0.68], [x + 4, y * 0.45], [x + 2, end]];
      g.stroke("#0e373d", 0.47, 9, line, 0, true);
      g.stroke("#849d7b", 0.35, 4, line);
      continue;
    }
    const y = g.roll(i, 114) * 512, r = 12 + g.roll(i, 115) * 43;
    for (let k = 0; k < 2; k++) {
      const arc: Point[] = Array.from({ length: 11 }, (_, j) => {
        const angle = j * 0.23 + i * 4.13;
        return [x + Math.cos(angle) * (r + k * 8), y + Math.sin(angle) * (r + k * 6) * 0.49];
      });
      g.stroke(k ? "#86ccbc" : "#2b4d57", k ? 0.39 : 0.31, k ? 1.2 : 3.9, arc, 0, true);
    }
  }
  for (let i = 0; i < (g.wall ? 39 : 82); i++) {
    const x = g.roll(i, 1) * 512;
    const y = g.wall ? 78 + g.roll(i, 2) * 44 : g.roll(i, 2) * 512;
    const r = 7 + g.roll(i, 3) * (g.wall ? 14 : 31);
    // 淤泥边缘碎成鳞状小叶，不留重复的六边形底托。
    for (let k = 0; k < 4; k++) {
      const d = 0.56 + 0.29 * g.roll(i, k + 121);
      g.fleck(x + (k - 1.5) * r * 0.5, y + (g.roll(i, k + 132) - 0.72) * r, r * d, r * d * 0.74, "#193c46", 0.31);
    }
    for (let j = 0; j < 11; j++) {
      const u = x + r * (g.roll(i, j + 6) - 0.5) * 2.1;
      const v = y + r * (g.roll(i, j + 28) - 0.5) * 1.15;
      const size = (j < 4 ? 0.49 : 0.26) * r;
      g.fleck(u, v, size, size * 0.72, j < 4 ? "#45806c" : "#97b579", g.ground ? 0.23 : 0.42);
      g.fleck(u, v + size * 0.32, size * 0.84, size * 0.21, "#dce8a4", 0.29);
    }
  }
  for (let i = 0; i < (g.wall ? 12 : 23); i++) {
    const x = g.roll(i, 71) * 512, y = g.wall ? 98 : g.roll(i, 72) * 512;
    const a = g.wall ? -Math.PI / 2 : g.roll(i, 73) * turn;
    const l = 37 + g.roll(i, 74) * 84;
    const at = (u: number, v: number): Point => [x + Math.cos(a) * u - Math.sin(a) * v, y + Math.sin(a) * u + Math.cos(a) * v];
    const stem = Array.from({ length: 12 }, (_, k) => at(l * k / 11, Math.sin(k * 0.69 + i) * 6));
    g.stroke("#1c4550", 0.66, 4, stem);
    g.stroke("#94d8ba", 0.59, 2.2, stem);
    for (let j = 1; j < 10; j += 2) {
      const dir = j % 4 === 1 ? 1 : -1, u = l * j / 11;
      const branch = [stem[j], at(u + 5, dir * 9), at(u + 13, dir * 13), at(u + 18, dir * 21)];
      g.stroke("#a5e4c9", 0.57, 1.55, branch);
      if (j % 3) g.fleck(...branch[3], 2.4, 1.9, "#defbb2", 0.78);
    }
  }
}

/** 冰脊由截断的晶面相接，黑曜岩由高而薄的碎片互相穿插，裂纹分别用冷白和深玫红。 */
function glass(g: Tile, ice: boolean): void {
  const n = g.wall ? 45 : g.ground ? 75 : 118;
  for (let i = 0; i < n; i++) {
    const x = g.roll(i, 1) * 512, y = g.roll(i, 2) * g.height;
    const lean = (g.roll(i, 3) - 0.5) * (g.wall ? 0.54 : 1.74);
    const h = (g.wall ? 47 : 36) + g.roll(i, 4) * 85;
    const w = (ice ? 15 : 7) + g.roll(i, 5) * (ice ? 46 : 28);
    const at = (u: number, v: number): Point => [x + w * u + v * h * lean, y + v * h];
    const tip = at(0.26, 1), notch = at(0.44, 0.58);
    const pale = ice ? "#cbe4f6" : "#b197cc", dark = ice ? "#426f98" : "#352f53";
    const strength = g.ground ? 0.16 : ice ? 0.24 : 0.34;
    g.fill(dark, strength * 1.52, [at(0, 0), at(0.8, 0.08), at(1, 0.43), tip, at(0, 0.79)]);
    g.fill(pale, strength, [at(0, 0), notch, tip, at(0, 0.79)]);
    g.fill(ice ? "#e6fbff" : "#6b81af", strength, [notch, at(1, 0.43), tip]);
    g.stroke(pale, strength + 0.17, ice ? 2.2 : 1.51, [tip, notch, at(0, 0)]);
    if (i % 4 === 0) g.stroke(dark, 0.37, 2.1, [tip, at(1, 0.43), at(0.8, 0.08)]);
  }
  for (let i = 0; i < (g.wall ? 6 : 13); i++) {
    const x = g.roll(i, 8) * 512, y = g.wall ? 93 : g.roll(i, 9) * 512;
    const dir = g.roll(i, 10) < 0.5 ? -1 : 1;
    const bend = 7 + 34 * g.roll(i, 11);
    const line: Point[] = [[x, y], [x + bend * dir, y - 22], [x + (bend - 8) * dir, y - 28],
      [x + 58 * dir, y - 49 - 28 * g.roll(i, 12)], [x + 96 * dir, y - 81]];
    const glint = ice ? "#d9faff" : "#ff7b9e";
    g.stroke(ice ? "#4e769f" : "#5d154d", 0.73, 2.7, line, 0, true);
    g.stroke(glint, g.ground ? 0.61 : 0.92, 1.24, line, 0, true);
    g.stroke(glint, 0.56, 1.11, [line[2], [x + 15 * dir, y - 56], [x - 9 * dir, y - 64]]);
  }
  if (ice) for (let i = 0; i < (g.wall ? 24 : 56); i++) {
    const x = g.roll(i, 16) * 512, y = g.wall ? 94 + g.roll(i, 17) * 25 : g.roll(i, 17) * 512;
    const d = 13 + g.roll(i, 18) * 26;
    for (let j = 0; j < 6; j++) {
      const u = x + (g.roll(i, j + 19) - 0.5) * d * 2, v = y + (g.roll(i, j + 26) - 0.5) * d;
      g.fleck(u, v, d * (0.55 - 0.08 * j), d * (0.24 - j * 0.034), "#e0f3ff", 0.16 + j * 0.052);
    }
  }
}

/** 风蚀弧层。越接近岩顶，耐风化砂层的浅色厚边越清楚。 */
function dunes(g: Tile): void {
  const rows = g.wall ? 10 : g.ground ? 16 : 24;
  for (let i = 0; i < rows; i++) {
    const y = i * g.height / rows + g.roll(i, 1) * 6;
    const wave = 6 + g.roll(i, 3) * (g.wall ? 5 : 14);
    const p = g.roll(i, 4) * turn;
    const edge: Point[] = Array.from({ length: 33 }, (_, k) =>
      [k * 16, y + wave * Math.sin(turn * k / 32 + p) + 2.9 * Math.sin(turn * k / 8 + i)]);
    g.stroke("#804333", g.ground ? 0.18 : 0.43, 3 + g.roll(i, 5) * 6, edge, 0);
    g.stroke("#fac68c", g.ground ? 0.21 : 0.51, 1.3 + g.roll(i, 6), edge, 0);
  }
  for (let i = 0; i < (g.wall ? 88 : 147); i++) {
    const x = g.roll(i, 8) * 512, y = g.roll(i, 9) * g.height;
    const w = 8 + g.roll(i, 10) * 68;
    const arc: Point[] = [[x, y], [x + w * 0.35, y + 4], [x + w, y + 7]];
    g.stroke("#7d4939", 0.39, 4.4, arc);
    g.stroke("#ffcd89", 0.39, 2.2, arc);
  }
}

const base: Record<Region, string> = {
  mine: "#72787e", ruins: "#645e68", fungal: "#617b79", ice: "#74879c", abyss: "#7b748b", frontier: "#a48b73",
};

/** 在区块首次使用该地貌时绘制。地面低反差，岩顶、立面强调明暗切分。 */
export function paintTile(style: Surface, layer: Layer, brush: Brush): void {
  const g = new Tile(style, layer, brush);
  const rect: Point[] = [[0, 0], [512, 0], [512, g.height], [0, g.height]];
  brush(base[style.id], 1, rect);
  switch (style.id) {
    case "ruins": limestone(g); break;
    case "mine": slate(g); break;
    case "fungal": mycelium(g); break;
    case "ice": glass(g, true); break;
    case "abyss": glass(g, false); break;
    case "frontier": dunes(g); break;
  }
  // 一层轻薄的干刷颗粒，露出大块静色。用同一组盐保证换肤、往返或读档后石纹不跳。
  for (let i = 0; i < (g.wall ? 246 : 852); i++) {
    const x = g.roll(i, 81) * 512, y = g.roll(i, 82) * g.height;
    const w = 1 + g.roll(i, 83) ** 3 * 8;
    const light = g.roll(i, 84) > 0.55;
    g.fleck(x, y, w, 0.64 + w * 0.21, light ? "#f5e6bf" : "#23233b", 0.12 + 0.32 * g.roll(i, 85));
  }
}
