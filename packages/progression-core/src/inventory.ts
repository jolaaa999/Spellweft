/**
 * 模块五：道具与背包。
 *
 * 区分两种容器：
 * - 局内背包（run backpack）：随局生灭，死亡时按结算规则部分保留；
 * - 局外仓库（stash）：跨局保留，是资源结算的落脚点。
 * 两者结构完全一样（InventoryState），只是生命周期不同，
 * 这样 transfer 一个函数就能覆盖「放进包里 / 塞回仓库」两个方向。
 *
 * 本轮只做规则，不做 UI。
 */

import type { EffectDescriptor, SourcedEffect } from "./effect";
import { emptyWallet, type ResourceId, type ResourceWallet } from "./resources";

/** 物品大类：材料（可堆叠、可结算）、消耗品（用完即消失）、遗物容器（提供遗物槽） */
export type ItemCategory = "material" | "consumable" | "relic-container";

export interface ItemDefinition {
  id: string;
  name: string;
  description: string;
  category: ItemCategory;
  /** 是否可堆叠 */
  stackable: boolean;
  /** 单格堆叠上限；不可堆叠物品按 1 处理 */
  maxStack: number;
  /** relic-container 额外提供的遗物槽位 */
  relicSlots?: number;
  /** 材料结算成局外资源的换算率（每单位换多少） */
  settlesTo?: { resource: ResourceId; amountPerUnit: number };
  /** 消耗品使用后的效果（一次性） */
  effects?: EffectDescriptor[];
  /**
   * 装备/持有时持续生效的效果（静态通道）。
   * 与 effects 分开是刻意的：消耗品的效果在「用掉」那一刻结算，
   * 被动效果只要还在背包里就一直参与装配，两者混在一起会出现「用完之后加成还在」的 bug。
   */
  passiveEffects?: EffectDescriptor[];
}

export type ItemCatalog = Readonly<Record<string, ItemDefinition>>;

/** 背包格：一格装一堆 */
export interface InventorySlot {
  itemId: string;
  count: number;
}

export interface InventoryState {
  /** 格子上限 */
  capacity: number;
  slots: InventorySlot[];
}

export function createInventory(capacity: number): InventoryState {
  return { capacity: Math.max(0, Math.floor(capacity)), slots: [] };
}

export function usedSlots(inventory: InventoryState): number {
  return inventory.slots.length;
}

export function freeSlots(inventory: InventoryState): number {
  return Math.max(0, inventory.capacity - inventory.slots.length);
}

export function countItem(inventory: InventoryState, itemId: string): number {
  return inventory.slots.reduce((sum, slot) => (slot.itemId === itemId ? sum + slot.count : sum), 0);
}

export function hasItem(inventory: InventoryState, itemId: string, count = 1): boolean {
  return countItem(inventory, itemId) >= count;
}

/** 单格实际容量：不可堆叠物品恒为 1 */
function slotCapacity(definition: ItemDefinition): number {
  return definition.stackable ? Math.max(1, Math.floor(definition.maxStack)) : 1;
}

export interface AddItemResult {
  inventory: InventoryState;
  /** 实际放进去的数量 */
  added: number;
  /** 因为容量不足没放进去的数量 */
  leftover: number;
  /** 至少放下了 1 个才算成功 */
  ok: boolean;
}

/**
 * 拾取物品。
 * 先填已有同类堆（避免背包被半格碎片占满），再开新格；
 * 容量不够时「部分拾取」而不是整笔失败——这符合 Noita 式捡取的手感预期。
 */
export function addItem(inventory: InventoryState, definition: ItemDefinition, count: number): AddItemResult {
  let remaining = Math.max(0, Math.floor(count));
  const perSlot = slotCapacity(definition);
  const slots: InventorySlot[] = inventory.slots.map((slot) => ({ ...slot }));
  let added = 0;

  if (definition.stackable) {
    for (const slot of slots) {
      if (remaining <= 0) break;
      if (slot.itemId !== definition.id) continue;
      const room = perSlot - slot.count;
      if (room <= 0) continue;
      const put = Math.min(room, remaining);
      slot.count += put;
      remaining -= put;
      added += put;
    }
  }

  while (remaining > 0 && slots.length < inventory.capacity) {
    const put = Math.min(perSlot, remaining);
    slots.push({ itemId: definition.id, count: put });
    remaining -= put;
    added += put;
  }

  return { inventory: { capacity: inventory.capacity, slots }, added, leftover: remaining, ok: added > 0 };
}

export interface RemoveItemResult {
  inventory: InventoryState;
  removed: number;
  ok: boolean;
}

/** 从后往前扣（后进先出），这样界面上的「第一格」总是最老的那堆 */
export function removeItem(inventory: InventoryState, itemId: string, count: number): RemoveItemResult {
  let remaining = Math.max(0, Math.floor(count));
  const slots = inventory.slots.map((slot) => ({ ...slot }));
  let removed = 0;

  for (let index = slots.length - 1; index >= 0 && remaining > 0; index -= 1) {
    const slot = slots[index];
    if (slot === undefined || slot.itemId !== itemId) continue;
    const take = Math.min(slot.count, remaining);
    slot.count -= take;
    remaining -= take;
    removed += take;
  }

  return {
    inventory: { capacity: inventory.capacity, slots: slots.filter((slot) => slot.count > 0) },
    removed,
    ok: removed === Math.max(0, Math.floor(count)),
  };
}

export interface ConsumeResult {
  ok: boolean;
  inventory: InventoryState;
  /** 使用后触发的效果（由整合层解释，比如 heal 请求） */
  effects: EffectDescriptor[];
  reason?: "unknown-item" | "not-consumable" | "not-enough";
}

/**
 * 使用消耗品。
 * 只有 consumable 类别能被「使用」——材料必须走 resolveMaterials 结算成资源，
 * 否则玩家可以靠点材料白嫖效果。
 */
export function consumeItem(
  inventory: InventoryState,
  catalog: ItemCatalog,
  itemId: string,
  count = 1,
): ConsumeResult {
  const definition = catalog[itemId];
  if (definition === undefined) return { ok: false, inventory, effects: [], reason: "unknown-item" };
  if (definition.category !== "consumable") return { ok: false, inventory, effects: [], reason: "not-consumable" };

  const need = Math.max(1, Math.floor(count));
  const removal = removeItem(inventory, itemId, need);
  if (!removal.ok) return { ok: false, inventory, effects: [], reason: "not-enough" };

  const effects: EffectDescriptor[] = [];
  for (let index = 0; index < need; index += 1) {
    for (const effect of definition.effects ?? []) effects.push(effect);
  }
  return { ok: true, inventory: removal.inventory, effects };
}

export interface TransferResult {
  ok: boolean;
  source: InventoryState;
  target: InventoryState;
  moved: number;
  reason?: "unknown-item" | "not-enough" | "target-full";
}

/**
 * 在两个容器之间转移物品（局内背包 ↔ 局外仓库）。
 * 先把能放的数量算出来再扣源容器，避免出现「源里扣了、目标却放不下」的物品消失事故。
 */
export function transferItem(
  source: InventoryState,
  target: InventoryState,
  catalog: ItemCatalog,
  itemId: string,
  count: number,
): TransferResult {
  const definition = catalog[itemId];
  if (definition === undefined) return { ok: false, source, target, moved: 0, reason: "unknown-item" };

  const want = Math.max(1, Math.floor(count));
  const available = countItem(source, itemId);
  if (available < want) return { ok: false, source, target, moved: 0, reason: "not-enough" };

  const addResult = addItem(target, definition, want);
  if (!addResult.ok) return { ok: false, source, target, moved: 0, reason: "target-full" };

  const removal = removeItem(source, itemId, addResult.added);
  return { ok: true, source: removal.inventory, target: addResult.inventory, moved: addResult.added };
}

export interface MaterialSettlementResult {
  inventory: InventoryState;
  /** 结算出的资源（尚未入账，由 settlement 决定保留比例） */
  gained: ResourceWallet;
  /** 被结算掉的物品明细，便于 UI 展示 */
  settled: { itemId: string; count: number }[];
}

/**
 * 把背包里的材料折算成局外资源，并清空这些材料。
 * 只有 category=material 且配了 settlesTo 的物品会被结算；
 * 其它物品原样留在背包里（消耗品要点着用，遗物容器要留着占槽）。
 */
export function resolveMaterials(inventory: InventoryState, catalog: ItemCatalog): MaterialSettlementResult {
  const gained = emptyWallet();
  // 同一种材料可能散在多格里，先按 id 聚合，结算界面才不会出现一串同名的碎片条目
  const settledByItem = new Map<string, number>();
  const keep: InventorySlot[] = [];

  for (const slot of inventory.slots) {
    const definition = catalog[slot.itemId];
    if (definition === undefined || definition.category !== "material" || definition.settlesTo === undefined) {
      keep.push({ ...slot });
      continue;
    }
    const amount = Math.floor(slot.count * definition.settlesTo.amountPerUnit);
    gained[definition.settlesTo.resource] += Math.max(0, amount);
    settledByItem.set(slot.itemId, (settledByItem.get(slot.itemId) ?? 0) + slot.count);
  }

  const settled = [...settledByItem.entries()].map(([itemId, count]) => ({ itemId, count }));
  return { inventory: { capacity: inventory.capacity, slots: keep }, gained, settled };
}

/** 背包里所有被动效果，按槽位顺序展开（装配用） */
export function collectItemLayeredEffects(inventory: InventoryState, catalog: ItemCatalog): SourcedEffect[] {
  const result: SourcedEffect[] = [];
  for (const slot of inventory.slots) {
    const definition = catalog[slot.itemId];
    if (definition === undefined) continue;
    const passive = definition.passiveEffects ?? [];
    // 同一种物品堆了几件就叠加几份，和遗物叠层的语义保持一致
    for (let copy = 0; copy < Math.max(1, slot.count); copy += 1) {
      passive.forEach((effect, index) => {
        result.push({ sourceId: slot.itemId, ordinal: copy * passive.length + index, effect });
      });
    }
  }
  return result;
}

export function collectItemEffects(inventory: InventoryState, catalog: ItemCatalog): EffectDescriptor[] {
  return collectItemLayeredEffects(inventory, catalog).map((entry) => entry.effect);
}

/** 背包里的遗物容器额外提供的遗物槽位（本局有效） */
export function relicSlotsFromInventory(inventory: InventoryState, catalog: ItemCatalog): number {
  let slots = 0;
  for (const slot of inventory.slots) {
    const definition = catalog[slot.itemId];
    if (definition === undefined || definition.category !== "relic-container") continue;
    slots += (definition.relicSlots ?? 0) * slot.count;
  }
  return slots;
}

/** 本局实际可用的遗物槽位总数 */
export function relicCapacity(base: number, inventory: InventoryState, catalog: ItemCatalog): number {
  return Math.max(0, base + relicSlotsFromInventory(inventory, catalog));
}
