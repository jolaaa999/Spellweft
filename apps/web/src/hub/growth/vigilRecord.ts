import { EMBERWRIGHT_TREE, FROSTBELL_TREE, STORMCALLER_TREE } from "@spellweft/progression-core";
import { MAX_TIER, VIGIL_SIGILS, type VigilGoal, type VoyageFacts } from "../../game/expedition/ascent";
import { VIGIL_BEATS } from "../../game/expedition/vigil/types";
import { plausibleTime } from "../../game/expedition/vigilTime";
import type { ExpeditionBiome } from "../../game/expedition/types";
import type { Campaign } from "./campaign";

export interface VigilRecord {
  wins: number;
  bestSeconds: number;
  regions: Partial<Record<ExpeditionBiome, number>>;
  heroes: Record<string, number>;
}

const roster = [EMBERWRIGHT_TREE, FROSTBELL_TREE, STORMCALLER_TREE].map(tree => tree.characterId);
const regions: ExpeditionBiome[] = ["forest", "mine", "fungal", "ice", "ruins", "abyss"];
const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;

export function validVigil(facts: VoyageFacts, seconds: number, hero: string, win: boolean, kills: number): boolean {
  if (!facts.vigil) return facts.vigilBeats === undefined;
  const beats = facts.vigilBeats;
  if (facts.tier !== MAX_TIER || !roster.includes(hero) || beats === undefined ||
      !Number.isInteger(beats) || beats < (facts.route.length - 1) * VIGIL_BEATS ||
      beats > facts.seals * VIGIL_BEATS || (win && beats !== VIGIL_BEATS * 3)) return false;
  return plausibleTime(seconds, beats, facts.seals, facts.trials, facts.opened, facts.risks, kills);
}

/** 每次胜利恰好贡献一名角色和三个不同地域。无可信记录时继续保留原有阶位。 */
export function readVigilRecord(raw: VigilRecord | undefined, book: Campaign): VigilRecord | undefined {
  if (!raw || !count(raw.wins) || raw.wins >= book.clears[MAX_TIER] ||
      !Number.isFinite(raw.bestSeconds) || !plausibleTime(raw.bestSeconds, 3 * VIGIL_BEATS, 3) || !raw.regions || !raw.heroes) return;
  const result: VigilRecord = { wins: raw.wins, bestSeconds: raw.bestSeconds, regions: {}, heroes: {} };
  let visits = 0, clears = 0;
  for (const biome of regions) {
    const n = raw.regions[biome];
    if (n === undefined) continue;
    if (!count(n) || n > raw.wins) return;
    visits += n;
    result.regions[biome] = n;
  }
  for (const id of roster) {
    const n = raw.heroes[id];
    if (n === undefined) continue;
    if (!count(n) || n > (book.heroes[id]?.[MAX_TIER] ?? 0)) return;
    clears += n;
    result.heroes[id] = n;
  }
  if (visits !== raw.wins * 3 || clears !== raw.wins) return;
  return result;
}

export function hasVigilGoal(book: Campaign, goal: VigilGoal): boolean {
  const record = book.vigil;
  if (!record?.wins) return false;
  if (goal === "first") return true;
  if (goal === "regions") return regions.every(id => !!record.regions[id]);
  return goal === "heroes" && roster.every(id => !!record.heroes[id]);
}

/** 只改结算候选。新星印由可信战绩推导，既不另发回执，也不在重复结算时新增战果。 */
export function recordVigil(book: Campaign, route: ExpeditionBiome[], hero: string, seconds: number): VigilGoal[] {
  const locked = VIGIL_SIGILS.filter(item => !hasVigilGoal(book, item.vigilGoal));
  const log: VigilRecord = book.vigil ??= { wins: 0, bestSeconds: seconds, regions: {}, heroes: {} };
  log.wins++;
  log.bestSeconds = Math.min(log.bestSeconds, seconds);
  log.heroes[hero] = (log.heroes[hero] ?? 0) + 1;
  for (const key of route) log.regions[key] = (log.regions[key] ?? 0) + 1;
  return locked.filter(item => hasVigilGoal(book, item.vigilGoal)).map(item => item.vigilGoal);
}
