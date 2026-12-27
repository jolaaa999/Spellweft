import type { LinkFrame } from "../../game/draft/resonance/types";
import { Shape, type InkBatch } from "./InkBatch";
import { etchOf, inkFor, TAU } from "./SpellInk";

type Pen = ReturnType<typeof inkFor>;

/** 只给已飞离杖尖的高档弹画翼。每条主翼扣合当前元素，副翼取实际另一种共鸣色。 */
export function plumage(b: InkBatch, chord: LinkFrame, pen: Pen, element: string, linked: boolean,
                        x: number,y: number,z: number, angle: number, size: number, width: number,
                        phase: number): void {
  const { tier,charge } = chord;
  const rim = inkFor(chord.element === element ? chord.accent : chord.element);
  const forward = Math.cos(angle), vertical = Math.sin(angle);
  const flare = tier === 3 ? charge : 0;
  const flow = TAU * phase * .72;
  for (let side=-1; side<=1; side+=2) {
    const beat = Math.sin(flow+.35*side);
    const back = size*(.83+.31*tier+.12*beat+.34*flare);
    const spread = side*size*(width*.53+.39+.15*tier+.177*beat+.16*flare);
    const u = -back*forward-spread*vertical, v = -back*vertical+spread*forward;
    const dx = x+u, dy = y+v*b.upY, dz = z+v*b.upZ;
    const lean = angle-side*(.21+.152*beat+.12*flare);
    const span = size*(.71+.17*tier+.079*beat+.16*flare);
    const mark = tier > 1 ? Shape.Pinion : etchOf(pen);
    const color = linked ? (side < 0 ? 0xffda73 : pen.glint) : tier > 1 ? rim.ink : pen.light;
    // 翎片局部上下不对称，下翼在切线方向上反转。
    b.stamp(mark,dx,dy,dz,span,span*.411,lean+(side<0 && tier>1 ? Math.PI : 0),
      color,.814,false,phase+side*.19);
    if (tier === 1) continue;
    const wing = lean-side*(.17+.14*flare);
    b.stamp(etchOf(pen),dx,dy,dz,span*.84,span*.259,wing,pen.light,.86,false,phase);
    if (tier === 3) {
      const tx = dx-span*.79*Math.cos(lean), tip = span*.79*Math.sin(lean);
      const shine = size*(.36+.17*beat+.32*flare);
      b.stamp(Shape.Flare,tx,dy-tip*b.upY,dz-tip*b.upZ,shine,shine*.75,lean+side*.51,
        rim.light,.67+.17*beat+.13*flare,false,phase);
    }
  }
}
