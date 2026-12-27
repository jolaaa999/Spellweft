import { hash2 } from "../../../game/noise";
import type { ExpeditionBiome } from "../../../game/expedition/types";

/** 三层山脊使用同一组稳定锚点。没有图像下载，支线分歧时保留同一目的地的天际线。 */
export function ridges(biome: ExpeditionBiome) {
  const seed = [...biome].reduce((acc, s) => acc * 17 + s.charCodeAt(0),17);
  return [0,1,2].map(layer => {
    const peaks: string[] = [];
    const count = [30,21,14][layer];
    for (let i=0; i<=count; i++) {
      const t = i/count;
      const x = Math.round(1600*t);
      const rise = (biome === "ice" ? 190 : 117) * hash2(i,layer,seed);
      const y = Math.round(491 + 63*layer - Math.abs(t-.5)*264 - rise);
      peaks.push(x + " " + y);
    }
    return "M0 800L" + peaks.join("L") + "L1600 800Z";
  });
}

export const constellations = Array.from({length:78},(_,i)=>{
  const x = Math.round(40+1520*hash2(i,607,7));
  const y = Math.round(24+336*hash2(i,130,2));
  const scale = .27+hash2(i,24,211)*.63;
  return { x,y,transform:"translate("+x+" "+y+") scale("+scale.toFixed(2)+")",bright:i%8===1 };
});

export function silhouettes(area: ExpeditionBiome) {
  const code = area.charCodeAt(1);
  const figures=[];
  for(let i=0;i<17;i++){
    const t=i/16;
    const x=800+Math.sign(t-.5)*(275+1040*Math.abs(t-.5));
    if(!i||t===.5) continue;
    const y=562+hash2(i,code,197)*66;
    const k=(.65+hash2(i,code,333)*.47)*(.45+Math.abs(t-.5)*1.7);
    const sx = i%3 ? k : -k;
    figures.push({x,y,transform:"translate("+Math.round(x)+" "+Math.round(y)+") scale("+sx.toFixed(3)+" "+k.toFixed(3)+")"});
  }
  return figures;
}
