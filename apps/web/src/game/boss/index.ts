import {
  createBossEncounter,
  GUARDIAN_BOSS_PLAN,
  type BossEncounter,
  type BossEncounterCheckpoint,
  type BossEncounterSnapshot,
  type CombatState,
} from "@spellweft/combat-core";
import { bindFinalAct } from "../expedition/wards/crown";
import { guardianKit } from "../expedition/wards/guardian";
import type { SpawnHook, SpawnHookContext } from "../r43Hooks";

/**
 * Boss 刷怪钩子（第 43 轮 · 第二阶段集成版）。
 *
 * 职责边界（单一生成者原则）：
 * - **不生成 Boss**。新局的终战祭坛与旧局的定时配置都由 combat-core 刷怪器 + `spawn.boss` 独占，
 *   本钩子只接管「已经出现的 Boss」：注入权威招式表、推进阶段、震地/换阶段破坏地形。
 *   若这里也生成，就会变成两条 spawn 路径，即使都幂等，语义也含糊、`boss-spawned` 事件归属不清。
 * - 不在模块顶层做任何副作用注册；由 GameApp 显式 `registerSpawnHook(bossSpawnHook)` 一次。
 * - 每帧都会被调用，内部按 20Hz 节流；注入靠 `injected` 标记、阶段靠 `ai.phase` 单调推进，幂等。
 */

interface EncounterSlot {
  encounter: BossEncounter;
  lastElapsed: number;
}

/** 每局一个 encounter：换局 = 换 CombatState，WeakMap 自动回收，不需要手动清理 */
const encounters = new WeakMap<CombatState, EncounterSlot>();

/** 20Hz 足够表达阶段推进与震地落点（落点自身按 state.time 精确调度） */
const MIN_UPDATE_INTERVAL = 1 / 20;

function slotOf(state: CombatState): EncounterSlot {
  const existing = encounters.get(state);
  const plan=guardianKit(state);
  if (existing?.encounter.plan===plan) return existing;
  const created: EncounterSlot = {
    encounter: createBossEncounter({ plan }),
    lastElapsed: Number.NEGATIVE_INFINITY,
  };
  encounters.set(state, created);
  return created;
}

export interface GuardianSave extends BossEncounterCheckpoint {
  lastElapsed: number;
}

export function captureGuardian(state: CombatState): GuardianSave | undefined {
  const slot = encounters.get(state);
  if (!state.boss.spawned || !slot || !Number.isFinite(slot.lastElapsed)) return;
  return { ...slot.encounter.checkpoint(), lastElapsed: slot.lastElapsed };
}

/** 挂接读档后的新状态。旧档以当前招式 ID 识别已注入的守卫，避免重复清冷却、塌方。 */
export function restoreGuardian(state: CombatState, checkpoint?: GuardianSave): void {
  const boss = state.enemies.find(e => e.alive && e.isBoss && e.id === state.boss.enemyId);
  if (!boss || boss.definitionId !== GUARDIAN_BOSS_PLAN.definitionId) {
    // 结算通常不会自动保存。工具或恢复流程若读取正式终态，保留阶段凭据供再次保存，
    // 不生成已死亡的实体，不重新触发地形塌陷或奖励。
    if (!boss && state.boss.defeated && checkpoint) {
      encounters.set(state, {
        encounter: createBossEncounter({ plan: guardianKit(state), checkpoint }),
        lastElapsed: checkpoint.lastElapsed,
      });
    }
    return;
  }
  const plan = guardianKit(state);
  const installed = plan.attacks.length === boss.attacks.length &&
    plan.attacks.every((attack, i) => attack.id === boss.attacks[i]?.id);
  if (checkpoint?.injected && !installed) throw Error("守卫招式与当前计划不匹配");
  if (!checkpoint && !installed) return;
  const saved = checkpoint ?? {
    phase: boss.ai.phase, injected: true, pendingSlam: null, carves: 0, cellsRemoved: 0,
  };
  encounters.set(state, {
    encounter: createBossEncounter({ plan, checkpoint: saved }),
    lastElapsed: checkpoint?.lastElapsed ?? Number.NEGATIVE_INFINITY,
  });
}

export const bossSpawnHook: SpawnHook = {
  id: "r43.boss.guardian",
  update(context: SpawnHookContext): void {
    if(!context.state.boss.spawned)return;
    const slot = slotOf(context.state);
    if (context.elapsed - slot.lastElapsed < MIN_UPDATE_INTERVAL) return;
    slot.lastElapsed = context.elapsed;
    slot.encounter.update(context.state);
    if (slot.encounter.plan.phases.length > 2) bindFinalAct(context.state, slot.encounter.checkpoint().phase);
  },
};

/** 给 HUD/调试用的只读快照（阶段、HP 比例、注入前后的招式表、破坏计数） */
export function bossEncounterSnapshot(state: CombatState): BossEncounterSnapshot {
  return slotOf(state).encounter.snapshot(state);
}
