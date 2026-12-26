import type { EnemyState } from "@spellweft/combat-core";
import { altarOffer, outcomeFor, type LocationDirectory, type LocationProgress } from "@spellweft/world-runtime";

/** 只存关联。奖励、领取键和完成状态分别由地点定义与 LocationProgress 决定。 */
export interface ActiveEncounter {
  readonly locationId: string;
  readonly enemyIds: readonly number[];
}

interface EncounterContext {
  directory: LocationDirectory;
  progress: LocationProgress;
  choices?: Readonly<Record<string, "safe" | "risk">>;
}

// Web 层给实际生成的敌人留一份独立归属。combat.entities 已逐个深拷贝实体，
// 因此读档时能查出探索表少记一人、串到其他地点、或拿普通野怪 ID 顶替。
type Guard = EnemyState & { encounterLocationId?: string };

export function tagEncounterEnemy(enemy: EnemyState, locationId: string): void {
  (enemy as Guard).encounterLocationId = locationId;
}

export function eligibleEncounter(
  group: ActiveEncounter,
  { directory, progress, choices }: EncounterContext,
): boolean {
  const { locationId, enemyIds } = group;
  const location = directory.byId(locationId);
  if (!location || !progress.isDiscovered(locationId) || progress.isCleared(locationId)) return false;
  if (!Array.isArray(enemyIds) || !enemyIds.length || new Set(enemyIds).size !== enemyIds.length) return false;
  for (const id of enemyIds) if (!Number.isSafeInteger(id) || id <= 0) return false;
  if (location.kind === "elite_nest") {
    return progress.hasClaimed(locationId, "nest.wake") && !progress.hasClaimed(locationId, "nest.clear") &&
      enemyIds.length <= outcomeFor(location).encounters;
  }
  return location.kind === "hidden_vault" && choices?.[locationId] === "risk" &&
    !progress.hasClaimed(locationId, "altar.safe") && !progress.hasClaimed(locationId, "altar.risk") &&
    !progress.hasClaimed(locationId, "vault.open") && enemyIds.length <= altarOffer(location).riskEnemies;
}

/** 只在采集时裁掉阵亡者。恢复时缺一名守卫必须判为断链，不能推断他已经被击杀。 */
export function copyEncounters(groups: readonly ActiveEncounter[], enemies?: readonly EnemyState[]): ActiveEncounter[] {
  if (!groups.length) return [];
  const living = enemies && new Set(enemies.filter(e => e.alive).map(e => e.id));
  return groups.map(({ locationId, enemyIds }) => ({
    locationId,
    enemyIds: living ? enemyIds.filter(id => living.has(id)) : [...enemyIds],
  })).filter(group => group.enemyIds.length > 0);
}

/** 同一 ID 被重复引用时拒绝所有涉事组，不能由存档里的排列顺序决定谁先拿奖励。 */
export function verifiedEncounters(
  raw: unknown, enemies: readonly Guard[], context: EncounterContext,
): ActiveEncounter[] {
  if (!Array.isArray(raw) || !raw.length) return [];
  const locations = new Map<string, number>();
  const references = new Map<number, number>();
  for (const row of raw) {
    if (typeof row?.locationId === "string") {
      locations.set(row.locationId, (locations.get(row.locationId) ?? 0) + 1);
    }
    if (Array.isArray(row?.enemyIds)) {
      for (const id of row.enemyIds) references.set(id, (references.get(id) ?? 0) + 1);
    }
  }

  const owners = new Map<number, string | null>();
  const counts = new Map<string, number>();
  for (const enemy of enemies) {
    const owner = enemy.encounterLocationId;
    if (owner && enemy.alive) counts.set(owner, (counts.get(owner) ?? 0) + 1);
    const valid = !owners.has(enemy.id) && owner && !enemy.isBoss && enemy.archetype !== "guardian" &&
      enemy.alive && enemy.hp > 0 && enemy.ai.behavior !== "dead";
    owners.set(enemy.id, valid ? owner : null);
  }

  const accepted: ActiveEncounter[] = [];
  for (const row of raw) {
    if (!row || locations.get(row.locationId) !== 1 || !eligibleEncounter(row, context)) continue;
    const { locationId, enemyIds } = row as ActiveEncounter;
    if (counts.get(locationId) !== enemyIds.length) continue;
    if (enemyIds.every(id => references.get(id) === 1 && owners.get(id) === locationId)) {
      accepted.push({ locationId, enemyIds: [...enemyIds] });
    }
  }
  return accepted;
}

/** 只在新建的恢复现场清理孤立标记。敌人本身仍保留，不会干扰同地点下一次挑战。 */
export function detachOrphanGuards(enemies: readonly Guard[], groups: readonly ActiveEncounter[]): boolean {
  const accepted = new Set(groups.flatMap(group => group.enemyIds));
  let detached = false;
  for (const enemy of enemies) {
    if (enemy.encounterLocationId === undefined || accepted.has(enemy.id)) continue;
    delete enemy.encounterLocationId;
    // 技能击杀后、下一次战斗更新前，死者仍在列表中。只对失联的活人报警。
    if (enemy.alive) detached = true;
  }
  return detached;
}
