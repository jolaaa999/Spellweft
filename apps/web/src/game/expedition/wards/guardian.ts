import { GUARDIAN_BOSS_PLAN, type BossPlan, type CombatState, type EnemyAttackSpec } from "@spellweft/combat-core";
import { eliteDefinition } from "../elites";
import { wardRoute, wardTier } from "./director";
import { finalAct } from "./crown";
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
  const tier = wardTier(s) ?? 0;
  const key=tier+"/"+route.join("/");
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
  const scaled: BossPlan = !tier ? plan : {
    ...plan,
    attacks: plan.attacks.map(a => {
      const damage = Math.round(a.damage*(1+.029*tier)*10)/10;
      return { ...a, damage, cooldown: a.cooldown*(1-.021*tier),
        ...(a.projectile && { projectile: { ...a.projectile, damage } }) };
    }),
  };
  const result = tier === 6 ? finalAct(scaled) : scaled;
  plans.set(key,result);
  return result;
}
