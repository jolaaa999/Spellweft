import type { ForestBatch, Point } from "../forestGrowth";
import { hash2 } from "../noise";
import { bakeShelter } from "./regionArt/shelter";

export type P = Point;
export const TAU = Math.PI * 2;

/** 阴影、固有色、受光色和地物笔触。每块连续表面只使用一个笔触标记。 */
const materials = { stone: .035, wood: .055, metal: .075, crystal: .095, leaf: .115, ice: .135 };
type Surface = keyof typeof materials;
export type Paint = readonly [number, number, number, Surface];
type UV = readonly [number, number];
type Section = [height: number, radius: number, color: Paint, x?: number, z?: number];
type Corner = { p: P; n: P; ink: Paint; u: number; v: number; shade: number };

export const bronze: Paint = [0x271b28, 0x89563e, 0xd6a064, "metal"];
export const gold: Paint = [0x472736, 0xc08a4a, 0xf6d38c, "metal"];
export const iron: Paint = [0x111624, 0x3d4355, 0x888c9f, "metal"];
export const timber: Paint = [0x211527, 0x6d3e30, 0xb67f50, "wood"];
export const slate: Paint = [0x17142a, 0x554e61, 0xa49489, "stone"];
export const azure: Paint = [0x101c36, 0x206375, 0x70c4ca, "crystal"];
export const glint: Paint = [0x1b5c73, 0x73ced2, 0xd2f0de, "crystal"];

const clamp = (n: number) => Math.max(0, Math.min(1, n));
export function unit(x: number, y: number, z: number): P {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

function lerp(a: P, b: P, t: number): P {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function distinct(a: P, b: P): boolean {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > 1e-7;
}

function normal(a: P, b: P, c: P): P {
  const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2];
  const u = c[0] - a[0], v = c[1] - a[1], w = c[2] - a[2];
  return unit(y * w - z * v, z * u - x * w, x * v - y * u);
}

function mix(a: number, b: number, t: number): number {
  const u = 1 - t;
  return (Math.round((a >> 16) * u + (b >> 16) * t) << 16)
    | (Math.round(((a >> 8) & 255) * u + ((b >> 8) & 255) * t) << 8)
    | Math.round((a & 255) * u + (b & 255) * t);
}

/** 只在本地模板生成时构造曲面和顶点遮蔽。写入现有区块批次，无独立节点。 */
export class Form {
  private readonly points: Corner[] = [];
  private readonly faces: number[] = [];
  private baked = false;

  constructor(readonly edition: number) {}

  noise(i: number): number {
    return hash2(i, this.edition, 61417);
  }

  private v(p: P, n: P, ink: Paint, shade = 1, uv?: UV): number {
    const u = uv ? uv[0] : .065;
    const v = uv ? uv[1] : materials[ink[3]];
    return this.points.push({ p, n, ink, shade, u, v }) - 1;
  }

  private stitch(a: number[], b: number[]): void {
    for (let k = 0; k < a.length; k++) {
      const j = (k + 1) % a.length;
      this.faces.push(a[k], b[k], a[j], a[j], b[k], b[j]);
    }
  }

  private lid(center: number, rim: number[]): void {
    for (let k = 0; k < rim.length; k++) this.faces.push(center, rim[k], rim[(k + 1) % rim.length]);
  }

  /** 纵向轮廓。截面可以改色，材质由首圈指定。叶冠则俯投在原有林冠贴图上。 */
  spin(center: P, rows: Section[], count = 8, skew = 0, flatten = 1, angle = 0, canopy?: 1 | 2 | 3): void {
    const w = Math.max(...rows.map(row => row[1]));
    const uv = (x: number, z: number): UV => canopy
      ? [(.5 + canopy + .36 * x / w) * .25, (.5 - .36 * z / w) * .25]
      : [.065, materials[rows[0][2][3]]];
    let last: number[] = [];
    for (let j = 0; j < rows.length; j++) {
      const [y, radius, ink, x = 0, z = 0] = rows[j];
      const tip = j === rows.length - 1;
      const before = rows[Math.max(0, j - 1)], after = rows[Math.min(j + 1, rows.length - 1)];
      const slope = (before[1] - after[1]) / Math.max(.04, after[0] - before[0]);
      const rim: number[] = [];
      for (let i = 0; i < count; i++) {
        const a = angle + i * TAU / count;
        const dx = Math.cos(a), dz = Math.sin(a);
        const r = radius * (1 + skew * (.6 * Math.sin(a * 3 + 1) + .32 * Math.cos(a * 5)));
        const lift = skew * radius * .37 * Math.sin(2 * a + .32);
        const tone = .96 + .047 * Math.sin(11 * a + angle + j * .51);
        rim.push(this.v([center[0] + x + r * dx, center[1] + y + lift, center[2] + z + r * dz * flatten],
          unit(dx, slope + (tip ? .55 : 0), dz / flatten), ink, tone, uv(r * dx, r * dz)));
      }
      if (last.length) this.stitch(last, rim);
      if (tip || (!j && center[1] + y >= 0)) {
        this.lid(this.v([center[0] + x, center[1] + y, center[2] + z], [0, tip ? 1 : -1, 0], ink, 1, uv(0, 0)), rim);
      }
      last = rim;
    }
  }

  /** 正交截面绳索和支撑，起点端略压暗。 */
  strut(a: P, b: P, from: number, to: number, ink: Paint, sides = 5): void {
    const dir = unit(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const u: P = Math.abs(dir[2]) > .999 ? [1, 0, 0] : unit(dir[1], -dir[0], 0);
    const v = unit(dir[1] * u[2] - dir[2] * u[1], dir[2] * u[0] - dir[0] * u[2], dir[0] * u[1] - dir[1] * u[0]);
    const start: number[] = [], end: number[] = [];
    for (let i = 0; i < sides; i++) {
      const t = (i + .5) * TAU / sides, c = Math.cos(t), s = Math.sin(t);
      const n: P = [u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s];
      start.push(this.v([a[0] + n[0] * from, a[1] + n[1] * from, a[2] + n[2] * from], n, ink, .88));
      end.push(this.v([b[0] + n[0] * to, b[1] + n[1] * to, b[2] + n[2] * to], n, ink));
    }
    this.stitch(start, end);
    // 大多数杆件端点穿进邻接模型，封口直接用边缘扇面。
    for (let i = 2; i < sides; i++) {
      this.faces.push(start[0], start[i], start[i - 1], end[0], end[i - 1], end[i]);
    }
  }

  /** 弯曲的折枝、角和浪脊。切线沿截面中心变化，主要走向在局部 XY 面上。 */
  sweep(path: P[], radii: number[], ink: Paint, sides = 6, depth = 1): void {
    let last: number[] = [];
    for (let k = 0; k < path.length; k++) {
      const p = path[k], a = path[Math.max(0, k - 1)], b = path[Math.min(k + 1, path.length - 1)];
      const d = unit(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const u: P = Math.abs(d[2]) > .999 ? [1, 0, 0] : unit(d[1], -d[0], 0);
      const v = unit(-d[2] * u[1], d[2] * u[0], d[0] * u[1] - d[1] * u[0]);
      const ring: number[] = [];
      for (let i = 0; i < sides; i++) {
        const t = (i + .5) * TAU / sides, c = Math.cos(t), s = Math.sin(t);
        const pos = (j: number) => p[j] + radii[k] * (u[j] * c + v[j] * s * depth);
        const n = unit(u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s);
        ring.push(this.v([pos(0), pos(1), pos(2)], n, ink, .8 + .22 * k / (path.length - 1)));
      }
      if (last.length) this.stitch(last, ring);
      if (!k || k === path.length - 1) this.lid(this.v(p, k ? d : [-d[0], -d[1], -d[2]], ink), ring);
      last = ring;
    }
  }

  /** 等参网格。相邻花瓣、菌盖经纬线共享顶点，单片网格的笔触由一个材料决定。 */
  grid(cols: number, rows: number, material: Surface,
    sample: (i: number, j: number) => { p: P; n: P; ink: Paint; shade: number }): void {
    const width = cols + 1;
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const { p, n, ink, shade } = sample(i, j);
      const k = this.v(p, n, ink, shade, [.065, materials[material]]);
      if (i && j) {
        // 放射曲面的端点可能收束在同一处，只写入有面积的那一片。
        if (distinct(this.points[k - 1].p, p)) this.faces.push(k - 1 - width, k - 1, k);
        if (distinct(this.points[k - 1 - width].p, this.points[k - width].p)) {
          this.faces.push(k - 1 - width, k, k - width);
        }
      }
    }
  }

  panel(ink: Paint, points: P[], tones?: number[], n?: P): void {
    const light = n ?? normal(points[0], points[1], points[2]);
    const start = this.points.length;
    for (let i = 0; i < points.length; i++) {
      this.v(points[i], light, ink, tones?.[i]);
      if (i > 1) this.faces.push(start, start + i - 1, start + i);
    }
  }

  /** 用带宽的折线画缝、裂隙和镶边。宽度是相对于中心线的半宽。 */
  stroke(path: P[], offset: P, ink: Paint, n: P = [0, .74, -.67]): void {
    let prev = -1;
    for (const p of path) {
      const i = this.v([p[0] - offset[0], p[1] - offset[1], p[2] - offset[2]], n, ink, .8);
      this.v([p[0] + offset[0], p[1] + offset[1], p[2] + offset[2]], n, ink);
      if (prev >= 0) this.faces.push(prev, i, prev + 1, prev + 1, i, i + 1);
      prev = i;
    }
  }

  /** 一根一尖的折叶或花瓣。五个共享顶点，避免在两端重复写入退化网格。 */
  blade(start: P, angle: number, length: number, up: number, width: number,
    base: Paint, light: Paint, fold = .56): void {
    const x = Math.cos(angle), z = Math.sin(angle);
    const [u, h, v] = start;
    const root = this.v(start, unit(.4 * x, .31, .4 * z), base, .77, [.065, materials[light[3]]]);
    const middle = this.v([u + x * length * .53, h + up * fold + width, v + z * length * .53],
      unit(.4 * x, .98, .4 * z), light, 1);
    const tip = this.v([u + x * length, h + up, v + z * length], unit(.4 * x, .98, .4 * z), light, 1);
    const edge = (s: number) => this.v([u + x * length * .496 - s * z * width, h + up * fold - width * .18,
      v + z * length * .496 + s * x * width], unit(.4 * x - s * z * .56, .98, .4 * z + s * x * .56),
      light, s < 0 ? .84 : 1);
    const left = edge(-1), right = edge(1);
    this.faces.push(root, left, middle, root, middle, right, left, tip, middle, middle, tip, right);
  }

  /** 细叶仅添在闭合冠体之外，沿用树木原图集的同一套摆动和视线避让。 */
  spray(at: P, yaw: number, reach: number, rise: number, width: number, root: Paint, tip: Paint,
    tile: 5 | 6 | 7 | 8 | 12, brightness = 1): void {
    const x = Math.cos(yaw), z = Math.sin(yaw);
    const u = tile % 4 * .25, v = Math.floor(tile / 4) * .25;
    const n = unit(x * .57, .8, z * .57);
    const base = this.points.length;
    for (const t of [0, 1]) for (const sign of [-1, 1]) {
      const d = t ? 1 : -.12;
      const side = sign * width * .5;
      this.v([at[0] + x * reach * d - z * side, at[1] + rise * d, at[2] + z * reach * d + x * side],
        n, t ? tip : root, brightness, [u + (sign === 1 ? .247 : .003), v + (t ? .003 : .247)]);
    }
    this.faces.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  }

  block(p: P, rx: number, h: number, rz: number, ink: Paint, pinch = 1, lean = 0): void {
    const corner = (s: number, t: number, up: number): P => {
      const k = up ? pinch : 1;
      return [p[0] + rx * k * s, p[1] + up * h + lean * s, p[2] + rz * k * t];
    };
    const a = corner(-1, -1, 0), b = corner(1, -1, 0), c = corner(1, 1, 0), d = corner(-1, 1, 0);
    const e = corner(-1, -1, 1), f = corner(1, -1, 1), g = corner(1, 1, 1), k = corner(-1, 1, 1);
    this.panel(ink, [a, e, f, b], [.72, 1.04, .9, .65]);
    this.panel(ink, [b, f, g, c], [.64, .92, .97, .75]);
    this.panel(ink, [c, g, k, d], [.77, .9, 1, .8]);
    this.panel(ink, [d, k, e, a], [.72, .93, 1, .8]);
    this.panel(ink, [e, k, g, f], [1.04, .95, .91, .82]);
    this.panel(ink, [a, b, c, d]);
  }

  /** 弧面外侧的铜缘，内侧留暗带。带截面的真实体积适用于远景和近镜。 */
  arc(p: P, r: number, w: number, depth: number, tilt: number, start: number, span: number, steps: number,
    ink: Paint): void {
    const c = Math.cos(tilt), s = Math.sin(tilt);
    let last: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const a = start + span * i / steps, dx = Math.cos(a), dy = Math.sin(a);
      const ring: number[] = [];
      for (const [u, v] of [[1, -1], [1, 1], [-1, 1], [-1, -1]]) {
        const reach = r + w * u;
        ring.push(this.v([p[0] + reach * dx, p[1] + reach * dy * c - v * s * depth,
          p[2] + reach * dy * s + v * c * depth], unit(u * dx, u * c * dy - s * v, u * s * dy + c * v), ink,
          (u === 1 ? 1.04 : .73) * (.97 + .08 * Math.sin(a * 7.43))));
      }
      if (last.length) this.stitch(last, ring);
      if ((i === 0 || i === steps) && Math.abs(span) < TAU - .0001) {
        this.faces.push(ring[0], ring[1], ring[2], ring[2], ring[3], ring[0]);
      }
      last = ring;
    }
  }

  /** 一面一组顶点，长晶柱的深色根部和相邻折光面间留硬棱。 */
  shard(p: P, tip: P, width: number, ink: Paint, sides = 5): void {
    const axis = unit(tip[0] - p[0], tip[1] - p[1], tip[2] - p[2]);
    const u = Math.abs(axis[2]) > .999 ? [1, 0, 0] : unit(axis[1], -axis[0], 0);
    const v = unit(-axis[2] * u[1], axis[2] * u[0], axis[0] * u[1] - axis[1] * u[0]);
    const point = (i: number, t: number, r: number): P => {
      const a = TAU * (i % sides) / sides + .22, x = Math.cos(a) * r, z = Math.sin(a) * r;
      const q = lerp(p, tip, t);
      return [q[0] + x * u[0] + z * v[0], q[1] + x * u[1] + z * v[1], q[2] + x * u[2] + z * v[2]];
    };
    const shoulder = (i: number) => point(i, .69 + .055 * Math.sin(6 * (i % sides)), width);
    for (let i = 0; i < sides; i++) {
      const a = point(i, .17, width * .72), b = point(i + 1, .17, width * .72);
      const d = shoulder(i), c = shoulder(i + 1);
      const light = i % 2 ? .87 : 1.03;
      this.panel(ink, [a, b, c, d], [.52, .46, light, light + .11]);
      this.panel(ink, [d, c, tip], [.95, .83, 1.14]);
      this.panel(ink, [p, b, a], [.37, .55, .51]);
    }
  }

  emit(batch: ForestBatch, at: P, yaw: number, scale: number): void {
    if (!this.baked) {
      bakeShelter(this.points, this.faces);
      this.baked = true;
    }
    const seedX = Math.floor(at[0] * 4), seedZ = Math.floor(at[2] * 4);
    const mirror = hash2(seedX, seedZ, 61419) < .5 ? 1 : -1;
    const height = scale * (.93 + .13 * hash2(seedX, seedZ, 61421));
    const tint = .94 + .09 * hash2(seedX, seedZ, 61423);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const lx = (-.56 * c - .37 * s) * mirror, lz = -.56 * s + .37 * c;
    let first = 0;
    for (let i = 0; i < this.points.length; i++) {
      const { p, n, ink, shade, u, v } = this.points[i];
      const x = p[0] * mirror, y = p[1], z = p[2];
      const light = clamp(.42 + .52 * (lx * n[0] + .75 * n[1] + lz * n[2]));
      const tone = light < .5 ? mix(ink[0], ink[1], light * 2) : mix(ink[1], ink[2], (light - .5) * 2);
      const index = batch.vertex(at[0] + (x * c + z * s) * scale, at[1] + y * height,
        at[2] + (z * c - x * s) * scale, tone, shade * tint);
      if (i === 0) first = index;
      batch.uvs[index * 2] = u;
      batch.uvs[index * 2 + 1] = v;
    }
    // 地形双面着色，镜像实例无需反转绕序。
    for (const index of this.faces) batch.indices.push(first + index);
  }
}
