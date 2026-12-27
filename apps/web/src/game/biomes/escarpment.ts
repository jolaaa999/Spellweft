import type { Region, RGB, Surface } from "../biomeSurface";
import type { CapSupport } from "../forest/stoneEdge";
import { TILE_UNITS } from "../forestMaterials";
import { hash2, valueNoise } from "../noise";
import { crownAt, RIDGE_HEIGHT, shapeRidge, type Facets } from "../ridgeModel";
import { wallToneAt, wallWarpU } from "../wallVariation";

type Course = readonly [height: number, projection: number, light: number];
interface Section {
  courses: readonly [Course, Course, Course, Course];
  mantle: RGB;
  shear: number;
  vein: number;
  spread: number;
  lip: number;
  tile: number;
}

/** 由下而上的四次转折，分开控制相对层高、凸出深度与层面明度。 */
const sections: Record<Region, Section> = {
  // 矿层在下半部断裂，铜锈沿劈理浸出。
  mine: {
    courses: [[0.24, 0.08, 0.78], [0.38, -0.07, 0.50], [0.47, 0.05, 1.09], [0.83, 0.18, 0.91]],
    mantle: [0.98, 1.08, 1.16], shear: 0.15, vein: 0.91, spread: 0.34, lip: 0.08, tile: 6.7,
  },
  // 石灰岩砌块下有踢脚线，上沿留出金属嵌条。
  ruins: {
    courses: [[0.15, 0.12, 1.05], [0.23, -0.03, 0.48], [0.70, 0, 0.87], [0.81, 0.13, 1.13]],
    mantle: [1.31, 1.16, 1.01], shear: 0.035, vein: 0.68, spread: 0.43, lip: 0.038, tile: 7.4,
  },
  // 岸下收窄，厚厚的菌毯从湿暗的岩壁上探出去。
  fungal: {
    courses: [[0.35, -0.02, 0.87], [0.58, -0.09, 0.44], [0.70, 0.15, 0.85], [0.89, 0.21, 1.08]],
    mantle: [0.85, 1.30, 0.84], shear: 0.09, vein: 0.48, spread: 0.61, lip: 0.16, tile: 7.7,
  },
  // 裂冰上部有窄而高亮的雪沿，深蓝断面延伸到水线。
  ice: {
    courses: [[0.20, -0.08, 0.64], [0.63, 0.06, 0.96], [0.78, 0.09, 1.09], [0.92, 0.14, 1.12]],
    mantle: [1.48, 1.65, 1.60], shear: 0.10, vein: 0.36, spread: 0.54, lip: 0.12, tile: 7.3,
  },
  // 黑曜岩大块斜切，裂谷中段一线玫红。
  abyss: {
    courses: [[0.39, 0.12, 0.91], [0.49, -0.12, 0.48], [0.55, -0.04, 0.95], [0.88, 0.18, 1.05]],
    mantle: [1.14, 0.85, 1.34], shear: 0.17, vein: 0.98, spread: 0.27, lip: 0.09, tile: 6.6,
  },
  // 风蚀砂岩下厚上薄，米黄硬层间留一线铁红松砂。
  frontier: {
    courses: [[0.25, 0.16, 0.91], [0.43, -0.03, 0.61], [0.64, 0.16, 1.16], [0.74, -0.03, 0.72]],
    mantle: [1.48, 1.19, 0.81], shear: 0.055, vein: 0.42, spread: 0.48, lip: 0.12, tile: 8.7,
  },
};

// 裸岩与风化层的乘色。明度、阴影和矿脉仍由原有顶面及断面决定。
const patinas: Partial<Record<Region, readonly [RGB, RGB]>> = {
  ruins:  [[.982, 1.032, .898], [.575, .926, .842]], // 骨白石灰岩，铜绿
  mine:   [[.913, .985, 1.038], [1.108, .831, .684]], // 青灰板岩，铁锈
  fungal: [[.917, 1.036, .9], [1.091, .761, .987]],   // 湿苔，紫菌毡
  ice:    [[1.032, 1.044, 1.018], [.684, .89, 1.036]], // 风积雪，冰芯
  abyss:  [[.958, .914, 1.012], [.708, 1.136, 1.043]], // 暮紫，高水位潮痕
};

const lerp = (a: number, b: number, f: number): number => a + (b - a) * f;

/** 同一片斜向色带从岩顶走到岩腰。只依赖世界坐标，切到微格或从邻块读端点也不重排。 */
function exposure(x: number, z: number, salt: number): number {
  const wash = valueNoise(x * .131 + z * .068, z * .183 - x * .055, salt + 6991);
  const t = Math.min(1, Math.max(0, (wash - .361) * 2.676));
  return t * t * (3 - 2 * t);
}

const columnSize = 9;
interface CliffSupport extends CapSupport {
  shoulder?: (wx: number, wz: number) => [number, number, number] | undefined;
}

/** 有承托的孤角才内收。连接两块岩台的角、法阵独柱、被开凿过的格子全部沿用真实脊线。 */
function wornCrown(support: CliffSupport, style: Surface) {
  const { x, z, span, solid, intact } = support;
  const stride = span + 2;
  const cut = new Float32Array(stride * stride * 3);
  const softness = style.id === "ruins" ? .45 : style.id === "abyss" ? .76 : 1;
  for (let j = 0; j <= span; j++) for (let i = 0; i <= span; i++) {
    const joint = support.shoulder?.(x + i, z + j);
    if (joint) {
      cut.set(joint, 3 * (j * stride + i));
      continue;
    }
    const a = solid(i - 1, j - 1), b = solid(i, j - 1), c = solid(i - 1, j), d = solid(i, j);
    if (Number(a) + Number(b) + Number(c) + Number(d) !== 1) continue;
    const ix = a || c ? i - 1 : i, iz = a || b ? j - 1 : j;
    if (ix < 0 || iz < 0 || ix >= span || iz >= span || (intact && !intact(ix, iz))) continue;
    if (!(solid(ix - 1, iz) || solid(ix + 1, iz) || solid(ix, iz - 1) || solid(ix, iz + 1))) continue;
    const wx = x + i, wz = z + j, k = 3 * (j * stride + i);
    const tip = crownAt(wx, wz, RIDGE_HEIGHT);
    const edge = (.237 + .117 * hash2(wx, wz, style.salt + 3231)) * softness;
    cut[k] = edge * (ix < i ? -1 : 1) - (tip[0] - wx) * .77;
    cut[k + 1] = -(.084 + .13 * hash2(wx, wz, 4183)) * softness;
    cut[k + 2] = edge * (iz < j ? -1 : 1) - (tip[2] - wz) * .77;
  }
  return (wx: number, wz: number) => {
    const p = crownAt(wx, wz, RIDGE_HEIGHT);
    const dx = wx - x, dz = wz - z;
    const i = Math.floor(dx), j = Math.floor(dz), s = dx - i, t = dz - j;
    for (let c = 0; c < 3; c++) {
      const k = 3 * (j * stride + i) + c, h = k + 3 * stride;
      p[c] += lerp(lerp(cut[k], cut[k + 3], s), lerp(cut[h], cut[h + 3], s), t);
    }
    return p;
  };
}

export function crestScale(id: Region): [number, number] {
  return [sections[id].tile, id === "ruins" ? .08 : id === "fungal" ? .61 : .32];
}

/** 岩顶的砖缝和冰裂保持一定的直线感。沿用已有相位，缩小低视角近景过大的拉伸。 */
export function crestUv(top: number[], uvs: number[], style: Surface, colors?: number[]): void {
  const [units, weight] = crestScale(style.id);
  const glaze = patinas[style.id];
  for (let i = 0, j = 0; i < top.length; i += 3, j += 2) {
    const x = top[i], z = top[i + 2];
    uvs[j] = x / units + (uvs[j] - x / TILE_UNITS.wallTop) * weight;
    uvs[j + 1] = z / units + (uvs[j + 1] - z / TILE_UNITS.wallTop) * weight;
    if (colors && glaze) {
      const stain = exposure(x, z, style.salt);
      for (let c = 0; c < 3; c++) colors[j * 2 + c] *= lerp(glaze[0][c], glaze[1][c], stain);
    }
  }
}

/**
 * 每条暴露边以微格宽度取样。拐角必须在共用端点收回凸缘，包括刚炸开的孔洞。
 * 整格和四段微墙用相同的坐标求层理。内折沿位于本片顶面与其对角线中心之间。
 */
export function sculptCliff(
  top: number[], sides: Facets, style: Surface, intact?: (worldX: number, worldZ: number) => boolean,
  support?: CliffSupport,
): void {
  const { positions: raw } = sides;
  const count = raw.length / 12;
  // 单个 64² 微块极端棋盘损伤有 8192 条孤边。保留紧凑模型，不升级索引宽度。
  if (count * 2 * columnSize > 65535) {
    shapeRidge(top, sides, RIDGE_HEIGHT);
    return;
  }
  const result: Facets = { positions: [], colors: [], indices: [], uvs: [] };
  const { positions, colors, indices, uvs } = result;
  const rock = sections[style.id], glaze = patinas[style.id];
  const crown = support ? wornCrown(support, style) : (x: number, z: number) => crownAt(x, z, RIDGE_HEIGHT);
  for (let i = 0; i < top.length; i += 3) {
    const q = crown(top[i], top[i + 2]);
    top[i] = q[0];
    top[i + 1] = q[1];
    top[i + 2] = q[2];
  }

  // 同一微格顶点遇到垂直的两条边，即使位于整格长边中段也不能沿任一法线伸出。
  const turns = new Set<number>();
  const key = (x: number, z: number) => Math.round(4 * x) * 1048576 + Math.round(4 * z);
  const horizontal = new Set<number>();
  let columns = count;
  for (let k = 0; k < raw.length; k += 12) {
    columns += Math.round((Math.abs(raw[k] - raw[k + 3]) + Math.abs(raw[k + 2] - raw[k + 5])) * 4);
    if (raw[k + 2] !== raw[k + 5]) continue;
    horizontal.add(key(raw[k], raw[k + 2]));
    horizontal.add(key(raw[k + 3], raw[k + 5]));
  }
  for (let k = 0; k < raw.length; k += 12) {
    if (raw[k] !== raw[k + 3]) continue;
    for (const i of [k, k + 3]) {
      const n = key(raw[i], raw[i + 2]);
      if (horizontal.has(n)) turns.add(n);
    }
  }

  for (let k = 0; k < raw.length; k += 12) {
    const ax = raw[k], az = raw[k + 2], bx = raw[k + 3], bz = raw[k + 5];
    const dx = Math.sign(bx - ax), dz = Math.sign(bz - az);
    const length = Math.abs(bx - ax) + Math.abs(bz - az);
    const px = (ax + bx) / 2 - dz * 0.01, pz = (az + bz) / 2 + dx * 0.01;
    const whole = !intact || intact(px, pz);
    const size = whole ? 1 : length;
    const ox = Math.floor(px / size) * size, oz = Math.floor(pz / size) * size;
    const start = crown(ox, oz), end = crown(ox + size, oz + size);
    const straight = (d: number) => {
      if (!support || !whole) return false;
      const i = Math.floor(px - support.x) + dx * d, j = Math.floor(pz - support.z) + dz * d;
      if (support.intact && !support.intact(i, j)) return false;
      return support.solid(i, j) && !support.solid(i + dz, j - dx);
    };
    const lead = Number(straight(-1)), tail = Number(straight(1));
    const steps = columns * columnSize > 65535 ? 1 : Math.max(1, Math.round(length * 4));
    for (let step = 0; step <= steps; step++) {
      const x = lerp(ax, bx, step / steps), z = lerp(az, bz, step / steps);
      const [cx, cy, cz] = crown(x, z);
      const t = hash2(x * 4, z * 4, style.salt + 1107);
      const fracture = valueNoise(x * 0.67, z * 0.67, style.salt + 1103);
      const bed = valueNoise(x * .53 - z * .28, z * .57 + x * .22, 2821);
      const luster = .8 + t * .18 + bed * .19;
      const stain = glaze ? exposure(x, z, style.salt) : 0;
      const vein = rock.vein * Math.max(0, fracture * 2.47 - 1.21);
      const cut = Math.abs(x + z - Math.round(x + z)) * 2;
      // 微块与区块共有的端点不依赖邻面的方向。单侧微格被挖时，截面也须在边界闭合。
      const joint = Number.isInteger(x / 16) || Number.isInteger(z / 16);
      // 沿连续的岸线长出有长短变化的石檐，避免每一米重复出现同样的锯齿。
      const along = (x - ox - .5) * dx + (z - oz - .5) * dz + .5;
      const shelf = support && whole ? lerp(lead, tail, along) * (.43 + .42 * bed) : 0;
      const arc = joint || turns.has(key(x, z)) ? 0 : Math.max(cut * (1 - .33 * shelf), shelf);
      const noise = (t - 0.5) * rock.shear;
      const phase = (x + z) * 0.164 + wallWarpU(x, z) * 0.39;
      const tone = wallToneAt(x, z);
      const index = positions.length / 3;
      const put = (a: number, h: number, b: number, light: number, v: number, pigment: RGB, fleck = 0) => {
        positions.push(a, h, b);
        uvs.push(phase + v * noise * 0.39, v);
        // 斜面下方只有少量淋痕，上缘完全承接顶面的风化色。金线与晶脉最后落笔。
        const soak = v > .67 ? 1 : .24 + v;
        for (let j = 0; j < 3; j++) {
          const multiplier = glaze ? lerp(1, lerp(glaze[0][j], glaze[1][j], stain), soak) : 1;
          colors.push(lerp(pigment[j] * multiplier, style.vein[j], fleck) * light * tone);
        }
        colors.push(1);
      };
      put(x, 0, z, 0.41, 0.067, style.side);
      for (let r = 0; r < 4; r++) {
        const [level, offset, shade] = rock.courses[r];
        const h = level + noise + (fracture - 0.5) * 0.074;
        const projection = arc * offset * (0.62 + 0.44 * t) * size;
        put(lerp(x, cx, h) + dz * projection, cy * h, lerp(z, cz, h) - dx * projection,
          shade * luster, 0.182 + r * 0.143 + noise * 0.47, r === 3 ? rock.mantle : style.side, r === 2 ? vein : 0);
      }
      // 顶沿复制一行顶点，给顶面和侧壁各自的硬法线。内侧沿同一个真实三角面落回岩顶。
      const eave = arc * rock.lip * size * (0.38 + 0.52 * t + .26 * bed);
      const lipX = cx + dz * eave, lipZ = cz - dx * eave;
      const rise = support && whole ? arc * (.015 + .18 * bed * bed) * (style.id === "ruins" ? .31 : 1) : 0;
      const rim = .81 + .2 * bed + .08 * fracture;
      put(lipX, cy + rise, lipZ, rim * .96, 0.72, rock.mantle);
      put(lipX, cy + rise, lipZ, rim, 0.72, rock.mantle);
      const width = rock.spread * (0.54 + t * 0.26 + .48 * bed);
      for (const d of [width * 0.37, width]) {
        const peak = d < width;
        put(lerp(cx, (start[0] + end[0]) / 2, d), lerp(cy, (start[1] + end[1]) / 2, d) + (peak ? .024 + .8 * rise : .005),
          lerp(cz, (start[2] + end[2]) / 2, d), peak ? .77 + t * .12 + bed * .14 : .73, peak ? .78 : .853,
          peak ? rock.mantle : style.crest, peak && style.id === "ruins" ? vein : 0);
      }
      if (!step) continue;
      for (let row = 0; row < columnSize - 1; row++) {
        if (row === 5) continue;
        const b = index + row, a = b - columnSize;
        indices.push(a, b + 1, b, a, a + 1, b + 1);
      }
    }
  }
  Object.assign(sides, result);
}
