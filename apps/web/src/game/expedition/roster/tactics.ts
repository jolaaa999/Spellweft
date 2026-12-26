import type { EnemyAttackSpec, EnemyState } from "@spellweft/combat-core";

export type Species = "enemy.chaser" | "enemy.slime" | "enemy.hexer" | "enemy.archer" | "enemy.mage";

interface Tactic {
  name: string;
  hint: string;
  /** 相对这个实例的首招伤害。轻型补员沿用自己的基数，不套用图鉴完整版。 */
  damageScale: number;
  action: Omit<EnemyAttackSpec, "damage" | "projectile">;
  missileSpeed?: number;
}

const tactics: Record<Species, Tactic> = {
  "enemy.chaser": {
    name: "借岩扑杀", hint: "靠岩壁或踏上油火时会直扑。引到开阔处，沿预警线侧向闪开。",
    damageScale: 1.08,
    action: {
      id: "pack.chaser.pounce", kind: "rush", shape: "line",
      minRange: 2.25, maxRange: 4.8, radius: .63, telegraphRadius: 4.2,
      dashSpeed: 10.5, dashDuration: .4, windup: .81, recovery: .64, cooldown: 6.2,
    },
  },
  "enemy.slime": {
    name: "苔径滑跃", hint: "森林、菌林或水冰地面能让它远距离滑跃。横移避开长线，趁落地停顿反击。",
    damageScale: 1.12,
    action: {
      id: "pack.slime.slide", kind: "rush", shape: "line",
      minRange: 5.7, maxRange: 8.25, radius: .69, telegraphRadius: 7.8,
      dashSpeed: 12, dashDuration: .65, windup: 1.02, recovery: .72, cooldown: 7.4,
    },
  },
  "enemy.hexer": {
    name: "潮痕咒印", hint: "脚下有水、电流或冰霜时会被咒印锁定。在深渊停步也会引来咒印，走出圆环就能避开。",
    damageScale: 1.1,
    action: {
      id: "pack.hexer.sigil", kind: "aoe", shape: "ring",
      minRange: 3.6, maxRange: 11, radius: 1.65, telegraphRadius: 1.65,
      windup: 1.08, recovery: .56, cooldown: 7.2,
    },
  },
  "enemy.archer": {
    name: "分岔箭", hint: "弓手靠墙或身处冰域时会分射两箭。守住两条预警线之间的空隙，贴近迫它后撤。",
    damageScale: .96, missileSpeed: 15,
    action: {
      id: "pack.archer.fork", kind: "barrage", shape: "fan",
      minRange: 6.4, maxRange: 14.5, radius: .26, telegraphRadius: 14.5,
      count: 2, spread: .52, windup: .96, recovery: .58, cooldown: 6.8,
    },
  },
  "enemy.mage": {
    name: "引雾星簇", hint: "法师身边有同伴、火焰或毒雾时，会散射三枚星弹。先清掉近旁小怪，再从扇形弹隙穿过。",
    damageScale: .84, missileSpeed: 11.5,
    action: {
      id: "pack.mage.cluster", kind: "barrage", shape: "fan",
      minRange: 5.2, maxRange: 12.8, radius: .29, telegraphRadius: 12.8,
      count: 3, spread: .88, windup: 1.12, recovery: .65, cooldown: 8.2,
    },
  },
};

export function speciesOf(id: string): Species | undefined {
  const base = id.endsWith(".elite") ? id.slice(0, -6) : id;
  return Object.hasOwn(tactics, base) ? base as Species : undefined;
}

export function regularHint(definitionId: string): string | undefined {
  const species = speciesOf(definitionId);
  return species && tactics[species].hint;
}

export function regularTechnique(definitionId: string) {
  const species = speciesOf(definitionId);
  if (!species) return;
  const { name, action } = tactics[species];
  return { id: action.id, name, seconds: action.windup, shape: action.shape };
}

export function techniqueId(species: Species): string {
  return tactics[species].action.id;
}

export function makeTechnique(species: Species, enemy: EnemyState): EnemyAttackSpec {
  const { action, damageScale, missileSpeed } = tactics[species];
  const primary = enemy.attacks[0];
  const damage = Math.round((primary.projectile?.damage ?? primary.damage) * damageScale * 10) / 10;
  if (!missileSpeed) return { ...action, damage };
  return {
    ...action, damage,
    projectile: { damage, radius: action.radius, speed: missileSpeed, lifetime: (action.maxRange + 2) / missileSpeed },
  };
}
