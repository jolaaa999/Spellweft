import type { HubProfile } from "../data/content";
import { campaignOf } from "../growth/campaign";
import { TIERS } from "../../game/expedition/ascent";
import {
  RELICS, isRelicKey, relicById, validRelic,
  type EquippedRelic, type RelicInfo, type RelicKey, type RelicRank,
} from "../../game/relics/catalog";

export interface RelicUse extends EquippedRelic { count: number }
interface RelicCounts { played: number; triggers: number }
export interface RelicCollection {
  usage?: Partial<Record<RelicKey, RelicCounts>>;
  version: 1;
  ranks: Partial<Record<RelicKey, RelicRank>>;
  active?: RelicKey;
}

interface Price {
  rank: RelicRank;
  kills: number;
  tier: number;
  mana: number;
  shard: number;
}
const costs: readonly Price[] = [
  { rank: 1, kills: 1, tier: 0, mana: 9, shard: 1 },
  { rank: 2, kills: 4, tier: 1, mana: 18, shard: 3 },
  { rank: 3, kills: 9, tier: 3, mana: 32, shard: 6 },
];

export interface RelicCard extends RelicInfo {
  played?: number;
  triggers?: number;
  rank: RelicRank | 0;
  worn: boolean;
  kills: number;
  goal?: Price;
  ready: boolean;
  missing: string[];
}

function count(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

/** 图鉴只提供击杀证明。不能通过看图鉴、切换试法庭或重复读取达成目标。 */
function killsFor(profile: HubProfile, id: RelicKey) {
  const item = profile.bestiary?.["enemy.elite_" + id];
  return count(item?.journeys) ? Math.min(count(item?.kills), count(profile.stats.totalKills)) : 0;
}

/** 已铸造的物品只从档案读取，不按旧余额、首胜或击杀数自动发放。 */
export function ownedRelics(profile: HubProfile): RelicCollection {
  const saved = profile.relics;
  const result: RelicCollection = { version: 1, ranks: {} };
  if (!saved || saved.version !== 1 || !saved.ranks || typeof saved.ranks !== "object") return result;
  const highest = campaignOf(profile).highest;
  for (const { id } of RELICS) {
    const rank = saved.ranks[id];
    if (rank !== 1 && rank !== 2 && rank !== 3) continue;
    const cost = costs[rank - 1];
    if (highest < cost.tier || killsFor(profile, id) < cost.kills) continue;
    result.ranks[id] = rank;
    const usage = saved.usage?.[id];
    if (usage && count(usage.played)) {
      result.usage ??= {};
      result.usage[id] = { played: count(usage.played), triggers: count(usage.triggers) };
    }
  }
  if (isRelicKey(saved.active) && result.ranks[saved.active]) result.active = saved.active;
  return result;
}

export function activeRelic(profile: HubProfile): EquippedRelic | undefined {
  const { ranks, active } = ownedRelics(profile);
  if (active && ranks[active]) return { id: active, rank: ranks[active] };
}

export function canRestoreRelic(profile: HubProfile, item: unknown): item is EquippedRelic {
  return validRelic(item) && (ownedRelics(profile).ranks[item.id] ?? 0) >= item.rank;
}

export function relicShelf(profile: HubProfile): RelicCard[] {
  const { ranks, active, usage } = ownedRelics(profile);
  const { highest } = campaignOf(profile);
  const wallet = profile.meta.resources.wallet;
  const mana = count(wallet["mana-crystal"]);
  const shard = count(wallet["special-crystal"]);
  return RELICS.map(info => {
    const id = info.id, rank = ranks[id] ?? 0;
    const kills = killsFor(profile, id);
    const goal = costs[rank];
    const missing: string[] = [];
    if (goal) {
      if (kills < goal.kills) missing.push("还需击败" + info.guardian + " " + (goal.kills - kills) + " 次");
      if (highest < goal.tier) missing.push("通关" + TIERS[goal.tier].name);
      if (mana < goal.mana) missing.push("还差 " + (goal.mana - mana) + " 魔晶");
      if (shard < goal.shard) missing.push("还差 " + (goal.shard - shard) + " 特殊结晶");
    }
    return { ...info, rank, worn: active === id, kills, goal: goal && { ...goal },
      played: usage?.[id]?.played ?? 0, triggers: usage?.[id]?.triggers ?? 0,
      ready: !!goal && missing.length === 0, missing };
  });
}

type Change = { ok: true; profile: HubProfile; message: string } | { ok: false; message: string };

/** 按目标阶位防重。UI 不传费用，消费与阶位只在同一份候选快照中出现。 */
export function forgeRelic(profile: HubProfile, id: RelicKey, rank: RelicRank): Change {
  const choice = relicShelf(profile).find(card => card.id === id);
  if (!choice?.goal || choice.goal.rank !== rank) return { ok: false, message: "遗物阶位已变化，请重新选择" };
  if (!choice.ready) return { ok: false, message: choice.missing.join(" · ") };
  const relics = ownedRelics(profile);
  relics.ranks[id] = rank;
  const resources = profile.meta.resources;
  const wallet = { ...resources.wallet };
  wallet["mana-crystal"] -= choice.goal.mana;
  wallet["special-crystal"] -= choice.goal.shard;
  return {
    ok: true, profile: { ...profile, relics, meta: { ...profile.meta, resources: { ...resources, wallet } } },
    message: rank === 1 ? "已铸成「" + choice.name + "」，佩戴后下局生效"
      : choice.name + "升至 " + rank + " 阶" + (choice.worn ? "，下局生效" : ""),
  };
}

/** 在同一收据的首记分支累计，不用结算页或 HUD 的渲染次数推测。 */
export function registerRelicRun(profile: HubProfile, use: RelicUse, elapsed: number): RelicCollection {
  if (!canRestoreRelic(profile, use) || !Number.isSafeInteger(use.count) || use.count < 0 ||
      !Number.isFinite(elapsed) || elapsed < 0 ||
      use.count > Math.floor((elapsed + .001) / relicById(use.id).rhythm) + 1) {
    throw Error("本局遗物记录不符");
  }
  const book = ownedRelics(profile);
  const usage = book.usage ??= {};
  const entry = usage[use.id] ??= { played: 0, triggers: 0 };
  entry.played++;
  entry.triggers += use.count;
  return book;
}

export function changeRelic(profile: HubProfile, id: RelicKey | null): Change {
  const relics = ownedRelics(profile);
  if (id !== null && (!isRelicKey(id) || !relics.ranks[id])) return { ok:false, message:"请先铸造这件遗物" };
  if (id === null) delete relics.active;
  else relics.active = id;
  return { ok: true, profile: { ...profile, relics },
    message: id ? "下次冒险将佩戴「" + relicById(id).name + "」" : "下次冒险不携带遗物" };
}
