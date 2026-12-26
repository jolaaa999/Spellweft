/**
 * 墙体纹理变体（纯表现层）
 *
 * 目标：同一区域里的墙不再"一眼看出是同一张贴图在平铺"。
 *
 * 约束与做法：
 * - 不新增美术素材：只用已经在用的贴图，靠 UV 相位 / 朝向 / 顶点色制造变体。
 * - 不新增材质、不增加 draw call：变体全部烘焙进已存在的顶点缓冲（颜色 + UV），
 *   墙仍然是"每个区块一套共享材质 + 一张合并网格"。
 * - 可复现：全部变体由世界坐标 + 固定盐的纯函数派生，同一 seed 同一区域结果恒定，
 *   不吃 Math.random、不吃加载顺序。
 * - 不碰世界数据：只改渲染用的顶点缓冲，worldgen 的 solid 判据、碰撞与可通行性完全不变。
 *
 * 两条贴图路径分开处理：
 * - 材质包路径（UV 按世界坐标连续铺，纹理 wrap）：给每个顶点加低频"域扭曲"相位漂移。
 *   因为相邻格共享顶点、扭曲只依赖顶点世界坐标，相位在格子边界处连续，不会出现裂缝，
 *   但整片墙的贴图相位会缓慢游走，格子与格子的重复节奏被打散。
 * - 旧图集路径（每格整张图块，UV 必须落在图块矩形内）：按 2×2 格为一个块做整块镜像，
 *   得到 4 种朝向变体；镜像始终落在图块矩形内，不会采到邻格。
 * 两条路径都额外乘一层低频明度调制（连续函数），进一步削弱"同一块灰"的印象。
 *
 * 注意：不要改回"逐格独立哈希取灰阶"。worldScene.rebuildChunk 里有历史注释记录过这个坑：
 * 逐格哈希会让整面岩壁出现一格一格的棋盘。这里的明度调制是低频连续的。
 */

/** 变体派生用的固定盐。只影响表现，不进入 worldgen / 存档。 */
const SALT_TONE_A = 17;
const SALT_TONE_B = 19;
const SALT_WARP_U = 23;
const SALT_WARP_V = 29;
const SALT_MIRROR = 41;

/** 顶点色里每顶点分量数（r,g,b,a），与 worldScene 的推入方式一致 */
const COLOR_STRIDE = 4;

/**
 * 侧壁 V 裁切带不再由本模块猜，而是由调用方显式传入（sideBand 参数）。
 *
 * 历史与原因：早先用「整批 V 都落在 [0.06, 0.86] 内 ⇒ 这批缓冲是侧壁」的启发式，
 * 但薄顶面（z≈6 一带）按世界坐标铺出来的 V 可能整批恰好落在带内，于是顶面被误夹、
 * 整面顶被压扁；而调用点（worldScene 的 pushSide / 顶面路径）本来就知道谁是侧壁。
 * 改成显式契约后误判从根上消失：顶面永远传 null，侧壁永远传 [SIDE_V_BOTTOM, SIDE_V_TOP]。
 */

/** 整数格哈希 → [0,1)。同参数恒定，跨会话/跨机器一致（纯整数运算）。 */
export function wallHashUnit(cellX: number, cellZ: number, salt: number): number {
  let h = Math.imul(cellX | 0, 374761393) + Math.imul(cellZ | 0, 668265263) + Math.imul(salt | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function smoothStep(t: number): number {
  return t * t * (3 - 2 * t);
}


/** 平滑 value noise（双线性 + smoothstep），返回 [0,1)。用于低频连续变化。 */
export function wallValueNoise(x: number, z: number, salt: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const fx = smoothStep(x - xi);
  const fz = smoothStep(z - zi);
  const n00 = wallHashUnit(xi, zi, salt);
  const n10 = wallHashUnit(xi + 1, zi, salt);
  const n01 = wallHashUnit(xi, zi + 1, salt);
  const n11 = wallHashUnit(xi + 1, zi + 1, salt);
  const a = n00 + (n10 - n00) * fx;
  const b = n01 + (n11 - n01) * fx;
  return a + (b - a) * fz;
}

/**
 * 低频明度调制，约 0.92..1.08。
 * 波长 ~12 世界单位，相邻格的差值不到 1.5%，因此不会出现逐格明暗棋盘。
 */
/**
 * 墙面明度调制的四个可调参数（**导出给测试用**，避免测试去正则解析源码文本——
 * 那种做法在等价重构下会误红，见 ISSUE-101 第 41 轮独立 Tester 结论）。
 *
 * 改动这里等于改动视觉表现：`tests/wallVariation.test.ts` 有「参数漂移闸门」与
 * 「解析上界 1.5*(A1*F1+A2*F2) <= 0.0361」双重约束，上调幅度/频率前必须先确认
 * 相邻格差红线（域 ±60 / 整数格 / 格距 1 / 四邻居 <= 0.0337）。
 */
export const WALL_TONE_PARAMS = {
  coarseFrequency: 0.085,
  fineFrequency: 0.26,
  coarseAmplitude: 0.13,
  fineAmplitude: 0.05,
} as const;
export function wallToneAt(worldX: number, worldZ: number): number {
  const coarse = wallValueNoise(worldX * WALL_TONE_PARAMS.coarseFrequency, worldZ * WALL_TONE_PARAMS.coarseFrequency, SALT_TONE_A);
  const fine = wallValueNoise(worldX * WALL_TONE_PARAMS.fineFrequency, worldZ * WALL_TONE_PARAMS.fineFrequency, SALT_TONE_B);
  return 1 + (coarse - 0.5) * WALL_TONE_PARAMS.coarseAmplitude + (fine - 0.5) * WALL_TONE_PARAMS.fineAmplitude;
}

/** 材质包路径的 U 相位漂移（单位：图块）。幅度 ±0.3 图块，连续。 */
export function wallWarpU(worldX: number, worldZ: number): number {
  const a = wallValueNoise(worldX * 0.11, worldZ * 0.11, SALT_WARP_U);
  const b = wallValueNoise(worldX * 0.37, worldZ * 0.37, SALT_WARP_U + 2);
  return ((a - 0.5) * 0.45 + (b - 0.5) * 0.15) * 1.0;
}

/** 材质包路径的 V 相位漂移（单位：图块）。幅度比 U 小，避免墙根贴图被拉扯。 */
export function wallWarpV(worldX: number, worldZ: number): number {
  const a = wallValueNoise(worldX * 0.09, worldZ * 0.09, SALT_WARP_V);
  const b = wallValueNoise(worldX * 0.31, worldZ * 0.31, SALT_WARP_V + 2);
  return (a - 0.5) * 0.28 + (b - 0.5) * 0.1;
}

/**
 * 旧图集路径的镜像状态：0 = 原样，1 = 水平镜像，2 = 垂直镜像，3 = 双向镜像。
 * 以 2×2 格为一个块取哈希——逐格翻转会显得琐碎，按块翻转更像"不同砌法"。
 */
export function wallMirrorState(worldX: number, worldZ: number, cellSize: number): number {
  const size = cellSize > 1e-6 ? cellSize : 1;
  const blockX = Math.floor(worldX / size / 2);
  const blockZ = Math.floor(worldZ / size / 2);
  return Math.floor(wallHashUnit(blockX, blockZ, SALT_MIRROR) * 4) & 3;
}

/**
 * 把变体烘焙进墙体的顶点缓冲（原地修改）。
 *
 * @param positions 顶点位置（每顶点 3 个分量，x/y/z）
 * @param colors    顶点色（每顶点 4 个分量，只调制 rgb，alpha 保持原样）
 * @param uvs       顶点 UV（每顶点 2 个分量）
 * @param worldScaledUv 是否"UV 按世界坐标连续铺"的材质包路径；
 *                      false 表示 UV 落在图块矩形内的旧图集路径（走镜像而非扭曲）
 * @param sideBand  侧壁缓冲的 V 裁切带（[底, 顶]）。null = 这批不是侧壁（顶面），纵向扭曲不夹取。
 *                  由调用方显式给出：worldScene 的侧壁路径传 [SIDE_V_BOTTOM, SIDE_V_TOP]，顶面传 null。
 * @param cellSize  世界一格边长，仅旧图集路径用来确定镜像分块
 */
export function decorateWallBuffers(
  positions: readonly number[],
  colors: number[],
  uvs: number[],
  worldScaledUv: boolean,
  sideBand: readonly [number, number] | null = null,
  cellSize = 1,
): void {
  const verts = Math.floor(positions.length / 3);
  if (verts <= 0) return;

  // 1) 低频明度调制。顶点色是共享材质里唯一的逐顶点自由度，改它不增加任何 draw call。
  const colorVerts = Math.min(verts, Math.floor(colors.length / COLOR_STRIDE));
  for (let v = 0; v < colorVerts; v += 1) {
    const tone = wallToneAt(positions[v * 3], positions[v * 3 + 2]);
    const base = v * COLOR_STRIDE;
    colors[base] *= tone;
    colors[base + 1] *= tone;
    colors[base + 2] *= tone;
  }

  const uvVerts = Math.floor(uvs.length / 2);
  if (uvVerts <= 0) return;

  if (worldScaledUv) {
    // 2a) 材质包路径：逐顶点域扭曲。相位只依赖顶点世界坐标，
    //     相邻格共享顶点 ⇒ 边界处相位一致，不会出现接缝。
    const n = Math.min(verts, uvVerts);
    // 侧壁（sideBand 非 null）：纵向扭曲必须夹回裁切带内，
    // 否则 wrap=repeat 会采到贴图黑边，墙根出现成片暗带。
    // 顶面（sideBand 为 null）不夹取——它的 V 是世界坐标铺出来的，夹进带里会把整面顶铺塌。
    for (let v = 0; v < n; v += 1) {
      const x = positions[v * 3];
      const z = positions[v * 3 + 2];
      uvs[v * 2] += wallWarpU(x, z);
      const warpedV = uvs[v * 2 + 1] + wallWarpV(x, z);
      uvs[v * 2 + 1] = sideBand
        ? Math.min(sideBand[1], Math.max(sideBand[0], warpedV))
        : warpedV;
    }
    return;
  }

  // 2b) 旧图集路径：每个墙格是独立的 4 顶点四边形，按块镜像整块 UV。
  const quads = Math.floor(uvVerts / 4);
  for (let q = 0; q < quads; q += 1) {
    const i0 = q * 4;
    const x = positions[i0 * 3];
    const z = positions[i0 * 3 + 2];
    const state = wallMirrorState(x, z, cellSize);
    if (state === 0) continue;
    let uMin = Infinity;
    let uMax = -Infinity;
    let vMin = Infinity;
    let vMax = -Infinity;
    for (let k = 0; k < 4; k += 1) {
      const u = uvs[(i0 + k) * 2];
      const w = uvs[(i0 + k) * 2 + 1];
      if (u < uMin) uMin = u;
      if (u > uMax) uMax = u;
      if (w < vMin) vMin = w;
      if (w > vMax) vMax = w;
    }
    const flipU = (state & 1) !== 0;
    const flipV = (state & 2) !== 0;
    for (let k = 0; k < 4; k += 1) {
      const idx = (i0 + k) * 2;
      if (flipU) uvs[idx] = uMin + uMax - uvs[idx];
      if (flipV) uvs[idx + 1] = vMin + vMax - uvs[idx + 1];
    }
  }
}
