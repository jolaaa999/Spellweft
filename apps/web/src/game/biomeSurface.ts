import { Color3 } from "../render/runtime";
import { fbm2, valueNoise } from "./noise";

export type RGB = readonly [number, number, number];
export type Region = "mine" | "ruins" | "fungal" | "ice" | "abyss" | "frontier";
export interface Surface {
  readonly id: Region;
  readonly salt: number;
  readonly dark: RGB;
  readonly light: RGB;
  readonly crest: RGB;
  readonly side: RGB;
  readonly vein: RGB;
  readonly trail: RGB;
  /** 岩层走向、横向压缩、细脉半宽。 */
  readonly angle: number;
  readonly stretch: number;
  readonly width: number;
}

/** 以实地坐标采样的色层。石面、岩顶和断面分别作画，顶点色给出跨越贴图范围的明暗与走向。 */
const surfaces: ReadonlyMap<string, Surface> = new Map<string, Surface>([
  ["mine", { id: "mine", salt: 1471, angle: 0.52, stretch: 1.84, width: 0.046,
    dark: [0.31, 0.39, 0.50], light: [0.68, 0.74, 0.78], crest: [0.84, 0.91, 1.01],
    side: [0.91, 0.96, 1.05], vein: [1.98, 1.14, 0.53], trail: [0.94, 0.77, 0.61] }],
  ["ruins", { id: "ruins", salt: 1481, angle: -0.24, stretch: 1.18, width: 0.036,
    dark: [0.48, 0.46, 0.63], light: [0.98, 0.90, 1.02], crest: [1.14, 1.04, 1.08],
    side: [1.14, 1.01, 1.05], vein: [1.74, 1.38, 0.76], trail: [1.07, 0.97, 0.93] }],
  ["fungal", { id: "fungal", salt: 1493, angle: -0.78, stretch: 1.31, width: 0.039,
    dark: [0.16, 0.34, 0.50], light: [0.54, 0.86, 0.86], crest: [0.68, 1.10, 0.93],
    side: [0.63, 1.09, 1.01], vein: [1.03, 1.83, 1.26], trail: [0.66, 1.06, 0.89] }],
  ["ice", { id: "ice", salt: 1511, angle: 1.09, stretch: 2.05, width: 0.052,
    dark: [0.46, 0.70, 0.82], light: [1.05, 1.31, 1.32], crest: [1.03, 1.18, 1.26],
    side: [0.94, 1.38, 1.56], vein: [1.64, 1.80, 1.79], trail: [0.56, 1.07, 1.29] }],
  ["abyss", { id: "abyss", salt: 1523, angle: -1.23, stretch: 1.52, width: 0.062,
    dark: [0.34, 0.32, 0.54], light: [0.76, 0.6, 0.97], crest: [0.97, 0.82, 1.16],
    side: [0.84, 0.65, 1.03], vein: [1.95, 0.48, 1.08], trail: [0.60, 0.52, 0.93] }],
  ["frontier", { id: "frontier", salt: 1531, angle: 0.32, stretch: 2.26, width: 0.043,
    dark: [0.61, 0.47, 0.37], light: [1.07, 0.94, 0.65], crest: [1.11, 1.01, 0.92],
    side: [1.22, 0.84, 0.63], vein: [1.49, 1.18, 0.82], trail: [1.27, 0.92, 0.59] }],
]);

export function surfaceFor(biomeId: string | undefined): Surface | undefined {
  return biomeId ? surfaces.get(biomeId) : undefined;
}

const clamp = (x: number): number => Math.max(0, Math.min(1, x));

/** 矿洞顺劈理走，遗迹留下弧状刻槽，菌丝靠湿度分岔，冰缝和黑曜断口较直，砂丘随风向起伏。 */
export function seam(s: Surface, x: number, z: number): number {
  const a = Math.cos(s.angle), b = Math.sin(s.angle);
  const u = x * a + z * b, v = z * a - x * b;
  const field = fbm2(u * 0.102, v * 0.123 * s.stretch, s.salt) - 0.527;
  switch (s.id) {
    case "mine": return field * 0.62 + Math.sin(v * 0.89 + u * 0.08) * 0.16;
    case "ruins": {
      const du = u - 17 * Math.round(u / 17), dv = v - 21 * Math.round(v / 21);
      return Math.sin(Math.hypot(du, dv) * 0.89 + 0.46) * 0.22;
    }
    case "fungal": return field * 0.9 + Math.sin(u * 0.88 + v * 0.6) * 0.055;
    case "ice": return field * 0.4 + Math.sin(v * 0.73 + Math.abs(Math.sin(u * 0.31)) * 1.6) * 0.18;
    case "abyss": return field * 0.64 + Math.sin(u * 0.53 + Math.abs(Math.sin(v * 0.89)) * 1.14) * 0.17;
    case "frontier": return Math.sin(v * 1.18 + 2.6 * field + Math.sin(u * 0.69)) * 0.19;
  }
}

export function crestColor(s: Surface, x: number, z: number, rim: boolean, tone: number): Color3 {
  const seamLight = clamp(1 - Math.abs(seam(s, x, z)) * 24);
  const band = seamLight * seamLight * 0.34;
  const l = tone * (rim ? 1.12 : 1) * (0.82 + 0.33 * valueNoise(x * 0.45, z * 0.45, s.salt + 93));
  const channel = (i: number): number => (s.crest[i] * (1 - band) + s.vein[i] * band) * l;
  return new Color3(channel(0), channel(1), channel(2));
}

/** 邻区也能沿原来的斜纹、扭曲相位和明暗采样同一层岩土。 */
export class GroundPigment {
  private readonly cos: number;
  private readonly sin: number;
  constructor(readonly style: Surface) {
    this.cos = Math.cos(style.angle) / 11.7;
    this.sin = Math.sin(style.angle) / 11.7;
  }

  sample(x: number, z: number, occlusion: number, colors: number[], uvs: number[], wear = 0): number {
    const s = this.style;
    const height = seam(s, x, z);
    const wide = fbm2(x * 0.072, z * 0.072, s.salt + 73);
    const grain = valueNoise(x * 0.94, z * 0.94, s.salt + 187);
    // 两轴轻微扰动，打散重复石纹。只依赖绝对坐标，跨区块边界不需要缝合。
    const bend = s.id === "ruins" ? 0.037 : s.id === "fungal" ? 0.26 : 0.14;
    uvs.push(x * this.cos + z * this.sin + wide * bend, z * this.cos - x * this.sin + height * bend * 0.47);
    const mix = clamp(wide * 1.56 + height * 0.73 - 0.29);
    const band = clamp(1 - Math.abs(height) * 14) ** 2 * (0.03 + 0.12 * grain);
    // 走廊经过砂地留下压痕，经过冰面是浅蓝的磨光。保持各层自己的笔触，不另铺棕色公路。
    const track = wear * (.41 + .22 * grain);
    const path = Math.max(track, clamp(1 - Math.abs(height) * 5.8) ** 2 * (.45 + .5 * wide)) * (1 - occlusion);
    const light = 0.86 + 0.27 * grain;
    const channel = (i: number, shadow: number): number => {
      const base = s.dark[i] + (s.light[i] - s.dark[i]) * mix;
      const c = base + (s.trail[i] - base) * path;
      return (c + (s.vein[i] - c) * band) * light * (1 - occlusion * shadow);
    };
    colors.push(channel(0, 1), channel(1, 0.94), channel(2, 0.79), 1);
    return height;
  }
}

/** 同一片地面的顶点、颜色、UV 和裂纹一起提交，无额外遮罩、网格或逐帧回调。 */
export class SurfaceFloor extends GroundPigment {
  private readonly field: Float32Array;
  private readonly exposure: Float32Array;
  constructor(style: Surface, count: number) {
    super(style);
    this.field = new Float32Array(count);
    this.exposure = new Float32Array(count);
  }

  append(x: number, z: number, occlusion: number, colors: number[], uvs: number[], clear = false, strength = 1, wear = 0): void {
    const k = colors.length / 4;
    this.field[k] = this.sample(x, z, occlusion, colors, uvs, wear);
    this.exposure[k] = clear ? 0 : (1 - occlusion) * strength * (1 - wear * .37);
  }

  /** 沿地面三角形的零等值线补细线，芯部发亮、边缘回到原来的岩色。 */
  inlay(positions: number[], colors: number[], uvs: number[], indices: number[]): void {
    const s = this.style, f = this.field;
    const count = indices.length;
    const vertex = (a: number, b: number, t: number, glow: number) => {
      const lerp = (arr: number[], stride: number, k: number) => {
        const origin = arr[a * stride + k];
        return origin + (arr[b * stride + k] - origin) * t;
      };
      positions.push(lerp(positions, 3, 0), positions[1] + 0.006, lerp(positions, 3, 2));
      uvs.push(lerp(uvs, 2, 0), lerp(uvs, 2, 1));
      const exposure = this.exposure[a] * (1 - t) + this.exposure[b] * t;
      for (let k = 0; k < 3; k++) {
        const old = lerp(colors, 4, k);
        colors.push(old + (s.vein[k] - old) * glow * exposure * exposure);
      }
      colors.push(1);
    };
    // 沿原三角形的两条边分别取线宽。拐弯和跨块时不越过共边，也不在邻块上叠两张同高的面。
    const mark = (a: number, b: number, t: number) => {
      const dx = positions[b * 3] - positions[a * 3], dz = positions[b * 3 + 2] - positions[a * 3 + 2];
      const x = positions[a * 3] + dx * t, z = positions[a * 3 + 2] + dz * t;
      const strength = clamp(valueNoise(x * 0.34, z * 0.34, s.salt + 209) * 1.8 - 0.48);
      const width = Math.min(t * 0.88, (1 - t) * 0.88, s.width * (0.75 + strength * 0.65) / Math.hypot(dx, dz));
      return { strength, width };
    };
    for (let i = 0; i < count; i += 3) {
      let a = indices[i], b = indices[i + 1], c = indices[i + 2];
      const sa = f[a] < 0, sb = f[b] < 0, sc = f[c] < 0;
      if (sa === sb && sb === sc) continue;
      if (sa === sb) [a, b, c] = [c, a, b];
      else if (sa === sc) [a, b, c] = [b, c, a];
      if (Math.max(this.exposure[a], this.exposure[b], this.exposure[c]) < .12) continue;
      const t = f[a] / (f[a] - f[b]), u = f[a] / (f[a] - f[c]);
      const left = mark(a, b, t), right = mark(a, c, u);
      if (Math.min(left.width, right.width) < 0.002 || Math.max(left.strength, right.strength) < 0.16) continue;
      const base = positions.length / 3;
      for (let n = -1; n <= 1; n++) {
        const glow = n === 0 ? (s.id === "abyss" ? 0.79 : 0.57) : 0;
        vertex(a, b, t + left.width * n, glow * left.strength);
        vertex(a, c, u + right.width * n, glow * right.strength);
      }
      for (const j of [base, base + 2]) indices.push(j, j + 2, j + 3, j, j + 3, j + 1);
    }
  }
}
