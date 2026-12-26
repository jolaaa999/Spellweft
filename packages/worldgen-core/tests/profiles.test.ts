import { describe, expect, it } from "vitest";
import { BIOME_PAIR_RULES, BIOME_PROFILES, REGION_BIOME_IDS, SCENE_TEMPLATES, getProfile } from "../src/index.ts";

describe("BiomeProfile 配置", () => {
  it("每个 Profile 的 terrain 材质都在自己的 materialPool 里声明", () => {
    for (const profile of Object.values(BIOME_PROFILES)) {
      const materials = new Set(profile.materialPool.map((entry) => entry.id));
      for (const terrain of profile.terrainPool) {
        expect(materials.has(terrain.materialId)).toBe(true);
      }
    }
  });

  it("地形 id / 材质 id 都带本生态前缀，便于隔离校验", () => {
    for (const profile of Object.values(BIOME_PROFILES)) {
      for (const entry of profile.terrainPool) expect(entry.id.startsWith(profile.id + ".")).toBe(true);
      for (const entry of profile.materialPool) expect(entry.id.startsWith(profile.id + ".")).toBe(true);
      for (const entry of profile.resourcePool) expect(entry.id.startsWith(profile.id + ".")).toBe(true);
      for (const entry of profile.enemyPool) expect(entry.id.startsWith(profile.id + ".")).toBe(true);
      for (const entry of profile.eventPool) expect(entry.id.startsWith(profile.id + ".")).toBe(true);
    }
  });

  it("主通路线地形必须是本生态的 open 型地形", () => {
    for (const profile of Object.values(BIOME_PROFILES)) {
      const corridor = profile.terrainPool.find((entry) => entry.id === profile.generationRules.corridorTerrainId);
      expect(corridor).toBeDefined();
      expect(corridor!.kind).toBe("open");
    }
  });

  it("structurePool 引用的模板都已注册", () => {
    for (const profile of Object.values(BIOME_PROFILES)) {
      expect(profile.structurePool.length).toBeGreaterThan(0);
      for (const entry of profile.structurePool) {
        expect(Object.keys(SCENE_TEMPLATES)).toContain(entry.templateId);
      }
    }
  });

  it("每个生态至少有一种实体地形与一种可通行地形", () => {
    for (const profile of Object.values(BIOME_PROFILES)) {
      expect(profile.terrainPool.some((entry) => entry.kind === "solid")).toBe(true);
      expect(profile.terrainPool.some((entry) => entry.kind === "open")).toBe(true);
      expect(profile.enemyPool.length).toBeGreaterThan(0);
      expect(profile.resourcePool.length).toBeGreaterThan(0);
    }
  });

  it("生成规则里的占比参数都在合法区间", () => {
    for (const profile of Object.values(BIOME_PROFILES)) {
      const rules = profile.generationRules;
      for (const key of ["openFraction", "caveFraction", "cavernFraction", "liquidDensity", "hazardDensity"] as const) {
        expect(rules[key]).toBeGreaterThanOrEqual(0);
        expect(rules[key]).toBeLessThan(1);
      }
      expect(rules.noiseScaleTiles).toBeGreaterThan(0);
      expect(rules.caveScaleTiles).toBeGreaterThan(0);
      expect(rules.sceneCount.max).toBeGreaterThanOrEqual(rules.sceneCount.min);
      expect(rules.baseDanger).toBeGreaterThanOrEqual(0);
      expect(rules.baseDanger).toBeLessThanOrEqual(1);
    }
  });

  it("border 声明的地形 id 必须是某个 Profile 真实存在的地形", () => {
    const known = new Set<string>();
    for (const profile of Object.values(BIOME_PROFILES)) {
      for (const entry of profile.terrainPool) known.add(entry.id);
    }
    for (const profile of Object.values(BIOME_PROFILES)) {
      for (const id of profile.border.terrainIds) {
        expect(known.has(id)).toBe(true);
      }
    }
  });

  it("显式配对过渡规则引用的 id 也必须是真实内容", () => {
    const knownTerrain = new Set<string>();
    const knownEnemy = new Set<string>();
    const knownStructure = new Set<string>();
    for (const profile of Object.values(BIOME_PROFILES)) {
      for (const entry of profile.terrainPool) knownTerrain.add(entry.id);
      for (const entry of profile.enemyPool) knownEnemy.add(entry.id);
      for (const entry of profile.structurePool) knownStructure.add(entry.templateId);
    }
    for (const rule of Object.values(BIOME_PAIR_RULES)) {
      for (const id of rule.terrainIds) expect(knownTerrain.has(id)).toBe(true);
      for (const id of rule.enemyIds) expect(knownEnemy.has(id)).toBe(true);
      for (const id of rule.structureIds) expect(knownStructure.has(id)).toBe(true);
    }
  });

  it("六种区域生态都有完整配置，且边境荒野不属于区域生态", () => {
    for (const biomeId of REGION_BIOME_IDS) {
      const profile = getProfile(biomeId);
      expect(profile.id).toBe(biomeId);
      expect(profile.displayName.length).toBeGreaterThan(0);
    }
    expect(REGION_BIOME_IDS).not.toContain("frontier");
    expect(BIOME_PROFILES.frontier.id).toBe("frontier");
  });

  it("frontier 的 border 显式声明了它能接待的各生态内容（边界带不需要全局混池）", () => {
    const frontier = getProfile("frontier");
    for (const biomeId of REGION_BIOME_IDS) {
      const profile = getProfile(biomeId);
      // 每个区域都必须显式声明自己与荒野的边界内容，否则交集为空
      expect(profile.border.terrainIds.length).toBeGreaterThan(0);
    }
    expect(frontier.border.terrainIds.length).toBeGreaterThan(REGION_BIOME_IDS.length);
  });
});

describe("跨生态混用必须显式声明", () => {
  it("没有显式配对规则时，只允许双方 border 的交集（不会出现全局混池）", async () => {
    const { permissionFor } = await import("../src/index.ts");
    const permission = permissionFor("fungal", "ruins");
    const fungal = getProfile("fungal");
    const ruins = getProfile("ruins");
    const borderFungal = new Set(fungal.border.terrainIds);
    for (const id of permission.terrainIds) {
      expect(borderFungal.has(id)).toBe(true);
      expect(ruins.border.terrainIds).toContain(id);
    }
    // 该组合不该出现任何"签名"地形（冰的冰川、深渊的结晶之类）
    for (const entry of getProfile("ice").terrainPool) {
      if (entry.id === "ice.frozen_path") continue;
      expect(permission.terrainIds.has(entry.id)).toBe(false);
    }
  });
});
