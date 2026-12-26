import type { Knot, Tool, V } from "../../visual/folio/sculpt";
import { gold, metal, mix, small, tau } from "../../visual/folio/creatures/carving";

/** 带脊的双面叶片。length 由两端决定，width 是半幅，向背面鼓起的厚度取局部叶宽的四分之一。 */
export function plume(t: Tool, root: V, tip: V, width: number, base: number, edge: number, bow = .03) {
  const dx = tip[0] - root[0], dy = tip[1] - root[1], dz = tip[2] - root[2];
  const span = Math.hypot(dx, dy) || 1;
  t.surface(8, 6, (u, v) => {
    const r = Math.sin(Math.PI * v);
    const w = width * Math.sin(tau * u) * r ** .7 * (1.3 - .56 * v);
    const depth = r * (bow + width * .27 * Math.cos(tau * u));
    return [root[0] + dx * v + w * dy / span, root[1] + dy * v - w * dx / span, root[2] + dz * v + depth];
  }, (u, v) => mix(base, edge, v * v + .21 * Math.abs(Math.cos(tau * u))), { sharp: .39 });
}

/** 竖直的金属圈。接缝重合，让体积和高光沿周向连续。 */
export function hoop(t: Tool, [x, y, z]: V, rx: number, ry: number, width: number, tone = gold, tilt = 0) {
  const knots: Knot[] = [];
  for (let i = 0; i <= 24; i++) {
    const a = tau * i / 24;
    knots.push([x + rx * Math.sin(a), y + ry * Math.cos(a), z + tilt * Math.cos(a), width]);
  }
  t.stem(knots, tone, { ...metal, seg: 6 });
}

/** 分色玻璃、顶端的小亮点和黄铜束口。 */
export function seed(t: Tool, [x, y, z]: V, r: number, shell: number, core: number) {
  t.oval([x, y, z], [r, 1.26 * r, r], (_, v) => mix(core, shell, Math.abs(v - .38) * 1.73),
    { seg: 9, rows: 6, glow: .45, sharp: .3 });
  t.oval([x - .29 * r, y + .4 * r, z + .88 * r], [.21 * r, .34 * r, .15 * r], 0xfff5dc,
    { ...small, glow: .84 });
  t.stem([[x, y + r, z, r * .7], [x, y + 1.27 * r, z, r * .32]], gold, { ...metal, seg: 8 });
}
