/**
 * 法杖永久收藏与装配的数据契约（第 44 轮）。
 *
 * 为什么单独建文件而不是塞进 content.ts：
 * 本轮 A（收集/带出/存档）与 B（法杖库/装配 UI）并行开发，必须共用同一套类型，
 * 又不允许两人同时改同一个文件。这里只放**类型 + 纯函数**，不依赖 store、不依赖 Babylon。
 *
 * 三层概念不得混用：
 * - 模板 templateId → WAND_CATALOG 的 key，决定 capacity / manaMax / cooldown / shuffle / alwaysCast
 * - 实例 instanceId → 玩家拥有的那一根，带归属与来源
 * - 配置 slots     → 该实例当前装配的法术（长度恒等于模板 capacity）
 */

import { generateWandLoot, SPELLS, type WandLootOptions } from "@spellweft/game-data";
import type { WandDefinition } from "@spellweft/spell-core";

export type WandTemplateId = string;

/** 永久收藏中的一根法杖实例。 */
export interface WandInstance {
  /** 实例身份：`wins.<base36 时间>.<4 位随机>`。创建后永不变，用于幂等与去重。 */
  instanceId: string;
  /** 模板 id，必须是 WAND_CATALOG 的 key。 */
  templateId: WandTemplateId;
  /** 装配槽位，**长度恒等于模板 capacity**，空槽用 null。 */
  slots: (string | null)[];
  /** 来源：开局赠送 / 局内带出。 */
  source: "start" | "loot";
  /** 获得时间戳（带出结算时刻）。 */
  acquiredAt: number;
  /** 最近一次装配修改时间戳。 */
  updatedAt: number;
}

/** 存档里的永久收藏。字段可选地挂在 HubProfile 上，避免 bump save version。 */
export interface WandCollectionSave {
  version: 1;
  instances: WandInstance[];
  /** 已解锁模板（图鉴展示用；拥有实例即视为解锁）。 */
  unlockedTemplates: WandTemplateId[];
  /** 只存掉落种子与地点参数。不能把本局升级过的战斗数值写回永久模板。 */
  recipes?: Record<string, WandLootOptions>;
  grantedRunWandIds?: string[];
}

export function emptyWandCollection(): WandCollectionSave {
  return { version: 1, instances: [], unlockedTemplates: [] };
}

/**
 * 把槽位规整到模板容量：截断超长、用 null 补齐、过滤空串。
 * 不做"法术是否已解锁"的校验——那是调用方（store）的职责，见契约 §3。
 */
export function normalizeSlots(slots: readonly (string | null | undefined)[], capacity: number): (string | null)[] {
  const size = Math.max(0, Math.floor(capacity));
  const out: (string | null)[] = [];
  for (let i = 0; i < size; i += 1) {
    const id = slots[i];
    out.push(typeof id === "string" && id.length > 0 ? id : null);
  }
  return out;
}

/**
 * 装配签名：模板 + 槽位序列。
 * 用于"重复拾取不产生重复实例"的去重，**顺序敏感**（顺序不同就是不同构筑）。
 */
export function slotsSignature(templateId: string, slots: readonly (string | null)[]): string {
  return templateId + "|" + slots.map((s) => s ?? "-").join(",");
}

/** 生成实例 id。now / rand 可注入，便于测试确定化。 */
export function newWandInstanceId(now: number, rand: () => number = Math.random): string {
  const tail = Math.floor(rand() * 0x10000).toString(36).padStart(4, "0").slice(0, 4);
  return "wins." + now.toString(36) + "." + tail;
}

/** 一把局内拾取物与一次冒险绑定。同一地图重开仍可能掉落相同模板。 */
export interface WandPickup {
  templateId: string;
  runWandId: string;
  recipe: WandLootOptions;
}

export interface RunWandReward extends WandPickup {
  slots: (string | null)[];
}

/** 启动快照保存的是原始模板，不叠加永久天赋；建局时由 GameApp 统一加成。 */
export interface WandBootSnapshot {
  readonly wandInstanceId: string;
  readonly templateId: string;
  readonly slots: readonly (string | null)[];
  readonly capacity: number;
  readonly manaMax: number;
  readonly cooldown: number;
  readonly shuffle: boolean;
  readonly alwaysCast: readonly (string | null)[];
  readonly definition: Readonly<WandDefinition>;
}

export interface WandRun {
  /** RC20 起随局保存，挂起时在大厅研究的新法术不会挤走本局选项。 */
  library?: string[];
  runId: string;
  start?: WandBootSnapshot;
  pickups: WandPickup[];
}

export function freezeWandBoot(instance: WandInstance, template: WandDefinition): WandBootSnapshot {
  const alwaysCast = Object.freeze([...(template.alwaysCast ?? [])]);
  const definition = { ...template, alwaysCast: template.alwaysCast ? [...alwaysCast] : undefined };
  if (definition.alwaysCast) Object.freeze(definition.alwaysCast);
  return Object.freeze({
    wandInstanceId: instance.instanceId,
    templateId: template.id,
    slots: Object.freeze([...instance.slots]),
    capacity: template.capacity,
    manaMax: template.manaMax,
    cooldown: template.castDelay,
    shuffle: template.shuffle,
    alwaysCast,
    definition: Object.freeze(definition),
  });
}

/** 老档中可能缺字段。只接纳与原始生成 id 相符的掉落，不接受注入任意法杖数值。 */
export function lootTemplate(id: string, recipe?: WandLootOptions): WandDefinition | undefined {
  if (!id.startsWith("wand.loot.") || !recipe || !Number.isFinite(recipe.seed) ||
      typeof recipe.locationId !== "string" || !recipe.locationId ||
      (recipe.kind != null && typeof recipe.kind !== "string") ||
      (recipe.biome != null && typeof recipe.biome !== "string") ||
      (recipe.danger != null && !Number.isFinite(recipe.danger))) return;
  const loot = generateWandLoot(recipe);
  return loot.id === id ? loot.wand : undefined;
}

export type LoadoutResult = { ok: true } | {
  ok: false;
  reason: "unknown-instance" | "bad-length" | "spell-not-owned" | "duplicate-spell";
};

export function validateLoadout(
  instance: WandInstance | undefined,
  slots: readonly (string | null)[],
  unlocked: readonly string[],
): LoadoutResult {
  if (!instance) return { ok: false, reason: "unknown-instance" };
  if (slots.length !== instance.slots.length) return { ok: false, reason: "bad-length" };
  const seen = new Set<string>();
  for (const id of slots) {
    if (id === null) continue;
    if (!unlocked.includes(id) || !Object.hasOwn(SPELLS, id)) return { ok: false, reason: "spell-not-owned" };
    if (seen.has(id)) return { ok: false, reason: "duplicate-spell" };
    seen.add(id);
  }
  return { ok: true };
}

/** 局内掉落可能自带尚未研究的法术，还可能因升级扩容。只保留原模板能承载的合法槽位。 */
export function ownedSlots(
  slots: readonly (string | null)[], capacity: number, unlocked: readonly string[],
): (string | null)[] {
  const normalized = normalizeSlots(slots, capacity);
  return normalized.map((id, index) => id && Object.hasOwn(SPELLS, id) &&
    unlocked.includes(id) && normalized.indexOf(id) === index ? id : null);
}

/** 背包与当前手持会互换，拾取凭据始终按掉落 id 查找本局的最终装配。 */
export function runWandRewards(
  run: WandRun, held: readonly { wand: { id: string }; build: { slots: readonly (string | null)[] } }[],
): RunWandReward[] {
  const rewards: RunWandReward[] = [];
  for (const pickup of run.pickups) {
    const current = held.find((item) => item.wand.id === pickup.runWandId)
      // 44 轮前的冒险档以模板 id 直接充当运行时 id。
      ?? (!run.start ? held.find((item) => item.wand.id === pickup.templateId) : undefined);
    if (current) rewards.push({ ...pickup, slots: [...current.build.slots] });
  }
  return rewards;
}
