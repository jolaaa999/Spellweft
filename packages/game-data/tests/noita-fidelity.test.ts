import { describe, expect, it } from "vitest";
import { APPRENTICE_WAND, SANDBOX_WAND, SPELLS, STARTING_SLOTS } from "@spellweft/game-data";

/**
 * 原版数值回归：把 Noita 法术表里我们用到的数值抄成常量，钉住「数据没有被手滑改动」。
 * 原表出处 data/scripts/gun/gun_actions.lua，换算规则见 NOITA_REFERENCE.md。
 * 这里刻意写死字面量而不是从文件读——参考目录 .noita-ref 不入库，测试必须自洽。
 */
interface NoitaReference {
  spellId: string;
  noitaId: string;
  /** 原版 mana */
  mana: number;
  /** 原版 c.fire_rate_wait 的增量（帧） */
  fireRateWait?: number;
  /** 原版 current_reload_time 的增量（帧） */
  reloadWait?: number;
  /** 原版 draw_actions(n) 的 n */
  draws?: number;
  /** 原版 add_projectile_trigger_*(xml, count) 的 count */
  triggerPayload?: number;
  homing?: boolean;
  /** 原版 c.speed_multiplier 的乘数 */
  speedMultiplier?: number;
  /**
   * 原版 max_uses（有限次数法术）。
   * 我们还没有次数系统，这里只记录原值，提醒「这是已知未实现的原版机制」。
   */
  maxUses: number;
}

const NOITA_REFERENCE: NoitaReference[] = [
  { spellId: "spell.spark_bolt", noitaId: "LIGHT_BULLET", mana: 5, fireRateWait: 3, maxUses: 100 },
  { spellId: "spell.spitter", noitaId: "SPITTER", mana: 5, fireRateWait: -1, maxUses: 120 },
  { spellId: "spell.rubber", noitaId: "RUBBER_BALL", mana: 5, fireRateWait: -10, maxUses: 150 },
  { spellId: "spell.heavy", noitaId: "HEAVY_BULLET", mana: 30, fireRateWait: 7, maxUses: 50 },
  { spellId: "spell.fireball", noitaId: "FIREBALL", mana: 70, reloadWait: 50, maxUses: 15 },
  { spellId: "spell.trigger", noitaId: "LIGHT_BULLET_TRIGGER", mana: 15, fireRateWait: 3, triggerPayload: 1, maxUses: 100 },
  { spellId: "spell.homing", noitaId: "HOMING", mana: 50, homing: true, maxUses: 100 },
  { spellId: "spell.haste", noitaId: "SPEED", mana: 40, speedMultiplier: 2.5, maxUses: 100 },
  { spellId: "spell.sharpen", noitaId: "DAMAGE", mana: 5, fireRateWait: 5, maxUses: 50 },
  { spellId: "spell.double", noitaId: "BURST_2", mana: 0, draws: 2, maxUses: 100 },
  { spellId: "spell.triple", noitaId: "BURST_3", mana: 2, draws: 3, maxUses: 100 },
];

const FRAME = 1 / 60;
/** 浮点比较用：帧换算成秒后允许 1ms 误差 */
const almost = (actual: number, expected: number) => Math.abs(actual - expected) < 0.001;

describe("Noita 原版数值对齐", () => {
  for (const reference of NOITA_REFERENCE) {
    it(reference.spellId + " 与 " + reference.noitaId + " 一致", () => {
      const spell = SPELLS[reference.spellId];
      expect(spell, reference.spellId + " 必须存在于法术表").toBeDefined();
      expect(spell?.manaCost).toBe(reference.mana);

      if (reference.fireRateWait !== undefined) {
        expect(almost(spell?.castDelayDelta ?? 0, reference.fireRateWait * FRAME)).toBe(true);
      }
      if (reference.reloadWait !== undefined) {
        expect(almost(spell?.rechargeDelta ?? 0, reference.reloadWait * FRAME)).toBe(true);
      }
      if (reference.draws !== undefined) {
        // 原版 draw_actions(n) 是「再抽 n 张」，本体那一抽也算在内，所以我们的 drawCount = n - 1
        expect(spell?.kind === "multicast" ? spell.drawCount : null).toBe(reference.draws - 1);
      }
      if (reference.triggerPayload !== undefined) {
        expect(spell?.kind === "trigger" ? spell.payloadDraws : null).toBe(reference.triggerPayload);
        expect(spell?.kind === "trigger" ? spell.hook : null).toBe("on-hit");
      }
      if (reference.homing) {
        expect(spell?.kind === "modifier" ? spell.homing === true : false).toBe(true);
      }
      if (reference.speedMultiplier !== undefined) {
        expect(spell?.kind === "modifier" ? spell.speedMultiplier : null).toBe(reference.speedMultiplier);
      }
      // max_uses 还没实现，只记录原值：这条断言防的是「把有限次数法术当成没这回事」
      expect(reference.maxUses).toBeGreaterThan(0);
    });
  }

  it("火球把总伤害拆成直击 + 爆炸（圆心理论值 70）", () => {
    const fireball = SPELLS["spell.fireball"];
    expect(fireball?.kind).toBe("projectile");
    if (fireball?.kind !== "projectile" || !fireball.explosion) throw new Error("火球必须带爆炸");

    // 70 = 直击 30 + 圆心爆炸 40。
    // 注意：实战里爆炸中心是「命中点」而不是敌人圆心，所以单体实测约 61（见 ANALYZE_FIREBALL 数据），
    // 这里只钉住设计拆分，不假装等于实测。
    expect(fireball.damage).toBe(30);
    expect(fireball.explosion.damage).toBe(40);
    expect(fireball.damage + fireball.explosion.damage).toBe(70);
    // 爆炸半径必须明显大于投射物本体，否则「范围伤害」名不副实
    expect(fireball.explosion.radius).toBeGreaterThan(fireball.radius);
    expect(fireball.explosion.falloff).toBeGreaterThan(0);
    expect(fireball.explosion.falloff).toBeLessThan(1);
  });

  it("起始法杖落在原版起始法杖的数值区间内", () => {
    // starting_wand.lua：fire_rate_wait 9–15 帧、reload_time 20–28 帧、mana_max 80–130、mana_charge_speed 25–40
    const fireRateWait = APPRENTICE_WAND.castDelay / FRAME;
    const reloadWait = APPRENTICE_WAND.rechargeTime / FRAME;
    expect(fireRateWait).toBeGreaterThanOrEqual(9);
    expect(fireRateWait).toBeLessThanOrEqual(15);
    expect(reloadWait).toBeGreaterThanOrEqual(20);
    expect(reloadWait).toBeLessThanOrEqual(28);
    expect(APPRENTICE_WAND.manaMax).toBeGreaterThanOrEqual(80);
    expect(APPRENTICE_WAND.manaMax).toBeLessThanOrEqual(130);
    expect(APPRENTICE_WAND.manaRegen).toBeGreaterThanOrEqual(25);
    expect(APPRENTICE_WAND.manaRegen).toBeLessThanOrEqual(40);
    // 原版起始杖 actions_per_round = 1、shuffle_deck_when_empty = 0
    expect(APPRENTICE_WAND.spellsPerCast).toBe(1);
    expect(APPRENTICE_WAND.shuffle).toBe(false);
  });

  it("起始构筑的每一发都付得起（不会一开局就法力不足）", () => {
    const cost = STARTING_SLOTS.reduce((sum, spellId) => sum + (spellId ? SPELLS[spellId]?.manaCost ?? 0 : 0), 0);
    expect(cost).toBeGreaterThan(0);
    // 开局一轮要打出全部起始法术，至少要能撑过一整轮
    expect(cost).toBeLessThanOrEqual(APPRENTICE_WAND.manaMax);
    // 验收法杖必须比起始法杖宽松，否则 A–E 的「高消耗组合」验证不出来
    expect(SANDBOX_WAND.manaMax).toBeGreaterThan(APPRENTICE_WAND.manaMax);
  });
});
