/**
 * 局外资源（三种测试资源）。
 *
 * 本文件只定义「资源是什么」和钱包的纯函数运算；
 * 「一局怎么结算成资源」的规则在 settlement.ts，
 * 两者分开是为了让结算规则可以整体替换（后续加难度系数、活动倍率）而不动钱包。
 */

/** 资源 id：魔晶 / 普通矿石 / 特殊结晶 */
export type ResourceId = "mana-crystal" | "ore" | "special-crystal";

export const RESOURCE_IDS: readonly ResourceId[] = ["mana-crystal", "ore", "special-crystal"];

/** 展示名，UI 直接取用，避免各处再写一遍中文 */
export const RESOURCE_NAMES: Readonly<Record<ResourceId, string>> = {
  "mana-crystal": "魔晶",
  ore: "普通矿石",
  "special-crystal": "特殊结晶",
};

/** 钱包：三种资源各自的持有量，恒为整数 */
export type ResourceWallet = Record<ResourceId, number>;

export function emptyWallet(): ResourceWallet {
  return { "mana-crystal": 0, ore: 0, "special-crystal": 0 };
}

/** 用部分字段构造完整钱包（缺省补 0），便于数据配置里少写一堆 0 */
export function walletOf(partial: Partial<ResourceWallet> = {}): ResourceWallet {
  return {
    "mana-crystal": Math.max(0, Math.floor(partial["mana-crystal"] ?? 0)),
    ore: Math.max(0, Math.floor(partial.ore ?? 0)),
    "special-crystal": Math.max(0, Math.floor(partial["special-crystal"] ?? 0)),
  };
}

/** 钱包相加，返回新钱包（不改入参，方便往存档快照里塞） */
export function addWallet(a: ResourceWallet, b: Partial<ResourceWallet>): ResourceWallet {
  return {
    "mana-crystal": a["mana-crystal"] + Math.max(0, Math.floor(b["mana-crystal"] ?? 0)),
    ore: a.ore + Math.max(0, Math.floor(b.ore ?? 0)),
    "special-crystal": a["special-crystal"] + Math.max(0, Math.floor(b["special-crystal"] ?? 0)),
  };
}

/** 钱包是否全为 0 */
export function isEmptyWallet(wallet: ResourceWallet): boolean {
  return wallet["mana-crystal"] === 0 && wallet.ore === 0 && wallet["special-crystal"] === 0;
}

/** 钱包总量（跨资源求和，只用于展示与测试断言） */
export function walletTotal(wallet: ResourceWallet): number {
  return wallet["mana-crystal"] + wallet.ore + wallet["special-crystal"];
}

/**
 * 按比例保留资源：向下取整，差额计入 lost。
 * 死亡结算的「部分保留」就是靠它实现的——取整方向选向下，
 * 保证玩家不会因为浮点抖动拿到比规则更多的资源。
 */
export function scaleWallet(wallet: ResourceWallet, factor: number): { kept: ResourceWallet; lost: ResourceWallet } {
  const safeFactor = Number.isFinite(factor) ? Math.min(1, Math.max(0, factor)) : 0;
  const kept = emptyWallet();
  const lost = emptyWallet();
  for (const id of RESOURCE_IDS) {
    const amount = Math.max(0, Math.floor(wallet[id]));
    const keep = Math.floor(amount * safeFactor);
    kept[id] = keep;
    lost[id] = amount - keep;
  }
  return { kept, lost };
}
