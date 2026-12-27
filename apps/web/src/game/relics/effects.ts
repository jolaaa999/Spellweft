import {
  MAX_ACTIVE_PROJECTILES, MAX_SPELL_FIELDS, PLAYER_DEFAULTS, castOriginOf, sweepTerrain, vec3,
  type CombatState, type SpellField, type Vec3,
} from "@spellweft/combat-core";
import { angle, field, nearest, ring, shoot, type Shot } from "../draft/shot";
import { delay, EPS, type Anchor, type Carrier } from "./state";

const TRAVEL = PLAYER_DEFAULTS.moveSpeed * PLAYER_DEFAULTS.dashSpeedMultiplier * PLAYER_DEFAULTS.dashDuration;
const seed: Shot = { element: "poison", speed: 11.4, life: .73, damage: 13, radius: .185 };
const bell: Shot = { element: "lightning", speed: 19, life: 1.42, damage: 22, radius: .23, weave: { chain: 2 } };
const room = (s: CombatState, n: number) => s.projectiles.length + n <= MAX_ACTIVE_PROJECTILES;

function glow(s: CombatState, c: Carrier, origin: Vec3, target: Vec3, yaw: number, second = false) {
  c.flash = { at: s.time, origin: { ...origin }, target: { ...target }, yaw, second };
}

/** 场池已满时不挤掉先前施放的法术。远距锁定的附加场必须能从施法位置直达。 */
function place(s: CombatState, id: string, at: Vec3, kind: SpellField["kind"], power: number, from?: Vec3) {
  if (s.fields.length >= MAX_SPELL_FIELDS) return false;
  if (s.terrain) {
    if (from && sweepTerrain(s.terrain, from, { x: at.x - from.x, z: at.z - from.z }, 1)) return false;
    const floor = s.terrain.queryCircle(at.x, at.z, .035);
    if (floor.blocked || floor.touchesUnloaded) return false;
  }
  field(s, id, at, kind, kind === "gravity" ? 2.16 : 1.83, power);
  return true;
}

function facing(from: Vec3, target: Vec3 | undefined, fallback: number) {
  return target && Math.hypot(target.x - from.x, target.z - from.z) > .001
    ? angle(from, target) : fallback;
}

/** 种子只记录冲刺起点与方向。第二簇沿出发时的方向扫掠，遇岩壁提前开花。 */
function blossom(s: CombatState, c: Carrier, point: Anchor) {
  const { x, z, yaw } = point;
  const at = vec3(x, 0, z);
  const scatter = (centre: Vec3, twist: number) => {
    if (room(s, 6)) {
      for (let i = 0; i < 6; i++) shoot(s, "relic.forest", centre, yaw + twist + i * Math.PI / 3, seed);
    }
    if (c.rank >= 2) place(s, "relic.forest", centre, "venom", 18);
  };
  scatter(at, 0);
  let next = at;
  if (c.rank === 3) {
    const dx = Math.sin(yaw), dz = Math.cos(yaw);
    const reach = Math.min(4.2, TRAVEL * (s.playerMods?.moveSpeedMultiplier ?? 1));
    const wall = s.terrain && sweepTerrain(s.terrain, point, { x: dx, z: dz }, reach);
    const d = wall ? Math.max(0, wall.distance - .24) : reach;
    const px = x + dx * d, pz = z + dz * d;
    const test = s.terrain?.queryCircle(px, pz, .08);
    if (d > .3 && Math.max(Math.abs(px), Math.abs(pz)) <= s.arenaHalfSize &&
        !test?.blocked && !test?.touchesUnloaded) {
      next = vec3(px, 0, pz);
      scatter(next, Math.PI / 6);
    }
  }
  glow(s, c, at, next, yaw, true);
}

function toll(s: CombatState, c: Carrier, fallback: number, second: boolean) {
  const at = castOriginOf(s, PLAYER_DEFAULTS.castOriginHeight);
  const target = nearest(s, at);
  const yaw = facing(at, target, fallback);
  const bolt = shoot(s, "relic.ruins", at, yaw, bell);
  if (!bolt) return false;
  if (!second && c.rank >= 2) c.pending = { x: at.x, z: at.z, yaw };
  if (second && target && c.rank === 3) place(s, "relic.ruins", target, "storm", 21, at);
  glow(s, c, at, target ?? at, yaw, second);
  return true;
}

export function releasePending(s: CombatState, c: Carrier): void {
  const point = c.pending;
  if (!point || c.last === null || s.time + EPS < c.last + delay(c)) return;
  // 跨站或预算饱和也消费本次延迟，不能在以后的一帧重新释放。
  delete c.pending;
  if (Math.hypot(s.player.position.x - point.x, s.player.position.z - point.z) > 32) return;
  if (c.id === "forest") blossom(s, c, point);
  else if (c.id === "ruins") toll(s, c, point.yaw, true);
}

/** 全部弹体经玩家技能发射入口，命中、暴击、经验与终局继续由固定步决定。 */
export function activate(s: CombatState, c: Carrier, trigger: Vec3): boolean {
  const id = "relic." + c.id;
  const at = castOriginOf(s, PLAYER_DEFAULTS.castOriginHeight);
  switch (c.id) {
    case "forest": {
      if (!room(s, 6)) return false;
      const v = s.player.velocity;
      const yaw = Math.hypot(v.x, v.z) > .001 ? Math.atan2(v.x, v.z) : s.player.yaw;
      c.pending = { x: trigger.x, z: trigger.z, yaw };
      glow(s, c, trigger, trigger, yaw);
      return true;
    }
    case "mine": {
      const yaw = facing(at, trigger, s.player.yaw);
      const reach = Math.hypot(trigger.x - at.x, trigger.z - at.z);
      // 火钻穿过首个目标，再在其身后炸开；碎片由核心 terminalImpact 限流。
      const drill = shoot(s, id, at, yaw, {
        element: "fire", speed: 15.8, life: Math.max(.20, Math.min(1.8, (reach + 1.25) / 15.8)),
        damage: 26, radius: .26, weave: { pierce: 4, push: .68, ...(c.rank >= 2 && { split: 6 }) },
      });
      if (!drill) return false;
      if (c.rank === 3) place(s, id, trigger, "burn", 22, at);
      glow(s, c, at, trigger, yaw);
      return true;
    }
    case "ice":
    case "fungal": {
      const ice = c.id === "ice";
      const n = ice ? 5 : 3;
      if (!room(s, n)) return false;
      const target = nearest(s, at);
      const yaw = facing(at, target, s.player.yaw);
      const spec: Shot = ice
        ? { element: "ice", speed: 18, life: 1.53, damage: 15, radius: .205,
          ...(c.rank >= 2 && { weave: { motion: "return" as const, pierce: 3 } }) }
        : { element: "poison", home: true, speed: 11, life: 2.1, damage: 17, radius: .235,
          ...(c.rank >= 2 && { weave: { pierce: 1 } }) };
      for (let i = 0; i < n; i++) {
        shoot(s, id, at, yaw + (i - (n - 1) * .5) * (ice ? .235 : .69), spec);
      }
      if (c.rank === 3 && target) place(s, id, target, ice ? "frost" : "venom", 20, at);
      glow(s, c, at, target ?? at, yaw);
      return true;
    }
    case "ruins": return toll(s, c, s.player.yaw, false);
    case "abyss": {
      if (!place(s, id, trigger, "gravity", 22)) return false;
      if (c.rank >= 2 && room(s, 8)) {
        ring(s, id, trigger, 8, {
          element: "arcane", speed: 10.6, life: 1.46, damage: 12, radius: .19,
          ...(c.rank === 3 && { weave: { motion: "return" as const, pierce: 3 } }),
        });
      }
      glow(s, c, trigger, trigger, s.player.yaw);
      return true;
    }
  }
}
