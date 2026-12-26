import { hash2, valueNoise } from "../noise";
import { crownAt, RIDGE_HEIGHT, shapeRidge, type Facets } from "../ridgeModel";
import { addStoneSteps, type StoneStep } from "./outcropSteps";
import { drapeRoots, type ShallowRoot } from "./outcropRoots";

type Point = [number, number, number];
type RGB = [number, number, number];
type Surface = { base: RGB; shoulder: RGB; moss: RGB; cleft: number; projection: number };
const slate: Surface = {
  base: [0.38, 0.49, 0.62], shoulder: [0.85, 0.99, 1.15], moss: [0.83, 1.04, 0.91],
  cleft: 0.57, projection: 0.09,
};
const limestone: Surface = {
  base: [0.46, 0.53, 0.59], shoulder: [1.04, 1.08, 1.08], moss: [1.01, 1.11, 0.84],
  cleft: 0.39, projection: 0.15,
};
const peat: Surface = {
  base: [0.41, 0.47, 0.51], shoulder: [0.95, 0.94, 0.92], moss: [0.90, 1.05, 0.79],
  cleft: 0.48, projection: 0.21,
};

/** 岩性按连续地带选取。层理只影响腰部折线，地脚、顶部两侧共用同一个端点。 */
export function outcropAt(x: number, z: number): Surface {
  const grain = valueNoise(x * 0.285 + z * 0.09, z * 0.22, 4821);
  return grain < 0.39 ? slate : grain < 0.67 ? limestone : peat;
}

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export interface CapSupport {
  x: number;
  z: number;
  span: number;
  solid: (i: number, j: number) => boolean;
  intact?: (i: number, j: number) => boolean;
}

/** 外凸拐角只在一个完整实心格上。其余三格为空时才收角，保留独立灯柱的石基。 */
function erodedCrown({ x, z, span, solid, intact }: CapSupport) {
  const stride = span + 2;
  const cuts = new Float32Array(stride * stride * 3);
  for (let j = 0; j <= span; j++) for (let i = 0; i <= span; i++) {
    const nw = solid(i - 1, j - 1), ne = solid(i, j - 1), sw = solid(i - 1, j), se = solid(i, j);
    if (Number(nw) + Number(ne) + Number(sw) + Number(se) !== 1) continue;
    const a = nw || sw ? i - 1 : i, b = nw || ne ? j - 1 : j;
    if (a < 0 || b < 0 || a >= span || b >= span || (intact && !intact(a, b))) continue;
    if (!solid(a - 1, b) && !solid(a + 1, b) && !solid(a, b - 1) && !solid(a, b + 1)) continue;
    const wx = x + i, wz = z + j;
    const p = crownAt(wx, wz, RIDGE_HEIGHT, true);
    const k = (j * stride + i) * 3;
    const radius = 0.289 + 0.10 * hash2(wx, wz, 4871);
    cuts[k] = (a < i ? -radius : radius) - (p[0] - wx) * 0.81;
    cuts[k + 1] = -0.105 - 0.096 * hash2(wx, wz, 5189);
    cuts[k + 2] = (b < j ? -radius : radius) - (p[2] - wz) * 0.81;
  }
  // 一条边上的微单元顶点在线性插值后仍落在整格折线上，破坏时不产生裂口。
  return (wx: number, wz: number): Point => {
    const p = crownAt(wx, wz, RIDGE_HEIGHT, true);
    const a = wx - x, b = wz - z, i = Math.floor(a), j = Math.floor(b);
    const s = a - i, t = b - j;
    const k = (j * stride + i) * 3;
    for (let c = 0; c < 3; c++) {
      const n = k + c, m = n + stride * 3;
      p[c] += s || t ? mix(mix(cuts[n], cuts[n + 3], s), mix(cuts[m], cuts[m + 3], s), t) : cuts[n];
    }
    return p;
  };
}

/** 细化不会移动整格岩顶中心。残片仅在自己的四分之一格内长苔，禁止以整格扇形盖住洞。 */
function stoneCenter(x: number, z: number, size: number, crest: ReturnType<typeof erodedCrown>): Point {
  const a = crest(x, z), b = crest(x + size, z + size);
  return [mix(a[0], b[0], 0.5), mix(a[1], b[1], 0.5), mix(a[2], b[2], 0.5)];
}

/**
 * 一个暴露面的转折从地脚、下层、层间裂缝到突出岩唇，再沿顶面斜坡带入苔色。
 * 坐标、裂缝和纹理相位只取世界端点。地脚准确留在碰撞边，格角不叠加凸起，
 * 不同朝向的墙在拐角仍能紧密接合。主岩和苔面留一道硬法线，原批次直接复用。
 */
export function sculptForest(
  top: number[], sides: Facets, support: CapSupport, lip?: number[],
): void {
  const { positions: p, colors: c } = sides;
  const roots: ShallowRoot[] = [];
  const ledges: StoneStep[] = [];
  const result: Facets = { positions: [], colors: [], indices: [], uvs: [] };
  const { positions, colors, uvs, indices } = result;
  const count = p.length / 12;
  // 极端棋盘破坏最多出现 8192 段。盲目加面会推高索引宽度和显存，保留紧凑的原岩截面。
  if (count > 3600) {
    shapeRidge(top, sides, RIDGE_HEIGHT, lip, true, true);
    return;
  }
  const crest = erodedCrown(support);
  for (let i = 0; i < top.length; i += 3) {
    const q = crest(top[i], top[i + 2]);
    top[i] = q[0];
    top[i + 1] = q[1];
    top[i + 2] = q[2];
  }
  if (lip) for (let i = 0; i < lip.length; i += 3) {
    const x = Math.round(lip[i]), z = Math.round(lip[i + 2]);
    const [cx, cy, cz] = crest(x, z);
    const upper = lip[i + 1] >= RIDGE_HEIGHT;
    lip[i] += (cx - x) * (upper ? 1 : 0.58);
    lip[i + 1] = cy + (upper ? 0.032 : -0.19 - 0.21 * hash2(x, z, 4877));
    lip[i + 2] += (cz - z) * (upper ? 1 : 0.58);
  }
  for (let edge = 0; edge < count; edge++) {
    const v = edge * 4;
    const ax = p[v * 3], az = p[v * 3 + 2], bx = p[v * 3 + 3], bz = p[v * 3 + 5];
    const dx = Math.sign(bx - ax), dz = Math.sign(bz - az);
    const length = Math.abs(bx - ax) + Math.abs(bz - az);
    const cx = (ax + bx) / 2 - dz * 0.01, cz = (az + bz) / 2 + dx * 0.01;
    const a = Math.floor(cx - support.x), b = Math.floor(cz - support.z);
    const full = !support.intact || support.intact(a, b);
    const { solid } = support;
    const pedestal = !solid(a - 1, b) && !solid(a + 1, b) && !solid(a, b - 1) && !solid(a, b + 1);
    // 外法线 (dz, -dx) 与左上方日光 (-X, +Z) 的点积。只给侧面着色，不挪动共同轮廓。
    const sun = 1 - 0.09 * (dz + dx);
    const span = full ? 1 : length;
    const center = stoneCenter(Math.floor(cx / span) * span, Math.floor(cz / span) * span, span, crest);
    // 直岸处两格共享同一落点。弯处沿内角平分线接续，避免每格一个三角苔齿。
    const bend = (d: number) => d * (Number(solid(a + dx * d, b + dz * d))
      + Number(solid(a + dx * d + dz, b + dz * d - dx)) - 1);
    const left = full ? bend(-1) : 0, right = full ? bend(1) : 0;
    const steps = count > 1300 ? 1 : Math.max(1, Math.round(length * 4));
    let last = 0;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = mix(ax, bx, t), z = mix(az, bz, t);
      const [tx, ty, tz] = crest(x, z);
      const along = (x - support.x - a - 0.5) * dx + (z - support.z - b - 0.5) * dz + 0.5;
      const shift = mix(left, right, along);
      const landing = full && !pedestal
        ? crownAt(x + 0.44 * (dx * shift - dz), z + 0.44 * (dz * shift + dx), RIDGE_HEIGHT, true)
        : center;
      const stone = outcropAt(x, z);
      // 成片的岩床控制高低；斜交的两组断层控制局部坡度。法线不同的面也必须共享
      // 整个断面的世界坐标，尤其是开凿后落在 1/4、1/2 格上的转角。
      const bed = valueNoise(0.53 * x - 0.19 * z, 0.46 * z + 0.23 * x, 5123);
      const fold = valueNoise(1.13 * x + 0.49 * z, 1.05 * z - 0.37 * x, 5147);
      const vein = valueNoise(0.73 * x - 0.62 * z, 0.84 * z + 0.36 * x, 5167);
      const shear = fold - 0.5;
      const face = Math.min(1, Math.max(0, (bed - 0.24) * 2));
      const rise = pedestal ? 0 : face * (0.18 + 0.16 * fold);
      const cap = ty + 0.016 + rise;
      const notch = Math.max(0.24, Math.min(0.65, stone.cleft + (vein - 0.5) * 0.44));
      const split = Math.min(1, Math.max(0, 2 * (fold - 0.19)));
      const leanX = shear * (0.11 + stone.projection);
      const leanZ = (vein - 0.5) * (0.11 + stone.projection);
      const tone = mix(c[(v + 3) * 4], c[(v + 2) * 4], t);
      // 原始装饰 UV 随整格/微格重排。转用斜投影，根脉和石纹可在接缝两侧续接。
      const u = 0.106 * x + 0.123 * z + bed * 0.027 + vein * 0.019;
      const add = (a: number, b: number, d: number, pigment: RGB, light: number, row: number, shift = 0) => {
        positions.push(a, b, d);
        const k = light * tone;
        colors.push(pigment[0] * k, pigment[1] * k, pigment[2] * k, 1);
        uvs.push(u + shift, row);
      };
      const index = positions.length / 3;
      const shelfX = mix(x, tx, 0.49) + leanX, shelfZ = mix(z, tz, 0.49) + leanZ;
      add(x, 0, z, stone.base, 0.74, 0.07 + 0.11 * vein, -0.009 * shear);
      add(shelfX, cap * (notch - 0.04 - 0.07 * split), shelfZ,
        stone.shoulder, sun * (0.66 + 0.21 * vein), 0.23 + 0.07 * vein);
      add(mix(x, tx, 0.53), cap * notch, mix(z, tz, 0.53),
        stone.shoulder, sun * (0.78 - 0.47 * split), 0.33 + 0.085 * vein, 0.009 * shear);
      add(mix(x, tx, 0.82) - leanZ * 0.88, cap * mix(notch, 1, 0.46 + 0.24 * bed),
        mix(z, tz, 0.82) + leanX * 0.88, stone.shoulder, sun * (0.91 + 0.22 * vein),
        0.5 + 0.205 * fold, 0.018 * shear);
      const band = 0.693 + 0.086 * vein;
      add(tx, cap, tz, stone.moss, sun * 0.93, band, 0.01 * shear);
      add(tx, cap, tz, stone.moss, 1.07, band, 0.01 * shear);
      const reach = full ? 0.45 + 0.32 * vein : 0.14 + 0.34 * vein;
      const inner = (d: number, up: number, light: number, v: number) =>
        add(mix(tx, landing[0], d), mix(ty, landing[1], d) + up, mix(tz, landing[2], d), stone.moss, light, v);
      inner(reach * 0.39, 0.038 + 0.81 * rise, 0.85 + 0.22 * fold, 0.804);
      inner(reach, 0.006, 0.59 + face * 0.15, 0.855);
      if (i) {
        if (count <= 1300 && full && !pedestal) {
          if (along === 0.5 && !solid(a + dz, b - dx)) {
            const chance = hash2(2 * x, 2 * z, 5197);
            if (chance < 0.42) ledges.push({ middle: index, dx, dz, seed: chance / 0.42 });
          }
          const seed = hash2(8 * x - dx, 8 * z - dz, 5171);
          if (seed < 0.042) roots.push({ left: last, right: index, dx, dz, curl: seed < 0.021 ? seed * 21 - 1 : seed * 21 + 0.1 });
        }
        for (let n = 0; n < 7; n++) {
          if (n === 4) continue;
          const a = last + n, b = index + n;
          indices.push(a, b + 1, b, a, a + 1, b + 1);
        }
      }
      last = index;
    }
  }
  addStoneSteps(result, ledges);
  drapeRoots(result, roots);
  Object.assign(sides, result);
}
