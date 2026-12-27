import { describe, expect, it, vi } from "vitest";
import {
  createInitialProfile, RESEARCH_PROJECTS, STARTER_SPELL_IDS, type HubProfile,
} from "../src/hub/data/content";
import {
  advanceDailies, claimDailyReward, dailyBoard, dayKey, normalizeDailyBook,
  type DailyFacts, type DailyRow,
} from "../src/hub/daily";
import { unlockStudy } from "../src/hub/growth/grants";
import { settleAdventure, type AdventureResultInput } from "../src/hub/adapters/progressionAdapter";

const fresh = () => createInitialProfile("星邮", null, "local");
const time = (offset = 0) => new Date(2026, 11, 27 + offset, 12).valueOf();
const day = (offset = 0) => dayKey(time(offset));
const zero: DailyFacts = {
  kills: 0, damage: 0, seconds: 0, obtained: 0, evolutions: 0, criticals: 0, casts: 0,
  xp: 0, seals: 0, trials: 0, opened: 0, risks: 0, victories: 0,
};
const full = { ...zero, kills: 250, damage: 9000, casts: 500, criticals: 40, xp: 1800, seals: 3, opened: 3, trials: 3 };
const board = (p: HubProfile, offset = 0) => dailyBoard(p, time(offset));
const accrue = (p: HubProfile, offset = 0, facts = full) => advanceDailies(p, day(offset), facts);
const reload = (p: HubProfile): HubProfile => JSON.parse(JSON.stringify(p));

function one(row: DailyRow, value = row.target): DailyFacts {
  return row.id === "sites" ? { ...zero, trials: Math.min(value, 2), opened: Math.max(0, value - 2) }
    : { ...zero, [row.id]: value };
}

function take(p: HubProfile, row: DailyRow, offset = 0): HubProfile {
  const before = JSON.stringify(p);
  const result = claimDailyReward(p, row.day, row.id, time(offset));
  expect(JSON.stringify(p)).toBe(before);
  if (!result.ok) throw new Error(result.message);
  expect(claimDailyReward(reload(result.profile), row.day, row.id, time(offset)).ok).toBe(false);
  return result.profile;
}

describe("每日委托 · 当地日历和真实结算", () => {
  it("午夜换日，保留闰日，不接收会被日期构造器隐式修正的日期", () => {
    const midnight = new Date(2028, 2, 1).valueOf();
    expect(dayKey(midnight - 1)).toBe("2028-02-29");
    expect(dayKey(midnight)).toBe("2028-03-01");
    expect(dayKey(new Date(2026, 0, 1, 0, 1).valueOf())).toBe("2026-01-01");
    const p = fresh();
    for (const bad of ["2027-02-29", "2026-04-31", "2026-13-01", "2026-1-1", "2026-12-27Z", "__proto__"]) {
      expect(advanceDailies(p, bad, full)).toBe(p);
    }
  });

  it("旧档无额外写入。每天恰好三种独立任务，底库可做，预览稳定，连续两天轮换", () => {
    const p = fresh();
    p.meta.library.researchPoints = 241;
    p.meta.resources.wallet.ore = 327;
    const initial = JSON.stringify(p);
    const seen = new Set<string>();
    for (let i = 0; i < 48; i++) {
      const rows = board(p, i).rows;
      expect(rows).toHaveLength(3);
      expect(new Set(rows.map(r => r.id)).size).toBe(3);
      expect(board(reload(p), i).rows).toEqual(rows);
      expect(board(p, i + 1).rows.map(r => r.id)).not.toEqual(rows.map(r => r.id));
      expect(rows.every(r => !r.ready && !r.claimed && r.progress === 0)).toBe(true);
      const project = RESEARCH_PROJECTS.find(project => project.spellId === rows[2].reward.spellId)!;
      expect(STARTER_SPELL_IDS).not.toContain(project.spellId);
      expect(project.requires.every(id => p.research.completed.includes(id))).toBe(true);
      for (const row of rows) {
        seen.add(row.id);
        const single = accrue(p, i, one(row));
        expect(board(single, i).rows.filter(r => r.ready).map(r => r.id)).toEqual([row.id]);
      }
    }
    expect(seen).toEqual(new Set(["kills", "damage", "casts", "xp", "criticals", "seals", "sites"]));
    expect(JSON.stringify(p)).toBe(initial);
  });

  it("时长、未结算历史、非法数值不推进。多次结算累加不溢出目标，禁止冒领", () => {
    const p = fresh();
    p.stats.totalKills = 50000;
    const idle = accrue(p, 0, { ...zero, seconds: 99_999, damage: Infinity, xp: NaN, kills: -4,
      casts: Infinity, opened: -1, seals: -1, trials: NaN, criticals: NaN });
    expect(board(idle).rows.every(r => r.progress === 0)).toBe(true);
    const task = board(idle).rows[0];
    const partial = accrue(idle, 0, one(task, task.target - 1));
    expect(claimDailyReward(partial, task.day, task.id, time()).ok).toBe(false);
    const done = accrue(partial, 0, one(task, 12));
    expect(board(done).rows[0]).toMatchObject({ ready: true, progress: task.target });
    expect(board(partial).rows[0].progress).toBe(task.target - 1);
    for (const invalid of ["", "toString", "__proto__", "spell.heavy", "reserve.2.1"]) {
      expect(claimDailyReward(done, day(), invalid, time()).ok).toBe(false);
    }
    expect(claimDailyReward(done, day(1), task.id, time()).ok).toBe(false);
  });

  it("伤害和经验都能跨局拼成一个整数，显示和发奖均不提前进位", () => {
    const p = fresh();
    for (const [slot, metric] of [[0, "damage"], [1, "xp"]] as const) {
      const i = [0, 1, 2, 3].find(i => board(p, i).rows[slot].id === metric)!;
      const task = board(p, i).rows[slot];
      const almost = accrue(p, i, one(task, task.target - .25));
      expect(board(almost, i).rows[slot]).toMatchObject({ progress: task.target - 1, ready: false });
      const done = accrue(reload(almost), i, one(task, .25));
      expect(board(done, i).rows[slot]).toMatchObject({ progress: task.target, ready: true });
    }
  });
});

describe("每日委托 · 分项领取与研究节奏", () => {
  it("先单领法术，再领材料和研究点。各自只记一次，不清旧档余额", () => {
    const p = fresh();
    p.meta.library.researchPoints = 241;
    p.meta.resources.wallet = { ore: 200, "mana-crystal": 88, "special-crystal": 14 };
    const [supply, research, spell] = board(p).rows;
    const onlySpell = accrue(p, 0, one(spell));
    const granted = take(onlySpell, spell);
    expect(granted.meta.library.unlocked).toEqual([...p.meta.library.unlocked, spell.reward.spellId]);
    expect(granted.meta.resources.wallet).toEqual(p.meta.resources.wallet);
    expect(granted.meta.library.researchPoints).toBe(241);
    expect(board(granted).rows[2].reward.name).toBe(spell.reward.name);
    const all = accrue(granted);
    expect(board(all).ready).toBe(2);
    const materials = take(all, supply);
    expect(materials.meta.resources.wallet).toEqual({ ore: 203, "mana-crystal": 89, "special-crystal": 14 });
    expect(materials.meta.library).toEqual(granted.meta.library);
    const result = take(materials, research);
    expect(result.meta.library.researchPoints).toBe(242);
    expect(result.meta.resources.wallet).toEqual(materials.meta.resources.wallet);
    expect(board(accrue(reload(result)))).toMatchObject({ ready: 0, completed: 3, backlog: 0 });
  });

  it("优先补齐目标的真实前置，一天只领一张，抵达目标才取消书签", () => {
    let p = fresh();
    p.research.target = "research.spell.heavy";
    p.meta.library.researchPoints = 0;
    p.meta.resources.wallet = { ore: 0, "mana-crystal": 0, "special-crystal": 0 };
    for (const [i, id] of ["spell.spitter", "spell.bolt", "spell.heavy"].entries()) {
      p = accrue(p, i);
      const row = board(p, i).rows[2];
      expect(row.reward.spellId).toBe(id);
      const next = take(p, row, i);
      expect(next.meta.library.unlocked).toEqual([...p.meta.library.unlocked, id]);
      expect(next.research.completed).toEqual([...p.research.completed, "research." + id]);
      expect(next.research.target).toBe(i === 2 ? undefined : "research.spell.heavy");
      expect(next.meta.library.researchPoints).toBe(0);
      expect(next.meta.resources.wallet).toEqual(p.meta.resources.wallet);
      expect(board(next, i).rows[2].reward.spellId).toBe(id);
      p = reload(next);
    }
  });

  it("预览之后已从工坊获得同一张时重算。集齐之后明确兑换特殊结晶", () => {
    const p = accrue(fresh());
    const old = board(p).rows[2];
    const purchased = unlockStudy(p, "research." + old.reward.spellId);
    const granted = take(purchased, old);
    expect(granted.meta.library.unlocked).toHaveLength(purchased.meta.library.unlocked.length + 1);
    expect(board(granted).rows[2].reward.spellId).not.toBe(old.reward.spellId);

    const fullLibrary = accrue(fresh());
    fullLibrary.meta.library.unlocked = RESEARCH_PROJECTS.map(project => project.spellId);
    fullLibrary.research.completed = RESEARCH_PROJECTS.map(project => project.id);
    const replacement = board(fullLibrary).rows[2];
    expect(replacement.reward).toMatchObject({ kind: "crystal", name: "特殊结晶 × 1" });
    const after = take(fullLibrary, replacement);
    expect(board(after).rows[2].reward).toEqual(replacement.reward);
    expect(after.meta.library).toEqual(fullLibrary.meta.library);
    expect(after.meta.resources.wallet["special-crystal"]).toBe(fullLibrary.meta.resources.wallet["special-crystal"] + 1);
  });
});

describe("每日委托 · 跨日、旧奖和时间回拨", () => {
  it("真实结算按日拆分，阵亡可累计，重复结算、主动放弃和无实战分段的旧快照不发委托", () => {
    const p = fresh();
    const part = one(board(p).rows[0], 3);
    const input: AdventureResultInput = {
      runId: "daily.split", outcome: "gameover", survivedSeconds: 181, unusedPotions: 0,
      startedAt: new Date(2026, 11, 26, 23, 57, 2).valueOf(), characterId: p.selectedCharacterId,
      kills: full.kills + part.kills, level: 8,
      battle: {
        version: 1, partial: false, wands: {}, spells: {}, hits: 540, bestCombo: 11, obtained: 0, evolutions: 0,
        damage: full.damage + part.damage, casts: full.casts + part.casts, criticals: full.criticals, xp: full.xp,
        days: { [day()]: { ...part, seconds: 3 }, [day(-1)]: { ...full, seconds: 178 } },
      },
    };
    const first = settleAdventure(p, input).profile;
    expect(board(first).rows[0].progress).toBe(3);
    expect(board(first).backlog).toBe(3);
    const again = settleAdventure(reload(first), input).profile;
    expect(again.daily).toEqual(first.daily);
    const left = settleAdventure(p, { ...input, outcome: "abandoned" }).profile;
    expect(left.daily).toBeUndefined();
    expect(settleAdventure(left, input).profile.daily).toBeUndefined();
    expect(settleAdventure(p, { ...input, battle: undefined }).profile.daily).toBeUndefined();
  });

  it("只看或补领往日奖励不抹掉挂起冒险随后结算的昨日进度", () => {
    const p = fresh();
    const [supply] = board(p).rows;
    const yesterday = accrue(p, 0, one(supply));
    const midnight = board(yesterday, 1);
    expect(midnight.rows).toHaveLength(3);
    expect(midnight.completed).toBe(0);
    expect(midnight.pending.map(r => r.id)).toEqual([supply.id]);
    const afterClaim = take(yesterday, midnight.pending[0], 1);
    const split = accrue(accrue(afterClaim), 1);
    const today = board(split, 1);
    expect(today.completed).toBe(3);
    expect(today.backlog).toBe(2);
    expect(today.pending.every(row => row.day === day() && row.slot !== 0)).toBe(true);
    expect(today.ready).toBe(5);
  });

  it("今天 B 先结算，昨天挂起的 A 在 B 后结算，A 的旧日法术仍可补领一次", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(time(1));
    try {
      const p = fresh();
      const mission = (runId: string, offset: number, facts: DailyFacts): AdventureResultInput => ({
        runId, outcome: "gameover", startedAt: time(offset) - 180_000, survivedSeconds: 180,
        kills: facts.kills, level: 8, unusedPotions: 0, characterId: p.selectedCharacterId,
        battle: {
          version: 1, partial: false, wands: {}, spells: {}, hits: 520, bestCombo: 0, obtained: 0, evolutions: 0,
          damage: facts.damage, casts: facts.casts, criticals: facts.criticals, xp: facts.xp,
          days: { [day(offset)]: { ...facts, seconds: 180 } },
        },
      });
      const a = mission("daily.a", 0, full);
      const b = mission("daily.b", 1, one(board(p, 1).rows[0], 3));
      const today = settleAdventure(p, b).profile;
      const late = settleAdventure(reload(today), a).profile;
      expect(board(late, 1).rows).toEqual(board(today, 1).rows);
      expect(board(late, 1).pending.map(r => r.day)).toEqual([day(), day(), day()]);
      const spell = board(late, 1).pending.find(r => r.slot === 2)!;
      const collected = take(reload(late), spell, 1);
      expect(collected.meta.library.unlocked).toEqual([...p.meta.library.unlocked, spell.reward.spellId]);
      expect(board(collected, 1).backlog).toBe(2);
      const replay = settleAdventure(reload(collected), a).profile;
      expect(replay.daily).toEqual(collected.daily);
      const alsoLate = settleAdventure(replay, { ...a, runId: "daily.a.other" }).profile;
      expect(board(alsoLate, 1).pending.map(r => r.slot)).toEqual([0, 1]);
      expect(board(alsoLate, 1).rows[0].progress).toBe(3);
    } finally {
      clock.mockRestore();
    }
  });

  it("同日多局的零散进度可在次日合并，领空后再收到同日实战段也不会重发", () => {
    const p = fresh();
    const task = board(p).rows[0];
    const progress = accrue(p, 0, one(task, task.target - 2));
    const nextDay = accrue(progress, 1, zero);
    const first = advanceDailies(reload(nextDay), day(), one(task, 1), day(1));
    expect(board(first, 1).backlog).toBe(0);
    const second = advanceDailies(reload(first), day(), one(task, 1), day(1));
    expect(board(second, 1).pending.map(row => row.id)).toEqual([task.id]);
    const claimed = take(second, task, 1);
    expect(board(claimed, 1).backlog).toBe(0);
    const more = advanceDailies(reload(claimed), day(), full, day(1));
    expect(board(more, 1).pending.map(row => row.slot)).toEqual([1, 2]);
    const all = board(more, 1).pending.reduce((profile, row) => take(profile, row, 1), more);
    const repeated = advanceDailies(reload(all), day(), full, day(1));
    expect(board(repeated, 1)).toMatchObject({ completed: 0, backlog: 0, ready: 0 });
    expect(repeated.daily?.mail[0].claimed).toBe(7);
  });

  it("只补近 30 个过去的自然日。回拨、无效结算日和窗口外的实战段不会重开历史", () => {
    const p = accrue(fresh(), 31, zero);
    expect(advanceDailies(p, day(1), full, day(30))).toBe(p);
    expect(advanceDailies(p, day(1), full, "2027-02-29")).toBe(p);
    expect(advanceDailies(p, day(0), full, day(31))).toBe(p);
    const boundary = advanceDailies(p, day(1), full, day(31));
    expect(board(boundary, 31).backlog).toBe(3);
    const within = advanceDailies(boundary, day(28), full, day(31));
    expect(board(within, 31).pending.map(row => row.day)).toEqual([
      day(28), day(28), day(28), day(1), day(1), day(1),
    ]);
    const collected = take(within, board(within, 31).pending[5], 31);
    expect(advanceDailies(collected, day(1), full, day(32))).toBe(collected);
    expect(board(collected, 32).backlog).toBe(5);
  });

  it("迁移 v1 时保留明确待领的信，不把已领后删除的旧日期误认成从未结算", () => {
    const p = fresh();
    p.daily = normalizeDailyBook({
      version: 1, day: day(), claimed: 0, progress: [0, 0, 0], mail: [{ day: day(-1), mask: 4 }],
    });
    const spell = board(p).pending[0];
    expect(spell.slot).toBe(2);
    const claimed = take(p, spell);
    expect(advanceDailies(claimed, day(-1), full, day())).toBe(claimed);
    expect(advanceDailies(claimed, day(-2), full, day())).toBe(claimed);
    expect(board(claimed).backlog).toBe(0);
    const next = accrue(claimed, 1, zero);
    expect(board(advanceDailies(next, day(), full, day(1)), 1).backlog).toBe(3);
  });

  it("校时回拨不复活已领奖励，不允许向封存日期倒填任务或再次领取", () => {
    const yesterday = accrue(fresh());
    const claimed = take(yesterday, board(yesterday).rows[2]);
    const later = accrue(claimed, 2, zero);
    const earlier = board(later);
    expect(earlier).toMatchObject({ clockBehind: true, day: day(2), completed: 0, backlog: 2 });
    expect(accrue(later, 0)).toBe(later);
    expect(accrue(later, 1)).toBe(later);
    expect(claimDailyReward(later, day(), board(yesterday).rows[2].id, time()).ok).toBe(false);
    const single = take(later, earlier.pending[0], 2);
    expect(board(single).backlog).toBe(1);
    expect(board(single, 3).backlog).toBe(1);
  });

  it("保有上限 30 封日期信和三类留存，不会吞掉更早的奖励或重用领取凭据", () => {
    let p = fresh();
    for (let i = 0; i < 37; i++) p = accrue(p, i);
    expect(p.daily?.mail).toHaveLength(30);
    expect(p.daily?.reserve?.stock).toEqual([6, 6, 6]);
    expect(board(p, 36)).toMatchObject({ ready: 111, backlog: 108 });
    const reserve = board(p, 36).pending.find(row => row.reserve && row.slot === 2)!;
    p = take(reload(p), reserve, 36);
    expect(board(p, 36).backlog).toBe(107);
    p = accrue(p, 37);
    expect(claimDailyReward(p, reserve.day, reserve.id, time(37)).ok).toBe(false);
    expect(board(p, 37).ready).toBe(113);
    expect(p.daily?.reserve?.stock).toEqual([7, 7, 6]);
  });

  it("载入只保留白名单。拒绝无效日期、任意奖励 ID、重复信和来源不明的余额", () => {
    expect(normalizeDailyBook(undefined)).toBeUndefined();
    expect(normalizeDailyBook({ version: 1, day: "2027-02-29" })).toBeUndefined();
    const raw = {
      version: 1, day: day(), progress: [0, Infinity, -100, 90], claimed: 4, issued: "toString",
      wallet: { ore: 123456 }, mail: [
        { day: day(), mask: 1 }, { day: day(1), mask: 7 }, { day: day(-1), mask: 8 },
        { day: day(-1), mask: 3, spell: "spell.heavy" }, { day: day(-1), mask: 4 },
      ],
      reserve: { day: day(-2), stock: [1e20, 3.5, -1] },
    };
    const parsed = normalizeDailyBook(raw);
    const yesterday = board(fresh(), -1).rows;
    expect(parsed).toEqual({
      version: 2, day: day(), trackedFrom: day(), progress: [0, 0, 0], claimed: 4,
      mail: [{ day: day(-1), progress: [yesterday[0].target, yesterday[1].target, 0], claimed: 4 }],
    });
    expect(normalizeDailyBook(parsed)).toEqual(parsed);
    expect(normalizeDailyBook({ ...raw, claimed: "0" })?.claimed).toBe(7);
  });
});
