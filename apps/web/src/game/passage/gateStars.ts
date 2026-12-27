import type { ExpeditionView, SiteView } from "../expedition/types";
import { Shape, type InkBatch } from "../../vfx/weave/InkBatch";
import { SKIES } from "./skies";

const turn = 2 * Math.PI;
const symbols = {
  forest:Shape.Petal, mine:Shape.Crystal, ice:Shape.Snow,
  fungal:Shape.Blossom, ruins:Shape.Star, abyss:Shape.Crescent,
} as const;

/** 门框已有支撑与深度。只在真正能过门时，用目的地的色相和轮廓标出入口。 */
function threshold(ink:InkBatch,frame:ExpeditionView,gate:SiteView,reduced:boolean) {
  const next = gate.destination;
  if (!next) return;
  const dx=gate.x-frame.player.x,dz=gate.z-frame.player.z;
  const distance=Math.hypot(dx,dz);
  if (distance>15 || distance<1.05 || (Math.abs(dx)<1.35 && dz<0 && dz>-3)) return;
  const tint=SKIES[next].glow;
  const fade=Math.min(1,(15-distance)*.26,(distance-1.05)*.68);
  const t = reduced?0:frame.time;
  const n = reduced?3:5;
  for(let i=0;i<n;i++){
    const phase=i/n,alpha=fade*(.69+.24*Math.sin(phase*turn+t*2));
    const a=phase*turn+t*.48, u=Math.sin(a),v=Math.cos(a);
    const r=1.24+.11*Math.sin(phase*turn+t*2.17);
    const x=gate.x+r*u,h=1.24+r*.89*v,z=gate.z+.34+.39*v;
    ink.stamp(symbols[next],x,h,z,.109,.136,-a,tint,alpha);
    if(!reduced) {
      ink.stamp(Shape.Glow,x,h,z,.334,.334,0,tint,alpha*.38);
      const prior=a-.28;
      ink.line(gate.x+r*Math.sin(prior),1.24+r*.89*Math.cos(prior),gate.z+.34+.39*Math.cos(prior),
        x,h,z,.004,.028,tint,.03,0xffecc1,alpha*.82);
    }
  }
}

export function gateStars(ink:InkBatch,frame:ExpeditionView,reduced:boolean) {
  let seen=0;
  for(const gate of frame.sites) {
    if (gate.kind !== "gate" || !gate.destination || gate.status !== "ready") continue;
    threshold(ink,frame,gate,reduced);
    if(++seen===2)break;
  }
}
