import type { ExpeditionBiome as Biome, ExpeditionPoint as Point } from "../expedition/types";
import { Shape, type InkBatch } from "../../vfx/weave/InkBatch";
import { SKIES } from "./skies";

const TAU=Math.PI*2;
const accents:Record<Biome, Shape>={
  forest:Shape.Petal, ice:Shape.Snow, mine:Shape.Crystal,
  fungal:Shape.Pearl, ruins:Shape.Star, abyss:Shape.Crescent,
};

export interface Arrival extends Point { time:number; area:Biome; from?:Biome }

/** 最先落下的是旧地区的余辉，最后一圈切换到新域。全部按模拟时钟取样，不在存档里增加状态。 */
export function land(ink: InkBatch, mark: Arrival, seconds: number, rich:boolean, reduced:boolean) {
  const k = (seconds-mark.time)/1.04;
  if (k<0 || k>=1) return;
  const place=mark.area, tint=SKIES[place].glow;
  const r=reduced ? 1.2 : .83+1.31*(1-(1-k)**3);
  const n=rich&&!reduced?10:6, alpha=(1-k)**1.25;
  const rotation=reduced ? 0 : k*.68;
  for (let i=0;i<n;i++){
    const t=i*TAU/n+rotation;
    const x=mark.x+r*Math.sin(t),z=mark.z+r*Math.cos(t);
    const prev=i%2===0&&mark.from;
    const pigment=prev?SKIES[prev].glow:tint;
    const h=reduced?.12:.127+.42*Math.sin(Math.PI*k)*(1+.3*Math.cos(5*t));
    const signal=alpha*(prev?.52:.8);
    ink.stamp(accents[prev||place],x,h,z,.148,.087,-t,pigment,signal);
    if (rich && !reduced) {
      ink.stamp(Shape.Glow,x,h,z,.36,.24,-t,pigment,.39*signal);
      ink.line(mark.x+Math.sin(t-.22)*(r-.22),.118,mark.z+Math.cos(t-.22)*(r-.22),
        x,h,z,.008,.033,pigment,0,0xffefbc,signal);
    }
  }
}
