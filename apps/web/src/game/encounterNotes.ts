import type { CombatState } from "@spellweft/combat-core";
import { ENEMY_ROSTER } from "@spellweft/game-data";
import { isExpeditionElite } from "./expedition/elites/index.ts";

/** 仅存在的键即为亲眼见过。数值是本局击杀数，不按出现帧数或次序发奖。 */
export type EncounterNotes = Record<string, number>;
export type Bestiary = Record<string, { journeys: number; kills: number }>;

export function creatureKey(definitionId: string): string | null {
  if (isExpeditionElite(definitionId)) return definitionId;
  const id = definitionId.replace(/\.elite$/, "");
  return Object.hasOwn(ENEMY_ROSTER, id) ? id : null;
}

export function noteSightings(notes: EncounterNotes, state: CombatState) {
  const p = state.player.position;
  for (const enemy of state.enemies) {
    if (!enemy.alive) continue;
    const pos = enemy.position;
    if ((p.x - pos.x) ** 2 + (p.z - pos.z) ** 2 > 11 ** 2) continue;
    const id = creatureKey(enemy.definitionId);
    if (id && notes[id] === undefined) notes[id] = 0;
  }
}

/** 记录的击杀上界永远是本局真实计数，旧档允许没有物种分解。 */
export function validNotes(value: unknown, kills: number): value is EncounterNotes {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  let total = 0;
  for (const [key, count] of Object.entries(value)) {
    if ((!Object.hasOwn(ENEMY_ROSTER, key) && !isExpeditionElite(key)) ||
        !Number.isSafeInteger(count) || count < 0) return false;
    total += count;
  }
  return total <= kills;
}

/** 限在正式结算的去重屏障之后调用。不认识的旧数据原样保留。 */
export function addEncounterNotes(previous: Bestiary | undefined, notes: EncounterNotes, kills: number): Bestiary {
  const book = { ...previous };
  if (!validNotes(notes, kills)) return book;
  const natural = (value?: number) => value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : 0;
  for (const [key, count] of Object.entries(notes)) {
    const old = previous?.[key];
    book[key] = { journeys: natural(old?.journeys) + 1, kills: natural(old?.kills) + count };
  }
  return book;
}
