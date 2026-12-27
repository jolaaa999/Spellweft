import { SPELLS } from "@spellweft/game-data";
import type { HubProfile } from "../data/content";
import { contribution, fractional, ordinal, SLOTS, tasksFor, validDay, type DailyFacts, type Triple } from "./tasks";

const MAX_MAIL = 30;
interface DayRecord {
  day: string;
  progress: Triple;
  claimed: number;
}

/** day 是已结算过的最晚本地日期。旧局可以晚到，但不能改变哪一天是今天。 */
export interface DailyBook extends DayRecord {
  version: 2;
  issued?: string;
  mail: DayRecord[];
  /** v1 不保存已经领空的日期，无法辨别空白日和已领日。只允许补算迁移当日及以后。 */
  trackedFrom?: string;
  reserve?: { day: string; stock: Triple };
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function mask(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 7;
}

function triple(value: unknown, limit: Triple, decimals?: boolean[]): Triple {
  const out: Triple = [0, 0, 0];
  if (!Array.isArray(value)) return out;
  for (const i of SLOTS) {
    const n = value[i];
    if (Number.isFinite(n) && n >= 0 && n <= limit[i] && (decimals?.[i] || Number.isInteger(n))) out[i] = n;
  }
  return out;
}

function readDay(day: string, value: Record<string, unknown>): DayRecord {
  const tasks = tasksFor(day);
  const progress = triple(value.progress, [tasks[0].target, tasks[1].target, tasks[2].target],
    tasks.map(fractional));
  // 领取凭据损坏时宁可封存当天，也不能把已领的三项重置为可领。
  const claimed = mask(value.claimed) ? value.claimed : 7;
  return { day, progress, claimed };
}

/** 每次都构造自有副本，档案中未知字段、重复信件、越界存量不能参与发奖。 */
export function normalizeDailyBook(value: unknown): DailyBook | undefined {
  if (!record(value) || (value.version !== 1 && value.version !== 2) || !validDay(value.day)) return undefined;
  const day = value.day;
  const book: DailyBook = { version: 2, ...readDay(day, value), mail: [] };
  if (value.version === 1 || !Array.isArray(value.mail)) book.trackedFrom = day;
  else if (value.trackedFrom !== undefined) {
    book.trackedFrom = validDay(value.trackedFrom) && value.trackedFrom <= day ? value.trackedFrom : day;
  }
  if ((book.claimed & 4) && typeof value.issued === "string" &&
      (value.issued === "crystal" || Object.hasOwn(SPELLS, value.issued))) book.issued = value.issued;

  let before = day;
  if (Array.isArray(value.mail)) {
    for (const entry of value.mail.slice(0, MAX_MAIL)) {
      if (!record(entry) || !validDay(entry.day) || entry.day >= before) continue;
      if (value.version === 1) {
        if (!mask(entry.mask) || !entry.mask) continue;
        const tasks = tasksFor(entry.day);
        const progress: Triple = [0, 0, 0];
        for (const i of SLOTS) if (entry.mask & (1 << i)) progress[i] = tasks[i].target;
        book.mail.push({ day: entry.day, progress, claimed: 7 ^ entry.mask });
      } else {
        book.mail.push(readDay(entry.day, entry));
      }
      before = entry.day;
    }
  }
  const reserve = value.reserve;
  if (record(reserve) && validDay(reserve.day) && reserve.day < before) {
    const n = ordinal(reserve.day) + 1;
    const stock = triple(reserve.stock, [n, n, n]);
    if (stock.some(Boolean)) book.reserve = { day: reserve.day, stock };
  }
  return book;
}

export function pendingMask(book: DayRecord): number {
  const tasks = tasksFor(book.day);
  let ready = 0;
  for (const i of SLOTS) if (book.progress[i] >= tasks[i].target) ready |= 1 << i;
  return ready & ~book.claimed;
}

function insertDay(book: DailyBook, entry: DayRecord) {
  book.mail.push(entry);
  book.mail.sort((a, b) => a.day > b.day ? -1 : a.day < b.day ? 1 : 0);
  // 更早的信按种类合并，保留每一份。只有新的日期进入留存时数量才会增加。
  if (book.mail.length > MAX_MAIL) {
    const oldest = book.mail.pop()!;
    const pending = pendingMask(oldest);
    if (!pending) return;
    const stock: Triple = book.reserve?.stock ?? [0, 0, 0];
    for (const i of SLOTS) if (pending & (1 << i)) stock[i]++;
    book.reserve = { day: oldest.day, stock };
  }
}

/** 上游仅在首次非放弃结算时按日期升序传入已核验的实战段。settledOn 是结算当下的本地日期。 */
export function advanceDailies(profile: HubProfile, day: string, facts: DailyFacts, settledOn?: string): HubProfile {
  if (!validDay(day) || !facts) return profile;
  const empty: DayRecord = { day, progress: [0, 0, 0], claimed: 0 };
  const book: DailyBook = normalizeDailyBook(profile.daily) ?? { version: 2, ...empty, mail: [] };
  let entry: DayRecord = book;
  if (day < book.day) {
    // 先结算今天的新局、再续昨日旧局时，后者的昨日段只进入对应日期。
    // 普通回拨没有可信结算日。越过留存窗口、旧档封存线的日期也不能重新开奖。
    if (!validDay(settledOn) || settledOn < book.day || ordinal(settledOn) - ordinal(day) > MAX_MAIL ||
        (book.trackedFrom && day < book.trackedFrom) || (book.reserve && day <= book.reserve.day)) return profile;
    entry = book.mail.find(row => row.day === day) ?? empty;
    if (entry === empty) insertDay(book, entry);
  } else if (day > book.day) {
    insertDay(book, { day: book.day, progress: book.progress, claimed: book.claimed });
    delete book.issued;
    Object.assign(book, empty);
  }
  const tasks = tasksFor(day);
  for (const i of SLOTS) {
    if (entry.claimed & (1 << i)) continue;
    entry.progress[i] = Math.min(tasks[i].target, entry.progress[i] + contribution(tasks[i], facts));
  }
  return { ...profile, daily: book };
}
