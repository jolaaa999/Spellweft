import { describe, expect, it } from "vitest";
import {
  addItem,
  consumeItem,
  countItem,
  createInventory,
  freeSlots,
  hasItem,
  relicCapacity,
  relicSlotsFromInventory,
  removeItem,
  resolveMaterials,
  transferItem,
  usedSlots,
  type InventoryState,
  type ItemCatalog,
} from "../src/index";

/** 测试专用物品表：用极端数值（2 格堆叠上限）把规则边界压出来 */
const TEST_ITEMS: ItemCatalog = {
  "test.ore": {
    id: "test.ore",
    name: "测试矿石",
    description: "可堆叠材料，每单位换 2 个普通矿石资源。",
    category: "material",
    stackable: true,
    maxStack: 2,
    settlesTo: { resource: "ore", amountPerUnit: 2 },
  },
  "test.potion": {
    id: "test.potion",
    name: "测试药剂",
    description: "恢复 20 点生命。",
    category: "consumable",
    stackable: true,
    maxStack: 3,
    effects: [{ channel: "world", request: { kind: "heal", amount: 20 } }],
  },
  "test.case": {
    id: "test.case",
    name: "测试遗物匣",
    description: "不可堆叠，提供 1 个遗物槽。",
    category: "relic-container",
    stackable: false,
    maxStack: 1,
    relicSlots: 1,
  },
};

function add(inventory: InventoryState, itemId: string, count: number): ReturnType<typeof addItem> {
  const definition = TEST_ITEMS[itemId];
  if (definition === undefined) throw new Error("测试物品不存在：" + itemId);
  return addItem(inventory, definition, count);
}

describe("道具与背包", () => {
  it("背包容量限制了能装下的格子数，超出的部分计入 leftover", () => {
    const bag = createInventory(2);
    const result = add(bag, "test.case", 3);
    expect(result.added).toBe(2);
    expect(result.leftover).toBe(1);
    expect(result.ok).toBe(true);
    expect(usedSlots(result.inventory)).toBe(2);
    expect(freeSlots(result.inventory)).toBe(0);
  });

  it("可堆叠物品先填满已有堆，再开新格", () => {
    const bag = createInventory(3);
    const first = add(bag, "test.ore", 5);
    expect(first.added).toBe(5);
    expect(first.leftover).toBe(0);
    expect(usedSlots(first.inventory)).toBe(3);
    // 2 + 2 + 1 三堆
    expect(first.inventory.slots.map((slot) => slot.count)).toEqual([2, 2, 1]);

    // 最后一格还有 1 的空位，能再塞 1 个
    const second = add(first.inventory, "test.ore", 2);
    expect(second.added).toBe(1);
    expect(second.leftover).toBe(1);
    expect(countItem(second.inventory, "test.ore")).toBe(6);
  });

  it("容量不足时部分拾取而不是整笔失败", () => {
    const bag = createInventory(1);
    const result = add(bag, "test.ore", 5);
    expect(result.ok).toBe(true);
    expect(result.added).toBe(2);
    expect(result.leftover).toBe(3);
  });

  it("扣除物品后空格会回收", () => {
    const bag = createInventory(3);
    const loaded = add(bag, "test.ore", 3).inventory;
    expect(usedSlots(loaded)).toBe(2);

    const removed = removeItem(loaded, "test.ore", 2);
    expect(removed.ok).toBe(true);
    expect(removed.removed).toBe(2);
    expect(countItem(removed.inventory, "test.ore")).toBe(1);
    expect(hasItem(removed.inventory, "test.ore", 2)).toBe(false);
    expect(freeSlots(removed.inventory)).toBe(2);
  });

  it("只有消耗品能使用，材料必须走结算", () => {
    const bag = createInventory(4);
    const withPotion = add(bag, "test.potion", 2).inventory;
    const used = consumeItem(withPotion, TEST_ITEMS, "test.potion");
    expect(used.ok).toBe(true);
    expect(countItem(used.inventory, "test.potion")).toBe(1);
    expect(used.effects).toEqual([{ channel: "world", request: { kind: "heal", amount: 20 } }]);

    const material = add(bag, "test.ore", 1).inventory;
    const denied = consumeItem(material, TEST_ITEMS, "test.ore");
    expect(denied.ok).toBe(false);
    expect(denied.reason).toBe("not-consumable");
  });

  it("局内背包与局外仓库之间可以转移物品", () => {
    const backpack = add(createInventory(4), "test.ore", 3).inventory;
    const stash = createInventory(2);

    const moved = transferItem(backpack, stash, TEST_ITEMS, "test.ore", 2);
    expect(moved.ok).toBe(true);
    expect(moved.moved).toBe(2);
    expect(countItem(moved.source, "test.ore")).toBe(1);
    expect(countItem(moved.target, "test.ore")).toBe(2);

    // 目标仓库满了就整体失败，源容器一个都不会少
    const full = { capacity: 1, slots: [{ itemId: "test.case", count: 1 }] };
    const blocked = transferItem(moved.source, full, TEST_ITEMS, "test.ore", 1);
    expect(blocked.ok).toBe(false);
    expect(blocked.reason).toBe("target-full");
    expect(countItem(blocked.source, "test.ore")).toBe(1);
  });

  it("资源结算只折算材料，其它物品留在背包里", () => {
    let bag = createInventory(4);
    bag = add(bag, "test.ore", 3).inventory;
    bag = add(bag, "test.potion", 1).inventory;

    const result = resolveMaterials(bag, TEST_ITEMS);
    expect(result.gained.ore).toBe(6);
    expect(result.gained["mana-crystal"]).toBe(0);
    expect(result.settled).toEqual([{ itemId: "test.ore", count: 3 }]);
    expect(countItem(result.inventory, "test.ore")).toBe(0);
    expect(countItem(result.inventory, "test.potion")).toBe(1);
  });

  it("遗物容器会加宽遗物槽位", () => {
    const empty = createInventory(4);
    expect(relicSlotsFromInventory(empty, TEST_ITEMS)).toBe(0);
    expect(relicCapacity(4, empty, TEST_ITEMS)).toBe(4);

    const withCase = add(empty, "test.case", 2).inventory;
    expect(relicSlotsFromInventory(withCase, TEST_ITEMS)).toBe(2);
    expect(relicCapacity(4, withCase, TEST_ITEMS)).toBe(6);
  });
});
