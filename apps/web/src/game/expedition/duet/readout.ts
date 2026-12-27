import type { CombatState, EnemyState } from "@spellweft/combat-core";
import { eliteName, eliteTell } from "../elites";
import type { Expedition } from "../progress";
import { guardReadout } from "../wards/director";
import type { GuardReadout } from "../wards/types";
import { activePair } from "./bond";

export interface DuelMember {
  role: "primary" | "echo";
  id: number;
  name: string;
  focus: boolean;
  beaten: boolean;
  hp: number;
  maxHp: number;
  distance: number;
  signal: string;
  preparing: boolean;
  charge: number;
  guard?: GuardReadout;
}
export type DuelPair = readonly [DuelMember, DuelMember];

function member(s: CombatState, id: number, role: DuelMember["role"], name: string, target?: EnemyState): DuelMember {
  const e = s.enemies.find(actor => actor.id === id && actor.alive);
  if (!e) return {
    id, role, name, beaten: true, focus: false, hp: 0, maxHp: 0, distance: 0,
    signal: "已击破", preparing: false, charge: 0,
  };
  const player = s.player.position;
  const lunge = e.ai.lungeLeft > 0;
  const preparing = lunge || e.windupTimer > 0;
  const charge = lunge ? 1 : preparing ? 1 - e.windupTimer / Math.max(e.windupDuration, .001) : 0;
  const signal = preparing ? (e.critical ? "暴击·" : "") + (eliteTell(e.ai.attackSpecId ?? "") ?? "蓄力") :
    e.ai.recoveryLeft > .12 ? "破绽" : e.ai.phase >= 2 ? "二阶段" :
    Math.hypot(e.velocity.x, e.velocity.z) > .3 ? "移动中" : "伺机";
  return {
    id, role, name, focus: target?.id === id, beaten: false, hp: Math.ceil(e.hp), maxHp: e.maxHp,
    distance: Math.round(Math.hypot(e.position.x - player.x, e.position.z - player.z)),
    signal, preparing, charge: Math.max(0, Math.min(1, charge)), guard: guardReadout(s, id),
  };
}

export function pairReadout(s: CombatState, j: Expedition, target?: EnemyState): DuelPair | undefined {
  const pair = activePair(j);
  if (!pair) return;
  return [
    member(s, pair.primary, "primary", eliteName(j.camp.biome), target),
    member(s, pair.echo, "echo", "残影·" + eliteName(j.route.at(-2)!), target),
  ];
}
