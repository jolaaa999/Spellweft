import type { CombatState, EnemyDefinition, SpawnStage } from "@spellweft/combat-core";
import { localWaves, wavePressure, type Pressure } from "../draft/waves";
import { expedition, ready } from "./progress";
import { crowdEnemy, crowdStage } from "./encounterPace";

const known=new WeakMap<CombatState,string>();

/** 每次跨区重启本域的冲锋和喘息段。锁定猎场后收束普通补员，击败精英留出选择门的空档。 */
export function expeditionWaves(s:CombatState,biome:string|null,tier:number) {
  const j=expedition(s),config=s.spawn;
  if(!j||!config)return false;
  const age=Math.max(0,s.run.elapsed-j.since),rank=j.camp.rank;
  const stage=j.summoned?"final":j.secured?"field":j.eliteId!==null?"hunt":ready(s,j)?"call":"find";
  const pressure:Pressure=stage==="find"?wavePressure(age,s.run.kills-j.enteredKills,tier):0;
  const depth = j.ascent?.tier ?? 0;
  const key=[j.camp.regionId,biome,stage,pressure,depth].join("/");
  if(known.get(s)===key)return true;
  const local=localWaves(biome,pressure);
  const scale=(def:EnemyDefinition)=>{
    if ((rank===1&&!depth)||def.isBoss)return def;
    // 后半程保留小怪容易清群的手感，主要靠更丰富的编队和射线交错提高强度。
    const hp = rank===1 ? 1 : rank===2 ? 1.25 : 1.52;
    const xp = rank===1 ? 1 : rank===2 ? 1.4 : 1.87;
    return {...def,maxHp:Math.round(def.maxHp*hp*(1+.025*depth)),
      xp:Math.max(1, Math.round((def.xp??6)*xp))};
  };
  const breakStage=(target:number,interval:number):SpawnStage[]=>[
    {from:0,target,interval,rangedRatio:.13,batch:target>7?2:1},
  ];
  const base=stage==="final"?breakStage(7,1.4):
    stage==="hunt"?breakStage(4+rank,1.3):
    stage==="field"?breakStage(4,1.8):
    stage==="call"?breakStage(10+rank,1.05):
    local.stages.map((v,i)=>({...v,from:i===0?0:v.from+j.since,
      target:Math.min(depth ? 32 : 30,v.target+(rank-1)*(v.batch>1?3:1)+(v.batch>1?Math.floor(depth*.72):0)),
      interval:Math.max(.48,v.interval*(1-(rank-1)*.073-(v.batch>1 ? .021*depth:0))),
      batch:Math.min(7,v.batch+(rank===3&&v.batch>=2?1:0)),
    }));
  // 最早的无星蚀档仍采用创建时的波次。新远征的即时同屏数与掉落分别调节。
  const stages = j.ascent ? base.map(v=>crowdStage(v,stage,j.since,depth)) : base;
  const population = (def:EnemyDefinition) => j.ascent ? crowdEnemy(scale(def)) : scale(def);
  Object.assign(config,local,{stages,maxAlive:Math.max(local.maxAlive,...stages.map(v=>v.target)),
    maxDistance:j.ascent ? Math.min(local.maxDistance,13.4) : local.maxDistance,
    roster:local.roster?.map(r=>({...r,definition:population(r.definition),
      ...(depth >= 2 && stage === "find" && r.definition.id.endsWith(".elite") &&
        { weight: Math.max(1,Math.round(r.weight*(1+depth*.09))) })}))});
  known.set(s,key);
  return true;
}
