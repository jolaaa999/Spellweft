import { captureRelic, restoreRelic, type RelicSave } from "../../relics";
import { validRelic } from "../../relics/catalog";
import { captureLedger, startLedger, type LedgerSnapshot } from "../../records/ledger";
import { savedRests, type WandRest } from "../../draft/resonance/beat";
import { captureExpedition, restoreExpedition, type Expedition } from "../../expedition/progress";
import { captureGifts, restoreAdventure, type ClockEntry } from "../../draft/adventure";
import { validNotes } from "../../encounterNotes.ts";
import { validCharacterSnapshot } from "../../characterSnapshot.ts";
import { SPELLS } from "@spellweft/game-data";
import type { ControlMode, RunPhase, RunStats, UpgradeDefinition } from "@spellweft/combat-core";
import type { ComponentSnapshot, RestoreContext, SnapshotContext, SnapshotProvider } from "@spellweft/save-core";
import { FAMILIAR_IDS } from "../../../hub/data/familiars.ts";
import { COMPONENT, type AdventureKit, type SaveTarget } from "../types.ts";

/**
 * 冒险元数据快照（RunState + 局外视角的控制状态）。
 *
 * 为什么和 combat.entities 分开：RunState 是「这一局是什么、打到哪、拿了什么」，
 * 战斗实体是「这一步世界长什么样」。前者的生命周期是整局，后者每帧都在变；
 * 分开之后任何一边的结构调整都不会牵动另一边的版本号。
 */
export interface RunStateSnapshot {
  ledger?: LedgerSnapshot;
  relic?: RelicSave;
  kit?: AdventureKit;
  runId: string;
  phase: RunPhase;
  /** 采集时真实所在阶段（用于诊断「从暂停菜单保存」这类情况） */
  savedPhase: RunPhase;
  durationSeconds: number;
  seed: number;
  progressionEnabled: boolean;
  elapsed: number;
  kills: number;
  level: number;
  xp: number;
  xpToNext: number;
  pendingLevelUps: number;
  offer: UpgradeDefinition[] | null;
  inventory: string[];
  takenUpgrades: string[];
  expedition?: Expedition;
  gifts?: ClockEntry[];
  wandRests?: WandRest[];
  stats: RunStats | null;
  controlMode: ControlMode;
  wandVariantIndex: number;
  presetIndex: number | null;
}

function matchesRelic(kit: AdventureKit | undefined, data: RelicSave | undefined): boolean {
  const expected = kit?.relic;
  if (data === undefined) return expected === undefined;
  return validRelic(data) && validRelic(expected) && data.id === expected.id && data.rank === expected.rank;
}

function validKit(kit: AdventureKit, kills: number): boolean {
  if (!kit || !Number.isSafeInteger(kit.potions) || kit.potions < 0 || kit.potions > 5) return false;
  if (kit.sightings !== undefined && !validNotes(kit.sightings, kills)) return false;
  if (kit.character !== undefined && !validCharacterSnapshot(kit.character)) return false;
  const { familiar, mods } = kit;
  if (familiar !== undefined && (!familiar || !FAMILIAR_IDS.includes(familiar.id) ||
      !Number.isInteger(familiar.level) || familiar.level < 1 || familiar.level > 3)) return false;
  return !!mods && typeof mods === "object" && !Array.isArray(mods) &&
    Object.entries(mods).every(([key, value]) =>
      ["damageMultiplier", "damageTakenMultiplier", "moveSpeedMultiplier", "pickupRadiusBonus"].includes(key) &&
      Number.isFinite(value) && value >= 0 && value <= 10);
}

export const runStateProviderVersion = 1;

export function createRunStateProvider(target: SaveTarget): SnapshotProvider<RunStateSnapshot> {
  return {
    id: COMPONENT.run,
    version: runStateProviderVersion,
    required: true,
    requires: [COMPONENT.combat],
    capture(context: SnapshotContext): RunStateSnapshot {
      const run = target.combat.run;
      const ledger = captureLedger(target.combat);
      const relic = captureRelic(target.combat);
      const kit = target.readKit && structuredClone(target.readKit());
      if (!matchesRelic(kit, relic)) throw Error("遗物与出发装配不符");
      const journey = captureExpedition(target.combat);
      const gifts = captureGifts(target.combat);
      const wandRests=savedRests(target.combat);
      return {
        runId: context.runId,
        ...(kit && { kit }),
        // 暂停界面里保存是常态：恢复时不该把玩家按在暂停菜单里，所以存的是「继续游玩」的语义
        phase: run.phase === "paused" ? "playing" : run.phase,
        savedPhase: run.phase,
        durationSeconds: run.durationSeconds,
        seed: run.seed,
        progressionEnabled: run.progressionEnabled,
        elapsed: run.elapsed,
        kills: run.kills,
        level: run.level,
        xp: run.xp,
        xpToNext: run.xpToNext,
        pendingLevelUps: run.pendingLevelUps,
        offer: run.offer ? run.offer.map((upgrade) => structuredClone(upgrade)) : null,
        inventory: [...run.inventory],
        takenUpgrades: [...run.takenUpgrades],
        ...(journey && { expedition:journey }),
        ...(ledger && { ledger }),
        ...(relic && { relic }),
        ...(gifts && { gifts }),
        ...(wandRests && { wandRests }),
        stats: run.stats ? { ...run.stats, finalWand: [...run.stats.finalWand] } : null,
        controlMode: target.controlMode,
        wandVariantIndex: target.wandVariantIndex,
        presetIndex: target.presetIndex,
      };
    },

    restore(snapshot: ComponentSnapshot<RunStateSnapshot>, context: RestoreContext): void {
      const data = snapshot.data;
      const combat = target.scratch.combat;
      if (!combat) throw new Error("恢复顺序错误：冒险元数据必须在 combat.entities 之后恢复");
      if (data.runId !== context.runId) {
        throw new Error("存档里记录的 runId " + data.runId + " 与请求的 " + context.runId + " 不一致");
      }
      // 内容表里没有的法术 = 坏档：宁可拒绝恢复，也不能把背包静默清空
      for (const spellId of data.inventory) {
        if (!SPELLS[spellId]) throw new Error("存档背包里的法术 " + spellId + " 在当前内容表里不存在");
      }
      if (!matchesRelic(data.kit, data.relic)) throw Error("遗物与出发装配不符");
      if (data.kit !== undefined) {
        if (!validKit(data.kit, data.kills)) throw new Error("冒险补给记录无效");
        target.scratch.kit = structuredClone(data.kit);
        combat.playerMods = { ...data.kit.mods };
      }
      const run = combat.run;
      run.phase = data.phase;
      run.durationSeconds = data.durationSeconds;
      run.seed = data.seed;
      run.progressionEnabled = data.progressionEnabled;
      run.elapsed = data.elapsed;
      run.kills = data.kills;
      run.level = data.level;
      run.xp = data.xp;
      run.xpToNext = data.xpToNext;
      run.pendingLevelUps = data.pendingLevelUps;
      run.offer = data.offer ? data.offer.map((upgrade) => structuredClone(upgrade)) : null;
      run.inventory = [...data.inventory];
      run.takenUpgrades = [...data.takenUpgrades];
      restoreAdventure(combat, data.gifts, data.kit?.character?.characterId, data.wandRests);
      restoreExpedition(combat,data.expedition,target.scratch.world,data.kit?.sightings);
      if (data.relic !== undefined && (!data.expedition?.ascent || !data.ledger)) {
        throw Error("遗物缺少冒险履历");
      }
      restoreRelic(combat, data.relic);
      if (data.ledger !== undefined) {
        if (!target.scratch.wandRun || !combat.run.progressionEnabled) throw Error("本局战绩缺少冒险来源");
        startLedger(combat, target.scratch.wandRun, data.ledger);
      }
      run.stats = data.stats ? { ...data.stats, finalWand: [...data.stats.finalWand] } : null;
      target.controlMode = data.controlMode;
      target.wandVariantIndex = data.wandVariantIndex;
      target.presetIndex = data.presetIndex;
      context.warnings.push(
        "冒险元数据已恢复：第 " + String(data.level) + " 级，击杀 " + String(data.kills) +
          "，阶段 " + data.phase,
      );
    },

    validate(raw: unknown): { ok: true } | { ok: false; message: string } {
      const data = raw as RunStateSnapshot;
      if (!data || typeof data.runId !== "string") return { ok: false, message: "runId 缺失" };
      if (!matchesRelic(data.kit, data.relic)) return { ok: false, message: "遗物与出发装配不符" };
      if (data.kit !== undefined && !validKit(data.kit, data.kills)) return { ok: false, message: "冒险补给记录无效" };
      if (!Number.isInteger(data.level) || data.level < 1) return { ok: false, message: "等级非法" };
      if (!Number.isFinite(data.elapsed) || data.elapsed < 0) return { ok: false, message: "局内时长非法" };
      if (!Array.isArray(data.inventory) || !Array.isArray(data.takenUpgrades)) {
        return { ok: false, message: "背包或已选升级缺失" };
      }
      return { ok: true };
    },
  };
}
