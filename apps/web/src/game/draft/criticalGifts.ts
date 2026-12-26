import {
  MAX_ACTIVE_PROJECTILES,MAX_SPELL_FIELDS,registerCriticalBonus,type CombatEvent,type CombatState,
} from "@spellweft/combat-core";
import { angle, field, nearest, shoot, type Shot } from "./shot";
import type { Clocks } from "./effects";
import { wandBlock } from "./availability";
import { announce, durations, type Score } from "./resonance/score";

export function bindCriticalGifts(s:CombatState, c:Clocks) {
  if (!s.critical) return;
  registerCriticalBonus(s,()=>{
    const luck=c.get("gift.potion.luck"), step=c.get("gift.hero.focus");
    const active=c.has("gift.wand.gilt") && !wandBlock(s,"gift.wand.gilt");
    return {
      chance: luck && s.time<luck.acquired+durations["gift.potion.luck"] ? 1 :
        (active ? .10 : 0)+(step && s.time<step.ready ? .35 : 0),
      multiplier:0,
      areas:c.has("gift.talent.lattice"),
    };
  },()=>{
    const focus=c.get("gift.hero.focus");
    if (focus) focus.ready=s.time+1.4;
  });
}

/** 在施法和单步各自的事件区间只看一次；新生的金翎与冰棱不能再次引发这两类奖励。 */
export function criticalAftermath(s:CombatState,c:Clocks,start:number,score?:Score,skill=false) {
  if (!s.critical || !s.player.alive || s.run.phase==="victory" || s.run.phase==="gameover") return;
  const charge=c.get("gift.skill.sigil"), focus=c.get("gift.hero.focus"), quill=c.get("gift.wand.gilt");
  if (skill && charge) { charge.ready=s.time+2.5; charge.count=1; }
  if (charge && charge.ready<=s.time) charge.count=0;
  const end=s.events.length;
  for(let i=start;i<end;i++) {
    const e:CombatEvent=s.events[i];
    if (e.type==="player-hit" && e.critical && focus && score?.active.has("parry")) {
      s.player.dashCooldown=0;
      focus.ready=s.time+1.4;
      announce(s,score,"parry",e.position ?? s.player.position,2.27);
    }
    if (e.type!=="projectile-hit" || !e.critical || e.spellId.startsWith("crit.")) continue;
    const at=e.targetPosition ?? e.position;
    const yaw=angle(at,nearest(s,at,16,e.enemyId),s.player.yaw);
    if (charge?.count && s.projectiles.length<=MAX_ACTIVE_PROJECTILES-18) {
      charge.count=0;
      const spec:Shot={element:"ice",speed:14,life:1.08,radius:.218,damage:11,fromEnemy:e.enemyId,weave:{pierce:2}};
      for (let n=0;n<6;n++) shoot(s,"crit.sigil",at,yaw+n*Math.PI/3,spec);
      if (score?.active.has("icefall") && s.fields.length<MAX_SPELL_FIELDS-1) {
        field(s,"crit.icefall",at,"frost",2.1);
        announce(s,score,"icefall",at,3.1,yaw);
      }
    }
    if (!quill || s.time<quill.ready || s.projectiles.length>MAX_ACTIVE_PROJECTILES-15 ||
        wandBlock(s,"gift.wand.gilt")) continue;
    quill.ready=s.time+.5;
    const gilded=score?.active.has("gilded");
    const flare=score?.active.has("eclipse");
    const pen:Shot={
      element:"lightning",speed:15,life:1.15,radius:.215,damage:9,home:true,fromEnemy:e.enemyId,
      ...(gilded && {weave:{chain:2}}), ...(flare && {blast:1.74}),
    };
    for(let n=-1;n<=1;n++) shoot(s,"crit.quill",at,yaw+n*.83,pen);
    if (score && (gilded || flare)) announce(s,score,flare?"eclipse":"gilded",at,2.13,yaw);
  }
}
