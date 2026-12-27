import {
  castOriginOf, PLAYER_DEFAULTS,
  type CombatEvent, type CombatState, type SkillCastSpec, type Vec3,
} from "@spellweft/combat-core";
import { angle, field, nearest, ring, shoot, type Shot } from "./shot";
import { fired } from "./resonance/beat";
import { wardTier } from "../expedition/wards/director";
import { killInterval } from "../expedition/endurance";
import { announce, type Score } from "./resonance/score";
import { handoff, onBeat, onDash, onSkill, onHarvest, onWell } from "./resonance/perform";

/** 每份计数从选中时开始，全部时间来自模拟时钟。 */
export interface GiftClock {
  acquired: number;
  ready: number;
  count: number;
}
export type Clocks = Map<string, GiftClock>;

const counter: Shot = { element: "ice", speed: 15, life: .95, damage: 13, radius: .22, weave: { pierce: 2 } };
const echo: Shot = { element: "lightning", speed: 28, life: .87, damage: 17, radius: .26, weave: { chain: 3, motion: "beam" } };
const fire: Shot = { element: "fire", speed: 16, life: 1.55, damage: 9, radius: .25, blast: 2.45 };
const bloom: Shot = { element: "poison", speed: 11, life: .78, damage: 12, radius: .22, weave: { pierce: 1 } };
const arc: Shot = { element: "lightning", speed: 15, life: 1, damage: 15, radius: .18, weave: { chain: 2 }, home: true };
const twin: Shot = { element: "ice", speed: 18, life: 1.9, damage: 21, radius: .29, weave: { motion: "return", pierce: 4 } };
const nova: Shot = { element: "fire", speed: 13, life: 1, damage: 17, radius: .25, weave: { pierce: 3 } };
const wake: Shot = { element: "lightning", speed: 10, life: 3, damage: 12, radius: .32, weave: { motion: "orbit", pierce: 9 } };

export function drink(s: CombatState, id: string) {
  if (id !== "gift.potion.dew") return;
  s.player.hp = s.player.maxHp;
  s.player.invulnerableTimer = Math.max(s.player.invulnerableTimer, 4);
  s.weapon.state.mana = s.weapon.wand.manaMax;
  s.skills = { E: { readyAt: s.time }, Q: { readyAt: s.time } };
}

function onKill(s: CombatState, c: Clocks, at: Vec3, score?: Score) {
  const ward = c.get("gift.hero.ward");
  const guarded = !!ward && ++ward.count % 8 === 0;
  if (guarded) {
    // 每次八杀仍刷新冲刺与卫星联动。只有连续免疫在高阶需要恢复。
    s.player.dashCooldown = 0;
    const interval = killInterval(wardTier(s) ?? 0, "gift.hero.ward");
    if (!interval || ward.ready <= s.time) {
      s.player.invulnerableTimer = Math.max(s.player.invulnerableTimer, 1.2);
      if (interval) ward.ready = s.time + interval;
    }
  }
  const spikes = c.get("gift.talent.bloom");
  const blooming = !!spikes && ++spikes.count % 3 === 0;
  if (blooming) ring(s, "gift.talent.bloom", at, 7, bloom);
  const lightning = c.get("gift.talent.arc");
  if (lightning && ++lightning.count % 2 === 0) {
    const yaw=angle(at, nearest(s, at, 15), s.player.yaw);
    const fuse=score?.active.has("fuse");
    const bolt=shoot(s, "gift.talent.arc", at, yaw, fuse ? {...arc,blast:1.95} : arc);
    if (bolt && fuse && score) announce(s,score,"fuse",at,1.9,yaw);
  }
  const collect = c.get("gift.talent.harvest");
  const picking = !!collect && ++collect.count % 6 === 0;
  if (picking) {
    const interval = killInterval(wardTier(s) ?? 0, "gift.talent.harvest");
    if (s.player.hp < s.player.maxHp && (!interval || collect.ready <= s.time)) {
      s.player.hp = Math.min(s.player.maxHp, s.player.hp + 6);
      if (interval) collect.ready = s.time + interval;
    }
    for (const orb of s.pickups) {
      if (!orb.alive) continue;
      // 全场晶体加速追向玩家，真正进入拾取范围时再由战斗核心记账。
      orb.magnet = true;
    }
  }
  if (score && (blooming || picking || guarded)) onHarvest(s,score,at,blooming,picking,guarded);
}

function onCast(s: CombatState, c: Clocks, event: Extract<CombatEvent, {type:"cast"}>, firstId: number, score?:Score) {
  if (!event.projectileCount || !event.element) return;
  const { position: at, element } = event;
  const target = event.targetId === null ? undefined : s.enemies.find(e => e.id === event.targetId);
  const shot = s.projectiles.find(p => p.owner === "player" && p.id >= firstId && p.id < firstId + event.projectileCount);
  const yaw = event.aimSource === "manual" ? s.player.yaw
    : shot && (shot.velocity.x || shot.velocity.z) ? Math.atan2(shot.velocity.x, shot.velocity.z)
    : angle(at, target?.position ?? nearest(s, at), s.player.yaw);
  const beat = c.get("gift.wand.echo");
  const echoed = !!beat && ++beat.count % 3 === 0;
  if (echoed) shoot(s, "gift.wand.echo", at, yaw, echo);
  if (c.has("gift.wand.prism")) {
    const prism: Shot = { element, speed: 16, life: 1.55, radius: .17, damage: 5, home: true };
    if (score?.active.has("mirror")) prism.weave = {motion:"return",pierce:2};
    if (score?.active.has("sparks")) prism.blast = 1.68;
    const left = shoot(s, "gift.wand.prism", at, yaw - .37, prism);
    shoot(s, "gift.wand.prism", at, yaw + .37, prism);
    if (score && left && (prism.weave || prism.blast)) {
      const key=prism.weave && (!prism.blast || fired(s)%2) ? "mirror" : "sparks";
      announce(s,score,key,at,1.92,yaw,element);
    }
  }
  const flare = c.get("gift.potion.flare");
  if (flare && s.time < flare.acquired + 30) {
    const brew = score?.active.has("brew");
    const p=shoot(s,"gift.potion.flare",at,yaw,brew ? {...fire,weave:{split:4}} : fire);
    if (score && brew && p) announce(s,score,"brew",at,1.75,yaw);
  }
  if (score?.tier) onBeat(s,score,at,yaw,echoed);
}

export function counterHit(s: CombatState, c: Clocks, score?: Score) {
  const thorns = c.get("gift.hero.counter");
  if (!thorns || !s.player.alive || s.time < thorns.ready) return;
  thorns.ready = s.time + 2;
  const bounce = score?.active.has("shatter");
  const before = s.nextProjectileId;
  ring(s, "gift.hero.counter", s.player.position, 10, bounce ? { ...counter, weave: { pierce: 2, bounces: 2 } } : counter);
  if (score && bounce && before < s.nextProjectileId) announce(s, score, "shatter", s.player.position, 2.55);
}

export function afterStep(s: CombatState, c: Clocks, from: number, firstId: number, score?:Score) {
  if (!s.player.alive || s.run.phase === "victory" || s.run.phase === "gameover") return;
  const trail = c.get("gift.hero.dash");
  // 只消费这一个固定步刚生成的事件。显示层稍后 drainEvents，与帧率无关。
  const end = s.events.length;
  for (let i = from; i < end; i++) {
    const e = s.events[i]!;
    if (e.type === "enemy-died") onKill(s, c, e.position, score);
    if (e.type === "cast") onCast(s, c, e, firstId, score);
    if (score?.tier && (e.type==="terrain-hit" || e.type==="trigger-activated")) handoff(s,score,e);
    if (score?.tier && e.type==="player-dash") onDash(s,score,e.position);
    if (e.type === "player-hit") counterHit(s, c, score);
    if (e.type === "player-dash" && trail) {
      field(s, "gift.hero.dash", e.position, "burn");
      trail.count = 2;
      trail.ready = s.time + .067;
    }
  }
  if (trail && trail.count > 0 && s.time >= trail.ready) {
    field(s, "gift.hero.dash", s.player.position, "burn");
    trail.count--;
    trail.ready += .067;
  }
  const well = c.get("gift.potion.vortex");
  if (well && s.time < well.acquired + 24 && s.time >= well.ready) {
    const at = nearest(s, s.player.position) ?? s.player.position;
    field(s, "gift.potion.vortex", at, "gravity");
    if (score?.tier) onWell(s,score,at);
    well.ready += 3;
  }
}

export function afterSkill(s: CombatState, c: Clocks, from: number, spec: SkillCastSpec, point?: Vec3, score?: Score) {
  if (!s.player.alive || s.run.phase !== "playing") return;
  for (let i = from; i < s.events.length; i++) {
    const e = s.events[i]!;
    if (e.type === "enemy-died") onKill(s, c, e.position, score);
  }
  const origin = castOriginOf(s, PLAYER_DEFAULTS.castOriginHeight);
  if (spec.slot === "E" && c.has("gift.skill.twin")) {
    const winter=score?.active.has("winter");
    const bird:Shot = winter ? {...twin,weave:{...twin.weave,field:"frost"}} : twin;
    const p=shoot(s, "gift.skill.twin", origin, s.player.yaw - .20, bird);
    shoot(s, "gift.skill.twin", origin, s.player.yaw + .20, bird);
    if (score && winter && p) announce(s,score,"winter",origin,2.31);
  }
  if (spec.slot === "Q" && c.has("gift.skill.nova")) {
    ring(s, "gift.skill.nova", point ?? origin, 12, nova);
  }
  if (c.has("gift.skill.wake")) ring(s, "gift.skill.wake", origin, 2, wake);
  if (score?.tier) onSkill(s,score,origin,spec.slot,point);
}
