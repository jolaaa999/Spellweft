import type { OrnamentBatch } from "../biomeOrnaments";
import { surfaceFor, type Region } from "../biomeSurface";
import { hash2, valueNoise } from "../noise";

const TURN = Math.PI * 2;
interface Bed {
  foot: number;
  flank: number;
  cap: number;
  light: number;
  inclusion: number;
  leaf: number;
  edge: number;
}

/** 脚部吸收当地反光，顶面的浅色来自石质本身。颜色留出与拾取物、施法亮芯的明度差。 */
const beds: Record<Region, Bed> = {
  mine: { foot: 0x222d41, flank: 0x40506a, cap: 0x657688, light: 0x93a7b0, inclusion: 0xc9834d, leaf: 0x647d6f, edge: 0x8ab89b },
  ice: { foot: 0x345680, flank: 0x4e8cba, cap: 0x9bcbdf, light: 0xe2f4f5, inclusion: 0xc6edf7, leaf: 0x73a6be, edge: 0xbddfe0 },
  ruins: { foot: 0x443947, flank: 0x786568, cap: 0xac9181, light: 0xc9b89b, inclusion: 0xc19859, leaf: 0x4a7870, edge: 0x88b384 },
  frontier: { foot: 0x653c34, flank: 0x925538, cap: 0xb5714b, light: 0xd9995e, inclusion: 0xc78a52, leaf: 0x907041, edge: 0xd8ad5c },
  fungal: { foot: 0x17303b, flank: 0x1f4c4d, cap: 0x377556, light: 0x659858, inclusion: 0x83b688, leaf: 0x27776e, edge: 0x6ecfa6 },
  abyss: { foot: 0x211931, flank: 0x3e2d54, cap: 0x604475, light: 0x91638e, inclusion: 0xdf5a89, leaf: 0x704171, edge: 0xb670bc },
};

/** 六七面为上限，侧面内收、上沿沿同一斜平面切开。碎石在半径内起伏，不共用尖峰。 */
function plate(batch: OrnamentBatch, region: Region, x: number, y: number, z: number, radius: number,
  height: number, angle: number, seed: number, large: boolean): void {
  const bed = beds[region], round = region === "ice" || region === "fungal";
  const sides = large ? (round ? 7 : region === "ruins" ? 5 : 6) : 5;
  const c = Math.cos(angle), s = Math.sin(angle);
  const stretch = (round ? .72 : .5) + .21 * seed;
  const grade = (seed - .48) * (round ? .24 : .53);
  const face = (u: number, v: number) => y + height * (.88 + grade * u - .11 * v);
  const point = (u: number, v: number, h: number, pigment: number, light: number) =>
    batch.vertex(x + (u * c - v * stretch * s) * radius, h, z + (u * s + v * stretch * c) * radius, pigment, light);
  const first = point(.033, -.035, face(.033, -.035) + (round ? height * .06 : 0), bed.cap, 1);
  const last = large ? 2 : 1;
  for (let j = 0; j <= last; j++) {
    for (let i = 0; i < sides; i++) {
      const a = i * TURN / sides + seed * 1.81 + .095 * Math.sin(i * 3.72 + seed);
      const dx = Math.cos(a), dz = Math.sin(a);
      const lit = .69 * (dz * c + dx * s) - .71 * (dx * c - dz * s);
      const size = .882 + .104 * Math.cos(3 * a + 4.8 * seed);
      const r = size * (j === 0 ? 1 : j === last ? (round ? .65 : .79) : .95);
      const u = dx * r + grade * j * .21, v = dz * r + Math.sin(seed * 3.9) * j * .028;
      const high = face(u, v);
      const py = j === 0 ? y - (large ? .089 : .021) : j === last ? high : y + (high - y) * (.57 + .16 * dx);
      const pigment = j === 0 ? bed.foot : j < last ? bed.flank : lit > .26 ? bed.light : bed.cap;
      point(u, v, py, pigment, .868 + .13 * lit);
    }
  }
  for (let i = 0; i < sides; i++) {
    const k = first + 1 + i, m = first + 1 + (i + 1) % sides;
    for (let row = 0; row < last; row++) {
      const a = k + row * sides, b = m + row * sides;
      batch.indices.push(a, b, a + sides, a + sides, b, b + sides);
    }
    batch.indices.push(first, k + last * sides, m + last * sides);
  }
  if (!large || round || seed < .34) return;
  // 嵌铜、熔缝和剥落的金线沿真实斜面折行。暗边只占一道斜纹，避免全石都泛光。
  let previous = 0;
  for (let j = 0; j < 3; j++) {
    const u = -.31 + j * .31, v = j === 1 ? .1 : -.1 + .14 * seed;
    const width = j === 1 ? .056 : .021;
    const k = point(u, v - width, face(u, v - width) + .006, bed.flank, .86);
    point(u, v + width, face(u, v + width) + .006, bed.inclusion, .98);
    if (j) batch.indices.push(previous, previous + 1, k, k, previous + 1, k + 1);
    previous = k;
  }
}

/** 三片折叶从共同地脚长出，苔叶偏圆，干苇和霜草朝外倾。 */
export function bankLeaves(batch: OrnamentBatch, biome: string, x: number, y: number, z: number,
  h: number, angle: number, count: number): void {
  const region = surfaceFor(biome)?.id ?? "frontier";
  const tint = beds[region], wide = region === "fungal" || region === "abyss";
  const first = batch.vertex(x, y - .008, z, tint.foot, .91);
  for (let i = 0; i < count; i++) {
    const a = angle + 2.4 * i;
    const dx = Math.cos(a), dz = Math.sin(a);
    const width = h * (wide ? .21 : .122);
    const height = h * (.59 + .15 * Math.cos(a * 1.72) + i * .041);
    const spread = h * (.71 + .23 * Math.sin(a));
    const u = x + dx * spread * .42, v = z + dz * spread * .42;
    const k = batch.vertex(u - dz * width, y + height * .68, v + dx * width, tint.leaf, .85);
    batch.vertex(u + dz * width, y + height * .61, v - dx * width, tint.leaf, 1);
    batch.vertex(u + dx * h * .07, y + height * .94, v + dz * h * .07, tint.edge, .97);
    batch.vertex(x + dx * spread, y + height * (wide ? .82 : 1.37), z + dz * spread, tint.edge, .92);
    batch.indices.push(first, k, k + 2, first, k + 2, k + 1, k + 2, k, k + 3, k + 1, k + 2, k + 3);
  }
}

/** 分区的低频层理控制石块走向，少量偏心的小片在同一朝向错开成组。 */
export function outcrop(batch: OrnamentBatch, biome: string, x: number, y: number, z: number,
  radius: number, large: boolean): void {
  const style = surfaceFor(biome);
  if (!style) return;
  const seed = hash2(x, z, style.salt + 2971);
  const tilt = valueNoise(x * .19, z * .16, style.salt + 2999);
  const angle = style.angle + (tilt - .5) * 2.23 + (seed - .5) * .95;
  const height = radius * (large ? .36 + .46 * seed : .32 + .14 * seed);
  plate(batch, style.id, x, y, z, radius, height, angle, seed, large);
  if (!large) return;
  const side = seed > .53 ? -1 : 1;
  const dx = radius * Math.cos(angle), dz = radius * Math.sin(angle);
  const cx = x - dx * .35 - dz * .61 * side, cz = z - dz * .35 + dx * .61 * side;
  if (tilt > .39) {
    plate(batch, style.id, cx, y - .009, cz, radius * .48, height * .53, angle + .32 * side, 1 - seed, false);
  }
  if (style.id === "fungal" || style.id === "abyss" || seed < .41) {
    bankLeaves(batch, biome, x + dx * .28 + dz * .68 * side, y, z + dz * .28 - dx * .68 * side,
      radius * (.53 + .23 * seed), angle + 1.3, 3);
  }
}
