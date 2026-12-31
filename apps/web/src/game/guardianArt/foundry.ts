import { Mesh, RawTexture, Texture, VertexBuffer, VertexData, type Scene, type StandardMaterial, type TransformNode } from "../../render/runtime";

export type Point = readonly [x: number, y: number, z: number];
/** 阴面、固有色、亮面。最后三色仅用于第二阶段熔开的符文。 */
export type Ink = readonly [number, number, number, number?, number?, number?];
type Section = readonly [y: number, rx: number, depth: number, ink: Ink, dx?: number, dz?: number];
export const TAU = 2 * Math.PI;

export const voidInk: Ink = [0x0b0d1a, 0x17142a, 0x342345];
export const joint: Ink = [0x18112c, 0x33204b, 0x735583];
export const basalt: Ink = [0x21172f, 0x49345c, 0x8c74a3];
export const violet: Ink = [0x321d4b, 0x725094, 0xbba1dc];
export const lilac: Ink = [0x523271, 0x966bc0, 0xe0c8ef];
export const brass: Ink = [0x4c2431, 0xab5a32, 0xf8bd64];
export const gilt: Ink = [0x8b4530, 0xe29a50, 0xffdf9c];
export const edge: Ink = [0xc47a49, 0xf7c781, 0xffefd0];
export const rune: Ink = [0x7025ae, 0xe676ff, 0xffedff, 0xa91e52, 0xff6853, 0xffdda0];
export const heart: Ink = [0x124581, 0x23cffe, 0xd8fbff, 0xb1224a, 0xff6544, 0xffdf83];
export const light: Ink = [0x21afff, 0xa3f8ff, 0xffffff, 0xff5b34, 0xffcd6d, 0xfff8b1];

const clamp = (n: number) => Math.max(0, Math.min(1, n));

/** 128² 单张平铺笔触。随铠甲局部坐标采样，镜头和人物移动不会让笔触滑动。 */
export function hammeredSurface(scene: Scene): RawTexture {
  const size = 128, data = new Uint8Array(size * size * 4);
  let seed = 0x6c5a;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
  for (let i = 0; i < data.length; i += 4) {
    const v = 230 + Math.floor(18 * random());
    data[i] = data[i + 1] = data[i + 2] = v;
    data[i + 3] = 255;
  }
  // 两层交叠的短斜笔和金属细划痕，环绕到相反边缘保证缩小采样不断线。
  for (let i = 0; i < 540; i++) {
    const x = random() * size, y = random() * size;
    const angle = (i % 4 ? -.42 : .83) + random() * .47;
    const xStep = Math.cos(angle), yStep = Math.sin(angle);
    const length = 3 + random() * 17, radius = i < 140 ? 4 : i < 290 ? 2 : 0;
    const value = (random() - .51) * (radius > 0 ? 36 : 68);
    for (let j = 0; j < length; j++) {
      const f = Math.sin(j * Math.PI / length);
      for (let k = -radius; k <= radius; k++) {
        const px = Math.round(x + j * xStep - k * yStep) & (size - 1);
        const py = Math.round(y + j * yStep + k * xStep) & (size - 1);
        const index = (py * size + px) * 4;
        const v = Math.min(255, Math.max(184, data[index] + value * f * (1 - Math.abs(k) / (radius + 1))));
        data[index] = data[index + 1] = data[index + 2] = v;
      }
    }
  }
  const texture = RawTexture.CreateRGBATexture(data, size, size, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
  texture.name = "boss.hammered";
  texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE;
  return texture;
}

/** 只在阶段改变时换一次配色。运动完全由关节驱动，不在每帧重传几何。 */
export class Part {
  constructor(readonly mesh: Mesh, private readonly cool: Float32Array, private readonly hot: Float32Array) {}
  palette(active: boolean) { return active ? this.hot : this.cool; }
  ignite(active: boolean): void {
    this.mesh.updateVerticesData(VertexBuffer.ColorKind, this.palette(active), false);
  }
}

function tint(out: number[], a: number, b: number, t: number, opacity: number) {
  const lo = (1 - t) / 255, hi = t / 255;
  out.push((a >>> 16) * lo + (b >>> 16) * hi, ((a >>> 8) & 255) * lo + ((b >>> 8) & 255) * hi,
    (a & 255) * lo + (b & 255) * hi, opacity);
}

/** 每个可动关节一次性合并成一个网格。局部正面为 -Z，X 为肩宽，Y 为高度。 */
export class Foundry {
  private readonly xyz: number[] = [];
  private readonly uv: number[] = [];
  private readonly faces: number[] = [];
  private readonly cool: number[] = [];
  private readonly hot: number[] = [];

  /** 以烘焙前的顶点序号划分机关。关节区域不会改变三角形索引。 */
  get count() { return this.xyz.length / 3; }

  private point([x, y, z]: Point, ink: Ink, tone: number, alpha = 1): number {
    const i = this.xyz.length / 3;
    this.xyz.push(x, y, z);
    this.uv.push((x + .49 * z) * .84, (y - .72 * z) * .82);
    const t = clamp(tone), k = t > .5 ? 1 : 0, f = t * 2 - k;
    const a = ink[k]!, b = ink[k + 1]!;
    tint(this.cool, a, b, f, alpha);
    tint(this.hot, ink[k + 3] ?? a, ink[k + 4] ?? b, f, alpha);
    return i;
  }

  private seam(row: number, next: number, count: number, closed = true) {
    for (let i = 0; i < count - (closed ? 0 : 1); i++) {
      const j = (i + 1) % count;
      this.faces.push(row + i, next + i, row + j, row + j, next + i, next + j);
    }
  }

  private cap(center: number, start: number, sides: number) {
    for (let i = 0; i < sides; i++) this.faces.push(center, start + i, start + (i + 1) % sides);
  }

  /** 逐层锻打的椭圆截面。可偏移重心，可指定裙边波峰。 */
  shell(x: number, z: number, rows: readonly Section[], count = 10, scallop = 0) {
    let last = 0;
    for (let j = 0; j < rows.length; j++) {
      const [y, r, depth, ink, dx = 0, dz = 0] = rows[j];
      const prev = rows[Math.max(0, j - 1)], next = rows[Math.min(rows.length - 1, j + 1)];
      const slope = (prev[1] - next[1]) / Math.max(.012, next[0] - prev[0]);
      const start = this.xyz.length / 3;
      for (let i = 0; i < count; i++) {
        const a = TAU * i / count, u = Math.sin(a), v = -Math.cos(a);
        const bevel = (.76 * slope - .47 * u - .45 * v) / Math.hypot(1, slope);
        const shine = Math.pow(Math.max(0, -.54 * u - .84 * v), 12);
        const tone = .43 + .43 * bevel + .18 * shine + .026 * Math.cos(i * 2.31 + j * 4);
        this.point([x + dx + r * u, y - scallop * r * Math.cos(4 * a), z + dz + depth * v], ink, tone);
      }
      if (j) this.seam(last, start, count);
      if (j === 0 || j === rows.length - 1) {
        this.cap(this.point([x + dx, y, z + dz], ink, j ? .89 : .11), start, count);
      }
      last = start;
    }
  }

  /** 有棱脊的浮雕。沿边界逐角压暗，保持倾斜面上的轮廓。 */
  relief(ink: Ink, center: Point, points: readonly Point[], tone = .8) {
    const c = this.point(center, ink, tone);
    for (const p of points) {
      const dx = p[0] - center[0], dy = p[1] - center[1];
      this.point(p, ink, .43 + .33 * (dy - .55 * dx) / (Math.hypot(dx, dy) || 1));
    }
    this.cap(c, c + 1, points.length);
  }

  jewel(ink: Ink, [x, y, z]: Point, rx: number, ry: number, depth: number, star = false) {
    const sign = Math.sign(depth);
    const points: Point[] = [];
    for (let i = 0; i < 8; i++) {
      const r = i % 2 ? (star ? .52 : .72) : 1;
      const a = TAU * i / 8;
      points.push([x + r * rx * Math.sin(a), y + r * ry * Math.cos(a), z]);
    }
    // 每个晶面烘入不同明度，侧光与脊线不会混成一团。
    for (let i = 0; i < 8; i++) {
      const shade = [.58, .16, .24, .38, .58, .89, .74, .96][i];
      const c = this.point([x, y, z - depth], ink, i % 3 === 1 ? .62 : 1);
      this.point(points[i], ink, shade);
      this.point(points[(i + 1) % 8], ink, shade + .19 * sign);
      this.faces.push(c, c + 1, c + 2);
    }
  }

  /** 可变厚度的镶嵌线。截面在 XY 平面上转弯，用于眉弓、符文与裂隙。 */
  trace(ink: Ink, width: number, points: readonly Point[], tone = .76) {
    let last = 0;
    const end = points.length - 1;
    const loop = end > 2 && points[0].every((v, i) => Math.abs(v - points[end][i]) < .0001);
    for (let j = 0; j < points.length; j++) {
      const a = points[j ? j - 1 : loop ? end - 1 : 0], b = points[j < end ? j + 1 : loop ? 1 : end];
      const dx = b[0] - a[0], dy = b[1] - a[1], k = width * .5 / (Math.hypot(dx, dy) || 1);
      const [x, y, z] = points[j];
      const here = this.point([x - dy * k, y + dx * k, z], ink, tone + .17);
      this.point([x + dy * k, y - dx * k, z], ink, tone - .27);
      if (j > 0) this.seam(last, here, 2, false);
      last = here;
    }
  }

  /** 角度从顶端开始。沿径向走截面，可造有层次的镶座、刻度和断环。 */
  arc(y: number, from: number, to: number, steps: number, rows: readonly (readonly [radius: number, z: number, ink: Ink, tone: number])[]) {
    let last = 0;
    for (let j = 0; j < rows.length; j++) {
      const [radius, z, ink, tone] = rows[j];
      if (radius === 0 && j === rows.length - 1) {
        const center = this.point([0, y, z], ink, tone);
        for (let i = 0; i < steps; i++) this.faces.push(last + i, last + i + 1, center);
        break;
      }
      const start = this.xyz.length / 3;
      for (let i = 0; i <= steps; i++) {
        const a = from + (to - from) * i / steps, x = Math.sin(a), h = Math.cos(a);
        this.point([radius * x, y + radius * h, z], ink, tone + .17 * h - .11 * x);
      }
      if (j) this.seam(last, start, steps + 1, false);
      last = start;
    }
  }

  /** 肩甲铜箍专用的横截面。正面、顶部和背面都有亮边和暗色压槽。 */
  pauldronBand(x: number, side: number) {
    const rows: [number, number, number, Ink, number][] = [
      [-.087, .371, .422, joint, .17], [-.081, .445, .496, brass, .28],
      [-.061, .463, .518, gilt, .65], [-.043, .47, .524, edge, .68],
      [.047, .47, .524, gilt, .54], [.068, .46, .513, edge, .81],
      [.083, .439, .493, brass, .47], [.091, .379, .425, joint, .24],
    ];
    const steps = 10;
    let last = 0;
    for (const [offset, radius, depth, ink, tone] of rows) {
      const start = this.xyz.length / 3;
      for (let i = 0; i <= steps; i++) {
        const t = Math.PI * i / steps, h = Math.sin(t);
        this.point([x + side * (offset + .091 * h), .582 + radius * h, -depth * Math.cos(t)],
          ink, tone + .19 * h - .07 * side + .09 * Math.cos(t * 3));
      }
      if (last) this.seam(last, start, steps + 1, false);
      last = start;
    }
  }

  /** 平贴地面的无碰撞软影，中心浓、边缘透明。 */
  shadow(x: number, z: number, rx: number, rz: number, density: number) {
    const ink: Ink = [0x0c0a19, 0x0c0a19, 0x0c0a19], steps = 24;
    const center = this.point([x, 0, z], ink, .5, density);
    for (const k of [.48, 1]) {
      const start = this.xyz.length / 3;
      for (let i = 0; i < steps; i++) {
        const a = i * TAU / steps;
        this.point([x + rx * Math.cos(a) * k, 0, z + rz * Math.sin(a) * k], ink, .5, k < 1 ? density * .63 : 0);
      }
      if (k < 1) this.cap(center, start, steps);
      else this.seam(start - steps, start, steps);
    }
  }

  bake(name: string, parent: TransformNode, material: StandardMaterial): Part {
    const mesh = new Mesh("boss." + name, parent.getScene());
    const data = new VertexData();
    data.positions = this.xyz;
    data.uvs = this.uv;
    data.indices = this.faces;
    data.applyToMesh(mesh);
    const cool = new Float32Array(this.cool);
    mesh.setVerticesData(VertexBuffer.ColorKind, cool, true, 4);
    mesh.isPickable = false;
    mesh.parent = parent;
    mesh.material = material;
    return new Part(mesh, cool, new Float32Array(this.hot));
  }
}
