import type { JourneyReadout } from "../expedition/readout";
import type { ExpeditionPoint as Point } from "../expedition/types";
import { Shape, type InkBatch } from "../../vfx/weave/InkBatch";

import type { GuideMode } from "../fieldPreferences";

export function allowsLights(j: JourneyReadout | undefined, mode: GuideMode, danger: boolean): j is JourneyReadout {
  if (!j || mode === "none" || danger || j.mode === "duel" || j.mode === "boss" ||
      j.choosing || j.hazard !== undefined || j.path.length < 3 || j.metres < 3) return false;
  if (j.tracker) return j.tracker === j.targetId;
  if (mode === "tracked") return false;
  // 寻踪阶段不把人引到尚未开放的猎场。优先指向能交互的机关。
  const objective = j.entries.find(entry => entry.id === j.targetId);
  return !!objective && (objective.state === "ready" || objective.state === "active");
}

/** 锚点来自正式地图的寻路结果。以终点倒数定位，玩家前进一步时光点不会整排跳动。 */
export function guideFlight(ink: InkBatch, route: JourneyReadout, player: Point, time: number,
    rich: boolean, reduced: boolean) {
  const path = route.path;
  const count = Math.min(path.length - 1, rich ? 11 : 8);
  const moment = reduced ? 0 : time;
  const chosen = !!route.tracker;
  const bright = chosen ? 0xbdefff : 0xffe5a0;
  const soft = chosen ? 0x59c4f7 : 0xf9b860;
  const target = route.entries.find(e => e.id === route.targetId);
  const trial = target?.kind === "trial" && target.state === "active";
  for (let i=0; i<count; i++) {
    const a=path[i], b=path[i+1], end=path.length-i-1;
    if (Math.abs(b.x-a.x)+Math.abs(b.z-a.z)>1.01) break;
    const d2=(player.x-a.x)**2+(player.z-a.z)**2;
    if (d2<2.15 || d2>110 || (trial && end<3)) continue;
    const phase=moment*3.7+end*.88;
    const pulse=reduced ? .55 : (.5 + .5*Math.cos(phase))**3;
    const interior=Math.min(1,(d2-2.15)/3, (.5+count-i)/3.5);
    const gain=interior*(chosen ? .83 : .66)*(trial ? .65 : 1);
    const signal=gain*(.42+.58*pulse);
    const x=a.x+(b.x-a.x)*.22, z=a.z+(b.z-a.z)*.22;
    const yaw=Math.atan2(b.z-a.z,b.x-a.x);
    if (end%3===1) {
      // 两片金叶向来路张开，指出下一格，不碰地形也没有拾取判定。
      const dx=b.x-a.x,dz=b.z-a.z;
      for(const s of [-1,1]) ink.line(x-.14*dx+.113*s*dz,.092,z-.14*dz-.113*s*dx,
        x+.067*dx,.092,z+.067*dz,.026,.049,soft,signal*.55,bright,signal);
    } else {
      ink.stamp(Shape.Crystal,x,.091,z,.079,.043,yaw,bright,signal,true);
    }
    if (rich && !reduced && pulse>.48) {
      ink.stamp(Shape.Glow,x,.129,z,.29,.16,yaw,soft,signal*.29,true);
      ink.stamp(Shape.Dust,x,.15+.126*pulse,z,.038,.044,0,bright,signal*.84);
    }
  }
}
