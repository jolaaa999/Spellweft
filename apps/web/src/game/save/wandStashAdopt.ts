import type { CombatState, WandInstance } from "@spellweft/combat-core";
import type { RestoreScratch } from "./types";

/**
 * 把恢复期暂存的法杖背包交给真实的 CombatState。
 *
 * 为什么单独抽出来：法杖 provider 只负责「把存档读进 scratch」，真正作用到战斗状态的是
 * combat provider。这两步之间的接缝必须有测试覆盖，否则「读进来了但没接管」这种
 * 静默丢法杖的问题单测发现不了（ISSUE-20261103-027 的教训）。
 *
 * 旧存档没有 scratch.wandStash（0.3 之前只有一把法杖）时，必须给空数组而不是保留
 * 新局的默认值，避免把「新局临时法杖」混进玩家的存档背包。
 */
export function adoptWandStash(combat: CombatState, scratch: RestoreScratch): void {
  const stash: WandInstance[] | undefined = scratch.wandStash;
  combat.wandStash = Array.isArray(stash) ? [...stash] : [];
}

/**
 * 把恢复期暂存的「当前法杖 + 法杖背包」一起交给真实 CombatState。
 *
 * 活动法杖必须来自 scratch.weapon（由 spell.wand provider 解析），绝不能在这里
 * 用 WANDS[id] 再查一次：世界掉落法杖（wand.loot.*）不在内容表里，
 * 那样查会把玩家手上的法杖换回学徒法杖（ISSUE-20261103-027）。
 */
export function adoptRestoredWands(combat: CombatState, scratch: RestoreScratch): void {
  const weapon = scratch.weapon;
  if (!weapon) throw new Error("恢复顺序错误：战斗状态必须在 spell.wand 之后恢复");
  combat.weapon = weapon;
  adoptWandStash(combat, scratch);
}
