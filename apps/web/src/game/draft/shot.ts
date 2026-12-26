import { leaveSpellField, MAX_ACTIVE_PROJECTILES, PLAYER_DEFAULTS, spawnSkillProjectile,
  type CombatState, type SpellField, type Vec3 } from "@spellweft/combat-core";
import type { ElementId, ProjectileWeave } from "@spellweft/spell-core";

export function nearest(state: CombatState, from: Vec3, reach = PLAYER_DEFAULTS.castRange as number, exclude?: number) {
  let best: Vec3 | undefined;
  for (const enemy of state.enemies) {
    if (!enemy.alive || enemy.id===exclude) continue;
    const d = Math.hypot(enemy.position.x - from.x, enemy.position.z - from.z);
    if (d >= reach) continue;
    reach = d;
    best = enemy.position;
  }
  return best;
}

export function angle(from: Vec3, to?: Vec3, fallback = 0) {
  return to ? Math.atan2(to.x - from.x, to.z - from.z) : fallback;
}

export interface Shot {
  element: ElementId;
  speed: number;
  life: number;
  damage: number;
  radius: number;
  weave?: ProjectileWeave;
  home?: boolean;
  /** 从已命中的目标身上分裂，不再消耗一次接触或穿透。 */
  fromEnemy?: number;
  blast?: number;
}
export function shoot(s: CombatState, spellId: string, at: Vec3, yaw: number, spec: Shot) {
  // 被动弹和普通施法共用投射物预算。绝不复制载荷或递归创建施法事件。
  if (s.projectiles.length >= MAX_ACTIVE_PROJECTILES) return;
  const damage = spec.damage * (s.playerMods?.damageMultiplier ?? 1);
  const p = spawnSkillProjectile(s, {
    spellId, element: spec.element, origin: { ...at, y: Math.max(at.y, .75) },
    direction: { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) }, speed: spec.speed,
    damage, radius: spec.radius, lifetime: spec.life,
    explosion: spec.blast ? { radius: spec.blast, damage: damage * 1.4, falloff: .6 } : null,
  });
  if (spec.weave) p.weave = { ...spec.weave };
  p.homing = !!spec.home;
  if (spec.fromEnemy!==undefined) p.struckEnemyIds=[spec.fromEnemy];
  return p;
}
export function ring(s: CombatState, id: string, at: Vec3, count: number, spec: Shot) {
  for (let i = 0; i < count; i++) shoot(s, id, at, s.player.yaw + i * 2 * Math.PI / count, spec);
}
export function field(s: CombatState, id: string, at: Vec3, kind: SpellField["kind"], lifetime = kind === "burn" ? 2 : 2.4, damage = 21) {
  leaveSpellField(s, {
    id: s.nextProjectileId++, spellId: id, position: at, damage: damage * (s.playerMods?.damageMultiplier ?? 1),
    weave: { field: kind },
  }, lifetime);
}
