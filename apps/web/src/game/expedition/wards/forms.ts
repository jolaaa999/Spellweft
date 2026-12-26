import type { CombatState, EnemyState } from "@spellweft/combat-core";
import type { ElementId } from "@spellweft/spell-core";
import type { ExpeditionBiome as Biome } from "../types";
import type { GuardKind,GuardPoint } from "./types";

interface Form {
  name:string; kind:GuardKind; weak:ElementId; block:number;
  reserve:number; heal:number; window:number; radius:number; hint:string;
}
export const FORMS:Record<Biome,Form>={
  forest:{name:"枝灯汲露",kind:"roots",weak:"fire",block:.67,reserve:.19,heal:.095,window:2.75,radius:1.52,hint:"金圈站稳断根 · 火攻破盾"},
  mine:{name:"熔岩甲胄",kind:"carapace",weak:"ice",block:.86,reserve:.21,heal:.062,window:3.25,radius:0,hint:"绕到背面 · 冰击碎甲"},
  fungal:{name:"菌丝共生",kind:"spores",weak:"fire",block:.62,reserve:.16,heal:.105,window:2.8,radius:1.58,hint:"金圈站稳断丝 · 火攻破盾"},
  ice:{name:"雪羽冰镜",kind:"ice",weak:"fire",block:.82,reserve:.23,heal:.058,window:2.45,radius:0,hint:"火攻融羽 · 集火破盾"},
  ruins:{name:"归魂钟律",kind:"bell",weak:"lightning",block:.71,reserve:.17,heal:.08,window:2.6,radius:1.5,hint:"金圈站稳止钟 · 雷击破盾"},
  abyss:{name:"星潮回吸",kind:"tide",weak:"lightning",block:.66,reserve:.18,heal:.09,window:2.32,radius:3.6,hint:"远离紫圈 · 雷击破盾"},
};

export function homeOf(id:string):Biome|undefined {
  if (id==="enemy.crystal_brute")return "mine";
  if (id==="enemy.fungal_queen")return "fungal";
  if(!id.startsWith("enemy.elite_"))return;
  const key=id.slice(12);
  return Object.hasOwn(FORMS,key)?key as Biome:undefined;
}

function nearWall(s:CombatState,p:GuardPoint){
  if(!s.terrain)return false;
  for(const [x,z] of [[2.2,0],[0,2.2],[-2.2,0],[0,-2.2],[1.5,1.5],[-1.5,1.5],[1.5,-1.5],[-1.5,-1.5]]){
    if(s.terrain.solidityAt(p.x+x,p.z+z)==="solid")return true;
  }
  return false;
}

/** 采样按实际脚下介质和周围地形。环境只在发动时锁定，破盾后不会在同一次施法里恢复。 */
export function empowered(s:CombatState,e:EnemyState,biome:Biome) {
  if (biome==="mine"||biome==="ruins")return nearWall(s,e.position);
  if (biome==="forest"&&nearWall(s,e.position))return true;
  for(const cell of s.surfaces.values()){
    const dx=(cell.x+.5)*.5-e.position.x,dz=(cell.z+.5)*.5-e.position.z;
    if(dx*dx+dz*dz>14.44)continue;
    if(biome==="fungal"?cell.kind==="venom"||cell.kind==="fume":
       biome==="ice"?cell.kind==="water"||cell.kind==="rime":
       biome==="abyss"?cell.kind==="oil"||cell.kind==="current":
       cell.kind==="water"||cell.kind==="resin")return true;
  }
  if(biome==="fungal"&&s.enemies.some(x=>x!==e&&x.alive&&
    Math.hypot(x.position.x-e.position.x,x.position.z-e.position.z)<5))return true;
  return s.fields.some(f=>Math.hypot(f.position.x-e.position.x,f.position.z-e.position.z)<=f.radius+.4&&
    f.kind===(biome==="forest"?"mend":biome==="fungal"?"venom":biome==="ice"?"frost":"gravity"));
}

/** 站点优先落在敌我之间。逐段验证到玩家的路线，防止落进岩壁深处。 */
export function conduit(s:CombatState,e:EnemyState,biome:Biome):GuardPoint|null {
  const form=FORMS[biome],p=s.player.position;
  if(form.radius===0)return null;
  if(form.kind==="tide")return {x:p.x,z:p.z};
  const facing=Math.atan2(e.position.x-p.x,e.position.z-p.z);
  for(const rotation of [.58,-.58,1.4,-1.4,0,2.6,-2.6,Math.PI]){
    const angle=facing+rotation,dx=Math.sin(angle)*3.2,dz=Math.cos(angle)*3.2;
    let open=true;
    for(let i=1;i<=8;i++){
      const x=p.x+dx*i/8,z=p.z+dz*i/8;
      if(Math.abs(x)>s.arenaHalfSize-.6||Math.abs(z)>s.arenaHalfSize-.6||
         (!s.spawn&&(Math.abs(x)>8.45||Math.abs(z)>4.85))){open=false;break}
      const cell=s.terrain?.queryCircle(x,z,.48);
      if(cell?.blocked||cell?.touchesUnloaded){open=false;break}
    }
    if(open)return {x:p.x+dx,z:p.z+dz};
  }
  return {x:p.x,z:p.z};
}
