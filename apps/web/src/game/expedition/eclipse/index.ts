import { terrainFootprint, triggerTrap, type CombatState } from "@spellweft/combat-core";
import type { EclipseTier } from "../ascent";
import { retortName } from "../reprisal";
import type { ExpeditionBiome, ExpeditionPoint } from "../types";
import { contains, offset, onSeal, project, TURN } from "./patterns";
import { AFTER, REST, chained, pattern, windup, type EclipseState, type Pulse } from "./state";

export { newEclipse, readEclipse, resumeEclipse, type EclipseState } from "./state";

interface Context {
  tier: EclipseTier;
  rank: 1 | 2 | 3;
  biome: ExpeditionBiome;
  encounter: boolean;
  boss: boolean;
  enabled: boolean;
}

function clearPath(s: CombatState, to: ExpeditionPoint) {
  const { x, z } = s.player.position;
  const radius = terrainFootprint(s.player.radius);
  if (Math.abs(to.x) + radius > s.arenaHalfSize || Math.abs(to.z) + radius > s.arenaHalfSize) return false;
  if (!s.terrain) return true;
  const dx = to.x - x, dz = to.z - z;
  // 将每个采样圆放大到能覆盖相邻两点间的整条步行足迹，避免斜擦微格墙角。
  const steps = Math.ceil(Math.hypot(dx, dz) / .16);
  const cover = Math.hypot(radius, .08);
  for (let i = 0; i <= steps; i++) {
    const ground = s.terrain.queryCircle(x + dx * i / steps, z + dz * i / steps, cover);
    if (ground.blocked || ground.touchesUnloaded) return false;
  }
  return true;
}

const turns = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8];

/** 二段有机会封路。只封畅通直路，必须能原地停步躲开。冲刺不当作常速外推。 */
function intercept(s: CombatState, p: Pulse, cycle: number, bearing: number): Pulse | null {
  const v = s.player.velocity;
  const speed = Math.hypot(v.x, v.z);
  if (s.player.dashTimer > 0 || !Number.isFinite(speed) || speed < 4 || speed > 12) return null;
  const ahead = { x: p.x + v.x * p.remaining, z: p.z + v.z * p.remaining };
  if (!clearPath(s, ahead)) return null;
  const stopped = { x: p.x + v.x * .25, z: p.z + v.z * .25 };
  // 预警中心至多在身前 5.8 米。不追踪转向或临时加速，落地也不再读速度。
  const lead = Math.min(5.8 / speed, p.remaining * .68);
  const target = { x: p.x + v.x * lead, z: p.z + v.z * lead };
  const shape = pattern(cycle, p);
  for (const delta of [0, 1, -1, 2, -2, 3, -3]) {
    const turn = (bearing + delta) & 15;
    const { parts, seal } = project(target, turn, shape);
    if (Math.abs(seal.x) > s.arenaHalfSize || Math.abs(seal.z) > s.arenaHalfSize) continue;
    if (parts.some(part => contains(part, ahead)) && !parts.some(part => contains(part, p) || contains(part, stopped)))
      return { ...p, ...target, turn, intercept: true };
  }
  return null;
}

/** 先尝试沿行进方向生长，再依次向左右转。无法步行脱险的死角不生成危机。 */
function place(r: EclipseState, s: CombatState, ctx: Context, beat: 1 | 2): Pulse | null {
  const { biome, rank, tier } = ctx;
  if (!tier) return null;
  const { position, velocity: v } = s.player;
  const p: Pulse = { x: position.x, z: position.z, turn: 0, tier, rank, biome, beat, phase: "warning", remaining: 0 };
  p.remaining = windup(r.cycle, p);
  const { refuge } = pattern(r.cycle, p);
  const bearing = v.x * v.x + v.z * v.z > .25 ? Math.round(Math.atan2(v.z, v.x) / TURN)
    : (s.run.seed + r.cycle * 5 + rank * 3 + beat * 2) & 15;
  if (beat === 2) {
    const ahead = intercept(s, p, r.cycle, bearing);
    if (ahead) return ahead;
  }
  for (const delta of turns) {
    p.turn = (bearing + delta) & 15;
    const escape = offset(p, p.turn * TURN, refuge.x, refuge.z);
    if (clearPath(s, escape)) return p;
  }
  return null;
}

function retire(r: EclipseState, delay: number): void {
  if (r.pulse) r.cycle = (r.cycle + 1) % 8;
  r.pulse = null;
  r.delay = delay;
}

function strike(p: Pulse, cycle: number, s: CombatState): void {
  const { parts, seal } = project(p, p.turn, pattern(cycle, p));
  const foot = s.player.position;
  p.remaining = AFTER;
  if (p.beat === 1 && chained(cycle, p.tier) && onSeal(foot, seal)) p.phase = "broken";
  else if (!parts.some(part => contains(part, foot))) p.phase = "evaded";
  else {
    // 高阶加的是变招与第二拍，不按阶位放大伤害。交叠处同一次落地只扣一次。
    const lost = triggerTrap(s, (p.beat === 1 ? 10 : 6) + p.rank * 2);
    p.phase = lost > 0 ? "hit" : "blocked";
  }
}

/** 固定步独占时钟。交互锁撤掉旧落点，暂停保留整套预警，余波不二次判伤。 */
export function tickEclipse(r: EclipseState, s: CombatState, ctx: Context, dt: number): void {
  if (s.run.phase !== "playing" || !s.player.alive || s.player.hp <= 0 || s.run.bossDefeated ||
      !Number.isFinite(dt) || dt <= 0) return;
  const p = r.pulse;
  if (ctx.tier && !p) r.delay = Math.min(r.delay, REST[ctx.tier] + 2);
  if (!ctx.tier || !ctx.enabled || p && (p.biome !== ctx.biome || p.rank !== ctx.rank || p.tier !== ctx.tier)) {
    retire(r, Math.max(3.5, r.delay));
    return;
  }
  const step = Math.min(dt, .1);
  if (!p) {
    r.delay = Math.max(0, r.delay - step);
    if (r.delay > 1e-7) return;
    // 不与已经蓄力的精英或守卫争第一帧提示。落点一经画出，不再随敌人动作改变。
    if ((ctx.boss || ctx.encounter) && s.enemies.some(e => e.alive &&
        (e.isBoss || e.definitionId.startsWith("enemy.elite_")) && (e.windupTimer > 0 || e.ai.lungeLeft > 0))) {
      r.delay = .6;
      return;
    }
    r.pulse = place(r, s, ctx, 1);
    r.delay = r.pulse ? 0 : 1.5;
    return;
  }
  p.remaining -= step;
  if (p.remaining > 1e-7) return;
  if (p.phase === "warning") {
    strike(p, r.cycle, s);
    return;
  }
  if (p.phase !== "broken" && p.beat === 1 && chained(r.cycle, p.tier)) {
    const next = place(r, s, ctx, 2);
    if (next) {
      r.pulse = next;
      return;
    }
  }
  const rest = REST[ctx.tier] - .65 * (ctx.rank - 1);
  retire(r, rest + (ctx.boss ? 2 : ctx.encounter ? 1 : 0));
}

const feedback = { hit: "地貌击中", blocked: "护身挡下", evaded: "已避开", broken: "青印已断招" };

export function eclipseStatus(record: EclipseState) {
  const p = record.pulse;
  if (!p) return;
  const shape = pattern(record.cycle, p);
  const danger = p.phase === "warning";
  const extra = p.beat === 1 && chained(record.cycle, p.tier);
  const hint = p.phase !== "warning" ? feedback[p.phase] + (extra && p.phase !== "broken" ? " · 还有一击" : "")
    : p.intercept ? "前路追击 · 停步或改道"
    : shape.hint + (extra ? " · 踩住青印断招" : p.beat === 2 ? " · 追击" : "");
  const duration = danger ? windup(record.cycle, p) : AFTER;
  return {
    name: shape.name,
    hint: p.phase === "broken" ? hint + " · " + retortName(p.biome) : hint,
    remaining: p.remaining, duration, danger,
  };
}
