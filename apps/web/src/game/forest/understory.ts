import type { ForestBatch } from "../forestGrowth";
import { hash2 } from "../noise";
import { canopyLight } from "../ridgeModel";

const TAU = Math.PI * 2;
const petals = [
  [0xb63d42, 0xfa5f46, 0xffb478],
  [0xf0ac43, 0xffe7a4, 0xfffbd4],
  [0x6542ad, 0x9b97f8, 0xd9dfff],
  [0xefa93f, 0xffcc41, 0xfff385],
] as const;

type Palette = typeof petals[number];
const ROOT = .063;

/** 叶脊向上卷，扁平叶缘反射草地的绿光。一簇叶片只用一个根颈。 */
function leaf(b: ForestBatch, x: number, z: number, angle: number, reach: number, lift: number, tone: number): void {
  const dx = Math.cos(angle) * reach, dz = Math.sin(angle) * reach;
  const light = tone * (.96 + .22 * (dz - dx));
  const v = b.vertex(x, ROOT, z, 0x295d46, tone);
  b.vertex(x + dx * .55 + dz * .29, ROOT + lift * .7, z + dz * .55 - dx * .29, 0x4a9d58, light);
  b.vertex(x + dx * .53 - dz * .27, ROOT + lift * .73, z + dz * .53 + dx * .27, 0x6eb650, light);
  b.vertex(x + dx * .49, ROOT + lift * 1.04, z + dz * .49, 0x9fc959, light);
  b.vertex(x + dx, ROOT + lift * .91, z + dz, 0xb7dc65, light);
  b.indices.push(v, v + 1, v + 3, v + 3, v + 1, v + 4, v, v + 3, v + 2, v + 2, v + 3, v + 4);
}

/** 花杯朝上并略向近侧倾斜，远侧花瓣的外缘接光。小苞用闭合萼片，低视角也能看到颜色。 */
function bloom(b: ForestBatch, x: number, y: number, z: number, r: number, a: number,
  palette: Palette, tone: number, closed: boolean): void {
  const base = b.vertex(x, y - .37 * r, z, palette[0], tone);
  if (closed) {
    const tip = b.vertex(x + .19 * r, y + r * 1.14, z, palette[2], tone);
    for (let j = 0; j < 4; j++) {
      const t = a + j * TAU / 4;
      const k = b.vertex(x + Math.cos(t) * r * .64, y + r * .18, z + Math.sin(t) * r * .64,
        palette[1], tone * (.96 - .15 * Math.cos(t)));
      const next = tip + 1 + (j + 1) % 4;
      b.indices.push(base, k, next, tip, next, k);
    }
    return;
  }
  for (let j = 0; j < 5; j++) {
    const t = a + j * TAU / 5, dx = Math.cos(t), dz = Math.sin(t);
    const light = tone * (.97 + .075 * (dz - dx));
    const height = y + r * (.14 + .23 * dz);
    const m = b.vertex(x + r * (.48 * dx + .4 * dz), height, z + r * (.48 * dz - .4 * dx), palette[1], light);
    b.vertex(x + r * (.48 * dx - .4 * dz), height, z + r * (.48 * dz + .4 * dx), palette[1], light);
    b.vertex(x + r * (.96 * dx + .27 * dz), height + .2 * r, z + r * (.96 * dz - .27 * dx), palette[2], light);
    b.vertex(x + r * (.91 * dx - .33 * dz), height + .25 * r, z + r * (.91 * dz + .33 * dx), palette[1], light);
    b.indices.push(base, m, m + 1, m, m + 2, m + 1, m + 2, m + 3, m + 1);
  }
  const gold = b.vertex(x, y + .23 * r, z, 0xfff3a3, tone);
  for (let j = 0; j < 5; j++) {
    const t = a + j * TAU / 5;
    const k = b.vertex(x + Math.cos(t) * r * .4, y, z + Math.sin(t) * r * .4, 0xffb238, tone);
    b.indices.push(gold, k, gold + 1 + (j + 1) % 5);
  }
}

export function vergeBlossoms(
  batch: ForestBatch, x: number, z: number, seed: number, cell: number, scale: number, border: boolean,
): void {
  const h = (i: number) => hash2(i, seed, 18773);
  const sun = .84 + .22 * canopyLight(x, z);
  const tint = cell === 2 || cell === 15 ? 2 : cell === 0 || cell === 6 || cell === 14 ? 0 : cell === 5 ? 3 : 1;
  const palette = petals[tint];
  const facing = h(2) * TAU;
  const open = cell === 0 || cell === 1 || cell === 2 || cell === 5 ? (border ? 3 : 2) : 1;
  const total = open + (border || h(3) < .42 ? 2 : 1);
  for (let i = 0; i < (border ? 7 : 5); i++) {
    const a = facing + i * 2.4 + .37 * h(7 + i);
    const reach = (.24 + h(19 + i) * (border ? .24 : .15)) * scale;
    leaf(batch, x, z, a, reach, (.094 + .123 * h(31 + i)) * scale, sun);
  }
  for (let i = 0; i < total; i++) {
    const t = facing + i * 2.4, bud = i >= open;
    const reach = (i === 0 ? .056 : .17 + h(47 + i) * .116) * scale;
    const u = x + Math.cos(t) * reach, v = z + Math.sin(t) * reach * .89;
    const r = (bud ? .075 : i === 0 ? .145 : .11) * (.87 + h(61 + i) * .22) * scale;
    const rise = ROOT + ((i === 0 ? .327 : .197) + .114 * h(73 + i)) * scale;
    const k = batch.vertex(x - .019, ROOT, z, 0x3f793e, sun);
    batch.vertex(x + .019, ROOT, z, 0x71a449, sun);
    batch.vertex(u, rise - r * .32, v, 0xa2c55c, sun);
    batch.indices.push(k, k + 1, k + 2);
    bloom(batch, u, rise, v, r, t, palette, sun, bud);
  }
}
