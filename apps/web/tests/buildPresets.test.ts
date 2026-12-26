import { BUILD_PRESETS, SPELLS, UPGRADE_POOL, presetWand, validatePreset } from "@spellweft/game-data";
import { previewWandCycle } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";

/**
 * 示例构筑的「真实差异」校验。
 *
 * 这些断言故意不做数值快照，而是断言**差异存在**：
 * 三套构筑的法力消耗、单轮施法次数、载荷层数、爆炸能力必须互不相同，
 * 否则说明构筑只是换皮，P1 的目标没有达成。
 */
function previewOf(preset: (typeof BUILD_PRESETS)[number]) {
  const wand = presetWand(preset);
  return previewWandCycle({
    wand,
    build: { wandId: wand.id, slots: preset.slots },
    catalog: SPELLS,
  });
}

describe("可获得的破坏地形法术（Wand & Spell 0.2 · P0）", () => {
  it("碎石爆破真实存在，且带爆炸参数（走既有 terrain.explode 链路）", () => {
    const quarry = SPELLS["spell.quarry"];
    expect(quarry).toBeTruthy();
    expect(quarry.kind).toBe("projectile");
    const explosion = (quarry as { explosion?: { radius: number; damage: number } }).explosion;
    expect(explosion?.radius).toBeGreaterThan(2);
    expect(explosion?.damage).toBeGreaterThan(0);
  });

  it("碎石爆破在正常流程里可获得：升级池高权重，不是 DEV 专属", () => {
    const inPool = UPGRADE_POOL.filter((upgrade) => JSON.stringify(upgrade).includes("spell.quarry"));
    expect(inPool.length).toBeGreaterThan(0);
  });
});

describe("示例构筑（Wand & Spell 0.2 · P1）", () => {
  it("三套构筑引用的法术与法杖都真实存在，槽位不超容量", () => {
    expect(BUILD_PRESETS).toHaveLength(3);
    for (const preset of BUILD_PRESETS) {
      expect(() => validatePreset(preset)).not.toThrow();
    }
  });

  it("三套构筑都能算出非空施法序列（不是哑弹构筑）", () => {
    for (const preset of BUILD_PRESETS) {
      const preview = previewOf(preset);
      expect(preview.casts.length, preset.id).toBeGreaterThan(0);
      // 洗牌法杖会提示「预览按确定性顺序」——那是提示不是缺陷，只排除真正的哑弹告警
      const blocking = preview.warnings.filter((warning) => !warning.startsWith("洗牌法杖"));
      expect(blocking.join(" | "), preset.id).toBe("");
    }
  });

  it("法力消耗明显不同：爆破型 > 连锁型 > 速射型", () => {
    const rapid = previewOf(BUILD_PRESETS[0]);
    const chain = previewOf(BUILD_PRESETS[1]);
    const demolition = previewOf(BUILD_PRESETS[2]);
    expect(rapid.manaPerCycle).toBeLessThan(chain.manaPerCycle);
    expect(chain.manaPerCycle).toBeLessThan(demolition.manaPerCycle);
  });

  it("战斗结果不同：只有爆破型带爆炸，只有连锁型带命中载荷", () => {
    const collect = (preset: (typeof BUILD_PRESETS)[number]) => {
      const list: { explosion: boolean; payload: boolean }[] = [];
      const walk = (projectiles: ReturnType<typeof previewOf>["casts"][number]["projectiles"]) => {
        for (const projectile of projectiles) {
          list.push({ explosion: Boolean(projectile.explosion), payload: Boolean(projectile.trigger) });
          if (projectile.trigger) walk(projectile.trigger.projectiles);
        }
      };
      for (const cast of previewOf(preset).casts) walk(cast.projectiles);
      return list;
    };
    const rapid = collect(BUILD_PRESETS[0]);
    const chain = collect(BUILD_PRESETS[1]);
    const demolition = collect(BUILD_PRESETS[2]);
    expect(rapid.some((item) => item.explosion)).toBe(false);
    expect(demolition.some((item) => item.explosion)).toBe(true);
    expect(chain.some((item) => item.payload)).toBe(true);
    expect(rapid.some((item) => item.payload)).toBe(false);
  });
});
