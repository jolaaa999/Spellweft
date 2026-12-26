import type { Point } from "../forestGrowth";
import { Relief, type Condition } from "./metalwork";

/** 罗盘东西两侧的弧形分度尺，留出石印原有的两枚宝石和指针。 */
export function compass(b: Relief): void {
  const at = (a: number, r: number, h: number): Point => [Math.cos(a) * r - 3, h, Math.sin(a) * r];
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const a = s * (.086 + i * .05), c = a + s * .05;
      const lift = (n: number) => .158 - n * .016;
      const h = lift(i), k = lift(i + 1);
      b.quad(at(a, 3.19, 0), at(c, 3.19, 0), at(c, 3.125, k), at(a, 3.125, h), 0x221e28, 0x87603d);
      b.quad(at(a, 3.125, h), at(c, 3.125, k), at(c, 3.087, k + .022), at(a, 3.087, h + .022),
        0xae6b39, 0xffdd88);
      b.quad(at(a, 3.087, h + .022), at(c, 3.087, k + .022), at(c, 2.898, k), at(a, 2.898, h),
        0x1f2e36, i % 2 ? 0x425960 : 0x4b7272);
      b.quad(at(a, 2.898, h), at(c, 2.898, k), at(c, 2.866, 0), at(a, 2.866, 0), 0xbf9a54, 0x362429);
      b.tri(at(a, 3.102, h + .036), at(a + s * .015, 3.102, h + .031),
        at(a + s * .007, i % 2 ? 2.98 : 2.894, h + .02), 0xffebaa, 0xb47942);
    }
    b.tri(at(s * .086, 3.147, .158), at(s * .086, 2.886, .14), [.15, .068, 0], 0xdfac5f, 0x673a2b);
  }
}

/** 铜杆穿过旗面横档，折起的双尾与绣在布上的金箭朝向同一出口。 */
export function pennant(b: Relief): void {
  b.lathe([[0, .32, 0x132f2c], [.09, .29, 0x425b50], [.113, .282, 0x68482f],
    [.136, .276, 0xebbd69], [.172, .215, 0x735236], [.22, .175, 0x123732], [.39, .086, 0x4c7667],
    [.43, .096, 0xffd576], [.46, .055, 0x855236], [1.61, .043, 0xf7ae51]], .83, 6);
  b.taper([[-.617, 1.465, 0, .038], [0, 1.51, 0, .048], [.165, 1.51, 0, 0]], 0xad6834, 0xffdc87);
  b.jewel(-.608, 1.462, 0, .065, .078, 0xc78334, 0xffea93);
  b.jewel(0, 1.654, 0, .105, .207, 0x5dd186, 0xfff5ab);
  // 旗面沿纵轴折一道明暗脊，底部叉口透出后景。
  const a: Point = [-.075, 1.47, -.012], c: Point = [-.3, 1.455, -.09], d: Point = [-.524, 1.43, -.02];
  const left: Point = [-.14, .48, .105], mid: Point = [-.382, .72, .005], right: Point = [-.61, .57, .1];
  b.quad(left, mid, c, a, 0x164137, 0x33b477);
  b.quad(mid, right, d, c, 0x0b282a, 0x177451);
  b.quad(left, [-.172, .51, .099], [-.108, 1.47, -.03], a, 0xcd7b3b, 0xffdd75);
  b.quad(right, [-.58, .59, .085], [-.49, 1.43, -.037], d, 0xc87b36, 0xffdd75);
  b.tri([-.336, 1.125, -.096], [-.165, .988, -.04], [-.31, 1.355, -.097], 0xd5792f, 0xfff5b8);
  b.tri([-.336, 1.125, -.096], [-.497, 1.01, -.047], [-.31, 1.355, -.097], 0xffcf69, 0xfffee0);
  b.jewel(-.349, .905, -.073, .064, .106, 0xa6ed79, 0xfff4b1);
  for (const [x, h] of [[-.142, .488], [-.602, .576]]) {
    b.taper([[x, h, .101, .026], [x - .022, h - .067, .101, .038], [x - .03, h - .188, .11, 0]],
      0x7e4333, 0xe2ac58);
  }
}

/** 从破开的黑曜石伸出倒钩状双角，击败守卫时只留下断茬。 */
export function antler(b: Relief, state: Condition): void {
  const spent = state === "spent";
  b.lathe([[0, .62, 0x140f21], [.16, .564, 0x552b39], [.26, .444, 0x201c2d],
    [.296, .463, spent ? 0x54424a : 0xf44527], [.43, .38, 0x251727], [.438, 0, 0x432d3a]], .65, 7);
  b.taper([[.024, .12, 0, .33], [.25, .562, .028, .255], [.37, .72, .018, .19]],
    0x271723, spent ? 0x70534e : 0xc5452c);
  if (spent) return;
  b.taper([[.24, .56, .028, .245], [.42, .85, .009, .193], [.415, 1.27, .083, .137],
    [.13, 1.665, .18, .072], [-.21, 1.84, .24, 0]], 0x2c1b2c, 0xcf7445);
  b.taper([[.375, .836, .03, .149], [.716, 1.142, 0, .096], [.8, 1.506, -.054, 0]], 0x37152b, 0xffae63);
  b.taper([[.29, .59, -.09, .094], [-.052, .878, -.07, .15], [-.25, 1.302, .026, 0]], 0x530e22, 0xff5534);
  b.jewel(.137, .458, -.307, .14, .241, 0xeb260e, 0xffef69, .055);
}

/** 观测台的紫金月弧。外沿和内沿共用截面，环内留空，解析后移去星核。 */
export function astrolabe(b: Relief, state: Condition): void {
  b.lathe([[0, .506, 0x212336], [.09, .432, 0x695476], [.118, .453, 0xffd989],
    [.165, .4, 0x371d49], [.241, .258, 0x7c5895], [.282, .23, 0xffd378], [.29, 0, 0x80583b]], .74);
  const rim = (i: number, r: number, dz: number): Point => {
    const a = -.92 + i * 4.98 / 16;
    return [Math.sin(a) * r, .914 + Math.cos(a) * r, .24 * Math.cos(a) + dz];
  };
  for (let i = 0; i < 16; i++) {
    const r = (k: number) => .622 - Math.sin(k * Math.PI / 16) * .22;
    b.quad(rim(i, .653, 0), rim(i + 1, .653, 0), rim(i + 1, .625, -.072), rim(i, .625, -.072),
      0x8f593f, 0xffe592);
    b.quad(rim(i, .625, -.072), rim(i + 1, .625, -.072), rim(i + 1, r(i + 1), -.067), rim(i, r(i), -.067),
      0x412553, i % 3 === 0 ? 0xe3b6ef : 0x9961bd);
    b.quad(rim(i, r(i), -.067), rim(i + 1, r(i + 1), -.067), rim(i + 1, r(i + 1) - .037, 0),
      rim(i, r(i) - .037, 0), 0xffdf8b, 0x85513d);
    if (i === 4 || i === 8 || i === 12) {
      const p = rim(i, .525, -.085);
      b.jewel(...p, .044, .062, 0xfabc64, 0xfffbcd);
    }
  }
  if (state === "spent") return;
  b.jewel(-.113, .932, 0, .182, .35, 0xce75f9, 0xfffbdb);
  b.taper([[-.472, .93, 0, .008], [-.113, .932, -.08, .077], [.252, .93, 0, 0]], 0x995339, 0xffdf8d);
}
