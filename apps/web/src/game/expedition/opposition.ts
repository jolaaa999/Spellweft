import type { CombatState, EnemyAttackSpec, EnemyDefinition, EnemyState } from "@spellweft/combat-core";
import type { EclipseTier } from "./ascent";
import type { ExpeditionBiome } from "./types";
import { eliteDefinition } from "./elites";

/** 变更只作用于本次实例。不给共用敌人缓存和试法庭的训练对手加难度。 */
function trained(move: EnemyAttackSpec, tier: EclipseTier): EnemyAttackSpec {
  const damage = Math.round(move.damage * (1 + .024 * tier) * 10) / 10;
  return {
    ...move, damage, cooldown: move.cooldown * (1 - .026 * tier),
    ...(move.projectile && { projectile: { ...move.projectile, damage } }),
  };
}

export function challenger(
  home: ExpeditionBiome, rank: number, wards: boolean, tier: EclipseTier, previous?: ExpeditionBiome,
): EnemyDefinition {
  const base = eliteDefinition(home, rank, wards);
  if (!tier || !base.attacks) return base;
  const attacks = base.attacks.map(a => trained(a, tier));
  if (tier >= 4 && previous && previous !== home) {
    // 每一域的末式是该精英特有的招。原招式 ID 也用于显示真实预警与闪避方法。
    const echo = eliteDefinition(previous, rank).attacks?.at(-1);
    if (echo) attacks.push({ ...trained(echo, tier), minPhase: 2, windup: echo.windup + .18 });
  }
  return {
    ...base, attacks, maxHp: Math.round(base.maxHp * (1 + tier * .068)),
    speed: base.speed * (1 + tier * .016),
  };
}

/** 高阶斥候的区别在战术。弓手交叉火力、近身者逼玩家让路、术士布下第二个落点。 */
const scoutMark = "scout.";
export function scoutOf(e: EnemyState) {
  return e.attacks.some(a => a.id.startsWith(scoutMark));
}

function escortMove(e: EnemyState): EnemyAttackSpec {
  const base = e.attacks[0];
  const id = scoutMark + e.definitionId.slice(6).replace(/\.elite$/, "");
  const damage = Math.max(4, Math.round((base?.projectile?.damage ?? base?.damage ?? e.attackDamage) * .92));
  if (id === "scout.chaser" || id === "scout.slime") {
    const reach = id === "scout.chaser" ? 6.6 : 5.4;
    return {
      id, damage, kind: "rush", shape: "line", windup: 1.04, cooldown: 6,
      minRange: 1.9, maxRange: reach + .4, radius: .55, telegraphRadius: reach,
      dashSpeed: reach / .55, dashDuration: .55, recovery: .7,
    };
  }
  if (id === "scout.hexer") {
    return { id, damage, kind: "aoe", shape: "ring", windup: 1.45, cooldown: 7,
      minRange: 0, maxRange: 11, radius: 2.34, telegraphRadius: 2.34, recovery: .8 };
  }
  const reach = id === "scout.archer" ? 14 : 11;
  return {
    id, damage, kind: "barrage", shape: "fan", minRange: 3, maxRange: reach,
    count: reach === 14 ? 4 : 5, spread: reach === 14 ? 1.26 : 1.75,
    radius: .23, telegraphRadius: reach, windup: 1.2, cooldown: 6.3, recovery: .72,
    projectile: { damage, radius: .23, speed: 11.3, lifetime: (reach + 1.5) / 11.3 },
  };
}

/** 每只新补员只处理一次，斥候与友军的强化绝不跨状态叠加。由 roster 的原装配入口调用。 */
export function markScout(s: CombatState, e: EnemyState, tier: EclipseTier, group: boolean) {
  if (tier < 2 || group || !e.definitionId.endsWith(".elite") || !e.attacks.length) return;
  const active = s.enemies.filter(x => x.alive && scoutOf(x)).length;
  if (active >= (tier >= 5 ? 2 : 1)) return;
  e.name = "蚀星斥候 · " + e.name.replace(/^精英·/, "");
  const healthRatio = e.hp / e.maxHp;
  e.maxHp = Math.round(e.maxHp * (1.23 + tier * .06));
  e.hp = Math.min(e.maxHp, healthRatio * e.maxHp);
  e.attacks.push(escortMove(e));
  e.ai.cooldowns.push(.62);
}

/** 优先让出同时出招的名额。斥候也必须按真实射程、视线、前摇和后摇行动。 */
export function limitScouts(s: CombatState, encounter: boolean) {
  const active = s.enemies.filter(e => e.alive && scoutOf(e));
  if (!active.length) return;
  let occupied = encounter || active.some(e => (e.windupTimer > 0 || e.ai.lungeLeft > 0) &&
    e.ai.attackSpecId?.startsWith(scoutMark));
  for (const e of active) {
    if (e.windupTimer > 0 || e.ai.lungeLeft > 0 || e.ai.hurtLeft > 0 || e.ai.recoveryLeft > 0) continue;
    const slot = e.attacks.findIndex(a => a.id.startsWith(scoutMark));
    if (e.ai.cooldowns[slot] > .04) continue;
    const spec = e.attacks[slot];
    const distance = Math.hypot(e.position.x - s.player.position.x, e.position.z - s.player.position.z);
    if (occupied || distance < spec.minRange || distance > spec.maxRange) {
      e.ai.cooldowns[slot] = .17;
    } else occupied = true;
  }
}
