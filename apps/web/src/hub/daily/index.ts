import type { HubProfile } from "../data/content";
import { normalizeDailyBook, pendingMask, type DailyBook } from "./book";
import { grantReward, rewardPicker, type DailyReward } from "./rewards";
import { dayKey, SLOTS, tasksFor, validDay, type Slot } from "./tasks";

export { advanceDailies, normalizeDailyBook, type DailyBook } from "./book";
export { dayKey, type DailyFacts } from "./tasks";
export type { DailyReward } from "./rewards";

export interface DailyRow {
  day: string;
  id: string;
  slot: Slot;
  name: string;
  description: string;
  progress: number;
  target: number;
  claimed: boolean;
  ready: boolean;
  reward: DailyReward;
  /** 更早的待领奖励分种类合并展示，仍然只领一份。 */
  units: number;
  reserve?: boolean;
}

function present(profile: HubProfile, book: DailyBook | undefined, today: string) {
  const clockBehind = !!book && today < book.day;
  const day = book && clockBehind ? book.day : today;
  const current = book?.day === day ? book : undefined;
  const pick = rewardPicker(profile);
  const tasks = tasksFor(day);
  const rows = SLOTS.map((slot): DailyRow => {
    const task = tasks[slot];
    const progress = Math.floor(current?.progress[slot] ?? 0);
    const claimed = !!((current?.claimed ?? 0) & (1 << slot));
    return { ...task, slot, day, progress, claimed, ready: !claimed && progress >= task.target,
      units: 1, reward: pick(slot, day, claimed, current?.issued) };
  });

  const pending: DailyRow[] = [];
  const append = (date: string, mask: number) => {
    const previous = tasksFor(date);
    for (const slot of SLOTS) {
      if (!(mask & (1 << slot))) continue;
      const task = previous[slot];
      pending.push({ ...task, slot, day: date, progress: task.target, claimed: false, ready: true,
        units: 1, reward: pick(slot, date) });
    }
  };
  // 仅看板跨过午夜时不写入下一天，挂起的冒险仍能在结算时补齐昨天的实战段。
  if (book && !current) append(book.day, pendingMask(book));
  for (const letter of book?.mail ?? []) append(letter.day, pendingMask(letter));
  const reserve = book?.reserve;
  if (reserve) {
    for (const slot of SLOTS) {
      const units = reserve.stock[slot];
      if (!units) continue;
      pending.push({
        day: reserve.day, id: "reserve." + slot + "." + units, slot, reserve: true, units,
        name: ["往日补给", "往日研习", "往日法术"][slot], description: "还可补领 " + units + " 份",
        progress: 1, target: 1, claimed: false, ready: true, reward: pick(slot, reserve.day),
      });
    }
  }
  const backlog = pending.reduce((n, row) => n + row.units, 0);
  const completed = rows.filter(row => row.claimed || row.ready).length;
  const ready = rows.filter(row => row.ready).length + backlog;
  return { day, rows, completed, ready, pending, backlog, clockBehind } as const;
}

export function dailyBoard(profile: HubProfile, now = Date.now()) {
  const book = normalizeDailyBook(profile.daily);
  return present(profile, book, dayKey(now) || book?.day || dayKey());
}

export type DailyClaim = { ok: true; profile: HubProfile; message: string } | { ok: false; message: string };

/** 仅返回候选档案。持久化成功前调用者不能发布余额或显示领取成功。 */
export function claimDailyReward(profile: HubProfile, day: string, id: string, now = Date.now()): DailyClaim {
  const book = normalizeDailyBook(profile.daily);
  const today = dayKey(now);
  const missing = { ok: false, message: "这份委托没有待领的奖励" } as const;
  if (!book || !today || !validDay(day) || typeof id !== "string") return missing;
  const board = present(profile, book, today);
  const row = (board.day === day ? board.rows : board.pending).find(item => item.day === day && item.id === id);
  if (!row || row.claimed) return missing;
  if (!row.ready) return { ok: false, message: "委托尚未完成" };
  const next = grantReward(profile, row.reward);
  if (!next) return { ok: false, message: "无法将这份奖励收入法术库，请稍后重试" };

  const bit = 1 << row.slot;
  if (row.reserve && book.reserve) {
    book.reserve.stock[row.slot]--;
    if (!book.reserve.stock.some(Boolean)) delete book.reserve;
  } else if (day === book.day) {
    book.claimed |= bit;
    if (row.slot === 2) book.issued = row.reward.spellId ?? "crystal";
  } else {
    const letter = book.mail.find(entry => entry.day === day);
    if (!letter) return missing;
    // 旧局倒序结算仍可能送来同日增量。保留领取位，即使三个槽位都已领空。
    letter.claimed |= bit;
  }
  const message = row.reward.kind === "spell" ? "永久解锁「" + row.reward.name + "」" : "获得" + row.reward.name;
  return { ok: true, profile: { ...next, daily: book }, message };
}
