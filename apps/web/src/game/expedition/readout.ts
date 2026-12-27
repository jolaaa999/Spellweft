import type { CombatState } from "@spellweft/combat-core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import type { HudMapPoi } from "../../ui/hud";
import { eliteBiome, eliteName, eliteTip } from "./elites";
import { isPaired, quarry } from "./duet/bond";
import { pairReadout, type DuelPair } from "./duet/readout";
import { areas, distance, walkingMap } from "./layout";
import { mechanismView } from "./mechanisms";
import { clues, clueGoal, device, expedition, seals, REQUIRED, type Expedition } from "./progress";
import { nearSite } from "./runtime";
import { currentVigil, guarding } from "./vigilJourney";
import type { VigilFrame } from "./vigil/types";
import type { ExpeditionBiome, ExpeditionView, ExpeditionPoint as Point, SiteView } from "./types";

/** 出发时只带入已点亮的各域次数，场内无法写入永久战果。 */
export type VigilChart = Readonly<Partial<Record<ExpeditionBiome, number>>>;

export interface JourneyReadout {
  rank:number;
  duelPair?: DuelPair;
  seals:number;
  required:number;
  count:number;
  goal:number;
  mode:"trail"|"summon"|"duel"|"vigil"|"travel"|"altar"|"boss";
  vigil?: VigilFrame;
  foe:string;
  title:string;
  hint:string;
  prompt:string;
  choosing:boolean;
  hazard?:number;
  targetId:string|null;
  tracker:string|null;
  angle:number;
  metres:number;
  path:Point[];
  entries:{id:string;label:string;kind:string;state:string;info:string;star?:"lit"|"unlit"}[];
  trials:number;
  opened:number;
  risks:number;
  itinerary:string[];
}

function sitesFor(j:Expedition,found:boolean):SiteView[] {
  const paired = isPaired(j);
  const defending = guarding(j);
  return j.camp.sites.map(site=>{
    const state=device(j,site);
    if (state)return {...site,...mechanismView(site,state)};
    if (defending && site.kind === "hunt") return {
      ...site, name: "星冕阵地", status: "active", prompt: "站进青金阵圈守印 · 离阵保留进度",
    };
    if (defending && site.kind === "gate") return {
      ...site, status: "locked", prompt: "星冕封印 · 回猎场守满三拍",
    };
    if(site.kind==="hunt")return {...site,name:(paired ? "双猎·" : "") + eliteName(site.biome),
      status:j.secured?"cleared":j.eliteId!==null?"active":found?"ready":"locked",
      prompt:found ? paired ? "G 挑战双猎 · 本体与上一站残影" : "G 挑战"+eliteName(site.biome) : "寻踪中 · 清敌、解谜或开箱"};
    const travel=!!site.destination;
    return {...site,status:j.summoned?"active":j.secured?"ready":"locked",
      name:travel?"中继门 · "+site.name:site.name,
      prompt:!j.secured ? paired ? "击败本体与残影后开启" : "取得本域猎印后开启" : travel?"G 前往"+site.name+" · 本站无法折返":"G 献上三枚猎印 · 唤醒遗迹守卫"};
  });
}
export function sceneFrame(s:CombatState,world:WorldRuntime):ExpeditionView|undefined {
  const j=expedition(s);
  if(!j)return;
  const player=s.player.position;
  const sites=sitesFor(j,clues(s,j)>=clueGoal(j)).filter(site=>{
    if(distance(player,site)>43)return false;
    const p=world.worldToCell(site.x,site.z);
    return world.grid.getCellStatus(p.cellX,p.cellZ)==="empty";
  });
  return {player,time:s.time,sites,seals:seals(j),required:REQUIRED};
}

const routes=new WeakMap<CombatState,{key:string;sample:number;map:ReturnType<typeof walkingMap>}>();
/** 从目标反向搜路。角色移动时只回溯已知代价，隔一段模拟时间再反映新凿开的路径。 */
function follow(s:CombatState,world:WorldRuntime,target:Point) {
  const p=s.player.position;
  if(distance(p,target)>31||distance(p,target)<1.2)return [];
  const to=world.worldToCell(target.x,target.z),key=to.cellX+","+to.cellZ;
  let known=routes.get(s);
  if(!known||known.key!==key||s.time-known.sample>=1.5){
    known={key,sample:s.time,map:walkingMap(world,target)};
    routes.set(s,known);
  }
  const from=world.worldToCell(p.x,p.z),route:Point[]=[];
  let x=world.cellToWorldX(from.cellX),z=world.cellToWorldZ(from.cellZ);
  const cost=known.map.cost;
  for(let n=cost(x,z);n>0&&route.length<60;n--){
    let next:Point|undefined;
    for(const [dx,dz] of [[0,1],[-1,0],[0,-1],[1,0]]){
      const q={x:x+dx,z:z+dz};
      if(cost(q.x,q.z)!==n-1)continue;
      if(!next||distance(q,target)<distance(next,target)) next=q;
    }
    if(!next)break;
    x=next.x;z=next.z;
    route.push(next);
  }
  return route;
}

export function readJourney(s:CombatState,world:WorldRuntime,chart?:VigilChart):JourneyReadout|undefined {
  const j=expedition(s);
  if(!j)return;
  const count=clues(s,j),goal=clueGoal(j),found=count>=goal;
  const sites = sitesFor(j, found);
  const paired = isPaired(j);
  const live = quarry(s, j);
  const duelPair = pairReadout(s, j, live);
  const survivor = duelPair?.some(e => e.beaten) && live;
  const foe = survivor ? survivor.name : eliteName(j.camp.biome) +
    (paired ? "与残影·" + eliteName(j.route.at(-2)!) : "");
  const vigil = currentVigil(j, s);
  const mode=j.summoned?"boss":guarding(j)?"vigil":j.secured?(j.camp.rank===3?"altar":"travel"):
    j.eliteId!==null?"duel":found?"summon":"trail";
  const inside=nearSite(s,j);
  const pos=s.player.position;
  const near=sites.find(k=>k.id===inside?.id);
  const hazard=sites.find(k=>k.hazard);
  const choosing=j.devices.some(d=>d.choosing);
  const trial=sites.find(t=>t.kind==="trial"&&t.status==="active"&&distance(pos,t)<7.3);
  const nextPad=trial?.pads?.find(p=>p.state==="next");
  const focus=sites.find(t=>t.id===j.tracker&&t.status!=="cleared");
  const priority=sites.filter(t=>t.status==="ready").sort((a,b)=>distance(pos,a)-distance(pos,b));
  const objective=j.secured && mode!=="vigil"?"gate":"hunt";
  const dualTarget = duelPair && live ? sites.find(t => t.kind === "hunt") : undefined;
  const defence = mode==="vigil" ? sites.find(t=>t.kind==="hunt") : undefined;
  const stars = j.ascent?.vigil ? chart : undefined;
  const unvisited = stars && mode === "travel" ? priority.find(t => t.destination && !stars[t.destination]) : undefined;
  const target=hazard??(choosing?near:undefined)??trial??dualTarget??focus??defence??unvisited??
    (mode==="trail"?priority[0]:priority.find(t=>t.kind===objective))??sites.find(t=>t.kind===objective)!;
  const at=live?.position??nextPad??target;
  const path=live||hazard||j.summoned?[]:follow(s,world,at);
  const look=path[Math.min(path.length-1,3)]??at;
  const angle=Math.round(Math.atan2(look.x-pos.x,look.z-pos.z)*180/Math.PI);
  const hint=hazard?.hint??(choosing?near?.hint:undefined)??trial?.hint??(live?
    eliteTip(eliteBiome(live.definitionId) ?? j.camp.biome):
    mode==="trail"?"清敌寻踪 · 踏盘与宝箱加速":
    mode==="summon" ? paired ? "双猎已就绪 · 在猎场按 G" : "踪迹已齐 · 在猎场按 G" :
    mode==="vigil" && focus && focus.kind!=="hunt" && !vigil?.omens.length ?
      "追踪 · "+focus.name+"，守印进度保留" :
    mode==="vigil" ? vigil?.omens.length ? vigil.hint : vigil?.inside ?
      "守住青金阵圈 · 危险时可离阵" : "回到青金阵圈 · 离阵保留进度" :
    mode==="travel" && stars && target.destination ?
      (stars[target.destination] ? "星图已亮 · M 可换路线" : "尚未点亮 · 本局通关后记录") :
    mode==="travel"?"选择中继门 · M 查看去向":
    mode==="altar"?"抵达祭坛后按 G 唤醒守卫":"击败遗迹守卫");
  const prompt=hazard?.prompt??trial?.hint??near?.prompt??"";
  return {
    rank:j.camp.rank,seals:seals(j),required:REQUIRED,count,goal,mode,foe,
    ...(duelPair && { duelPair }), ...(vigil && { vigil }),
    title:live?.name??(nextPad?"回响踏盘 "+nextPad.order:target.name),
    hint,prompt,choosing,hazard:hazard?.hazard?.remaining,
    targetId:target.id,tracker:j.tracker,angle,metres:Math.round(distance(pos,at)),path,
    entries:sites.map(t=>({
      id:t.id,label:t.kind==="hunt" && survivor ? survivor.name : t.name,kind:t.kind,state:t.status,
      ...(stars && t.destination && { star: stars[t.destination] ? "lit" as const : "unlit" as const }),
      info:mode==="vigil" && t.kind==="hunt"?"守印中 · 离阵保留进度":
        mode==="vigil" && t.kind==="gate"?"守满三拍后开放":
        t.status==="cleared"?"已完成":t.kind==="cache"?"稳取或避险 · +10 / 16":
        t.kind==="trial"?"按序点亮 · +22":t.kind==="hunt"?(
          survivor ? "双猎 · 还余一敌" : paired ? "双猎 · 同获一印" : found?"击败取得猎印":"收集踪迹"):
        t.destination && stars ? (stars[t.destination] ? "星图已亮 · "+stars[t.destination]+" 胜" : "星图未亮 · 通关点亮") :
        t.destination?"中继门 · 仅此一程":"终战 · 主动开启",
    })),
    trials:j.trials,opened:j.opened,risks:j.risks,itinerary:j.route.map(k=>areas[k]),
  };
}

export function routePois(s:CombatState,world:WorldRuntime):HudMapPoi[] {
  const j=expedition(s);
  if(!j)return [];
  const placement=world.world.layout.placements.find(p=>p.regionId===j.camp.regionId);
  if(!placement)return [];
  const b=placement.tileBounds;
  const live = quarry(s, j);
  return sitesFor(j,clues(s,j)>=clueGoal(j)).map(site=>{
    const point=site.kind==="hunt" && live ? live.position : site;
    const label=site.kind==="hunt" && live && isPaired(j) ? live.name : site.name;
    const cell=world.worldToCell(point.x,point.z);
    const pin=(value:number,low:number,high:number)=>Math.max(.06,Math.min(.94,(value-low)/Math.max(high-low,1)));
    return {id:site.id,kind:"exp_"+site.kind,label,worldX:point.x,worldZ:point.z,
      regionId:j.camp.regionId,gx:placement.cell.gx,gz:placement.cell.gz,
      fx:pin(cell.cellX,b.minX,b.maxX),fz:pin(cell.cellZ,b.minZ,b.maxZ),
      known:true,done:site.status==="cleared",distance:Math.round(distance(s.player.position,point))};
  });
}
