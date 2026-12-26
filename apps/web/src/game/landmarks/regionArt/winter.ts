import { Form, TAU, glint, timber, type Paint, type P } from "../realmForm";

const bed: Paint = [0x0f1932, 0x314065, 0x607ea5, "stone"];
const melt: Paint = [0x112740, 0x266086, 0x5aaac7, "ice"];
const glass: Paint = [0x1b3a5c, 0x5487ae, 0xa0d4db, "crystal"];
const rim: Paint = [0x244968, 0x7dabbc, 0xb8e4e5, "ice"];
const ice: Paint = [0x2f5578, 0x78a7ca, 0xc2dbe5, "ice"];
const snow: Paint = [0x536a93, 0x9bbcd7, 0xe4eced, "ice"];
const night: Paint = [0x0c172c, 0x132c41, 0x245064, "leaf"];
const pine: Paint = [0x0f253a, 0x225067, 0x34787d, "leaf"];
const spruce: Paint = [0x1a4259, 0x50828e, 0x96b5bb, "leaf"];

/** 堆雪随枝条偏向一侧，底部用蓝灰补环境反光。 */
function drift(m: Form, at: P, radius: number, phase: number, size = 7): void {
  const r = radius;
  m.spin(at, [[-.29 * r, .63 * r, ice], [-.1 * r, r, ice], [.16 * r, .86 * r, snow],
    [.34 * r, .38 * r, snow, -.18 * r, .09 * r]], size, .19, .74, phase);
}

/** 细针压在雪坨背后；最外层伸出冷杉的灰绿叶缘。 */
export function fir(m: Form): void {
  m.spin([0, 0, 0], [[-.2, .4, bed], [.12, .42, ice], [.27, .19, snow]], 7, .18, .88);
  const bend = m.edition ? -.18 : .09;
  m.spin([0, 0, 0], [[.03, .234, timber], [.48, .16, timber], [1.4, .12, timber, bend * .41],
    [2.83, .054, timber, bend, .08]], 7, .09);
  drift(m, [-.18, .19, -.041], .41, .78);
  drift(m, [.21, .12, -.19], .31, .12);
  for (let tier = 0; tier < 5; tier++) {
    const y = 1 + .486 * tier;
    const r = 1.045 - .166 * tier;
    const x = bend * (.35 + tier * .17), z = .04 + .046 * Math.sin(tier);
    const phase = .93 * tier + m.edition * .91;
    // 弧形树裙的深色底、反光面和针叶纹理在同一闭合表面。
    m.spin([x, y, z], [[-.32, .29 * r, night], [-.26, .75 * r, night], [.025, .64 * r, pine],
      [.27, .4 * r, spruce], [.54, .09 * r, ice]], 9, .21, .93, phase, 3);
    // 覆雪沿上缘铺开，凹口透出下面的青绿针叶。
    m.spin([x, y, z], [[.055, .54 * r, ice], [.129, .59 * r, ice], [.263, .45 * r, snow],
      [.56, .083 * r, snow]], 8, .21, .95, phase + .23, 3);
    const count = 10 - tier;
    for (let j = 0; j < count; j++) {
      const a = TAU * j / count + phase;
      const dx = Math.cos(a), dz = Math.sin(a);
      const l = r * (.84 + .18 * m.noise(tier * 17 + j));
      const falling = .48 + .16 * Math.cos(3 * a - tier);
      m.spray([x + .15 * r * dx, y + .14, z + .15 * r * dz], a, l, -falling, .92 * r, night,
        j % 3 === 2 ? spruce : pine, 6, 1.16);
      m.spray([x + .1 * r * dx, y + .33, z + .1 * r * dz], a + .04, .84 * l, -.8 * falling, .84 * r,
        ice, j % 4 === 2 ? rim : snow, 6, 1.17);
      if ((j + tier) % 4 === 1 && tier < 4) {
        drift(m, [x + .53 * l * dx, y + .088, z + .53 * l * dz], r * .29, a, 6);
      }
    }
  }
}

/** 冻浪的蓝色内洞与雪线沿同一股水流收尖，脊背露出断层，薄冰垂在浪檐下。 */
export function frostCurl(m: Form): void {
  m.spin([0, 0, 0], [[-.22, .47, bed], [.13, .48, melt], [.38, .36, glass]], 8, .14, .96);
  const crest = m.edition ? .27 : 0;
  const curve: P[] = [[.11, .19, .07], [-.39, .47, .09], [-.61, .93, .12], [-.59, 1.43, .14],
    [-.32, 1.91 + crest, .2], [.13, 2.24 + crest, .23], [.61, 2.33 + crest, .16],
    [.98, 2.18 + crest, .12], [1.17, 1.91 + crest, .08], [1.17, 1.71 + crest, .06]];
  const thick = [.3, .47, .46, .39, .34, .28, .216, .144, .071, .012];
  m.sweep(curve, thick, melt, 9, 1.25);
  for (let i = 0; i < 3; i++) {
    const offset = .45 - .39 * i;
    const ridge = curve.map(([x, y, z], k): P => [x - offset * thick[k] * .79,
      y + offset * thick[k], z - (1.12 + .06 * Math.sin(i + k * 1.4)) * thick[k]]);
    m.sweep(ridge, thick.map(r => r * (i === 1 ? .32 : .18)), i === 1 ? glass : rim, 4);
  }
  for (let i = 3; i <= 7; i++) {
    const [x, y, z] = curve[i];
    const r = thick[i];
    drift(m, [x - r * .21, y + r * .91, z - .08], 1.23 * r, i * .83);
  }
  // 长短交替的冰挂和小裂片压在深蓝的内侧弧上。
  for (let i = 0; i < 6; i++) {
    const x = .08 + i * .164;
    const y = 2.16 + crest - .6 * (x - .56) ** 2;
    const drop = .36 + .76 * m.noise(i + 38);
    m.shard([x, y, .077], [x + .03, y - drop, .02], .065, i % 2 ? rim : glass, 4);
  }
  for (let i = 0; i < 6; i++) {
    const t = i * 2.4;
    const x = -.39 + .27 * Math.sin(t), z = .27 * Math.cos(t);
    const h = 1.27 + m.noise(i + 12) * 1.8;
    m.shard([x, .21, z], [x - .47 - .19 * Math.abs(Math.sin(t)), h, z * 2.1],
      .146 + .11 * m.noise(i), i % 3 ? glass : melt);
  }
  for (let i = 0; i < 4; i++) {
    const x = .08 + .13 * i;
    m.shard([x, .095, -.11], [x + .47, .42 + m.noise(i + 71) * .72, -.16 - .2 * Math.sin(i)], .126,
      i === 2 ? glint : glass);
  }
  drift(m, [.29, .24, -.27], .39, .4);
  drift(m, [-.23, .25, -.34], .34, .63);
}
