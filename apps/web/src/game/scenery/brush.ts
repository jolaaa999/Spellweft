import { TAU, type Form, type Paint, type P } from "../landmarks/realmForm";

export const juniper: Paint = [0x102934, 0x326653, 0x75a06c, "leaf"];
export const lime: Paint = [0x24443c, 0x78a34c, 0xdace75, "leaf"];
export const peat: Paint = [0x161e33, 0x345249, 0x718358, "stone"];
export const shale: Paint = [0x17192d, 0x434961, 0x788294, "stone"];
export const porcelain: Paint = [0x373047, 0xad9186, 0xe0ce9d, "stone"];
export const copper: Paint = [0x271726, 0x9e5334, 0xe89153, "metal"];
export const tarnish: Paint = [0x102631, 0x316469, 0x78aa98, "metal"];
export const blossom: Paint = [0x762a39, 0xde644c, 0xffbe7e, "leaf"];
export const amber: Paint = [0x773223, 0xdb783a, 0xffdc8b, "crystal"];
export const snow: Paint = [0x43598e, 0x8abed5, 0xebfaff, "ice"];
export const aquamarine: Paint = [0x1b4465, 0x47adbb, 0xb1ebe6, "ice"];
export const lagoon: Paint = [0x164556, 0x42aca2, 0xbaf1c9, "crystal"];
export const lilac: Paint = [0x362043, 0x925596, 0xf2a5ca, "leaf"];
export const coral: Paint = [0x361736, 0x993d72, 0xf38ba3, "crystal"];
export const amethyst: Paint = [0x1a1838, 0x4b3877, 0x9176bd, "crystal"];
export const pearl: Paint = [0x573657, 0xc6888f, 0xffdcaf, "crystal"];

/** 提亮枝梢、果实与灯珠。物体固连于枝头，位置固定，不与拾取物共用悬浮效果。 */
export function bud(m: Form, p: P, radius: number, color: Paint, height = radius): void {
  m.spin(p, [[-height, .23 * radius, color], [-.13 * height, radius, color],
    [.62 * height, radius * .81, color], [height, radius * .29, color]], 5, .046);
}

/** 共享矿物底座，在岩顶真实中心下沉一段，遮住有起伏的斜面。 */
export function socket(m: Form, foot: Paint, cap: Paint, width = .39): void {
  m.spin([0, 0, 0], [[-.24, width * .84, foot], [.033, width, foot],
    [.14, width * .76, cap, -.023, .016]], 6, .19, .78, TAU * .074);
}
