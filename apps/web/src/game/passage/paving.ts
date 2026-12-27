import type { SiteView } from "../expedition/types";
import type { Batch, XZ } from "../expedition/scenery/workshop";
import { colours } from "../expedition/scenery/herbarium";
import { hash2 } from "../noise";

const turn = Math.PI*2;
const sizes = { gate: [1.54,1.47], trial: [1.16,1.12], hunt: [1.59,1.68], cache: [1.45,1.06] } as const;

/** 用地面的原有批次打底。碎片落在本地数据上，不写地形、路径和碰撞。 */
export function paveSite(f: Batch, site: SiteView, rich: boolean) {
  const { stone, bud }=colours[site.biome];
  const [rx,rz]=sizes[site.kind];
  const seed = Math.round(17*site.x + 39*site.z);
  const live = site.status === "active" || site.status === "cleared";
  const centre: XZ = [0, site.kind === "cache" ? .22 : .03];
  const strength = live ? .32 : .56;
  // 土色的宽影接通场地和人造底座，避开明亮的完整圆环轮廓，避免像伤害范围。
  f.pool(centre[0]+.13,centre[1]-.12,rx*1.65,rz*1.64,strength,stone[0]);
  const n = rich ? 16 : 8;
  for (let i=0;i<n;i++) {
    const grain = hash2(i,seed,442);
    if (grain < .19 || (site.kind === "trial" && i%2)) continue;
    const phi=turn*(i+.34*hash2(i,seed,425))/n;
    const u=Math.cos(phi),v=Math.sin(phi);
    if (site.kind==="gate" && v<-.73 && Math.abs(u)<.56) continue;
    const x=u*rx, z=centre[1]+v*rz;
    const w=.076+grain*.221, h=.09+.14*hash2(i,seed,741);
    const across = (radial:number,lateral:number):XZ =>
      [x+radial*u-lateral*v, z+radial*v+lateral*u];
    const green = site.biome==="forest" || site.biome==="fungal";
    const accent = green && grain>.76 ? bud : stone;
    f.tile([across(-h,-w),across(h*.81,-w*.66),across(h*1.21,w*.14),
      across(h*.33,w),across(-h*.85,w*.72)],accent[0],accent[1],live?.43:.67);
    if (rich) {
      f.tile([across(-.017,-.82*w),across(h*.81,-w*.66),across(h*1.21,w*.14),
        across(h*.33,.18*w)],accent[1],accent[2],.45);
      if (grain>.5) f.tile([across(h*1.86,-w*.27),across(h*2.42,-w*.32),
        across(h*2.9,w*.26),across(h*2.17,w*.35)],stone[0],stone[2],.51);
    }
  }
}
