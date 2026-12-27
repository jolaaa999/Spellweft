import type { CombatState, UpgradeDefinition } from "@spellweft/combat-core";
import { ADVENTURE_REWARDS, gifts } from "./gifts";

function belongs(reward: UpgradeDefinition, allowed: Set<string>): boolean {
  const spell = reward.effect.kind === "grant-spell"
    ? reward.effect.spellId : gifts.get(reward.id)?.evolution?.spellId;
  return !spell || allowed.has(spell);
}

export function adventureRewards(library: readonly string[]) {
  const allowed = new Set(library);
  return ADVENTURE_REWARDS.filter(row => belongs(row, allowed));
}

const legacyOffer = new WeakMap<CombatState, Set<string>>();

/** 旧局保留已装法术、已选记录与已亮出的三选一。以后抽牌和新掉落采用当前准入。 */
export function limitOldRun(s: CombatState, library: readonly string[]) {
  const allowed = new Set(library);
  const granted = new Set(s.run.takenUpgrades);
  const offered = new Set(s.run.offer?.map(r => r.id) ?? []);
  const held = new Set(s.upgradePool.filter(r => offered.has(r.id) && !belongs(r, allowed)).map(r => r.id));
  if (held.size) legacyOffer.set(s, held);
  // applyUpgrade 依据当前 offer 判定，连升构造下一次选牌则只使用过滤后的 pool。
  s.upgradePool = s.upgradePool.filter(r => granted.has(r.id) || belongs(r, allowed));
}

/** 续玩需要核对当时展示和已经选择的凭据，不能让旧卡再参与将来的抽取。 */
export function savedRewards(s: CombatState) {
  const pool = s.upgradePool.map(u => u.id);
  const held = legacyOffer.get(s);
  if (held) for (const id of held) {
    if (!pool.includes(id) && (s.run.takenUpgrades.includes(id) || s.run.offer?.some(u => u.id === id))) pool.push(id);
  }
  return pool;
}
