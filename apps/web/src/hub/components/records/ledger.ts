import { matchesSpell, SPELL_KIND_NAMES, SPELL_VIEWS, wandById, type HubProfile, type SpellView } from "../../data/content";
import { creaturePages, type CreaturePage } from "../../data/codex";
import type { WandInstance } from "../../data/wandCollection";
import { blankWand, type Career, type WandMark } from "../../records";
import type { RecordChapter, RecordMedal } from "../../records/medals";

export type Shelf = Exclude<RecordChapter, "overview">;
export const columns = {
  wands: { damage: "累计伤害", casts: "施法", hits: "命中", kills: "击杀", bestRun: "单局最高" },
  spells: { obtained: "获得", evolutions: "进阶", casts: "使用次数", damage: "累计伤害", hits: "命中", kills: "击杀" },
  creatures: { kills: "累计击杀", journeys: "相遇局数" },
} as const;
export type Metric = keyof typeof columns.wands | keyof typeof columns.spells | keyof typeof columns.creatures;
type Metrics = Partial<Record<Metric, number>>;

interface Common {
  id: string;
  name: string;
  note: string;
  stats: Metrics;
}
export interface WandEntry extends Common {
  kind: "wands";
  templateId: string;
  source: "collection" | "field" | "legacy" | "template";
  item?: WandInstance;
  stats: WandMark & Metrics;
}
export type LedgerEntry = WandEntry
  | Common & { kind: "spells"; spell: SpellView; unlocked: boolean }
  | Common & { kind: "creatures"; creature: CreaturePage };

const decimal = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
export function amount(value = 0) {
  return value > 0 && value < 0.01 ? "<0.01" : decimal.format(value);
}
export function playTime(value: number) {
  const seconds = Math.max(0, Math.floor(value));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [hours && hours + "小时", minutes && minutes + "分",
    (seconds % 60 || seconds === 0) && seconds % 60 + "秒"].filter(Boolean).join(" ");
}
export function medalAmount(medal: RecordMedal, value: number) {
  return medal.unit === "秒" ? playTime(value) : amount(value) + medal.unit;
}
export function wandArt(name: string) {
  if (name.endsWith("速射法杖")) return "rapid";
  if (name.endsWith("连锁法杖")) return "chain";
  if (name.endsWith("爆破法杖")) return "demolition";
}
function serial(index: number) {
  return String(index + 1).padStart(2, "0");
}

/** 旧档有时只留下模板。即使只有一把同款收藏也不能代入。 */
export function wandRecord(item: WandInstance, career: Career): WandMark | undefined {
  const mark = career.wands[item.instanceId];
  if (mark && mark.id !== mark.templateId && mark.templateId === item.templateId) return mark;
}

/** 收藏序号沿用出发页。无论是否同名同款，只有完全相同的实例编号会挂到收藏上。 */
export function wandEntries(profile: HubProfile, career: Career): WandEntry[] {
  const pending = new Map(Object.values(career.wands).map(mark => [mark.id, mark]));
  const rows: WandEntry[] = (profile.wandCollection?.instances ?? []).map((item, index) => {
    const { instanceId: id, templateId } = item;
    const name = wandById(templateId, profile).name;
    const exact = wandRecord(item, career);
    if (exact) pending.delete(id);
    const origin = item.source === "loot" ? "胜利带出" : "常备";
    return { kind: "wands", id, templateId, name, item, source: "collection",
      note: "收藏 " + serial(index) + " · " + origin, stats: exact ?? blankWand(id, templateId, name) };
  });
  let field = 0;
  for (const mark of pending.values()) {
    const legacy = mark.id === mark.templateId;
    rows.push({ kind: "wands", id: mark.id, templateId: mark.templateId, name: mark.name,
      source: legacy ? "legacy" : "field", note: legacy ? "旧档 · 仅知杖型" : "旅途 " + serial(field++) + " · 未收藏",
      stats: mark });
  }
  return rows;
}

/** 按模板查看只聚合显示值。单局最高仍指其中一把的单局最高，不把不同局的峰值相加。 */
export function groupWands(rows: WandEntry[]): WandEntry[] {
  const groups = new Map<string, { stats: WandMark; count: number; legacy: boolean }>();
  for (const { templateId, name, stats, source } of rows) {
    const group = groups.get(templateId) ?? { stats: blankWand(templateId, templateId, name), count: 0, legacy: false };
    if (source === "legacy") group.legacy = true;
    else group.count++;
    for (const key of ["damage", "casts", "hits", "kills"] as const) group.stats[key] += stats[key];
    group.stats.bestRun = Math.max(group.stats.bestRun, stats.bestRun);
    groups.set(templateId, group);
  }
  return Array.from(groups.values(), ({ stats, count, legacy }, index) => ({
    kind: "wands", source: "template", id: stats.templateId, templateId: stats.templateId, name: stats.name, stats,
    note: "杖型 " + serial(index) + " · " + (count ? count + " 把" + (legacy ? "及旧记" : "") : "仅旧记"),
  }));
}

export function spellEntries(profile: HubProfile, career: Career): LedgerEntry[] {
  const library = new Set(profile.meta.library.unlocked);
  return SPELL_VIEWS.map(spell => ({
    kind: "spells", id: spell.id, name: spell.name, spell, unlocked: library.has(spell.id),
    note: spell.element.name + " · " + SPELL_KIND_NAMES[spell.kind], stats: career.spells[spell.id] ?? {},
  }));
}

export function creatureEntries(profile: HubProfile): LedgerEntry[] {
  return creaturePages(profile).map(creature => ({
    kind: "creatures", id: creature.id, name: creature.known ? creature.name : creature.trace,
    note: "图录 " + creature.number + " · " + (creature.known ? creature.rank : "待目击"),
    stats: { kills: creature.kills, journeys: creature.journeys }, creature,
  }));
}

export function rankEntries(rows: LedgerEntry[], query: string, metric: Metric, onlyRecorded: boolean, descending = true) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  return rows.filter(row => {
    if (onlyRecorded && !Object.values(row.stats).some(value => typeof value === "number" && value > 0)) return false;
    if (row.kind === "spells") return matchesSpell(row.spell, query);
    if (row.kind === "wands" && terms.includes("收藏") && row.source !== "collection") return false;
    // “收藏 01”只查显示的序号。底层实例编号可能碰巧也有 01。
    const key = row.kind === "wands" ? (query.includes(".") ? row.id + " " + row.templateId : "")
      : row.creature.known ? row.creature.habitats.map(item => item.name).join(" ") : "";
    const text = (row.name + " " + row.note + " " + key).toLowerCase();
    return terms.every(term => text.includes(term));
  }).sort((a, b) => ((b.stats[metric] ?? 0) - (a.stats[metric] ?? 0)) * (descending ? 1 : -1));
}
