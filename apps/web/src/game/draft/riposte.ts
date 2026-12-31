import { MAX_ACTIVE_PROJECTILES, sweepTerrain, type CombatState, type EnemyState, type Vec3 } from "@spellweft/combat-core";
import type { ElementId } from "@spellweft/spell-core";
import { availableShots } from "./availability";
import { currentScore } from "./resonance/score";
import { angle, shoot, type Shot } from "./shot";

// 只在冒险循环中消费已经结算的攻击。离开地图或读档时丢弃短暂的起跳标记，
// 已经发出的反击与其他正常飞弹同样由战斗快照接管，不重放、不额外记伤害。
const WINDOW = .36;
const RESERVED = 24;
const REPLY = "skill.riposte";
export type DodgeWindow = "leave" | "side";
export type DodgeAxis = "A/D" | "W/S";
type Guide = DodgeAxis | "leave";
// 指向与威胁正交的键位轴。玩家仍需结合周围障碍选择方向。
const across = (x:number,z:number):DodgeAxis => Math.abs(x)>=Math.abs(z) ? "W/S" : "A/D";
export interface RiposteCue {
  tick: number;
  element: ElementId;
  count: number;
}
type Point = Pick<Vec3, "x" | "z">;
interface Start extends Threats { position: Vec3; time: number; tick: number }

const forms: Record<ElementId, Shot> = {
  fire:      { element:"fire", damage:6, speed:15, life:1.14, radius:.205, blast:1.36 },
  ice:       { element:"ice", damage:11, speed:17, life:1.08, radius:.195, weave:{pierce:2} },
  lightning: { element:"lightning", damage:9, speed:18, life:1, radius:.221, weave:{chain:1} },
  poison:    { element:"poison", damage:10, speed:14, life:1.31, radius:.241, home:true },
  arcane:    { element:"arcane", damage:8, speed:16, life:1.18, radius:.239, weave:{motion:"return",pierce:2} },
};

function inside(at: Point, x: number, z: number, radius: number) {
  const dx=at.x-x, dz=at.z-z;
  return dx*dx+dz*dz<=radius*radius;
}

/** 当前冲刺方向是否真的离开弹道。向后跑但仍站在射线上不能提前领到反击。 */
function outOfLine(at: Point, origin: Point, vx: number, vz: number, radius: number) {
  const cross=(at.x-origin.x)*vz-(at.z-origin.z)*vx;
  return cross*cross>radius*radius*(vx*vx+vz*vz);
}

function meleeRange(enemy: EnemyState, radius: number) {
  const spec=enemy.attacks.find(a=>a.id===enemy.ai.attackSpecId);
  return spec?.kind==="melee" ? spec.whiffRange ?? spec.radius+radius+.12 : 0;
}

function lineSoon(at: Point, from: Point, vx: number, vz: number, radius: number, left: number) {
  const dx=at.x-from.x,dz=at.z-from.z;
  const approach=dx*vx+dz*vz;
  const speed=vx*vx+vz*vz;
  if (approach<=0 || speed<1e-6) return 0;
  const cross=dx*vz-dz*vx;
  const det=radius*radius*speed-cross*cross;
  if (det<0) return 0;
  const t=(approach-Math.sqrt(det))/speed;
  return t>0 && t<=WINDOW && t<left ? t : 0;
}

interface Threats {
  bolts: Set<number>;
  attackers: Map<number,"lunge"|"melee"|"aoe">;
}

/** 提示和起跳用相同的短时预测。复核时只认可起跳前就存在的威胁。
 * 纯提示遇到第一个就早退，收集所有来源只发生在真正请求冲刺时。 */
function upcoming(s: CombatState, sources?: Threats): Guide | undefined {
  const {position:foot,radius}=s.player;
  let signal: Guide | undefined;
  for (const enemy of s.enemies) {
    if (!enemy.alive) continue;
    const ai=enemy.ai;
    if (ai.lungeLeft>0 && !ai.lungeHit &&
        lineSoon(foot,enemy.position,ai.aimX*ai.lungeSpeed,ai.aimZ*ai.lungeSpeed,
          radius+enemy.radius+.35,ai.lungeLeft)) {
      if (!sources) return across(ai.aimX,ai.aimZ);
      sources.attackers.set(enemy.id,"lunge");
      signal=across(ai.aimX,ai.aimZ);
    }
    if (!(enemy.windupTimer>0 && enemy.windupTimer<=WINDOW)) continue;
    const spec=enemy.attacks.find(a=>a.id===ai.attackSpecId);
    if (!spec || spec.damage<=0) continue;
    if (spec.kind==="rush" || spec.kind==="charge") {
      // 冲锋在蓄力时就锁定了方向。把剩余起手和到达脚下的路程一起计算，
      // 不能等敌人已经起跑才给近身玩家提示。实际判定仍要等冲锋经过原位。
      const speed=Math.max(enemy.speed,spec.dashSpeed??enemy.speed*2.4);
      const reach=radius+enemy.radius+.35;
      const t=lineSoon(foot,enemy.position,ai.aimX*speed,ai.aimZ*speed,
        reach,Math.max(.05,spec.dashDuration??.25));
      if ((t>0 && enemy.windupTimer+t<=WINDOW) ||
          inside(foot,enemy.position.x,enemy.position.z,reach)) {
        if (!sources) return across(ai.aimX,ai.aimZ);
        sources.attackers.set(enemy.id,"lunge");
        signal=across(ai.aimX,ai.aimZ);
      }
      continue;
    }
    if ((spec.kind==="aoe" && inside(foot,ai.targetX,ai.targetZ,spec.radius+radius)) ||
        (spec.kind==="melee" && inside(foot,enemy.position.x,enemy.position.z,spec.whiffRange??spec.radius+radius+.12))) {
      if (!sources) return "leave";
      sources.attackers.set(enemy.id,spec.kind);
      signal="leave";
    }
  }
  for (const p of s.projectiles) {
    if (p.owner!=="enemy" || !p.alive || !(p.damage>0)) continue;
    const t=lineSoon(foot,p.position,p.velocity.x,p.velocity.z,p.radius+radius,p.lifetime-p.age);
    if (!t || (s.terrain && sweepTerrain(s.terrain,p.position,p.velocity,t))) continue;
    if (!sources) return across(p.velocity.x,p.velocity.z);
    sources.bolts.add(p.id);
    signal=across(p.velocity.x,p.velocity.z);
  }
  return signal;
}

/** 只取真实落地的攻击，不用预警动画推断躲避成功。 */
function crossed(s: CombatState, start: Start, first: number): number | undefined {
  const old=start.position,{position:foot,radius}=s.player;
  if (inside(foot,old.x,old.z,.24)) return;
  for (let i=first;i<s.events.length;i++) {
    const e=s.events[i];
    if (e.type==="enemy-aoe" && start.attackers.get(e.enemyId)==="aoe" && !e.hit && e.damage>0 && e.radius>0 &&
        inside(old,e.position.x,e.position.z,e.radius+radius) &&
        !inside(e.listenerAt??foot,e.position.x,e.position.z,e.radius+radius)) {
      const attacker=s.enemies.find(n=>n.id===e.enemyId && n.alive);
      return angle(foot,attacker?.position??e.position);
    }
    if (e.type==="enemy-attack-missed" && start.attackers.get(e.enemyId)==="melee") {
      const attacker=s.enemies.find(n=>n.id===e.enemyId && n.alive);
      if (!attacker) continue;
      const reach=meleeRange(attacker,radius);
      if (reach && inside(old,e.position.x,e.position.z,reach) &&
          !inside(foot,e.position.x,e.position.z,reach)) return angle(foot,e.position);
    }
  }
  for (const e of s.enemies) {
    const a=e.ai;
    if (!e.alive || a.lungeHit || a.lungeLeft<=0 || start.attackers.get(e.id)!=="lunge") continue;
    const reach=e.radius+radius+.35;
    if (inside(old,e.position.x,e.position.z,reach) &&
        outOfLine(foot,e.position,a.aimX,a.aimZ,reach)) return angle(foot,e.position);
  }
  for (const p of s.projectiles) {
    if (p.owner!=="enemy" || !p.alive || p.age<=0 || !(p.damage>0)) continue;
    const r=p.radius+radius;
    // 已撞墙、已消失或命中玩家的弹丸在这时已不在列表中。
    if (!start.bolts.has(p.id) || !inside(old,p.position.x,p.position.z,r) ||
        !outOfLine(foot,p.position,p.velocity.x,p.velocity.z,r)) continue;
    const scale=10/Math.hypot(p.velocity.x,p.velocity.z);
    return Math.atan2(p.position.x-foot.x-p.velocity.x*scale,p.position.z-foot.z-p.velocity.z*scale);
  }
}

export interface RipostePlan {
  element: ElementId;
  flank: ElementId;
  outer?: ElementId;
}

/** 暂停页与实际出弹共用，不借用法杖内不可发射、次数耗尽的卡。 */
export function ripostePlan(s: CombatState): RipostePlan | undefined {
  const score=currentScore(s);
  const element=score?.forms[0]?.element ?? availableShots(s)[0]?.element;
  if (!element) return;
  return {
    element,
    flank:score?.tier ? score.element : element,
    outer:score && score.tier>=2 ? score.colors[1]??element : undefined,
  };
}

function respond(s: CombatState, yaw: number): RiposteCue | undefined {
  const plan=ripostePlan(s);
  if (!plan) return;
  const count=plan.outer ? 5 : 3;
  if (s.projectiles.length+RESERVED+count>MAX_ACTIVE_PROJECTILES) return;
  // 中路取本杖真实进化元素，外翼取职业与杖色。只借元素，不复制载荷、次数、击杀奖励。
  shoot(s,REPLY,s.player.position,yaw,forms[plan.element]);
  for (const side of [-1,1]) {
    shoot(s,REPLY,s.player.position,yaw+side*.205,forms[plan.flank]);
    if (plan.outer) shoot(s,REPLY,s.player.position,yaw+side*.41,forms[plan.outer]);
  }
  return {tick:s.run.tick,element:plan.element,count};
}

/** 每个 GameApp 独占一次冲刺的短暂判定。只从实际 player-dash 起算，每步最多触发一次。 */
export class Riposte {
  private pending?: Start;
  private start?: Start;

  prepare(s: CombatState): void {
    this.pending=undefined;
    if (s.run.phase!=="playing" || !s.player.alive) return;
    const at:Start={position:{...s.player.position}, time:s.time, tick:s.run.tick+1,
      bolts:new Set(),attackers:new Map()};
    if (upcoming(s,at)) this.pending=at;
  }
  private lastTick=-1;
  private shownUntil=0;
  cue?: RiposteCue;
  private guide?: Guide;
  get signal(): DodgeWindow | undefined { return this.guide && (this.guide==="leave" ? "leave":"side"); }
  get axis(): DodgeAxis | undefined { return this.guide==="leave" ? undefined : this.guide; }

  clear(): void {
    this.pending=this.start=this.guide=this.cue=undefined;
    this.lastTick=-1;
    this.shownUntil=0;
  }

  advance(s: CombatState, first: number): boolean {
    if (!s.player.alive || s.run.phase==="victory" || s.run.phase==="gameover") {
      this.clear();
      return false;
    }
    if (s.run.tick===this.lastTick || s.run.phase==="paused") return false;
    this.lastTick=s.run.tick;
    const pending=this.pending;
    this.pending=undefined;
    if (s.time>=this.shownUntil) this.cue=undefined;
    // 预警剩余和移动各自按固定步推进，允许落在下一个 60 Hz 采样点。
    if (this.start && s.time-this.start.time>WINDOW+1/60) this.start=undefined;
    for (let i=first;i<s.events.length;i++) {
      const e=s.events[i];
      if (e.type==="player-hit" || (e.type==="enemy-aoe" && e.hit)) {
        this.start=this.guide=undefined;
        return false;
      }
      if (e.type==="player-dash") this.start=pending?.tick===s.run.tick ? pending : undefined;
    }
    if (this.start || s.player.dashCooldown>0) this.guide=undefined;
    else if (s.run.tick%3===0) this.guide=upcoming(s);
    if (!this.start) return false;
    const yaw=crossed(s,this.start,first);
    if (yaw===undefined) return false;
    this.start=undefined;
    const cue=respond(s,yaw);
    if (!cue) return false;
    this.cue=cue;
    this.shownUntil=s.time+.98;
    return true;
  }
}
