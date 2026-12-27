import type { CombatEvent, CombatState, Vec3 } from "@spellweft/combat-core";
import { activate, releasePending } from "./effects";
import { carriers, goals, remaining, type Carrier } from "./state";
export {
  attachRelic, captureRelic, clearRelicScene, readRelic, restoreRelic, type RelicSave, type RelicStatus,
} from "./state";
export type { EquippedRelic, RelicInfo, RelicKey, RelicRank } from "./catalog";

/** 区分实际抽牌出弹与角色技能的 cast。爆炸、法术场与穿刺产生的额外命中不算新一拍。 */
function contact(c: Carrier, e: CombatEvent, skill: boolean): Vec3 | undefined {
  switch (c.id) {
    case "forest": return e.type === "player-dash" ? e.position : undefined;
    case "mine":
      return e.type === "projectile-hit" && e.critical && e.damage > 0 &&
        e.source === "direct" && typeof e.spellId === "string" && !e.spellId.startsWith("relic.") ? e.targetPosition ?? e.position : undefined;
    case "fungal": return e.type === "xp-picked" && e.amount > 0 && Number.isFinite(e.amount) ? e.position : undefined;
    case "ice": return skill && e.type === "cast" && !e.drawnSlots ? e.position : undefined;
    case "ruins": return !skill && e.type === "cast" && e.projectileCount > 0 && e.drawnSlots?.length
      ? e.position : undefined;
    case "abyss": return e.type === "enemy-died" || e.type === "element-reaction" ? e.position : undefined;
  }
}

function reactions(s: CombatState, start: number, skill: boolean) {
  const c = carriers.get(s);
  if (!c || !s.player.alive || !s.run.progressionEnabled || s.run.bossDefeated ||
      !Number.isSafeInteger(start) || start < 0 || start > s.events.length) return;
  const end = s.events.length;
  if (s.run.phase !== "playing") {
    // 拾取第六颗晶体可能恰好升级。只有从真实战斗步进入选牌时才消费这一段。
    if (s.run.phase !== "levelup" || skill) return;
    let interrupted = false;
    for (let i = start; i < end; i++) if (s.events[i].type === "level-up") { interrupted = true; break; }
    if (!interrupted) return;
  }
  if (!skill) releasePending(s, c);
  const goal = goals[c.id];
  for (let i = start; i < end; i++) {
    const event = s.events[i];
    const point = contact(c, event, skill);
    if (!point || c.seen.has(event)) continue;
    c.seen.add(event);
    // 冷却期间可以预蓄到最后一格。解锁时仍需玩家的新动作，不会补发积压的弹幕。
    if (goal && event.type !== "element-reaction" && c.pips < goal - 1) {
      c.pips++;
      continue;
    }
    if (remaining(c, s.time) || c.pending || !activate(s, c, point)) continue;
    c.count++;
    c.last = s.time;
    c.pips = 0;
  }
}

export function afterRelicStep(s: CombatState, fromEvent: number): void {
  reactions(s, fromEvent, false);
}

/** 在成功施法的当下接收事件。失败的技能不进此入口，重复投递同一个事件也不能再激活。 */
export function afterRelicSkill(s: CombatState, slot: "E" | "Q", fromEvent: number): void {
  if (slot === "E" || slot === "Q") reactions(s, fromEvent, true);
}
