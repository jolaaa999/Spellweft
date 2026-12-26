import { GUARDIAN_BOSS_PLAN, type BossPlan, type CombatState, type EnemyAttackSpec } from "@spellweft/combat-core";
import { eliteDefinition } from "../elites";
import { wardRoute } from "./director";
import type { ExpeditionBiome } from "../types";

const echoes:Record<ExpeditionBiome,string>={
  forest:"stag.briar",mine:"auger.shards",fungal:"moth.dust",
  ice:"owl.spear",ruins:"bell.echo",abyss:"ray.tide",
};
const plans=new Map<string,BossPlan>();

/** 复用本局已见过的招式与预警。阶段切换、出招决策、冷却和震地仍由原遭遇战驱动。 */
export function guardianKit(s:CombatState):BossPlan {
  const route=wardRoute(s);
  if(!route||route.length!==3)return GUARDIAN_BOSS_PLAN;
  const key=route.join("/");
  const cached=plans.get(key);
  if(cached)return cached;
  const extra:EnemyAttackSpec[]=route.map((biome,index)=>{
    const attack=eliteDefinition(biome,index+1).attacks?.find(t=>t.id===echoes[biome]);
    if(!attack)throw Error("守卫缺少已取得猎印的招式");
    return {...attack,id:"guardian.echo."+biome,minPhase:index===2?2:1,
      minRange:Math.min(2,attack.minRange),cooldown:attack.cooldown+1.35,
      windup:Math.max(.94,attack.windup),recovery:Math.max(.42,attack.recovery??0)};
  });
  const plan:BossPlan={...GUARDIAN_BOSS_PLAN,
    attacks:[...GUARDIAN_BOSS_PLAN.attacks,...extra],
    phases:GUARDIAN_BOSS_PLAN.phases.map(phase=>({...phase,
      attackIds:[...phase.attackIds,...extra.filter(t=>(t.minPhase??1)<=phase.phase).map(t=>t.id)]
    }))};
  plans.set(key,plan);
  return plan;
}
