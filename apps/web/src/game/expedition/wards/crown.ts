import type { BossPlan, CombatState, EnemyAttackSpec } from "@spellweft/combat-core";
import { wardTier } from "./director";

export const LAST_LIGHT = .24;

/** 六阶专用。倒数第四分之一圈先留仪式停顿，然后给出带缝隙的扇面和追击预告。 */
export function finalAct(base: BossPlan): BossPlan {
  const rays: EnemyAttackSpec = {
    id: "guardian.crown.rays", kind: "barrage", shape: "fan", minPhase: 3,
    minRange: 0, maxRange: 21, telegraphRadius: 16, radius: .29,
    damage: 9, windup: 1.37, cooldown: 5.6, recovery: .38, count: 9, spread: 2.62,
    projectile: { damage: 9, speed: 10.7, radius: .29, lifetime: 2.5 },
  };
  const charge: EnemyAttackSpec = {
    id: "guardian.crown.cross", kind: "charge", shape: "line", minPhase: 3,
    minRange: 3.3, maxRange: 12.6, telegraphRadius: 11.76, radius: 1.05,
    damage: 18, dashSpeed: 16.8, dashDuration: .7,
    windup: 1.14, cooldown: 7, recovery: .56,
    followUpId: rays.id, followUpMinPhase: 3,
  };
  return {
    ...base,
    attacks: [...base.attacks, rays, charge],
    phases: [...base.phases, {
      phase: 3, enterAtHpRatio: LAST_LIGHT, ritualSeconds: 1.3,
      preferredRange: 6.4, strafe: .72,
      attackIds: [...base.phases[1].attackIds, rays.id, charge.id],
      onEnter: { radius: 3.6, equivalentDamage: 28 },
    }],
  };
}

/**
 * 阶段阈值、转场和地形由现有 BossPlan 执行。通用守卫控制器默认只分两段；
 * 只有六阶末段才交由此计划掌管剩余阶段，避免下一步把第三段改回第二段。
 * 起手中的攻击、已扣除的冷却和预警目标原样保留。只改这只守卫的实例。
 */
export function bindFinalAct(s: CombatState, phase: number): void {
  if (phase !== 3 || wardTier(s) !== 6 || s.run.phase !== "playing") return;
  const boss = s.enemies.find(e => e.id === s.boss.enemyId && e.alive && e.isBoss);
  if (!boss || boss.ai.phase === 3 || !boss.attacks.some(a => a.minPhase === 3)) return;
  const sped = boss.params.enrageCooldownScale;
  boss.params = { ...boss.params, enrageAt: 1 };
  boss.ai.phase = 3;
  s.boss.phase = 3;
  // 出招仍交由核心按距离、视线和冷却决定。首次出招优先使用星冠。
  boss.attacks = boss.attacks.map((a, i) => {
    if (a.minPhase === 3) return a;
    boss.ai.cooldowns[i] = Math.max(boss.ai.cooldowns[i], 2);
    return { ...a, cooldown: a.cooldown * sped };
  });
  s.events.push({
    type: "boss-phase", enemyId: boss.id, phase: 3, name: boss.name, position: { ...boss.position },
  });
}
