import { fbm2, hash2, valueNoise } from "./noise";

/** 正式墙身、细化后的微墙和岩面投影使用同一表现高度。 */
export const RIDGE_HEIGHT = 1.05;

/**
 * 岩脊表面只依赖世界位置，不能用区块号、网格序号或生成次序。
 * 1 格的值噪声在两端之间采用线性插值，细化后的墙身与粗网格长边共线。
 */
function ridgeNoise(x: number, z: number, salt: number): number {
  const ix = Math.floor(x), iz = Math.floor(z);
  const tx = x - ix, tz = z - iz;
  const a = hash2(ix, iz, salt);
  if (tx === 0 && tz === 0) return a;
  const b = hash2(ix + 1, iz, salt);
  const c = hash2(ix, iz + 1, salt);
  const d = hash2(ix + 1, iz + 1, salt);
  return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
}

/** 起伏仅作用到墙身上缘，地面上的轮廓仍落在方格边界。 */
export function crownAt(x: number, z: number, height: number, forest = false): [number, number, number] {
  if (forest) {
    // 先在整格角点起伏，再沿边线性插值，避免细化后的小面与相邻大格边线分离。
    const wave = (a: number, b: number) =>
      Math.sin(a * 0.62 + b * 0.46) * 0.19 + Math.cos(b * 0.77 - a * 0.16) * 0.11;
    const ix = Math.floor(x), iz = Math.floor(z);
    const at = (b: number) => wave(ix, b) * (ix + 1 - x) + wave(ix + 1, b) * (x - ix);
    const tilt = at(iz) * (iz + 1 - z) + at(iz + 1) * (z - iz);
    return [
      x + (ridgeNoise(x, z, 941) - 0.5) * 0.42 + tilt * 0.47,
      height + tilt + (ridgeNoise(x, z, 947) - 0.5) * 0.52,
      z + (ridgeNoise(x, z, 943) - 0.5) * 0.42 - tilt * 0.45,
    ];
  }
  const dx = (ridgeNoise(x, z, 941) - 0.5) * 0.29;
  const dz = (ridgeNoise(x, z, 943) - 0.5) * 0.29;
  return [x + dx, height + (ridgeNoise(x, z, 947) - 0.5) * 0.31, z + dz];
}

export interface Facets {
  positions: number[];
  colors: number[];
  uvs: number[];
  indices: number[];
}

/** 侧壁用共边端点的湿度和裂隙方向控制石色、斜纹和苔边。
 * cliffRockB 左右两端的色差很大，缩进取样。保留 decorateWallBuffers 给出的连续色调与相位。
 */
function forestFace(sides: Facets, x: number, z: number, low: number, shoulder: number, cap: number): void {
  const { uvs, colors } = sides;
  const seam = ridgeNoise(x, z, 3631);
  const wet = ridgeNoise(x, z, 3643);
  const warm = ridgeNoise(x, z, 3659);
  // 对折展开使相邻整格始终有足够纹素。纯随机 U 会令相邻值近乎相同，整面石壁横向拉丝。
  const fold = Math.abs((x + z) - Math.floor((x + z) / 2) * 2 - 1);
  const u = 0.253 + 0.422 * fold + (seam - 0.5) * 0.15 + (uvs[low * 2] - 0.5) * 0.23;
  const v = uvs[low * 2 + 1];
  const light = colors[cap * 4];
  const rake = (warm - 0.5) * 0.116;
  uvs[low * 2] = u - rake;
  uvs[low * 2 + 1] = 0.06 + 0.07 * warm + 0.16 * v;
  uvs[shoulder * 2] = u;
  uvs[shoulder * 2 + 1] = 0.38 + 0.18 * wet + 0.24 * v;
  uvs[cap * 2] = u + rake;
  uvs[cap * 2 + 1] = 0.75 + 0.1 * seam;
  const set = (i: number, r: number, g: number, b: number) => {
    colors[4 * i] = r * light;
    colors[4 * i + 1] = g * light;
    colors[4 * i + 2] = b * light;
  };
  set(low, 0.29 + 0.19 * warm, 0.37 + 0.12 * wet, 0.45 + 0.11 * seam);
  set(shoulder, 0.46 + 0.39 * warm, 0.56 + 0.38 * wet, 0.63 + 0.35 * seam);
  set(cap, 0.74 + 0.39 * warm, 0.89 + 0.62 * wet, 0.86 - 0.24 * wet);
}

/**
 * 为暴露的侧面加一段折面，使用原侧壁图集的上部，保留原来 UV 夹取与镜像。
 * 在顶点色中做出石边受光与根部吸光，原有墙面仍只有一个材质批次。
 */
export function shapeRidge(top: number[], sides: Facets, height: number, lip?: number[], forest = false, forestTexture = false): void {
  for (let i = 0; i < top.length; i += 3) {
    const [x, y, z] = crownAt(top[i], top[i + 2], height, forest);
    top[i] = x;
    top[i + 1] = y;
    top[i + 2] = z;
  }

  const { positions, colors, uvs, indices } = sides;
  const n = positions.length / 3;
  // 原顶点顺序：下左、下右、上右、上左。原上缘下移为肩部，追加新的上缘。
  for (let base = 0; base < n; base += 4) {
    const next = positions.length / 3;
    for (const k of [3, 2]) {
      const v = base + k;
      const x = positions[v * 3], z = positions[v * 3 + 2];
      const [cx, cy, cz] = crownAt(x, z, height, forest);
      const belt = forest ? cy * 0.58 + (ridgeNoise(x, z, 3671) - 0.5) * 0.26 : cy - 0.17 - ridgeNoise(x, z, 953) * 0.11;
      if (forest) {
        // 岩腰与苔层错位，地脚仍然贴合可破坏格子的真实边界。
        positions[v * 3] += (ridgeNoise(x, z, 3673) - 0.5) * 0.34 - (cx - x) * 0.17;
        positions[v * 3 + 2] += (ridgeNoise(x, z, 3677) - 0.5) * 0.34 - (cz - z) * 0.17;
      }
      positions[v * 3 + 1] = belt;
      positions.push(cx, cy, cz);
      const t = v * 2;
      const low = (base + (3 - k)) * 2;
      uvs.push(uvs[t], uvs[t + 1]);
      uvs[t + 1] += (uvs[low + 1] - uvs[t + 1]) * 0.22;
      const c = v * 4;
      if (forest) colors.push(colors[c] * 1.04, colors[c + 1] * 1.48, colors[c + 2] * 0.88, 1);
      else colors.push(colors[c] * 1.23, colors[c + 1] * 1.36, colors[c + 2] * 1.19, 1);
      colors[c] *= 0.8;
      colors[c + 1] *= 0.86;
      colors[c + 2] *= 0.92;
      if (forestTexture) forestFace(sides, x, z, low / 2, v, next + 3 - k);
    }
    indices.push(base + 3, next + 1, base + 2, base + 3, next, next + 1);
  }
  // 垂草与顶面同步。原搭接偏移只有 0.02，先吸附边界取样，避免出现浮空草带。
  if (!lip) return;
  for (let i = 0; i < lip.length; i += 3) {
    const x = Math.round(lip[i]), z = Math.round(lip[i + 2]);
    const [cx, cy, cz] = crownAt(x, z, height, forest);
    const upper = lip[i + 1] >= height;
    lip[i] += (cx - x) * (upper ? 1 : forest ? 0.52 : 0);
    lip[i + 2] += (cz - z) * (upper ? 1 : forest ? 0.52 : 0);
    lip[i + 1] = cy + (upper ? 0.016 : -0.13 - ridgeNoise(x, z, 967) * 0.2);
  }
}

/**
 * 从顶点到邻墙方格的最近距离估算接触阴影，避免格内恒定明度形成方格。
 * 逆主光向 (+X, -Z) 额外留一段松软投影。输入坐标原点为区块左上角。
 */
export function groundShade(x: number, z: number, solid: (x: number, z: number) => boolean): number {
  const ix = Math.floor(x), iz = Math.floor(z);
  let shade = 0;
  for (let j = iz - 2; j <= iz + 1; j++) {
    for (let i = ix - 2; i <= ix + 1; i++) {
      if (!solid(i, j)) continue;
      const dx = x - Math.min(i + 1, Math.max(x, i));
      const dz = z - Math.min(j + 1, Math.max(z, j));
      const ao = 0.57 / (1 + 7 * (dx * dx + dz * dz));
      const ox = dx - 0.44, oz = dz + 0.38;
      const cast = 0.38 / (1 + 6 * (ox * ox + oz * oz));
      shade = Math.max(shade, ao + cast);
    }
  }
  return Math.min(0.76, shade);
}

/** 两个不同尺度的树冠透光叠加成细碎光斑，每个顶点只在区块刷新时计算。 */
export function canopyLight(x: number, z: number): number {
  const broad = fbm2(x * 0.16 + z * 0.09, z * 0.17, 977);
  const detail = valueNoise(x * 0.82, z * 0.71, 983);
  const f = Math.max(0, Math.min(1, (broad * 0.72 + detail * 0.28 - 0.38) * 2.8));
  return f * f * (3 - 2 * f);
}
