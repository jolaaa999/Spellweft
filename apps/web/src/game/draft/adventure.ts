import {
  canOffer, registerUpgradePolicy, stepCombat, tryCastCharacterSkill,
  type CombatState, type InputCommand, type SkillCastSpec, type Vec3,
} from "@spellweft/combat-core";
import type { HudRunTrait } from "../../ui/hud";
import { afterSkill, afterStep, counterHit, type Clocks, type GiftClock } from "./effects";
import { gifts, REWARD_BY_ID } from "./gifts";
import { bindCriticalGifts, criticalAftermath } from "./criticalGifts";
import { wardTier } from "../expedition/wards/director";
import { enduranceDescription, killInterval } from "../expedition/endurance";
import { recordBeat, type WandRest } from "./resonance/beat";
import { bindResonance, currentScore, durations } from "./resonance/score";
import { evolutionBlock, policy, restoreCatalog, wandBlock } from "./policy";

/** 以原 takenUpgrades 为权威。快照只附带本局计数和剩余时间所需的时刻。 */
export interface ClockEntry extends GiftClock { id: string }
const clocks = new WeakMap<CombatState, Clocks>();

export function captureGifts(s: CombatState): ClockEntry[] | undefined {
  const active = clocks.get(s);
  if (!active?.size) return undefined;
  return Array.from(active, ([id, clock]) => ({ id, ...clock }));
}

function restoreClocks(s: CombatState, saved: ClockEntry[]) {
  const expected = s.run.takenUpgrades.filter(id => id.startsWith("gift."));
  if (!Array.isArray(saved) || saved.length !== expected.length) throw new Error("局内特性记录缺失");
  const active: Clocks = new Map();
  const counts = new Map<string, number>();
  for (let i = 0; i < saved.length; i++) {
    const x = saved[i];
    if (!x || x.id !== expected[i] || active.has(x.id) || !gifts.has(x.id)
      || !Number.isFinite(x.acquired) || x.acquired < 0 || x.acquired > s.time
      || !Number.isFinite(x.ready) || x.ready < x.acquired || x.ready > s.time + 3.01
      || !Number.isSafeInteger(x.count) || x.count < 0 || x.count > s.run.kills + s.run.tick + 2
      || (x.id === "gift.hero.dash" && x.count > 2) ||
      (x.id==="gift.skill.sigil" && (x.count>1 || x.ready>s.time+2.501)) ||
      (x.id==="gift.hero.focus" && x.ready>s.time+1.401) ||
      (x.id==="gift.wand.gilt" && x.ready>s.time+.501)) throw new Error("局内特性计时或计数非法");
    const evo = gifts.get(x.id)?.evolution;
    if (evo) {
      const n = (counts.get(evo.spellId) ?? 0) + 1;
      if (n > 2) throw new Error("法术进化次数越界");
      counts.set(evo.spellId, n);
    }
    active.set(x.id, { acquired: x.acquired, ready: x.ready, count: x.count });
  }
  return active;
}

export function attachAdventure(s: CombatState, saved: ClockEntry[] = [], caster?: string, rests?: WandRest[]) {
  const { run } = s;
  const active = restoreClocks(s, saved);
  const ids = new Set(s.upgradePool.map(u => u.id));
  const seen = new Set<string>();
  for (const id of run.takenUpgrades) {
    const reward = REWARD_BY_ID.get(id);
    if (!reward || !ids.has(id) || (seen.has(id) && !reward.repeatable) ||
        (!s.critical && gifts.get(id)?.requiresCritical)) throw new Error("局内已选奖励无效");
    seen.add(id);
  }
  restoreCatalog(s);
  clocks.set(s, active);
  bindCriticalGifts(s,active);
  bindResonance(s, active, caster, undefined, rests);
  registerUpgradePolicy(s, policy(active,s));
  if (!Number.isSafeInteger(run.pendingLevelUps) || run.pendingLevelUps < 0 ||
      run.pendingLevelUps >= run.level) throw new Error("局内待选次数无效");
  if (run.phase !== "levelup") {
    if (run.offer !== null || ((run.phase === "playing" || run.phase === "paused") && run.pendingLevelUps)) {
      throw new Error("当前阶段不应出现待选奖励");
    }
    return;
  }
  if (!run.pendingLevelUps || !Array.isArray(run.offer) || run.offer.length < 1 || run.offer.length > 3) {
    throw new Error("存档中的待选奖励数量无效");
  }
  seen.clear();
  run.offer = Array.from(run.offer, item => {
    const known = REWARD_BY_ID.get(item?.id);
    if (!known || !ids.has(item.id) || seen.has(item.id) || !canOffer(s, known)) {
      throw new Error("存档中的待选奖励无效");
    }
    seen.add(item.id);
    return known; // 不重新抽选或消耗 rng，也不执行快照内的效果参数
  });
}

/** 向后兼容未启用特性的普通战斗和旧冒险。 */
export function restoreAdventure(s: CombatState, entries?: ClockEntry[], caster?: string, rests?: WandRest[]) {
  if (s.upgradePool?.some(u => u.effect.kind === "run-trait")) {
    attachAdventure(s, entries, caster, rests);
  } else if (rests!==undefined || entries?.length || s.run.takenUpgrades.some(id => id.startsWith("gift."))
    || s.run.offer?.some(u => u.id?.startsWith("gift.") || u.effect.kind === "run-trait")) {
    throw new Error("当前冒险的奖励池未启用局内特性");
  }
}

/** 机关先命中再给经验时可能直接进入选牌。只纳入这次受击，不额外跑战斗、药剂或连锁时钟。 */
export function onRewardInterruption(s: CombatState, start: number) {
  const active = clocks.get(s);
  if (s.run.phase !== "levelup" || !active?.has("gift.hero.counter")) return;
  for (let i = start; i < s.events.length; i++) {
    if (s.events[i].type !== "player-hit") continue;
    counterHit(s, active, currentScore(s));
    return;
  }
}

/** 同一步已发生的地貌和机关命中也应触发反击。此前帧的事件仍由调用方负责排除。 */
export function stepAdventure(
  s: CombatState, command: InputCommand, dt: number,
  active = clocks.get(s), start = s.events.length,
) {
  const next = s.nextProjectileId;
  const tick = s.run.tick;
  // 本步用掉最后一次的法术仍享有这一发的联动。药效按本步将抵达的模拟时刻判定。
  const score = active?.size && s.run.phase==="playing" ? currentScore(s,s.time+dt) : undefined;
  const previous=s.weapon.state.castCount;
  stepCombat(s, command, dt);
  if (s.run.tick===tick) return;
  recordBeat(s,start,previous);
  if (active?.size) {
    afterStep(s,active,start,next,score);
    criticalAftermath(s,active,start,score);
  }
}

export function castAdventureSkill(s: CombatState, spec: SkillCastSpec, aim: { direction?: Vec3; point?: Vec3 }, active = clocks.get(s)) {
  const start = s.events.length;
  const result = tryCastCharacterSkill(s, spec, aim);
  if (result.ok && active?.size) {
    const score=currentScore(s);
    afterSkill(s,active,start,spec,aim.point,score);
    criticalAftermath(s,active,start,score,true);
  }
  return result;
}

const milestones: Record<string, number> = {
  "gift.hero.ward": 8, "gift.talent.bloom": 3, "gift.talent.arc": 2, "gift.talent.harvest": 6,
  "gift.wand.echo": 3,
};

export function traitsFor(s: CombatState): HudRunTrait[] {
  const list: HudRunTrait[] = [];
  const tier = wardTier(s) ?? 0;
  clocks.get(s)?.forEach((clock, id) => {
    const gift = gifts.get(id)!;
    const { name } = gift.definition;
    const description = enduranceDescription(tier, id, gift.definition.description);
    const interval = milestones[id];
    const duration = durations[id];
    let status = "本局";
    let active = true;
    const blocked = gift.evolution ? evolutionBlock(s, gift.evolution)
      : gift.face.family === "wand" ? wandBlock(s, id) : undefined;
    if (blocked) {
      status = blocked;
      active = false;
    } else if (interval) {
      status = (clock.count % interval) + " / " + interval;
      if (clock.ready > s.time && killInterval(tier, id)) {
        const kind = id === "gift.hero.ward" ? "护体" : "回血";
        status = kind + " " + (Math.ceil((clock.ready - s.time) * 10) / 10).toFixed(1) + " 秒";
      }
    } else if (duration) {
      const left = Math.ceil(clock.acquired + duration - s.time);
      active = left > 0;
      status = active ? "剩余 " + left + " 秒" : "已饮用";
    } else if (id==="gift.hero.focus") {
      status=clock.ready>s.time ? "蓄势 "+(clock.ready-s.time).toFixed(1)+" 秒" : "冲刺触发";
    } else if (id==="gift.skill.sigil") {
      status=clock.count && clock.ready>s.time ? "待暴击 "+(clock.ready-s.time).toFixed(1)+" 秒" : "技能触发";
    } else if ((id === "gift.hero.counter" || id==="gift.wand.gilt") && clock.ready > s.time) {
      status = "冷却 " + (clock.ready - s.time).toFixed(1) + " 秒";
    }
    list.push({ id, name, description, trait: gift.face, forecast: gift.forecast, status, active });
  });
  return list;
}
