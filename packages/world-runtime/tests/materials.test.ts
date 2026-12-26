import { describe, expect, it } from "vitest";
import { generateWorld } from "@spellweft/worldgen-core";
import { createWorldMaterials, resistanceForHardness, DURABILITY_PER_HARDNESS } from "../src/index.ts";

/**
 * 物质映射的单元测试。
 *
 * 这里只钉住「跨模块契约」，不测世界内容：
 * - key 稳定（同一 world 两次构建得到同一套 ID）；
 * - 硬度 → 耐久/抗性映射单调且落在 world-core 允许的范围内；
 * - 未知 key 降级而不是崩掉。
 */

const world = generateWorld("material-contract");

describe("世界物质注册表", () => {
  it("同一世界两次构建得到完全一致的 ID 映射", () => {
    const a = createWorldMaterials(world);
    const b = createWorldMaterials(world);
    expect(a.registry.ids()).toEqual(b.registry.ids());
    expect(a.registry.keys()).toEqual(b.registry.keys());
  });

  it("空气恒为 0 且非固体", () => {
    const materials = createWorldMaterials(world);
    expect(materials.registry.requireKey(0)).toBe("empty");
    expect(materials.isSolid(0)).toBe(false);
  });

  it("worldgen 的 materialId 就是 world-core 的 key（不做数字假定）", () => {
    const materials = createWorldMaterials(world);
    for (const key of ["mine.shale", "forest.oak", "abyss.obsidian"]) {
      const id = materials.idOf(key);
      expect(id).toBeGreaterThan(0);
      expect(materials.registry.requireKey(id)).toBe(key);
    }
  });

  it("硬度越高耐久越高，且都落在 world-core 允许的耐久区间内", () => {
    const materials = createWorldMaterials(world);
    const soft = materials.registry.get(materials.idOf("forest.ground"));
    const hard = materials.registry.get(materials.idOf("abyss.crystal"));
    expect(soft).toBeDefined();
    expect(hard).toBeDefined();
    if (!soft || !hard) return;
    expect(hard.durability).toBeGreaterThan(soft.durability);
    for (const definition of materials.registry.definitions()) {
      if (!definition.solid) {
        expect(definition.durability).toBe(0);
        continue;
      }
      expect(definition.durability).toBeGreaterThan(0);
      expect(definition.durability).toBeLessThanOrEqual(65535);
      expect(definition.resistance).toBeLessThanOrEqual(0.95);
    }
  });

  it("抗性映射单调：硬度 1 无抗性，硬度 5 抗性最高", () => {
    expect(resistanceForHardness(1)).toBe(0);
    expect(resistanceForHardness(3)).toBeGreaterThan(resistanceForHardness(1));
    expect(resistanceForHardness(5)).toBeGreaterThan(resistanceForHardness(3));
    expect(resistanceForHardness(5)).toBeLessThanOrEqual(0.95);
    expect(DURABILITY_PER_HARDNESS).toBeGreaterThan(0);
  });

  it("未知物质 key 降级成岩石而不是抛错", () => {
    const materials = createWorldMaterials(world);
    const fallback = materials.registry.idOf("rock");
    expect(materials.idOf("does.not.exist")).toBe(fallback);
  });
});
