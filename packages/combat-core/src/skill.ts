import { detonatePlayerArea, spawnSkillProjectile } from "./combat";
import { castOriginOf } from "./combat";
import { PLAYER_DEFAULTS } from "./factory";
import type { ElementId, ProjectileWeave } from "@spellweft/spell-core";
import { vec3Normalize, type Vec3 } from "./math";
import type { CombatState } from "./types";

/**
 * 角色主动技能（E / Q）的施放入口。
 *
 * 为什么单独一个模块而不是塞进 tryCast：
 * - tryCast 走法杖牌堆（抽牌、弃牌、Always Cast、法力），E/Q 是角色技能，
 *   套进去会意外消耗槽位与游标，这是明确禁止的；
 * - 但伤害结算必须复用同一套：范围伤害走 detonatePlayerArea，
 *   飞行体走 spawnSkillProjectile，都落在既有权威代码上，规则不重复。
 */

export type CharacterSkillSlot = "E" | "Q";

/** 一次技能施放需要的全部数值：由整合层把技能树运行时修正乘进来后再传 */
export interface SkillCastSpec {
  id: string;
  slot: CharacterSkillSlot;
  /** projectile = 朝瞄准方向喷出飞行体；nova = 以自身为圆心立即爆炸 */
  kind: "projectile" | "nova";
  damage: number;
  /** 爆炸/判定半径 */
  radius: number;
  speed: number;
  /** 飞行体数量（nova 恒为 1） */
  count: number;
  /** 扇形张角（弧度），0 表示全部朝同一方向 */
  spread: number;
  lifetime: number;
  /** 冷却秒数 */
  cooldown: number;
  element: ElementId;
  /** 主动技复用现有法术介质、连锁与持续场，默认不附带。 */
  weave?: Pick<ProjectileWeave, "medium" | "chain">;
  field?: ProjectileWeave["field"];
  /** 边缘伤害比例 */
  falloff: number;
  /** 施放需要的法力 */
  manaCost: number;
}

export type SkillCastFailure =
  | "not-playing"
  | "cooldown"
  | "mana"
  | "dead"
  | "locked";

export interface SkillCastResult {
  ok: boolean;
  reason: SkillCastFailure | null;
  /** 距可用还剩多少秒（0 = 可用） */
  remaining: number;
  projectiles: number;
  hits: number;
}

/** 读某个槽位距离可用的剩余秒数；没有记录时视为就绪 */
export function skillReadyIn(state: CombatState, slot: CharacterSkillSlot): number {
  const entry = state.skills?.[slot];
  if (entry === undefined) return 0;
  return Math.max(0, entry.readyAt - state.time);
}

/** 两个槽位的一次性快照，供 HUD 与验收脚本读取 */
export function skillCooldownSnapshot(state: CombatState): Record<
  CharacterSkillSlot,
  { readyIn: number; ready: boolean }
> {
  return {
    E: { readyIn: skillReadyIn(state, "E"), ready: skillReadyIn(state, "E") <= 0 },
    Q: { readyIn: skillReadyIn(state, "Q"), ready: skillReadyIn(state, "Q") <= 0 },
  };
}

/**
 * 尝试施放一个角色技能。
 *
 * 校验顺序（先便宜后昂贵，且失败不产生任何副作用）：
 * 战斗阶段 → 存活 → 冷却 → 法力。
 * 冷却以 CombatState.time 为准，所以暂停时自然不推进、读档后能对上。
 */
export function tryCastCharacterSkill(
  state: CombatState,
  spec: SkillCastSpec,
  aim: { direction?: Vec3; point?: Vec3 } = {},
): SkillCastResult {
  const fail = (reason: SkillCastFailure): SkillCastResult => ({
    ok: false,
    reason,
    remaining: skillReadyIn(state, spec.slot),
    projectiles: 0,
    hits: 0,
  });

  if (state.run.phase !== "playing") return fail("not-playing");
  if (!state.player.alive) return fail("dead");

  const remaining = skillReadyIn(state, spec.slot);
  if (remaining > 0) return fail("cooldown");
  if (spec.manaCost > 0 && state.weapon.state.mana < spec.manaCost) return fail("mana");

  // 通过校验后才扣资源与写冷却：失败绝不能留下半个技能
  if (spec.manaCost > 0) state.weapon.state.mana -= spec.manaCost;
  state.skills ??= { E: { readyAt: 0 }, Q: { readyAt: 0 } };
  state.skills[spec.slot] = { readyAt: state.time + spec.cooldown };

  const origin = castOriginOf(state, PLAYER_DEFAULTS.castOriginHeight);
  // 全局增伤（天赋 stat.damageMultiplier）对角色技能同样生效：
  // 它属于「玩家造成伤害」这一通道，不区分武器还是角色技能。
  const damageMultiplier = state.playerMods?.damageMultiplier ?? 1;
  const damage = spec.damage * damageMultiplier;
  let hits = 0;
  let projectiles = 0;

  if (spec.kind === "nova") {
    // 大招：以自身为圆心立即结算一次范围爆炸，落点可指定（默认脚下）
    const center = aim.point ?? { x: state.player.position.x, y: origin.y, z: state.player.position.z };
    hits = detonatePlayerArea(
      state,
      center,
      {
        radius: spec.radius, damage, falloff: spec.falloff,
        ...(spec.field && { field: { kind: spec.field, lifetime: spec.lifetime } }),
      },
      spec.id,
      spec.element,
    );
  } else {
    // 小技能：朝瞄准方向喷出 count 发飞行体，扇形均分
    const base = resolveAimDirection(state, origin, aim);
    for (let i = 0; i < spec.count; i += 1) {
      const offset = spec.count === 1 ? 0 : (i / (spec.count - 1) - 0.5) * spec.spread;
      const direction = rotateY(base, offset);
      const projectile = spawnSkillProjectile(state, {
        spellId: spec.id,
        element: spec.element,
        origin,
        direction,
        speed: spec.speed,
        damage,
        radius: spec.radius * 0.25,
        lifetime: spec.lifetime,
        // 溅射跟随主伤害走，否则增伤后直击涨了、溅射没涨，数值会互相矛盾
        explosion: { radius: spec.radius, damage: damage * 0.5, falloff: spec.falloff },
      });
      // 连锁剩余次数会在命中时递减。每发独占副本，不改写技能定义和其他子弹。
      if (spec.weave) projectile.weave = { ...spec.weave };
      projectiles += 1;
    }
    state.player.yaw = Math.atan2(base.x, base.z);
  }

  state.events.push({
    type: "cast",
    projectileCount: projectiles,
    manaCost: spec.manaCost,
    position: { ...origin },
    element: spec.element,
    mode: "manual",
    aimSource: aim.direction || aim.point ? "manual" : "auto",
    targetId: null,
  });

  return { ok: true, reason: null, remaining: 0, projectiles, hits };
}

/** 没有显式方向时朝最近敌人，再退化为角色朝向 */
function resolveAimDirection(
  state: CombatState,
  origin: Vec3,
  aim: { direction?: Vec3; point?: Vec3 },
): Vec3 {
  if (aim.direction) return normalize(aim.direction);
  if (aim.point) {
    const d = { x: aim.point.x - origin.x, y: 0, z: aim.point.z - origin.z };
    if (d.x * d.x + d.z * d.z > 1e-6) return normalize(d);
  }
  let best: { dx: number; dz: number; dist: number } | null = null;
  for (const enemy of state.enemies) {
    if (!enemy.alive) continue;
    const dx = enemy.position.x - origin.x;
    const dz = enemy.position.z - origin.z;
    const dist = dx * dx + dz * dz;
    if (best === null || dist < best.dist) best = { dx, dz, dist };
  }
  if (best !== null) return normalize({ x: best.dx, y: 0, z: best.dz });
  return normalize({ x: Math.sin(state.player.yaw), y: 0, z: Math.cos(state.player.yaw) });
}

function normalize(v: Vec3): Vec3 {
  const n = vec3Normalize(v);
  // 零向量时给一个稳定朝向：否则扇形会全部退化到同一点
  return Math.hypot(n.x, n.y, n.z) < 1e-6 ? { x: 0, y: 0, z: 1 } : n;
}

/** 绕 Y 轴旋转一个方向，用于把小技能摊成扇形 */
function rotateY(v: Vec3, angle: number): Vec3 {
  if (angle === 0) return v;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: v.x * cos + v.z * sin, y: v.y, z: -v.x * sin + v.z * cos };
}
