import type { WorldRuntime } from "@spellweft/world-runtime";
import { trialPlan } from "./mechanisms";
import type { ExpeditionBiome as Biome, ExpeditionPoint as Point, ExpeditionSite as Site } from "./types";

export const areas:Record<Biome,string>={
  forest:"低语森林",mine:"深凿矿脉",fungal:"菌潮秘境",ice:"霜寂冰域",ruins:"残响遗迹",abyss:"深渊裂隙",
};
export type Rank=Site["rank"];
export interface Camp {
  biome:Biome;
  rank:Rank;
  regionId:string;
  landing:Point;
  sites:Site[];
}
export const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.z-b.z);
const sides=[[1,0],[0,1],[-1,0],[0,-1]] as const;
const HALF=31,SPAN=2*HALF+1;
const key=(x:number,z:number)=>(z+HALF)*SPAN+(x+HALF);

/** 一次建图覆盖一处猎场。用角色移动足迹做四邻域可达检查，不穿对角墙缝。 */
export function walkingMap(world:WorldRuntime,origin:Point) {
  const {cellX,cellZ}=world.worldToCell(origin.x,origin.z);
  const cx=world.cellToWorldX(cellX),cz=world.cellToWorldZ(cellZ);
  const queue:{x:number;z:number;steps:number}[]=[];
  const costs=new Int16Array(SPAN*SPAN).fill(-1);
  function add(x:number,z:number,steps:number) {
    if(Math.abs(x)>HALF||Math.abs(z)>HALF)return;
    const k=key(x,z);
    if(costs[k]!==-1)return;
    costs[k]=-2;
    if(!world.isTileStandable(cellX+x,cellZ+z))return;
    costs[k]=steps;
    queue.push({x,z,steps});
  }
  add(0,0,0);
  for(let i=0;i<queue.length;i++){
    const {x,z,steps}=queue[i];
    for(const [dx,dz] of sides)add(x+dx,z+dz,steps+1);
  }
  function cost(x:number,z:number){
    const i=Math.round(x-cx),j=Math.round(z-cz);
    return Math.abs(i)<=HALF&&Math.abs(j)<=HALF?costs[key(i,j)]:-1;
  }
  return {points:queue.map(q=>({x:q.x+cx,z:q.z+cz,steps:q.steps})),cost};
}

/** 中继门和摆放由局与地区决定，不消耗战斗随机序列。 */
function shuffleKey(seed:number,rank:number,text:string) {
  let n=(seed^Math.imul(rank,0x9e3779b1))>>>0;
  for (let i=0;i<text.length;i++) n=Math.imul(n^text.charCodeAt(i),0x01000193)>>>0;
  return (Math.imul(n^(n>>>16),0x7feb352d)>>>0)/4294967296;
}
export function firstBiome(world:WorldRuntime):Biome {
  const start=world.locations.spawn()?.biomeId??world.world.regions.find(r=>r.id===world.world.startRegionId)?.biomeId;
  if(!start||!Object.hasOwn(areas,start))throw Error("远征起始区域不在六域内");
  return start as Biome;
}
export function firstCamp(world:WorldRuntime,spawn:Point,seed:number) {
  const biome=firstBiome(world);
  const main=planCamp(world,spawn,seed,[biome]);
  if(main)return main;
  // 狭窄营地在相同可达分量内另选中心。保留世界的出生点，绝不变回定时通关。
  const {points}=walkingMap(world,spawn);
  for(const p of points.filter((t,i)=>t.steps>=6&&t.steps<24&&i%13===0).slice(0,24)){
    const camp=planCamp(world,p,seed,[biome]);
    if(camp)return camp;
  }
  throw Error("起点附近没有可达的远征营地");
}

export function destinations(world:WorldRuntime,seed:number,route:readonly Biome[]) {
  if(route.length>=3)return [];
  const slots=(Object.keys(areas) as Biome[]).filter(b=>!route.includes(b)&&world.world.regions.some(r=>r.biomeId===b));
  const score=(b:Biome)=>shuffleKey(seed,route.length,route.join(".")+b);
  return slots.sort((a,b)=>score(a)-score(b)).slice(0,2);
}
export function outlines(world:WorldRuntime,seed:number,route:readonly Biome[]):Omit<Site,"x"|"z">[] {
  const rank=route.length as Rank,biome=route[rank-1];
  const part=(kind:Site["kind"],name:string,destination?:Biome)=>({
    id:["exp",rank,biome,kind,destination??"main"].join("."),kind,rank,biome,name,...(destination&&{destination}),
  });
  const gates=destinations(world,seed,route).map(area=>part("gate",areas[area],area));
  return [part("trial","回响踏盘"),part("hunt","精英猎场"),part("cache","机关宝箱"),
    ...(rank===3?[part("gate","终战祭坛")]:gates)];
}

export function planCamp(world:WorldRuntime,origin:Point,seed:number,route:readonly Biome[]):Camp|null {
  const rank=route.length as Rank,biome=route[rank-1];
  const tile=world.chunkOf(origin.x,origin.z);
  const region=world.world.regions.find(r=>{
    const b=r.chunkBounds;
    return r.biomeId===biome && tile.chunkX>=b.minChunkX&&tile.chunkX<=b.maxChunkX &&
      tile.chunkZ>=b.minChunkZ && tile.chunkZ<=b.maxChunkZ;
  });
  if (!region) return null;
  const list=outlines(world,seed,route);
  if (list.length<4) return null;
  const {cost,points}=walkingMap(world,origin);
  const old=Array.from(world.locations.all(),l=>l.anchorWorld).filter(p=>distance(origin,p)<54);
  const sites:Site[]=[];
  // 三处据点呈不规则三角形，猎场背后两条出口分开。朝向随种子变化。
  const bearing=Math.PI*2*shuffleKey(seed,rank,biome);
  const side=shuffleKey(seed,rank,biome+"turn")<.5?1:-1;
  const angles=rank===3?[-1.38,0,1.94,2.98]:[-1.6,0,1.79,-.68,.7];
  const radii=rank===3?[14,21,10,22]:[15,20,10,26,25];
  for (let i=0;i<list.length;i++) {
    const tpl=list[i],angle=bearing+side*angles[i];
    const ideal={x:origin.x+Math.sin(angle)*radii[i],z:origin.z+Math.cos(angle)*radii[i]};
    const trial=tpl.kind==="trial";
    const offsets=trial?trialPlan({...tpl,x:0,z:0}):[];
    let best=Infinity,selected:Point|undefined;
    for(const {x,z,steps} of points) {
      if (steps>53 || steps<5)continue;
      const p={x,z},d=distance(origin,p);
      if (d<5 || d>30)continue;
      let value=distance(ideal,p)+.9*(steps-d);
      if (value>=best)continue;
      const bounds=region.chunkBounds,chunk=world.chunkOf(x,z);
      if(chunk.chunkX<bounds.minChunkX||chunk.chunkX>bounds.maxChunkX||
          chunk.chunkZ<bounds.minChunkZ||chunk.chunkZ>bounds.maxChunkZ)continue;
      let separation=50;
      for(const site of sites)separation=Math.min(separation,distance(site,p)-(site.kind==="trial"?3.7:0));
      if (separation<5.5)continue;
      value+=Math.max(0,9-separation)*5;
      let clearance=50;
      for (const o of old)clearance=Math.min(clearance,distance(o,p));
      if(clearance<(trial?7.6:5.3))continue;
      if(cost(x,z+1)<0)continue;
      if(tpl.kind==="gate"&&[1,-1].some(d=>cost(x+d,z+1)<0||cost(x+d,z)<0))continue;
      if(tpl.kind==="cache"&&sides.some(([dx,dz])=>cost(x+dx,z+dz)<0))continue;
      if(trial && offsets.some(o=>cost(x+o.x,z+o.z)<0))continue;
      // 狭小角落有极高代价，鼓励留下可供冲刺、避开陷阱与绕侧的净空。
      const radius=trial?5:tpl.kind==="gate"?3:4;
      for(let dz=-radius;dz<=radius;dz++)for(let dx=-radius;dx<=radius;dx++){
        const square=dx*dx+dz*dz;
        if(square<=radius*radius && cost(x+dx,z+dz)<0)value+=(square<=3?9:trial?3:1.8);
      }
      if(value<best){selected=p;best=value}
    }
    if(!selected) return null;
    sites.push({...tpl,...selected});
  }
  return {rank,biome,regionId:region.id,landing:{x:origin.x,z:origin.z},sites};
}

/** 校验实际地图，不信任快照提供的站点坐标。 */
export function reachableCamp(world:WorldRuntime,camp:Camp) {
  // 离开本域很久后，落点周围可能已逐出。在恢复用的临时世界中按正常路径重建。
  const anchor=world.chunkOf(camp.landing.x,camp.landing.z);
  for(let i=-1;i<=1;i++)for(let k=-1;k<=1;k++){
    const x=anchor.chunkX+i,z=anchor.chunkZ+k;
    if(world.isInsideWorld(x,z)&&world.loadChunkNow(x,z)==="blocked")return false;
  }
  const {cost}=walkingMap(world,camp.landing);
  if(cost(camp.landing.x,camp.landing.z)!==0)return false;
  return camp.sites.every(site=>{
    const {x,z}=site;
    if(cost(x,z)<0||cost(x,z+1)<0)return false;
    if(site.kind==="gate"&&[1,-1].some(d=>cost(x+d,z+1)<0||cost(x+d,z)<0))return false;
    if(site.kind==="cache"&&sides.some(([dx,dz])=>cost(x+dx,z+dz)<0))return false;
    return site.kind!=="trial"||trialPlan(site).every(p=>cost(p.x,p.z)>=0);
  });
}

/** 只勘探选中的地域。可用落点和全部交互点都确定后才允许改变玩家位置。 */
export function surveyDestination(world:WorldRuntime,seed:number,route:readonly Biome[]):Camp|null {
  const biome=route[route.length-1],span=world.grid.layout.chunkSize;
  for(const r of world.world.regions.filter(region=>region.biomeId===biome)){
    const b=r.chunkBounds,cx=Math.floor((b.minChunkX+b.maxChunkX)/2),cz=Math.floor((b.minChunkZ+b.maxChunkZ)/2);
    for(const [ox,oz] of [[0,0],[1,1],[-1,0]]){
      const x=cx+ox,z=cz+oz;
      let loaded=true;
      for(let i=-1;i<2;i++)for(let j=-1;j<2;j++){
        if(world.loadChunkNow(x+i,z+j)==="blocked")loaded=false;
      }
      if (!loaded)continue;
      const mx=x*span+Math.floor(span/2),mz=z*span+Math.floor(span/2);
      const candidates:Point[]=[];
      for(let i=-10;i<=10;i++)for(let j=-10;j<=10;j++){
        if(!world.isTileStandable(mx+i,mz+j,1.35))continue;
        const p={x:world.cellToWorldX(mx+i),z:world.cellToWorldZ(mz+j)};
        if(world.locations.all().some(l=>distance(l.anchorWorld,p)<5.1))continue;
        candidates.push(p);
      }
      const middle={x:world.cellToWorldX(mx),z:world.cellToWorldZ(mz)};
      candidates.sort((a,b)=>distance(middle,a)-distance(middle,b));
      for(const k of [0,7,48,135]){
        const start=candidates[k];
        if(start){const result=planCamp(world,start,seed,route);if(result)return result}
      }
    }
  }
  return null;
}
