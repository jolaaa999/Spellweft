import { clamp, type Vec3 } from "./math";
import type { CombatState, EnemyState, ProjectileState, SpellField } from "./types";
import { sweepTerrain } from "./terrain";
import { catalyzeArea } from "./surfaces";

const profiles = {
  burn:    { radius: 2.35, lifetime: 2.4, interval: 0.4, scale: 0.16, element: "fire" },
  frost:   { radius: 3.10, lifetime: 2.5, interval: 0.5, scale: 0.11, element: "ice" },
  venom:   { radius: 2.70, lifetime: 3.0, interval: 0.3, scale: 0.15, element: "poison" },
  storm:   { radius: 3.35, lifetime: 2.1, interval: 0.7, scale: 0.38, element: "lightning" },
  gravity: { radius: 3.85, lifetime: 2.4, interval: 0.3, scale: 0.08, element: "arcane" },
  mend:    { radius: 2.55, lifetime: 2.5, interval: 0.5, scale: 0.08, element: "arcane" },
} as const;

export function spellFieldElement(kind: SpellField["kind"]) {
  return Object.hasOwn(profiles, kind) ? profiles[kind].element : undefined;
}

export const MAX_SPELL_FIELDS = 24;
const MAX_FIELD_HITS_PER_STEP = 80;

/** 法杖与主动技共用同一场池。瞬发技沿用爆炸载体的身份，无需制造一枚假飞弹。 */
export function leaveSpellField(
  state: CombatState, p: Pick<ProjectileState, "id" | "spellId" | "position" | "weave" | "damage">, duration?: number,
) {
  const kind = p.weave?.field;
  if (!kind) return;
  const f = profiles[kind];
  if (state.fields.length >= MAX_SPELL_FIELDS) state.fields.shift();
  state.fields.push({
    id: p.id, spellId: p.spellId, kind, position: { ...p.position, y: 0 }, element: f.element,
    damage: clamp(p.damage * f.scale, 0.6, kind === "mend" ? 2 : 24),
    radius: f.radius, age: 0,
    lifetime: duration !== undefined && Number.isFinite(duration) && duration > 0 ? Math.min(3, duration) : f.lifetime,
    nextPulse: 0,
  });
}

export function mend(state: CombatState, amount: number) {
  const player = state.player;
  if (!player.alive || player.hp <= 0 || state.run.phase !== "playing") return;
  player.hp = Math.min(player.maxHp, player.hp + amount);
}

type Strike = (state: CombatState, source: SpellField | ProjectileState, target: EnemyState,
  damage: number, from?: Vec3) => void;
type Force = (enemy: EnemyState, dirX: number, dirZ: number, strength: number) => void;

/** 场的脉冲全用模拟时间。伤害、死亡、反应、抗击退仍交由战斗入口。 */
export function advanceFields(state: CombatState, dt: number, strike: Strike, force: Force) {
  if (!state.fields.length) return;
  let remaining = MAX_FIELD_HITS_PER_STEP;
  for (const field of state.fields) {
    field.age += dt;
    if (field.age + 1e-7 < field.nextPulse || field.nextPulse + 1e-7 >= field.lifetime) continue;
    // 最后一跳之后的游标落在寿命终点，非整周期的延时也能在任意一帧保存。
    field.nextPulse = Math.min(field.lifetime, field.nextPulse + profiles[field.kind].interval);
    catalyzeArea(state, field.element, field.position, field.radius);
    const { x, z } = field.position;
    if (field.kind === "mend") {
      if (Math.hypot(state.player.position.x - x, state.player.position.z - z) <= field.radius) {
        mend(state, field.damage);
      }
      continue;
    }
    for (const target of state.enemies) {
      if (remaining <= 0) break;
      if (!target.alive) continue;
      const dx = x - target.position.x;
      const dz = z - target.position.z;
      const distance = Math.hypot(dx, dz);
      if (distance > field.radius + target.radius) continue;
      if (field.kind === "gravity" && distance > 0.2) {
        force(target, dx / distance, dz / distance, Math.min(13, 5 + 3 * distance));
      }
      strike(state, field, target, field.damage);
      remaining--;
    }
  }
  state.fields = state.fields.filter(f => f.age + 1e-7 < f.lifetime);
}

/** 冰场内减速，不写回基础移速，离开立即恢复。 */
export function frostSpeed(state: CombatState, target: EnemyState) {
  for (const f of state.fields) {
    if (f.kind === "frost" && Math.hypot(f.position.x - target.position.x, f.position.z - target.position.z)
      <= f.radius + target.radius) return target.isBoss ? 0.85 : 0.52;
  }
  return 1;
}

/** 只从第一次直击连锁。逐跳取 5.2 格内最近且无遮挡的另一个目标，强度随距离链衰减。 */
export function relayChain(state: CombatState, p: ProjectileState, first: EnemyState, strike: Strike) {
  if (!p.weave?.chain) return;
  const jumps = Math.min(5, p.weave.chain);
  p.weave.chain = 0;
  const visited = new Set([first.id]);
  let from = first.position;
  let damage = p.damage;
  for (let n = 0; n < jumps; n++) {
    let nearest: EnemyState | undefined;
    let shortest = 5.2;
    for (const candidate of state.enemies) {
      if (!candidate.alive || visited.has(candidate.id)) continue;
      const x = candidate.position.x - from.x;
      const z = candidate.position.z - from.z;
      const distance = Math.hypot(x, z);
      if (distance > shortest || (distance === shortest && nearest && nearest.id < candidate.id)) continue;
      if (state.terrain && sweepTerrain(state.terrain, from, { x, z }, 1)) continue;
      nearest = candidate;
      shortest = distance;
    }
    if (!nearest) return;
    visited.add(nearest.id);
    damage *= 0.72;
    strike(state, p, nearest, damage, from);
    from = nearest.position;
  }
}
