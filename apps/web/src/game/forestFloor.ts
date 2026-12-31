import { Color3, DynamicTexture, Texture, type Scene } from "../render/runtime";
import { ridgeSite } from "./scenicSites";
import { relicAt } from "./forest/sentinels";
import { hasOldTree } from "./forestGrowth";
import { paintDust, woodlandBrush } from "./forest/brushwork";
import { fbm2, hash2, valueNoise } from "./noise";
import { canopyLight } from "./ridgeModel";

const clamp = (n: number) => Math.max(0, Math.min(1, n));

/** 林径的主、支两道弯曲浅色土带。取绝对坐标，无区块种子，也不改变通路。 */
export function trailAt(x: number, z: number): number {
  const bank = fbm2(x * 0.153, z * 0.153, 3119);
  const u = x * 0.65 - z * 0.69, v = z * 0.65 + x * 0.69;
  const branch = Math.abs(Math.sin(v * 0.11 + 0.46 * Math.sin(u * 0.35) + bank * 0.32));
  const trunk = Math.abs(Math.sin(u * 0.133 + Math.sin(v * 0.37) * 0.27 + (bank - 0.5) * 0.63));
  const a = clamp((0.278 - trunk) * 4.9);
  const b = clamp((0.181 - branch) * 6.4) * clamp(0.35 + bank);
  return Math.max(a, b);
}

/** 树影烘焙到原有的地板与岩顶顶点，太阳从左上方照入，投影向右下方延长，不添加投影网格。 */
export class ForestShadow {
  private readonly field: Float32Array;
  private readonly stride: number;
  constructor(span: number, minX: number, minZ: number,
    solid: (i: number, j: number) => boolean, intact: (i: number, j: number) => boolean, biome = "forest") {
    const extent = span * 2;
    this.stride = extent + 1;
    this.field = new Float32Array(this.stride * this.stride);
    for (let j = -5; j < span + 5; j++) {
      for (let i = -5; i < span + 5; i++) {
        const x = minX + i + 0.5, z = minZ + j + 0.5;
        const tree = biome === "forest" && hasOldTree(x, z);
        const ruins = biome === "forest" ? (tree ? null : relicAt(x, z)) : ridgeSite(biome, x, z);
        if ((!tree && !ruins) || !solid(i, j) || !solid(i + 1, j) || !solid(i - 1, j) ||
            !solid(i, j + 1) || !solid(i, j - 1) || !intact(i, j)) continue;
        const radius = ruins ? (biome === "forest" ? 1.12 : 1.85) * ruins.scale : 1.51 + hash2(x, z, 997) * .82;
        const offset = ruins ? (biome === "forest" ? .57 : .93) * ruins.scale : 1.06;
        for (let b = Math.max(0, j * 2 - 8); b <= Math.min(extent, j * 2 + 5); b++) {
          for (let a = Math.max(0, i * 2 - 4); a <= Math.min(extent, i * 2 + 9); a++) {
            const dx = a * .5 - i - .5 - offset, dz = b * .5 - j - .5 + offset * .91;
            const q = (dx - dz) ** 2 * .32 + (dx + dz) ** 2 * .63;
            if (q >= radius * radius) continue;
            const density = clamp(1.53 - q * 1.53 / (radius * radius));
            const k = b * this.stride + a;
            this.field[k] = Math.max(this.field[k], density * (0.77 + hash2(minX * 2 + a, minZ * 2 + b, 3167) * 0.23));
          }
        }
      }
    }
  }

  at(x: number, z: number): number {
    return this.field[z * 2 * this.stride + x * 2];
  }
}

export function gladeColor(x: number, z: number, occlusion: number, cast: number, path = trailAt(x, z)): Color3 {
  const sky = canopyLight(x, z);
  const dapple = valueNoise(x * 1.31 + z * 0.22, z * 1.69, 3221);
  const moss = valueNoise(x * 0.39 - z * 0.21, z * 0.48 + x * 0.29, 3733);
  // 阳面、反光和阴影分别配色。用低频大块面读出林隙，不让每一格都出现硬高光。
  const bank = valueNoise(x * .092 - z * .053, z * .107 + x * .049, 9167);
  const light = clamp(.12 + .26 * bank + sky * (.44 + dapple * .2) + dapple * .12 - cast * .72);
  const warm = light * light, rich = 1 - moss;
  const edge = 1 - occlusion * .84;
  return new Color3(
    (.43 + warm * .53 + path * .33 + moss * .22) * edge,
    (.59 + light * .38 - path * .08 + moss * .11) * (1 - occlusion * .76),
    (1.08 - warm * .34 - path * .08 + rich * .09) * (1 - occlusion * .55),
  );
}

/** 手绘式地面笔触。随机数只取纹素序号；越过边界的笔触在相对一侧补画。 */
export function paintMeadow(scene: Scene): DynamicTexture | undefined {
  if (typeof document === "undefined") return;
  const canvas = document.createElement("canvas");
  const size = 768;
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d");
  if (!g) return;
  g.fillStyle = "#58854e";
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 9500; i++) {
    const x = hash2(i, 0, 3137) * size, z = hash2(i, 1, 3137) * size;
    const t = hash2(i, 2, 3137);
    const r = hash2(i, 3, 3137);
    const w = i < 400 ? 36 + 59 * t : i < 2700 ? 7 + 21 * t : 1.8 + 5.9 * t;
    const h = w * (0.14 + r * 0.38);
    const theta = -0.49 + Math.sin((x + z) / size * Math.PI * 4) * 0.58 + t * 0.74;
    g.globalAlpha = i < 2700 ? 0.072 + r * 0.12 : 0.13 + r * 0.21;
    g.fillStyle = r > 0.9 ? "#b6c16b" : r > 0.6 ? "#88aa54" : r > 0.4 ? "#49664a" : "#163f35";
    const dab = (u: number, v: number) => {
      g.beginPath();
      g.ellipse(u, v, w, h, theta, 0, Math.PI * 2);
      g.fill();
    };
    dab(x, z);
    const dx = x < w ? size : x > size - w ? -size : 0;
    const dz = z < w ? size : z > size - w ? -size : 0;
    if (dx) dab(x + dx, z);
    if (dz) dab(x, z + dz);
    if (dx && dz) dab(x + dx, z + dz);
  }
  // 平铺的细节同时包含低矮蕨叶、扁平石屑和贴地苔藓。小簇中的叶形共用一笔。
  for (let i = 0; i < 1250; i++) {
    const x = hash2(i, 0, 3761) * size, y = hash2(i, 1, 3761) * size;
    const direction = hash2(i, 2, 3761) * Math.PI;
    const r = 4 + hash2(i, 3, 3761) * 8;
    const stone = i % 5 === 0;
    const draw = (u: number, v: number) => {
      g.globalAlpha = 0.31;
      g.fillStyle = "#18392d";
      g.beginPath();
      g.ellipse(u - 1.6, v + 1.8, r, r * 0.63, 0, 0, 2 * Math.PI);
      g.fill();
      g.globalAlpha = stone ? 0.36 : 0.5;
      g.fillStyle = stone ? "#9a9b72" : i % 3 ? "#96ae54" : "#529456";
      g.beginPath();
      for (let k = -2; k <= 2; k++) {
        const a = direction + k * 0.79, dx = Math.cos(a) * r, dy = Math.sin(a) * r;
        if (stone) {
          if (k === -2) g.moveTo(u + dx, v + dy * 0.79);
          else g.lineTo(u + dx, v + dy * 0.79);
        } else {
          g.moveTo(u, v);
          g.quadraticCurveTo(u + dx * 0.47 - dy * 0.44, v + dy * 0.47 + dx * 0.44, u + dx, v + dy);
          g.quadraticCurveTo(u + dx * 0.63 + dy * 0.29, v + dy * 0.63 - dx * 0.29, u, v);
        }
      }
      g.fill();
    };
    draw(x, y);
    const dx = x < 16 ? size : x > size - 16 ? -size : 0;
    const dy = y < 16 ? size : y > size - 16 ? -size : 0;
    if (dx) draw(x + dx, y);
    if (dy) draw(x, y + dy);
    if (dx && dy) draw(x + dx, y + dy);
  }
  woodlandBrush(g);
  const texture = new DynamicTexture("forest.glade", canvas, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE;
  texture.anisotropicFilteringLevel = 4;
  texture.update(false);
  return texture;
}

export function paintOldRoad(scene: Scene): DynamicTexture | undefined {
  if (typeof document === "undefined") return;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const g = canvas.getContext("2d");
  if (!g) return;
  paintDust(g);
  const texture = new DynamicTexture("forest.dust", canvas, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE;
  texture.coordinatesIndex = 1;
  texture.anisotropicFilteringLevel = 4;
  texture.update(false);
  return texture;
}
