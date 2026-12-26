import { describe, expect, it } from "vitest";
import {
  DEFAULT_MATERIAL_IDS,
  MaterialRegistry,
  MAX_RESISTANCE,
  createDefaultMaterialRegistry,
  defineMaterial,
  effectiveDamage,
  explosionFalloff,
} from "../src/index";

describe("默认物质定义", () => {
  const registry = createDefaultMaterialRegistry();

  it("第一版包含 空气 / 岩石 / 泥土 / 木头 四种物质", () => {
    expect(registry.size).toBe(4);
    expect(registry.ids()).toEqual([0, 1, 2, 3]);
    expect(registry.require(DEFAULT_MATERIAL_IDS.empty).key).toBe("empty");
    expect(registry.require(DEFAULT_MATERIAL_IDS.rock).key).toBe("rock");
    expect(registry.require(DEFAULT_MATERIAL_IDS.dirt).key).toBe("dirt");
    expect(registry.require(DEFAULT_MATERIAL_IDS.wood).key).toBe("wood");
  });

  it("空气不是固体，其余三种是固体", () => {
    expect(registry.isSolid(DEFAULT_MATERIAL_IDS.empty)).toBe(false);
    expect(registry.isSolid(DEFAULT_MATERIAL_IDS.rock)).toBe(true);
    expect(registry.isSolid(DEFAULT_MATERIAL_IDS.dirt)).toBe(true);
    expect(registry.isSolid(DEFAULT_MATERIAL_IDS.wood)).toBe(true);
  });

  it("耐久关系：岩石 > 木头 > 泥土 > 空气", () => {
    const rock = registry.durabilityOf(DEFAULT_MATERIAL_IDS.rock);
    const wood = registry.durabilityOf(DEFAULT_MATERIAL_IDS.wood);
    const dirt = registry.durabilityOf(DEFAULT_MATERIAL_IDS.dirt);
    const empty = registry.durabilityOf(DEFAULT_MATERIAL_IDS.empty);
    expect(rock).toBeGreaterThan(wood);
    expect(wood).toBeGreaterThan(dirt);
    expect(dirt).toBeGreaterThan(empty);
    expect(empty).toBe(0);
  });

  it("破坏抗性关系：岩石 > 木头 > 泥土 = 0", () => {
    expect(registry.resistanceOf(DEFAULT_MATERIAL_IDS.rock)).toBeGreaterThan(
      registry.resistanceOf(DEFAULT_MATERIAL_IDS.wood),
    );
    expect(registry.resistanceOf(DEFAULT_MATERIAL_IDS.wood)).toBeGreaterThan(0);
    expect(registry.resistanceOf(DEFAULT_MATERIAL_IDS.dirt)).toBe(0);
  });

  it("基础物理属性齐备（本阶段只作为数据存在）", () => {
    for (const definition of registry.definitions()) {
      expect(definition.physics.density).toBeGreaterThanOrEqual(0);
      expect(definition.physics.friction).toBeGreaterThanOrEqual(0);
      expect(definition.physics.friction).toBeLessThanOrEqual(1);
      expect(definition.physics.restitution).toBeGreaterThanOrEqual(0);
      expect(definition.physics.restitution).toBeLessThanOrEqual(1);
    }
    // 岩石比木头重，这是后续碎块/浮沉逻辑的基础数据
    expect(registry.require(DEFAULT_MATERIAL_IDS.rock).physics.density).toBeGreaterThan(
      registry.require(DEFAULT_MATERIAL_IDS.wood).physics.density,
    );
  });

  it("按 key 反查 ID，未知 key/ID 返回 undefined", () => {
    expect(registry.idOf("rock")).toBe(DEFAULT_MATERIAL_IDS.rock);
    expect(registry.idOf("nope")).toBeUndefined();
    expect(registry.get(9999)).toBeUndefined();
    expect(() => registry.require(9999)).toThrow();
  });
});

describe("注册表校验", () => {
  it("必须包含 id 0 的空气", () => {
    expect(() => new MaterialRegistry([])).toThrow(/空气/);
    expect(
      () => new MaterialRegistry([defineMaterial({ id: 1, key: "rock", name: "岩石" })]),
    ).toThrow(/空气/);
  });

  it("id 0 必须是 non-solid", () => {
    expect(
      () => new MaterialRegistry([defineMaterial({ id: 0, key: "empty", name: "空气", solid: true })]),
    ).toThrow(/solid/);
  });

  it("重复 id / 重复 key 抛错", () => {
    expect(
      () =>
        new MaterialRegistry([
          defineMaterial({ id: 0, key: "empty", name: "空气", solid: false }),
          defineMaterial({ id: 1, key: "a", name: "A" }),
          defineMaterial({ id: 1, key: "b", name: "B" }),
        ]),
    ).toThrow(/ID 重复/);
    expect(
      () =>
        new MaterialRegistry([
          defineMaterial({ id: 0, key: "empty", name: "空气", solid: false }),
          defineMaterial({ id: 1, key: "a", name: "A" }),
          defineMaterial({ id: 2, key: "a", name: "B" }),
        ]),
    ).toThrow(/key 重复/);
  });

  it("耐久与抗性越界抛错", () => {
    expect(
      () => new MaterialRegistry([defineMaterial({ id: 0, key: "empty", name: "空气", solid: false }), defineMaterial({ id: 1, key: "a", name: "A", durability: 0 })]),
    ).toThrow(RangeError);
    expect(
      () =>
        new MaterialRegistry([
          defineMaterial({ id: 0, key: "empty", name: "空气", solid: false }),
          defineMaterial({ id: 1, key: "a", name: "A", resistance: 0.99 }),
        ]),
    ).toThrow(RangeError);
  });

  it("defineMaterial 对非固体强制耐久 0", () => {
    const gas = defineMaterial({ id: 5, key: "gas", name: "气体", solid: false, durability: 100 });
    expect(gas.durability).toBe(0);
  });
});

describe("破坏数学", () => {
  it("抗性线性削减伤害并向下取整", () => {
    expect(effectiveDamage(100, 0)).toBe(100);
    expect(effectiveDamage(100, 0.5)).toBe(50);
    expect(effectiveDamage(100, 0.25)).toBe(75);
    expect(effectiveDamage(3, 0.5)).toBe(1);
    expect(effectiveDamage(0, 0)).toBe(0);
    expect(effectiveDamage(-5, 0)).toBe(0);
  });

  it("抗性再高也至少造成 1 点伤害，不会出现打不动的墙", () => {
    expect(effectiveDamage(1, MAX_RESISTANCE)).toBe(1);
    expect(effectiveDamage(0.1, 0.95)).toBe(1);
  });

  it("爆炸衰减：中心 1、边缘 0、超出半径 0", () => {
    expect(explosionFalloff(0, 4)).toBe(1);
    expect(explosionFalloff(2, 4)).toBeCloseTo(0.5, 10);
    expect(explosionFalloff(4, 4)).toBe(0);
    expect(explosionFalloff(5, 4)).toBe(0);
    expect(explosionFalloff(1, 0)).toBe(0);
  });
});
