import type { CombatState, EnemyState } from "@spellweft/combat-core";
import { regionAtWorld, type WorldRuntime } from "@spellweft/world-runtime";
import { opportunity } from "./conditions";
import type { EclipseTier } from "../ascent";
import { limitScouts, markScout } from "../opposition";
import { makeTechnique, speciesOf, techniqueId, type Species } from "./tactics";

export { regularHint, regularTechnique } from "./tactics";

function busy(e: EnemyState): boolean {
  return e.windupTimer > 0 || e.ai.lungeLeft > 0;
}

/** 保留原招式和它们的冷却序号。工厂的 params 来自种类缓存，实例必须先复制。 */
function outfit(e: EnemyState, species: Species, rank: number, encounter: boolean): number {
  const slot = e.attacks.length;
  const step = rank >= 3 ? 2 : rank >= 2 ? 1 : 0;
  const nextHp = Math.round(e.maxHp * (1.12 + .03 * step));
  e.hp = Math.min(nextHp, e.hp / e.maxHp * nextHp);
  e.maxHp = nextHp;
  e.speed *= 1.06 + step * .02;
  const params = { ...e.params };
  // 奥术师本身已有半血狂暴，不能覆盖。其他种类受伤后稍微缩短出招间隔。
  if (params.enrageAt >= 1) {
    params.enrageAt = .7;
    params.enrageCooldownScale = .92;
  }
  switch (species) {
    case "enemy.chaser": params.separation += .18; break;
    case "enemy.slime": params.knockbackResist = Math.min(1, params.knockbackResist + .08); break;
    case "enemy.hexer":
      // 旧 ranged 原型直接读取实体字段，和显示值同步。
      e.preferredRange = Math.min(e.attackRange, e.preferredRange + .6);
      params.preferredRange = e.preferredRange;
      break;
    case "enemy.archer":
      params.retreatRange += .45;
      params.strafe += .1;
      break;
    case "enemy.mage":
      params.retreatRange += .4;
      params.separation += .27;
      break;
  }
  e.params = params;
  e.attacks = [...e.attacks, makeTechnique(species, e)];
  const first = .75 + (e.id % 5) * .17 + (encounter ? 1 : 0);
  e.ai.cooldowns = [...e.ai.cooldowns, Math.max(e.attackTimer, first)];
  return slot;
}

function techniqueSlot(e: EnemyState, species: Species, rank: number, encounter: boolean): number {
  // pack.* 写入敌人自己的攻击表，存读后仍是同一格，不用运行时对象身份判重。
  const slot = e.attacks.findIndex(attack => attack.id.startsWith("pack."));
  if (slot !== -1) return e.attacks[slot].id === techniqueId(species) ? slot : -1;
  return outfit(e, species, rank, encounter);
}

type Habitat = string | Pick<WorldRuntime, "world" | "worldToCell">;

function biomeAt(habitat: Habitat, enemy: EnemyState) {
  if (typeof habitat === "string") return habitat;
  const tile = habitat.worldToCell(enemy.position.x, enemy.position.z);
  return regionAtWorld(habitat.world, tile.cellX, tile.cellZ)?.biomeId ?? "frontier";
}

function canBegin(s: CombatState, e: EnemyState, species: Species, slot: number, habitat: Habitat, encounter: boolean) {
  const ai = e.ai;
  if (encounter && ai.comboStep === 0) return false;
  // 新动作走核心原有的选择与前摇。不要在普通攻击或史莱姆跃击的后摇后马上接第二招。
  if (ai.cooldowns[0] > .28) return false;
  if (species === "enemy.slime" && slot > 1 && ai.cooldowns[1] > 1.1) return false;
  const move = e.attacks[slot];
  const dx = s.player.position.x - e.position.x, dz = s.player.position.z - e.position.z;
  const range = dx * dx + dz * dz;
  if (range < move.minRange ** 2 || range > move.maxRange ** 2) return false;
  // 只在冷却、距离和攻击名额均满足时采样。跨过边界后按怪物脚下判断。
  const biome = biomeAt(habitat, e);
  return opportunity(s, e, species, biome, Math.sqrt(range));
}

/**
 * 新规则实战在每个固定步前调用。没有单独的伤害、计时或预警通道。
 * 仅延后还没开始的环境招；若环境在前摇中改变，核心仍按已显示的方向与圆心结算。
 */
export function preparePack(state: CombatState, biome: Habitat, rank: number, encounter: boolean, tier: EclipseTier = 0): void {
  if (state.run.phase !== "playing" || !state.player.alive) return;
  let free = encounter ? 1 : 2;
  for (const e of state.enemies) {
    if (e.alive && busy(e) && e.ai.attackSpecId?.startsWith("pack.")) free--;
  }
  for (const e of state.enemies) {
    if (!e.alive || e.hp <= 0 || e.isBoss || busy(e)) continue;
    const species = speciesOf(e.definitionId);
    if (!species || !e.attacks.length || e.ai.cooldowns.length !== e.attacks.length) continue;
    const count = e.attacks.length;
    const slot = techniqueSlot(e, species, rank, encounter);
    if (tier >= 2 && count < e.attacks.length) markScout(state, e, tier, encounter);
    if (slot < 0 || e.ai.cooldowns[slot] > .07 || e.ai.recoveryLeft > 0 || e.ai.hurtLeft > 0) continue;
    // 未满足条件时只推迟新技能。每次只检查临近就绪的候选，不逐帧扫描地表或队友。
    if (free <= 0 || !canBegin(state, e, species, slot, biome, encounter)) {
      e.ai.cooldowns[slot] = .16;
    } else {
      free--;
    }
  }
  if (tier >= 2) limitScouts(state, encounter);
}
