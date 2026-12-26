import type { WorldRuntime } from "@spellweft/world-runtime";
import type { Camp } from "./layout";
import { trialPlan } from "./mechanisms";

interface Clearing {x:number;z:number;radius2:number}
const reservations=new WeakMap<WorldRuntime,readonly Clearing[]>();

/** 在既有地点净空入口登记站点，仍由原分布器决定素材、尺寸及 alpha。 */
export function reserveSites(world:WorldRuntime,camp?:Camp) {
  if(!camp){reservations.delete(world);return;}
  const bounds:Clearing[]=[];
  for (const p of camp.sites){
    bounds.push({x:p.x,z:p.z,radius2:p.kind==="gate"?6.25:3.61});
    if(p.kind==="trial")for(const pad of trialPlan(p)){
      bounds.push({x:pad.x,z:pad.z,radius2:3.24});
      bounds.push({x:(pad.x+p.x)*.5,z:(pad.z+p.z)*.5,radius2:.85});
    }
  }
  reservations.set(world,bounds);
}
export const zonesFor=(world:WorldRuntime)=>reservations.get(world);
