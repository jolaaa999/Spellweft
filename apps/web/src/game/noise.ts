/**
 * 视觉层专用的确定性噪声。
 *
 * 为什么必须是确定性的：地面色斑、斑块层、装饰位置都在「区块重建」时重新计算，
 * 而区块重建会在地形被炸开、玩家走开又走回来时反复发生。
 * 只要其中任何一处用了 Math.random，玩家就会看到「地面色斑乱跳、花自己搬家」。
 * 所以这里所有函数只依赖世界坐标（以及一个固定的 salt）。
 */

/** 32 位整数哈希 → [0,1)：同样的 (x,z,salt) 永远得到同一个值 */
export function hash2(x: number, z: number, salt = 0): number {
  let h = (x * 374761393 + z * 668265263 + salt * 2654435761) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

/** 三次平滑（smoothstep）：值噪声的插值权重，避免出现明显的格状断层 */
function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * 值噪声：在整数格点上取哈希值再做双线性插值。
 * 返回 [0,1)，1 个格子 = 1 个单位波长，调用方自己乘频率。
 */
export function valueNoise(x: number, z: number, salt = 0): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const tx = smooth(x - xi);
  const tz = smooth(z - zi);
  const v00 = hash2(xi, zi, salt);
  const v10 = hash2(xi + 1, zi, salt);
  const v01 = hash2(xi, zi + 1, salt);
  const v11 = hash2(xi + 1, zi + 1, salt);
  const a = v00 + (v10 - v00) * tx;
  const b = v01 + (v11 - v01) * tx;
  return a + (b - a) * tz;
}

/**
 * 两层 fbm：低频色块 + 一点中频斑驳。
 * 只用两层是刻意的——地面是每帧都在的大面积像素，层数越多越贵，
 * 而视觉上第三层几乎看不出来。
 */
export function fbm2(x: number, z: number, salt = 0): number {
  const a = valueNoise(x, z, salt);
  const b = valueNoise(x * 2.17 + 5.3, z * 2.17 - 1.7, salt + 101);
  return a * 0.68 + b * 0.32;
}
