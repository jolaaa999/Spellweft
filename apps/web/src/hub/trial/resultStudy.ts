import { MAX_WAND_CAPACITY } from "@spellweft/combat-core";
import { SPELLS } from "@spellweft/game-data";
import { MAX_ALWAYS_CAST_SLOTS, type WandDefinition } from "@spellweft/spell-core";
import { gifts } from "../../game/draft/gifts";
import { practicePlan } from "../../game/draft/practice";
import type { HudRunTrait, HudStatsView } from "../../ui/hud";
import { departureIssue, previewLoadout } from "../components/wand/loadout";
import type { TrialOrigin } from "../state/trySpell";
import { trialHeroes } from "./ensembles";

export interface ResultStudy {
  wand: WandDefinition;
  slots: (string | null)[];
  origin: TrialOrigin;
  /** 复用试法庭自己的配方筛选。刻在结果页的是可试演内容，不能当作本局触发记录。 */
  spotlight?: { name: string; text: string };
}

export type StudyChoice = { study: ResultStudy; reason?: never } | { study?: never; reason: string };

const known = (id: string | null) => id === null || (typeof id === "string" && Object.hasOwn(SPELLS, id));

/** 仅从最终武器读取。拾取杖可能不在永久目录中，不能拿同名模板替换。 */
export function studyFromResult(stats: HudStatsView, characterId: string, traits: readonly HudRunTrait[]): StudyChoice {
  const source = stats.wand;
  if (!source || !source.id || !source.name || !trialHeroes.some(hero => hero.id === characterId) ||
      typeof source.shuffle !== "boolean" || !Number.isFinite(source.spread) ||
      !Number.isSafeInteger(stats.level) || stats.level < 1 ||
      !Number.isSafeInteger(source.capacity) || source.capacity < 1 || source.capacity > MAX_WAND_CAPACITY ||
      stats.finalWand.length !== source.capacity ||
      !Number.isSafeInteger(source.spellsPerCast) || source.spellsPerCast < 1 ||
      ![source.manaMax, source.manaRegen, source.castDelay, source.rechargeTime].every(n => Number.isFinite(n) && n >= 0)) {
    return { reason: "这局的织者或杖身记录不完整，可回大厅自由试射。" };
  }
  const slots = stats.finalWand.map(row => row.spellId);
  const always = source.alwaysCast ?? [];
  if (!Array.isArray(always) || always.length > MAX_ALWAYS_CAST_SLOTS || !always.every(known) || !slots.every(known) ||
      stats.finalWand.some((row, index) => row.index !== index)) {
    return { reason: "有织式或槽位无法还原，可回大厅自由试射。" };
  }
  const wand = { ...source, alwaysCast: source.alwaysCast?.slice() };
  const proposed = traits.filter(item => item.active && gifts.has(item.id) && gifts.get(item.id)?.face.family !== "potion")
    .map(item => item.id);
  const plan = practicePlan(wand, slots, proposed, characterId, stats.level, true);
  const issue = departureIssue(previewLoadout(wand, slots, plan.catalog));
  if (issue) return { reason: issue + "。可回大厅另配法杖。" };
  const effect = plan.score?.links[0];
  const example = plan.selected.map(id => gifts.get(id)).find(g => g?.evolution)
    ?? gifts.get(plan.selected[0]);
  return { study: {
    wand, slots,
    origin: { characterId, level: stats.level, traits: plan.selected },
    spotlight: effect ? { name: effect.name, text: effect.description }
      : example ? { name: example.definition.name, text: example.definition.description } : undefined,
  } };
}
