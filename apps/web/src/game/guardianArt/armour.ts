import { forgeVane, type Hinges } from "./regalia";
import {
  Foundry, TAU, basalt, brass, edge, gilt, heart, joint, light, lilac, rune, violet, voidInk,
  type Ink, type Point,
} from "./foundry";

/** 残缺的背轮。三块刻度石之间都有能透出背景的间隔。 */
function dial(m: Foundry, hinges: Hinges) {
  const cy = .655;
  for (const [from, to, segments] of [[-.94, -.435, 5], [-.399, .353, 8], [.409, .92, 5]]) {
    m.arc(cy, from, to, segments, [
      [1.16, .515, joint, .1], [1.16, .329, brass, .22], [1.19, .304, gilt, .65],
      [1.215, .331, basalt, .35], [1.312, .329, violet, .66],
      [1.35, .324, gilt, .62], [1.35, .488, brass, .28], [1.32, .52, gilt, .49],
      [1.16, .515, brass, .17],
    ]);
    for (const angle of [from, to]) {
      const p = (r: number, z: number): Point => [Math.sin(angle) * r, cy + Math.cos(angle) * r, z];
      m.relief(brass, p(1.25, .401), [p(1.16, .329), p(1.35, .324), p(1.35, .49), p(1.16, .515)], .31);
    }
    for (let i = 1; i < segments; i++) {
      const angle = from + (to - from) * i / segments;
      m.arc(cy, angle - .008, angle + .008, 1, [[1.21, .316, rune, .67], [i % 2 ? 1.253 : 1.286, .316, rune, .91]]);
    }
  }
  for (const angle of [-.78, 0, .78]) {
    m.arc(cy, angle - .125, angle + .125, 3, [
      [1.1, .548, joint, .14], [1.1, .27, brass, .45], [1.125, .246, gilt, .8], [1.36, .246, gilt, .57],
      [1.393, .28, gilt, .82], [1.393, .54, brass, .42], [1.34, .57, gilt, .58], [1.1, .548, joint, .21],
    ]);
    m.arc(cy, angle - .097, angle + .097, 3, [[1.148, .231, violet, .44], [1.352, .23, lilac, .32]]);
    const x = Math.sin(angle) * 1.25, y = cy + Math.cos(angle) * 1.25;
    const stones = m.count;
    m.jewel(rune, [x, y, .212], .116, .114, .044, angle === 0);
    m.jewel(rune, [x, y, .57], .106, .114, -.048, true);
    hinges.crown.push(forgeVane(m, x, y, stones));
  }
}

/** 胸口嵌入悬星。背面是较小的能量封印，从玩家南侧袭来也能辨识阶段。 */
function engine(m: Foundry, front: boolean) {
  const d = front ? 1 : -1, s = front ? 1 : .84, y = front ? .411 : .36;
  const r = (a: number) => a * s;
  const z = (a: number) => d * (-.43 + (a + .43) * s);
  m.arc(y, 0, TAU, 12, [
    [r(.58), z(-.278), joint, .17], [r(.55), z(-.461), basalt, .44],
    [r(.508), z(-.536), brass, .16], [r(.472), z(-.608), gilt, .8],
    [r(.433), z(-.612), edge, .4], [r(.409), z(-.592), joint, .15],
    [r(.383), z(-.643), violet, .57], [r(.335), z(-.664), lilac, .64],
    [r(.32), z(-.625), joint, .3], [r(.261), z(-.61), voidInk, .15], [0, z(-.626), heart, .23],
  ]);
  for (let i = 0; i < 12; i++) {
    const a = TAU * (i + .5) / 12;
    m.arc(y, a - .053, a + .053, 1, [[r(.34), z(-.674), rune, .75], [r(.38), z(-.664), rune, .51]]);
  }
  m.jewel(heart, [0, y, z(-.722)], r(.286), r(.326), d * .121, true);
  m.jewel(light, [0, y, z(-.852)], r(.133), r(.191), d * .031, true);
  const orbit: Point[] = [];
  const segments = front ? 16 : 12;
  for (let k = 0; k <= segments; k++) {
    const a = TAU * k / segments;
    orbit.push([r(.515) * Math.cos(a), y + r(.072 * Math.sin(a) + .062 * Math.cos(a)), z(-.726 - .162 * Math.sin(a))]);
  }
  m.trace(rune, .02, orbit, .86);
}

function cuirass(m: Foundry) {
  m.shell(0, 0, [
    [-.49, .165, .215, joint], [-.39, .429, .325, basalt], [-.31, .479, .32, brass],
    [-.26, .484, .333, gilt], [-.24, .47, .33, basalt], [-.14, .56, .364, joint],
    [.024, .63, .387, basalt], [.098, .664, .401, violet], [.355, .816, .456, basalt],
    [.61, .834, .43, violet], [.747, .766, .428, lilac], [.799, .686, .416, joint], [.89, .54, .309, basalt],
  ], 14);
  engine(m, false);
  engine(m, true);
  for (const s of [-1, 1]) {
    // 缺口胸甲和下垂的锁片，各自有厚度和一圈深色收边。
    m.relief(basalt, [s * .512, .747, -.478], [
      [s * .021, .853, -.52], [s * .403, .825, -.493], [s * .803, .986, -.229],
      [s * .932, .816, -.217], [s * .727, .477, -.402], [s * .463, .387, -.541],
    ]);
    m.trace(gilt, .103, [[0, .75, -.682], [s * .212, .868, -.593], [s * .496, .78, -.52],
      [s * .64, .55, -.409], [s * .886, .681, -.36]]);
    m.trace(edge, .025, [[s * .12, .86, -.644], [s * .212, .906, -.605],
      [s * .519, .809, -.532], [s * .675, .581, -.433]]);
    m.jewel(gilt, [s * .582, .748, -.537], .046, .055, .019);
    m.trace(brass, .092, [[0, -.35, -.497], [s * .22, -.027, -.603], [s * .412, .103, -.556],
      [s * .584, -.046, -.346]]);
    m.trace(edge, .024, [[0, -.241, -.528], [s * .184, .023, -.623], [s * .399, .144, -.577]]);
  }
  m.jewel(gilt, [0, -.16, -.535], .19, .293, .099);
  m.jewel(rune, [0, -.139, -.643], .078, .121, .039);
  m.jewel(gilt, [0, .826, -.662], .171, .152, .06);
  m.jewel(rune, [0, .84, -.724], .087, .082, .025);
}

function helmet(m: Foundry) {
  m.shell(0, .01, [
    [.815, .292, .265, joint], [.958, .47, .353, basalt], [1.178, .511, .382, violet],
    [1.331, .435, .32, violet], [1.404, .204, .14, lilac], [1.438, .046, .036, violet],
  ], 12);
  // 黑釉的面罩后缩，眉弓和眼缘真正遮住侧面的发光面。
  m.shell(0, -.282, [[.932, .269, .173, voidInk], [1.052, .414, .244, voidInk],
    [1.201, .387, .227, voidInk], [1.304, .278, .149, joint]], 12);
  for (const s of [-1, 1]) {
    m.relief(heart, [s * .192, 1.125, -.557], [
      [s * .088, 1.066, -.544], [s * .143, 1.151, -.54], [s * .29, 1.214, -.431],
      [s * .258, 1.122, -.487], [s * .195, 1.086, -.514],
    ], .94);
    m.trace(light, .036, [[s * .129, 1.101, -.56], [s * .193, 1.139, -.564], [s * .255, 1.17, -.508]], .9);
    m.relief(brass, [s * .22, 1.339, -.483], [
      [0, 1.191, -.559], [s * .186, 1.315, -.475], [s * .32, 1.291, -.391],
      [s * .461, 1.183, -.31], [s * .508, 1.398, -.127], [s * .375, 1.348, -.259],
      [s * .294, 1.479, -.265], [s * .161, 1.394, -.434], [0, 1.44, -.465],
    ]);
    m.trace(gilt, .057, [[0, 1.205, -.583], [s * .174, 1.337, -.513],
      [s * .309, 1.313, -.423], [s * .461, 1.197, -.33], [s * .51, 1.39, -.138]]);
    m.trace(lilac, .091, [[s * .453, 1.158, -.253], [s * .43, 1.031, -.361],
      [s * .303, .919, -.469], [0, .895, -.528]]);
    m.trace(gilt, .036, [[s * .23, 1.371, .262], [s * .307, 1.267, .298], [s * .338, 1.058, .311]]);
  }
  m.jewel(gilt, [0, 1.381, -.501], .151, .233, .093);
  m.jewel(rune, [0, 1.393, -.603], .098, .153, .051);
  m.jewel(rune, [0, 1.232, .408], .09, .114, -.047, true);
}

const verdigris: Ink = [0x163538, 0x377572, 0x94c7a0, 0x263237, 0x647054, 0xbda75c];

function shoulder(m: Foundry, s: number) {
  const x = .996 * s;
  m.shell(x, 0, [
    [.29, .263, .284, joint], [.326, .448, .43, voidInk], [.377, .53, .531, brass],
    [.431, .547, .549, gilt], [.466, .521, .528, edge], [.496, .505, .505, basalt],
    [.69, .475, .47, violet], [.86, .371, .408, lilac, -.032 * s],
    [.974, .284, .286, violet, -.082 * s], [1.008, .165, .181, basalt, -.119 * s],
  ], 12, .132);
  m.pauldronBand(x - .231 * s, s);
  // 外侧纹章与正面螺旋纹在两种朝向都可见。
  m.trace(rune, .039, [
    [x - s * .104, .611, -.497], [x - s * .017, .765, -.49], [x + s * .168, .689, -.466],
    [x + s * .069, .574, -.521], [x - s * .01, .643, -.533], [x + s * .033, .67, -.515],
  ]);
  m.trace(verdigris, .092, [[x + .488 * s, .512, -.113], [x + .47 * s, .686, -.067],
    [x + .35 * s, .845, -.05], [x + .211 * s, .938, -.015]]);
  m.jewel(verdigris, [x, .666, .49], .197, .183, -.044);
  m.jewel(rune, [x, .665, .545], .087, .089, -.029, true);
  m.trace(voidInk, .018, [[x + s * .248, .832, -.319], [x + s * .221, .736, -.409],
    [x + s * .298, .688, -.395], [x + s * .302, .585, -.422]], .36);
}

function ivy(m: Foundry) {
  const stem: Ink = [0x18272e, 0x375130, 0x6c8743];
  const leaf: Ink = [0x183328, 0x558042, 0xc2d268];
  const stalk: Point[] = [[.84, 1.024, .011], [.997, 1.031, -.13], [1.151, .953, -.21],
    [1.261, .836, -.28], [1.37, .675, -.31], [1.448, .512, -.325]];
  m.trace(stem, .038, stalk);
  for (let i = 1; i < stalk.length - 1; i++) {
    const [x, y, z] = stalk[i], s = i % 2 === 0 ? 1 : -1;
    m.relief(leaf, [x + s * .066, y - .036, z - .074], [[x, y, z], [x + s * .039, y + .033, z - .062],
      [x + s * .135, y - .068, z - .109], [x + s * .032, y - .092, z - .057]]);
  }
}

export function forgeArmour(hinges: Hinges = { crown:[], plates:[] }) {
  const m = new Foundry();
  dial(m, hinges);
  cuirass(m);
  helmet(m);
  for (const side of [-1,1]) {
    const start = m.count;
    shoulder(m, side);
    if (side === 1) ivy(m);
    hinges.plates.push({ start, end:m.count, side });
  }
  return m;
}
