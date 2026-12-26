import type { CombatState, EnemyState } from "@spellweft/combat-core";
import { eliteTell, isExpeditionElite } from "./expedition/elites";

export function isKeeper(id: string): boolean {
  return id === "enemy.crystal_brute" || id === "enemy.fungal_queen" || isExpeditionElite(id);
}

const tells: Record<string, string> = {
  "brute.hammer": "重锤 · 离开圆环",
  "brute.rush": "冲撞 · 横向闪避",
  "queen.petals": "散射 · 穿过弹隙",
  "queen.spore": "孢爆 · 离开圆环",
};

export interface KeeperStatus {
  id: number;
  name: string;
  hp: number;
  maxHp: number;
  signal: string;
  charge: number;
  tint: string;
}

/** 首领优先。只有靠近精英时才展示其状态，不给屏外生成点做透视。 */
export function keeperStatus(state: CombatState): KeeperStatus | null {
  let selected: EnemyState | undefined;
  const player = state.player.position;
  let nearest = 14;
  for (const enemy of state.enemies) {
    if (!enemy.alive || !isKeeper(enemy.definitionId)) continue;
    const dist = Math.hypot(enemy.position.x - player.x, enemy.position.z - player.z);
    if (dist <= nearest) { selected = enemy; nearest = dist; }
  }
  if (!selected) return null;
  const winding = selected.windupTimer > 0 && selected.windupDuration > 0;
  const hunting = isExpeditionElite(selected.definitionId);
  const lunge = hunting && selected.ai.lungeLeft > 0;
  const attack = selected.ai.attackSpecId ?? "";
  const tell = eliteTell(attack) ?? tells[attack] ?? "蓄力";
  const warning = hunting && selected.critical ? "暴击·" + tell : tell;
  const ready = hunting ? selected.ai.phase >= 2 ? "二阶段" : "狩猎精英" : "精英";
  return {
    id: selected.id,
    name: selected.name,
    hp: Math.max(1, Math.ceil(selected.hp)),
    maxHp: selected.maxHp,
    signal: winding || lunge ? warning : selected.ai.recoveryLeft > .12 ? "破绽" : ready,
    charge: winding ? Math.max(0, 1 - selected.windupTimer / selected.windupDuration) : lunge ? 1 : 0,
    tint: hunting ? selected.color : selected.definitionId === "enemy.crystal_brute" ? "#a9cbff" : "#faa3e1",
  };
}
