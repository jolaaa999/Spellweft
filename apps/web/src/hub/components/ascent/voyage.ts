import { ALL_SIGILS, OATHS, SIGILS, TIERS, VIGIL_SIGILS, isTier, oathProgress, validChoice, validDuoFacts, type VoyageResult } from "../../../game/expedition/ascent";
import { areas } from "../../../game/expedition/layout";
import { VIGIL_BEATS } from "../../../game/expedition/vigil/types";

const fullVigil = VIGIL_BEATS * 3;
function readableVigil(record: VoyageResult): boolean {
  const { vigilBeats, honours } = record;
  if (!record.vigil) return vigilBeats === undefined && honours === undefined;
  if (vigilBeats === undefined || !Number.isInteger(vigilBeats) ||
      vigilBeats < (record.route.length - 1) * VIGIL_BEATS || vigilBeats > record.seals * VIGIL_BEATS) return false;
  if (honours === undefined) return true;
  return vigilBeats === fullVigil && Array.isArray(honours) && honours.length <= VIGIL_SIGILS.length &&
    new Set(honours).size === honours.length &&
    Array.from(honours).every(id => VIGIL_SIGILS.some(item => item.vigilGoal === id));
}

/** 历史是可选的回顾页。单场缺失或损坏时只隐去新增明细，保留旧的材料与胜负记录。 */
export function readableVoyage(record?: VoyageResult): VoyageResult | undefined {
  if (!record || !validChoice(record) || !validDuoFacts(record)) return;
  if (!Array.isArray(record.route) || !record.route.length || record.route.length > 3 ||
      !Array.from(record.route).every(id => typeof id === "string" && Object.hasOwn(areas, id))) return;
  const counts = [record.seals, record.trials, record.opened, record.risks];
  if (counts.some(n => !Number.isInteger(n) || n < 0 || n > record.route.length) || record.risks > record.opened || !readableVigil(record)) return;
  if ([record.newBest, record.firstClear, record.oathMet].some(flag => typeof flag !== "boolean") ||
      (record.unlocked !== undefined && !isTier(record.unlocked))) return;
  if (!Array.isArray(record.study) || !Array.from(record.study).every(row => typeof row?.label === "string" &&
      Number.isSafeInteger(row.points) && row.points >= 0)) return;
  return record;
}

export function voyageReport(record: VoyageResult, victory: boolean, elapsed: number) {
  const oath = OATHS.find(item => item.id === record.oath);
  const carried = ALL_SIGILS.find(item => item.id === record.sigil);
  const first = victory && record.firstClear;
  const sigil = first && SIGILS.find(item => item.tier === record.tier);
  const unlocked = first && record.unlocked === record.tier + 1 && TIERS[record.unlocked];
  const oathMet = victory && record.oathMet;
  const earned = victory && record.vigil && record.vigilBeats === fullVigil && Array.isArray(record.honours)
    ? VIGIL_SIGILS.filter(item => record.honours!.includes(item.vigilGoal)).map(item => "获得星印「" + item.name + "」") : [];
  const notes = [
    record.vigil && "星冕守印 " + record.vigilBeats + "/" + fullVigil,
    record.dual && "双猎 " + record.duets + "/2",
    first && "首次通关",
    victory && record.newBest && "刷新本阶纪录",
    carried && "携带 · " + carried.name,
  ].filter(Boolean);
  return {
    ...record,
    name: TIERS[record.tier].name,
    itinerary: record.route.map(id => areas[id]),
    notes: notes.join("　"),
    oathMet,
    pledge: oath && oath.name + (oathMet ? " · 已履约" : " · 未履约"),
    missed: oath && victory && !oathMet && oathProgress(record, elapsed),
    rewards: [
      sigil && "获得星印「" + sigil.name + "」",
      unlocked && "开放 " + unlocked.name,
      ...earned,
    ].filter(Boolean).join("　"),
  };
}
