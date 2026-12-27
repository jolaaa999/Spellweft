import {
  DUAL_TIER, MAX_TIER, OATHS, ALL_SIGILS, TIERS, copyChoice, oathFulfilled, validChoice, validDuoFacts,
  type AscentChoice, type EclipseTier, type OathId, type VoyageFacts, type VoyageResult,
} from "../../game/expedition/ascent";
import type { AdventureRecord, HubProfile } from "../data/content";
import { studyEntries, studyTotal } from "./study";
import { hasVigilGoal, readVigilRecord, recordVigil, validVigil, type VigilRecord } from "./vigilRecord";

/** 只保留固定长度的累计成绩。历史只显示最近的冒险，截断历史不能让奖章消失。 */
export interface Campaign {
  version: 1;
  highest: EclipseTier;
  clears: number[];
  bestSeconds: number[];
  /** 双猎胜场也是该阶普通战绩的一部分。独立保留更苛刻挑战的最佳时间。 */
  dual?: { clears: number[]; bestSeconds: number[] };
  vigil?: VigilRecord;
  oaths: Record<OathId, number>;
  heroes: Record<string, number[]>;
}

const count = (n: unknown): number =>
  typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : 0;
const zeros = (): number[] => TIERS.map(() => 0);
const regions = new Set(["forest", "mine", "fungal", "ice", "ruins", "abyss"]);

function classic(victories: number): Campaign {
  const clears = zeros();
  clears[0] = victories;
  return {
    version: 1, highest: 0, clears, bestSeconds: zeros(), heroes: {},
    oaths: { runes: 0, risk: 0, haste: 0 },
  };
}

/** 旧胜场仅算普通远征，不能倒推出某阶首通、职业归属或计时。 */
export function campaignOf(profile: HubProfile): Campaign {
  const victories = count(profile.stats?.victories);
  const saved = profile.campaign;
  const result = classic(victories);
  if (!saved || saved.version !== 1 || !Array.isArray(saved.clears)) return result;
  let remaining = victories;
  for (const { tier } of TIERS) {
    const wins = count(saved.clears[tier]);
    if (!wins || wins > remaining) break;
    result.highest = tier;
    result.clears[tier] = wins;
    remaining -= wins;
    const time = saved.bestSeconds?.[tier];
    if (Number.isFinite(time) && time > 0) result.bestSeconds[tier] = time;
  }
  result.clears[0] = victories - result.clears.slice(1).reduce((a, b) => a + b, 0);
  let unclaimed = victories;
  for (const { id } of OATHS) {
    const total = Math.min(count(saved.oaths?.[id]), unclaimed);
    result.oaths[id] = total;
    unclaimed -= total;
  }
  if (Array.isArray(saved.dual?.clears)) {
    const dual = { clears: zeros(), bestSeconds: zeros() };
    for (const { tier } of TIERS) {
      if (tier < DUAL_TIER) continue;
      const wins = count(saved.dual.clears[tier]);
      if (!wins || wins > result.clears[tier]) continue;
      dual.clears[tier] = wins;
      const time = saved.dual.bestSeconds?.[tier];
      if (Number.isFinite(time) && time > 0) dual.bestSeconds[tier] = time;
    }
    result.dual = dual;
  }
  const slots = result.clears.slice();
  for (const id of Object.keys(profile.meta.characters ?? {})) {
    const record = saved.heroes?.[id];
    if (!Array.isArray(record) || !id.startsWith("character.")) continue;
    result.heroes[id] = slots.map((allowed, tier) => {
      const n = Math.min(allowed, count(record[tier]));
      slots[tier] -= n;
      return n;
    });
  }
  const vigil = readVigilRecord(saved.vigil, result);
  if (vigil) result.vigil = vigil;
  return result;
}

export function unlockedTier(profile: HubProfile): EclipseTier {
  if (!count(profile.stats?.victories)) return 0;
  return Math.min(MAX_TIER, campaignOf(profile).highest + 1) as EclipseTier;
}

export function hasSigil(profile: HubProfile, id: string): boolean {
  const badge = ALL_SIGILS.find(b => b.id === id);
  if (!badge) return false;
  const book = campaignOf(profile);
  return badge.vigilGoal ? hasVigilGoal(book, badge.vigilGoal) : book.clears[badge.tier] > 0;
}

export function choiceAllowed(profile: HubProfile, value: unknown): value is AscentChoice {
  return validChoice(value) && value.tier <= unlockedTier(profile) &&
    (!value.vigil || campaignOf(profile).clears[MAX_TIER] > 0) &&
    (!value.sigil || hasSigil(profile, value.sigil));
}

type Outcome = AdventureRecord["outcome"];
interface JourneyReport {
  voyage?: VoyageFacts;
  outcome: Outcome;
  characterId: string;
  survivedSeconds: number;
  kills: number;
}

function checkFacts(profile: HubProfile, report: JourneyReport, facts: VoyageFacts) {
  const within = (n: number, max: number) => Number.isSafeInteger(n) && n >= 0 && n <= max;
  const route = facts?.route;
  if (!choiceAllowed(profile, facts) || !Array.isArray(route) || route.length < 1 || route.length > 3 ||
      new Set(route).size !== route.length || Array.from(route).some(x => !regions.has(x)) ||
      !validDuoFacts(facts, report.kills) ||
      !validVigil(facts, report.survivedSeconds, report.characterId, report.outcome === "victory", report.kills) ||
      (facts.vigil && !Object.hasOwn(profile.meta.characters, report.characterId)) ||
      !within(facts.seals, route.length) || facts.seals < route.length - 1 || facts.seals > report.kills ||
      !within(facts.trials, route.length) || !within(facts.opened, route.length) || !within(facts.risks, facts.opened) ||
      !Number.isFinite(report.survivedSeconds) || report.survivedSeconds < 0 ||
      !within(report.kills, Number.MAX_SAFE_INTEGER) ||
      (report.outcome === "victory" && (facts.seals !== 3 || report.survivedSeconds <= 0 || report.kills < 4 + (facts.duets ?? 0)))) {
    throw new Error("本局的星蚀阶位或远征记录与档案不符");
  }
}

/**
 * 仅生成结算候选值。由 settleAdventure 在原来回执防重之后调用，
 * 和材料、历史一起写入档案；预览或打开结果页不会改变成绩。
 */
export function scoreVoyage(profile: HubProfile, report: JourneyReport) {
  const { voyage: facts, outcome, survivedSeconds, characterId } = report;
  if (facts) checkFacts(profile, report, facts);
  const win = outcome === "victory";
  const book = campaignOf(profile);
  const tier = facts?.tier ?? 0;
  const firstClear = win && book.clears[tier] === 0;
  const newBest = win && survivedSeconds > 0 && Number.isFinite(survivedSeconds) &&
    (!book.bestSeconds[tier] || survivedSeconds < book.bestSeconds[tier]);
  const oathMet = !!facts && win && oathFulfilled(facts, survivedSeconds);
  const study = studyEntries(report.kills, outcome, facts, oathMet);
  if (win) {
    book.clears[tier]++;
    if (tier > book.highest) book.highest = tier;
    if (newBest) book.bestSeconds[tier] = survivedSeconds;
    if (facts?.dual) {
      const dual = book.dual ??= { clears: zeros(), bestSeconds: zeros() };
      dual.clears[tier]++;
      if (!dual.bestSeconds[tier] || survivedSeconds < dual.bestSeconds[tier]) dual.bestSeconds[tier] = survivedSeconds;
    }
    if (oathMet && facts?.oath) book.oaths[facts.oath]++;
    if (characterId.startsWith("character.") && Object.hasOwn(profile.meta.characters, characterId)) {
      const hero = book.heroes[characterId] ??= zeros();
      hero[tier]++;
    }
  }
  const honours = win && facts?.vigil ? recordVigil(book, facts.route, characterId, survivedSeconds) : [];
  const voyage: VoyageResult | undefined = facts && {
    ...(facts.vigil && { vigilBeats: facts.vigilBeats }),
    ...(honours.length && { honours }),
    ...copyChoice(facts), ...(facts.dual && { duets: facts.duets }),
    route: [...facts.route], seals: facts.seals, trials: facts.trials,
    opened: facts.opened, risks: facts.risks, firstClear, newBest, oathMet, study,
    ...(firstClear && tier < MAX_TIER ? { unlocked: TIERS[tier + 1].tier } : {}),
  };
  return { campaign: book, voyage, researchPoints: studyTotal(study) };
}
