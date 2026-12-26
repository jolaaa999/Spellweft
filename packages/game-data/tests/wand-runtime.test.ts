import { describe, expect, it } from "vitest";
import { createWandState, evaluateCast, type WandDefinition, type WandRuntimeState } from "@spellweft/spell-core";
import { APPRENTICE_WAND, CHANTRY_WAND, CROUPIER_WAND, GAMBLER_WAND, SPELLS } from "../src/index";

/**
 * 洗牌 / Always Cast 在**游戏数据**上的真实执行结果。
 *
 * 为什么放在 game-data 而不是 spell-core：spell-core 的测试证明「机制本身对」，
 * 这里证明「游戏里配出来的那根法杖真的会洗牌、真的每次都会带常驻卡」——
 * 数据错了，语义再正确玩家也体验不到。这也是本轮「让已存在的 Shuffle 与
 * Always Cast 在 Web 游戏中真正生效」的可回归证据（浏览器验收见集成报告）。
 */

interface CastRecord {
  /** 本次装填周期的整条抽取顺序（洗牌后就是洗出来的顺序） */
  pileOrder: number[];
  /** 本次施法真正被抽走的那张牌的槽位下标 */
  readSlot: number;
  /** 本次施法是否在装填时洗了牌 */
  shuffleApplied: boolean;
  /** 本次施法读到的 Always Cast 法术 id */
  alwaysCast: string[];
  /** 投影物数量（含常驻卡带来的那几发） */
  projectiles: number;
  /** 常驻卡是否真的产生了法力账单条目（slotIndex < 0） */
  billedAlwaysCast: boolean;
}

/**
 * 按真实时间轴连续施法：冷却/充能期间小步推进时间，直到攒够 castCount 次有效施法。
 * 时间推进方式与 combat-core 的固定步长一致（同一套 evaluateCast 判定）。
 */
function runCasts(wand: WandDefinition, slots: (string | null)[], castCount: number): CastRecord[] {
  const build = { wandId: wand.id, slots };
  let state: WandRuntimeState = createWandState(wand);
  const records: CastRecord[] = [];
  let time = 0;
  let guard = 0;
  while (records.length < castCount) {
    guard += 1;
    if (guard > 10000) throw new Error("施法推进陷入死循环");
    const evaluation = evaluateCast({ build, wand, catalog: SPELLS, state, time });
    if (!evaluation.ok) {
      time += 1 / 60;
      continue;
    }
    state = evaluation.state;
    // 抽走的那张牌：取轨迹里第一张「来自牌组」的卡（drawOrder 是整条牌组顺序，不是消费进度）
    const deckEntry = evaluation.trace.entries.find((entry) => entry.origin === "deck" && entry.depth === 0);
    records.push({
      pileOrder: evaluation.plan.drawOrder.slice(),
      readSlot: deckEntry ? deckEntry.slotIndex : -1,
      shuffleApplied: evaluation.plan.shuffleApplied,
      alwaysCast: evaluation.plan.alwaysCastSpells.slice(),
      projectiles: evaluation.plan.projectiles.length,
      billedAlwaysCast: evaluation.plan.manaBill.some((entry) => entry.slotIndex < 0),
    });
    time += 1 / 60;
  }
  return records;
}

const FOUR_BOLTS: (string | null)[] = ["spell.spark_bolt", "spell.spark_bolt", "spell.spark_bolt", "spell.spark_bolt"];

describe("洗牌法杖在真实数据上会洗牌", () => {
  it("非洗牌法杖每一轮都按槽位原顺序抽牌（基准）", () => {
    const records = runCasts(APPRENTICE_WAND, FOUR_BOLTS, 8);
    // spellsPerCast = 1：每次只抽一张，一轮 4 次施法刚好抽完
    expect(records.map((record) => record.readSlot)).toEqual([0, 1, 2, 3, 0, 1, 2, 3]);
    expect(records.every((record) => record.pileOrder.join(",") === "0,1,2,3")).toBe(true);
    expect(records.some((record) => record.shuffleApplied)).toBe(false);
  });

  it("洗牌法杖在装填时重排抽取顺序，且不增删牌", () => {
    const records = runCasts(GAMBLER_WAND, FOUR_BOLTS, 8);
    const firstCycle = records.slice(0, 4).map((record) => record.readSlot);
    // 一轮仍然是这 4 张牌各一次（洗牌只改顺序，不增删）
    expect([...firstCycle].sort()).toEqual([0, 1, 2, 3]);
    // 与槽位原顺序不同：洗牌真的发生了，不是把顺序原样抄回去
    expect(firstCycle).not.toEqual([0, 1, 2, 3]);
    expect(records[0]?.pileOrder).not.toEqual([0, 1, 2, 3]);
    // 每次装填（一轮结束的那一次施法）都会洗牌
    expect(records[3]?.shuffleApplied).toBe(true);
    expect(records[7]?.shuffleApplied).toBe(true);
    expect(records.slice(0, 3).some((record) => record.shuffleApplied)).toBe(false);
  });

  it("洗牌是确定性的：同法杖 + 同构筑两次跑出完全一样的序列", () => {
    const a = runCasts(GAMBLER_WAND, FOUR_BOLTS, 8).map((record) => record.readSlot);
    const b = runCasts(GAMBLER_WAND, FOUR_BOLTS, 8).map((record) => record.readSlot);
    expect(a).toEqual(b);
  });

  it("荷官法杖（洗牌 + 常驻）两套机制同时生效且互不干扰", () => {
    const records = runCasts(CROUPIER_WAND, FOUR_BOLTS, 8);
    // 常驻卡每次施法都读一遍
    expect(records.every((record) => record.alwaysCast.length === 1)).toBe(true);
    // 洗牌照常发生：常驻卡不参与牌组，不能被洗进抽取顺序
    const firstCycle = records.slice(0, 4).map((record) => record.readSlot);
    expect([...firstCycle].sort()).toEqual([0, 1, 2, 3]);
    expect(records[3]?.shuffleApplied).toBe(true);
  });
});

describe("Always Cast 法杖每次施法都带常驻卡", () => {
  it("每一次施法都读到常驻卡，且投影物比普通法杖多", () => {
    const records = runCasts(CHANTRY_WAND, FOUR_BOLTS, 4);
    for (const record of records) {
      expect(record.alwaysCast).toEqual(["spell.spark_bolt"]);
      // 1 张常驻 + 1 张牌组卡
      expect(record.projectiles).toBe(2);
    }
    const plain = runCasts(APPRENTICE_WAND, FOUR_BOLTS, 4);
    expect(plain.every((record) => record.projectiles === 1)).toBe(true);
  });

  it("常驻卡的法力按原版规则计费（Always Cast 不免费）", () => {
    const records = runCasts(CHANTRY_WAND, FOUR_BOLTS, 2);
    expect(records[0]?.billedAlwaysCast).toBe(true);
  });
});
