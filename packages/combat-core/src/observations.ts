import type { ManaBillEntry } from "@spellweft/spell-core";
import type { CombatState, UpgradeDefinition } from "./types";

/** 仅向外报告已发生的动作。订阅不进快照，不持有存档、随机源或游戏奖励。 */
export interface CombatObserver {
  cast(items: readonly ManaBillEntry[]): void;
  launch(id: number, spellId: string, parentId?: number): void;
  burn(enemyId: number, sourceId: number): void;
  damage(enemyId: number, hp: number, amount: number, sourceId?: number, critical?: boolean): void;
  defeat(): void;
  experience(amount: number): void;
  upgrade(chosen: UpgradeDefinition): void;
}

const sinks = new WeakMap<CombatState, CombatObserver>();

export function bindCombatObserver(state: CombatState, sink?: CombatObserver): void {
  if (sink) sinks.set(state, sink);
  else sinks.delete(state);
}

export function observations(state: CombatState): CombatObserver | undefined {
  return sinks.get(state);
}
