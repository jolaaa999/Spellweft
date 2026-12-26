import type { Point } from "../forestGrowth";
import { Relief, TAU, type Condition } from "./metalwork";

/** 深色母岩包裹矿晶下半部。腰棱、断面与倾斜的六面晶尖分开着色。 */
export function vein(b: Relief, state: Condition): void {
  const spent = state === "spent";
  b.lathe([[0, .59, 0x182432], [.104, .613, 0x574646], [.217, .54, 0x354355],
    [.225, 0, spent ? 0x172335 : 0x457faa]], .64, 7);
  for (let i = 0; i < 11; i++) {
    const a = i * TAU / 11, size = .094 + .052 * (i % 3);
    b.jewel(Math.cos(a) * .5, size * .89, Math.sin(a) * .284, size, size * .89,
      i % 3 === 0 ? 0x76503b : 0x303344, i % 3 === 0 ? 0xe3a75c : 0x898088, -.064);
  }
  for (const [x, z, w, h, lean] of [[-.37, -.082, .16, .86, -.214], [-.044, .089, .259, 1.341, .063],
    [.293, -.022, .174, .965, .224], [.054, -.218, .128, .684, .044]]) {
    const rim = (i: number, top: boolean): Point => {
      const a = (i + .18) * TAU / 6;
      const y = spent ? .258 + w * Math.sin(a) * .26 : h * (.72 + .11 * Math.sin(a));
      return [x + w * Math.cos(a) + (top ? lean * y / h : 0), top ? y : .134, z + w * Math.sin(a) * .83];
    };
    for (let i = 0; i < 6; i++) {
      const a = rim(i, true), c = rim(i + 1, true);
      const light = [.6, .81, .94, .63, 1.04, .79][i];
      b.quad(rim(i, false), rim(i + 1, false), c, a, 0x09182e, spent ? 0x485368 : 0x49c4f7, light);
      b.tri(a, c, spent ? [x, .215, z] : [x + lean, h, z], spent ? 0x63585a : 0x83ddff,
        spent ? 0x1b252f : 0xfff8da, light);
    }
    if (!spent) {
      const a = rim(4, true), c = rim(5, true);
      const glint: Point = [x + lean * .62, .59 * h, z - w * .935];
      b.tri(a, c, [x + lean * .42, .27, z - w * .865], 0xe8feff, 0x3876ba, .8);
      b.tri(a, glint, [a[0] + .018, a[1] - .024, a[2] - .018], 0xe3fafb, 0xffffff);
      b.tri(glint, [x + lean * .47, .45 * h, z - w * .965],
        [c[0], c[1] * .846, c[2] - .026], 0x6290c1, 0xe5faff);
    }
  }
}

/** 封印宝库。箱盖绕后沿铰链翻起，封条随盖体抬走，空箱内有独立的衬底。 */
export function coffer(b: Relief, state: Condition): void {
  const open = state === "spent", guarding = state === "guarded";
  const ends: Point[] = [[-.672, 0, -.35], [.672, 0, -.35], [.672, 0, .35], [-.672, 0, .35]];
  const corner = (i: number, y: number, s = 1): Point => [ends[i][0] * s, y, ends[i][2] * s];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    for (const [lo, hi, a, c] of [[0, .069, 0x241826, 0xc4935c], [.069, .238, 0x602c25, 0x9c5038],
      [.238, .403, 0x4a262d, 0x8c4333], [.403, .47, 0x804326, 0xf5ae56]]) {
      b.quad(corner(i, lo), corner(j, lo), corner(j, hi), corner(i, hi), a, c, i % 2 ? .66 : .95);
    }
    b.quad(corner(i, .47), corner(j, .47), corner(j, .47, .835), corner(i, .47, .835), 0xfbd576, 0xad663b);
    b.quad(corner(i, .47, .835), corner(j, .47, .835), corner(j, .133, .835), corner(i, .133, .835),
      0x692e38, 0x190f21);
  }
  b.quad(corner(0, .134, .835), corner(1, .134, .835), corner(2, .134, .835), corner(3, .134, .835), 0x271628);
  const hinge = open ? -1.78 : 0;
  const lid = (x: number, y: number, z: number): Point => [x,
    .47 + y * Math.cos(hinge) + (z - .35) * Math.sin(hinge),
    .35 - y * Math.sin(hinge) + (z - .35) * Math.cos(hinge)];
  const arc = (x: number, i: number, r = .356): Point =>
    lid(x, r * Math.sin(Math.PI * i / 7) * .86, -r * Math.cos(Math.PI * i / 7));
  for (let i = 0; i < 7; i++) {
    const light = .57 + .46 * Math.sin((i + .5) * Math.PI / 7);
    b.quad(arc(-.677, i), arc(.677, i), arc(.677, i + 1), arc(-.677, i + 1), 0x73342a, 0xb45f39, light);
    for (const s of [-1, 1]) {
      b.tri(arc(s * .677, i), arc(s * .677, i + 1), lid(s * .677, 0, 0), 0xba7541, 0x5b2f29);
      b.quad(arc(s * .422, i, .375), arc(s * .562, i, .375), arc(s * .562, i + 1, .375),
        arc(s * .422, i + 1, .375), 0xb57837, 0xffdf85, light);
    }
  }
  for (const s of [-1, 1]) {
    b.quad([s * .422, .023, -.36], [s * .562, .023, -.36], [s * .562, .47, -.36], [s * .422, .47, -.36],
      0x955427, 0xffd477);
    b.jewel(s * .492, .25, -.369, .041, .047, 0x764335, 0xffe8a1);
  }
  if (open) {
    b.quad(lid(-.668, 0, -.35), lid(.668, 0, -.35), lid(.668, 0, .35), lid(-.668, 0, .35), 0x783744, 0x29132b);
    for (let i = 0; i < 4; i++) {
      const a = ends[i], c = ends[(i + 1) % 4];
      b.quad(lid(a[0], -.014, a[2]), lid(c[0], -.014, c[2]), lid(c[0] * .887, -.015, c[2] * .78),
        lid(a[0] * .887, -.015, a[2] * .78), 0xb37945, 0xffca76);
    }
  } else {
    b.jewel(0, .468, -.39, .192, .261, guarding ? 0xe73916 : 0xffb42e, 0xffebb3);
    b.jewel(0, .468, -.515, .087, .145, guarding ? 0x880924 : 0x68271c, guarding ? 0xe14213 : 0xffdb51);
    b.jewel(0, .504, -.584, .046, .05, 0x1b1018, 0x2c1124);
    b.tri([-.045, .391, -.594], [.045, .391, -.594], [0, .515, -.59], 0x261320);
  }
}

/** 兽爪从炭化的卵壳边缘向内收，惊动后脊背透红，清剿后只剩焦壳。 */
export function clutch(b: Relief, state: Condition): void {
  const spent = state === "spent", hot = state === "guarded";
  b.lathe([[0, .58, 0x201922], [.105, .653, 0x513644], [.26, .586, 0x513129], [.32, .438, 0xbc8357],
    [.211, .314, 0x311423], [.19, 0, hot ? 0xf63814 : 0x201424]], .705, 9);
  for (const s of [-1, 1]) {
    b.taper([[s * .44, .134, -.048, .153], [s * .574, .402, .005, .141],
      [s * .535, .661, .078, .09], [s * .298, .899, .149, 0]], 0x582732, spent ? 0x846661 : 0xf3c380);
    b.taper([[s * .257, .113, -.302, .099], [s * .293, .332, -.307, .085],
      [s * .181, .528, -.3, 0]], 0x432332, 0xbd7d57);
  }
  if (spent) return;
  const glow = hot ? 0xfa3319 : 0xb04723;
  b.jewel(0, .579, .044, .298, .504, glow, hot ? 0xffe480 : 0xff9652);
  b.jewel(0, .584, -.189, .128, .215, hot ? 0xffffc6 : 0xdf801e, 0xffed8a);
  b.jewel(0, .591, -.284, .046, .151, 0x230d22, 0x542222);
}
