import type { AdventureRecord, HubProfile } from "../data/content";
import type { BattleMarks, BattleRecord, BattleTotals, Career, HeroMark, SpellMark, WandMark } from "./types";
export type { BattleMarks, BattleRecord, BattleTotals, Career, HeroMark, SpellMark, WandMark } from "./types";

const amount = (v: unknown) => typeof v === "number" && Number.isFinite(v) &&
  v >= 0 && v <= Number.MAX_SAFE_INTEGER ? v : 0;
const n = (v: unknown) => Math.floor(amount(v));
export const validMarkId = (id: unknown): id is string =>
  typeof id === "string" && /^[A-Za-z0-9][\w.:/-]{0,239}$/.test(id) && !Object.hasOwn(Object.prototype, id);

export function totalsOf(row?: Partial<BattleTotals>): BattleTotals {
  return {
    damage: amount(row?.damage), casts: n(row?.casts), hits: n(row?.hits),
    criticals: n(row?.criticals), xp: amount(row?.xp), bestCombo: n(row?.bestCombo),
    obtained: n(row?.obtained), evolutions: n(row?.evolutions),
  };
}

export function blankSpell(id: string): SpellMark {
  return { id, obtained: 0, evolutions: 0, casts: 0, damage: 0, hits: 0, kills: 0 };
}
export function blankWand(id: string, templateId: string, name: string): WandMark {
  return { id, templateId, name, damage: 0, casts: 0, hits: 0, kills: 0, bestRun: 0 };
}
function hero(id: string): HeroMark {
  return { id, seconds: 0, damage: 0, kills: 0, runs: 0, victories: 0 };
}

function readRows<T extends { id: string }>(value: Record<string, T> | undefined, limit: number,
    visit: (row: T) => void) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  for (const id of Object.keys(value).slice(0, limit)) {
    const row = value[id];
    if (row?.id === id && validMarkId(id)) visit(row);
  }
}

export function cleanMarks(raw?: BattleMarks): BattleMarks {
  const marks: BattleMarks = { ...totalsOf(raw), wands: {}, spells: {} };
  readRows(raw?.wands, 16384, w => {
    if (!validMarkId(w.templateId) || !w.templateId.startsWith("wand.")) return;
    const name = typeof w.name === "string" ? w.name.slice(0, 80) : w.templateId;
    marks.wands[w.id] = { ...blankWand(w.id, w.templateId, name), damage: amount(w.damage),
      casts: n(w.casts), hits: n(w.hits), kills: n(w.kills), bestRun: amount(w.bestRun) };
  });
  readRows(raw?.spells, 1024, s => {
    if (!s.id.startsWith("spell.")) return;
    marks.spells[s.id] = { id: s.id, obtained: n(s.obtained), evolutions: n(s.evolutions),
      casts: n(s.casts), damage: amount(s.damage), hits: n(s.hits), kills: n(s.kills) };
  });
  return marks;
}

type Result = Pick<AdventureRecord, "characterId" | "kills" | "survivedSeconds" | "outcome">;
function addTime(book: Career, result: Result, damage: number) {
  const seconds = amount(result.survivedSeconds);
  book.seconds += seconds;
  const id = result.characterId;
  if (!validMarkId(id)) return;
  const h = book.heroes[id] ??= hero(id);
  h.seconds += seconds;
  h.damage += damage;
  h.kills += n(result.kills);
  h.runs++;
  if (result.outcome === "victory") h.victories++;
}

/** 旧档最多保留 50 份历史。只补已有秒数、织者和击杀，不能反推伤害来源。 */
export function recordsOf(profile: HubProfile): Career {
  const saved = profile.records?.version === 1 ? profile.records : undefined;
  const book: Career = { ...cleanMarks(saved), version: 1, seconds: amount(saved?.seconds),
    partial: Boolean(saved?.partial), heroes: {} };
  if (saved) {
    readRows(saved.heroes, 64, h => {
      book.heroes[h.id] = { id: h.id, seconds: amount(h.seconds), damage: amount(h.damage),
        kills: n(h.kills), runs: n(h.runs), victories: n(h.victories) };
    });
    return book;
  }
  const seen = new Set<string>();
  for (const row of profile.history ?? []) {
    if (!row?.runId || seen.has(row.runId)) continue;
    seen.add(row.runId);
    addTime(book, row, 0);
  }
  book.partial = seen.size > 0 || n(profile.stats?.runs) > 0 || n(profile.stats?.totalKills) > 0;
  return book;
}

/** 仅由结算收据首次生效的分支调用，传入的是插入本局历史前的旧档。 */
export function addRecord(profile: HubProfile, result: Result, battle?: BattleRecord): Career {
  const book = recordsOf(profile);
  const detail = cleanMarks(battle);
  book.partial ||= !battle || battle.partial;
  addTime(book, result, detail.damage);
  book.bestCombo = Math.max(book.bestCombo, detail.bestCombo);
  for (const k of ["damage", "casts", "hits", "criticals", "xp", "obtained", "evolutions"] as const) {
    book[k] += detail[k];
  }
  for (const w of Object.values(detail.wands)) {
    const row = book.wands[w.id] ??= blankWand(w.id, w.templateId, w.name);
    row.bestRun = Math.max(row.bestRun, w.damage);
    for (const k of ["damage", "casts", "hits", "kills"] as const) row[k] += w[k];
  }
  for (const s of Object.values(detail.spells)) {
    const row = book.spells[s.id] ??= blankSpell(s.id);
    for (const k of ["damage", "casts", "hits", "kills", "obtained", "evolutions"] as const) row[k] += s[k];
  }
  return book;
}

/** 实际带回时，局内来源改挂永久实例。重复配方未新建装备时，不能误挂给旧杖。 */
export function carriedRecord(book: Career | undefined, source: string, id: string): Career | undefined {
  const w = book?.wands?.[source];
  if (!w || !book || book.wands[id] || !validMarkId(id)) return book;
  const wands = { ...book.wands, [id]: { ...w, id } };
  delete wands[source];
  return { ...book, wands };
}
