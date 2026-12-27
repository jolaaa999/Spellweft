import { Shape, type InkBatch } from "../../../vfx/weave/InkBatch";
import { crest } from "../../relics/crest";
import type { FinaleFrame } from "../types";
import { HONEY, PAPER, rise, tones, unit, type Brush } from "./brush";

const DURATION = .572;
const LAG = .065;
const START = .108;

type Position = {x: number; y: number; z: number};

/** 两个视角的地平线都与 X 轴平行。三道弧垂直于投影后的回程方向铺开。 */
export function flight(f: FinaleFrame, slot: number, upY: number, upZ: number) {
  const side = slot - 1;
  const x = f.hero.x + side * 1.22;
  const y = side ? 2.53 : 3.24;
  const z = f.hero.z + (side ? .61 : .88);
  const dx = x - f.origin.x, dy = y - 1.94, dz = z - f.origin.z;
  const screenY = dz * upZ + dy * upY;
  const length = Math.hypot(dx, screenY);
  const nx = length > .001 ? -screenY / length : 1;
  const ny = length > .001 ? dx / length : 0;
  const width = side * (1.46 + Math.min(1.04, length * .115));
  const spread = width * ny;
  // 远处的守卫仍从真实击败点发出印记。长程先快后慢，使回收端保留足够时间。
  const distanceRate = Math.min(1, 9 / Math.max(1, Math.hypot(dx,dz)));
  return (t: number): Position => {
    const u = unit(t), s = u * u * (3 - 2*u);
    const r = s / (s + (1-s) * distanceRate);
    const bow = 4*u*(1-u);
    return {
      x: f.origin.x + dx*r + nx*width*bow,
      y: 1.94 + dy*r + (2.2 + spread*upY)*bow,
      z: f.origin.z + dz*r + (spread*upZ + .42*Math.sin(u*Math.PI*2))*bow,
    };
  };
}

function ribbon(ink: InkBatch, path: (at: number) => Position, t: number,
    detail: number, tone: number, alpha: number) {
  const n = detail === 2 ? 17 : detail === 1 ? 12 : 7;
  const end = Math.min(1,t);
  const start = Math.max(0,t-.46);
  if (start >= end) return;
  let last = path(start), width = .009, opacity = 0, join = -1, wire = -1;
  for (let i = 1; i <= n; i++) {
    const u = i / n;
    const now = path(start+(end-start)*u);
    const tip = .021 + .102 * u, gain = alpha * u;
    const a = ink.quads;
    ink.line(last.x,last.y,last.z,now.x,now.y,now.z,
      width,tip,tone,opacity,tone,gain,join);
    join = ink.quads > a ? a : -1;
    if (detail) {
      const b = ink.quads;
      ink.line(last.x,last.y,last.z,now.x,now.y,now.z,
        width*.24,tip*.24,HONEY,opacity,PAPER,gain,wire);
      wire = ink.quads > b ? b : -1;
      if (i % 3 === 0) {
        ink.stamp(Shape.Star, now.x, now.y + .15*Math.cos(i), now.z,
          .126, .22, i, PAPER, .82 * gain);
      }
    }
    width = tip;
    opacity = gain;
    last = now;
  }
}

/** 印记沿本局实际顺序落入羽冠。不为缺站的旧局臆造第三枚。 */
export function recover({ ink, frame: f, detail }: Brush) {
  for (let slot = 0; slot < 3 && slot < f.route.length; slot++) {
    const id = f.route[slot];
    const color = tones.get(id);
    if (color === undefined) continue;
    const t = f.reduced ? 1 : (f.progress - START - LAG*slot) / DURATION;
    if (t < 0) continue;
    const path = flight(f,slot,ink.upY,ink.upZ);
    const at = path(t);
    const alpha = rise(0,.09,t);
    const pop = f.reduced ? 0 : rise(.86,1,t)*(1-rise(1,1.15,t));
    if (!f.reduced) {
      ribbon(ink,path,t,detail,color,alpha*(1-rise(1,1.32,t)));
      const radius = .48 + (t-1)*2.8;
      if (pop > 0) ink.stamp(Shape.Circle,at.x,at.y,at.z,radius,radius,0,PAPER,pop);
    }
    const size = (.31 + .145*rise(.23,.88,t)) * (1+.24*pop);
    ink.stamp(Shape.Glow,at.x,at.y,at.z,size*2.2,size*2.2,0,color,alpha*.62);
    crest(ink,id,color,at.x,at.y,at.z,size,alpha,f.reduced ? 0 : f.time,detail>0);
  }
}
