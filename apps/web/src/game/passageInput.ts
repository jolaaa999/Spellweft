import { PLAYER_DEFAULTS, terrainFootprint, type CombatState, type InputCommand } from "@spellweft/combat-core";

// 一格过道只比脚底直径宽 0.04。给键盘约两步的对准余量，仍由核心逐步判碰撞。
const MAX_NUDGE = 0.2;

/** 单轴按键已经受阻，且前面确有双侧岩壁夹出的入口时，借用本步的一部分速度靠向中线。 */
export function guidePassage(state: CombatState, command: InputCommand, dt: number): InputCommand {
  const { moveX, moveZ, dash } = command;
  const { terrain, player } = state;
  const horizontal = moveZ === 0;
  const sign = horizontal ? moveX : moveZ;
  if (!terrain || dash || player.dashTimer > 0 || (!horizontal && moveX !== 0) || Math.abs(sign) !== 1) return command;

  const along = horizontal ? player.position.x : player.position.z;
  const across = horizontal ? player.position.z : player.position.x;
  const center = Math.floor(across) + 0.5;
  const offset = center - across;
  const radius = terrainFootprint(player.radius);
  if (Math.abs(offset) <= 0.5 - radius || Math.abs(offset) > MAX_NUDGE) return command;

  const step = PLAYER_DEFAULTS.moveSpeed * (state.playerMods?.moveSpeedMultiplier ?? 1) * dt;
  if (!(step > 0 && step < 0.5)) return command;
  const next = along + sign * step;
  const circle = (a: number, b: number) => horizontal ? terrain.queryCircle(a, b, radius) : terrain.queryCircle(b, a, radius);
  const front = circle(next, across);
  if (front.touchesUnloaded || !front.blocked) return command;

  // 只认可已加载的单格喉口。不能沿普通墙角滑向侧门，也不提前转入未生成的区块。
  const lip = Math.floor(next + sign * radius) + 0.5;
  const clear = (a: number, b: number) => {
    const q = circle(a, b);
    return !q.blocked && !q.touchesUnloaded;
  };
  if (!clear(along, across) || !clear(along, center) || !clear(next, center)) return command;

  // 出生石印两端有孤柱，柱与窄道之间隔一格。只沿按键方向查找，不能自动绕柱。
  const side = (a: number, b: number) => horizontal ? terrain.solidityAt(a, b) : terrain.solidityAt(b, a);
  for (let i = 0; i <= 2; i++) {
    const cross = lip + i * sign;
    if (!clear(cross, center)) return command;
    const left = side(cross, center - 1);
    const right = side(cross, center + 1);
    if (left === "unloaded" || right === "unloaded") return command;
    if (left === "solid" && right === "solid") break;
    if (i === 2 || (i === 0 && (offset > 0 ? left : right) !== "solid")) return command;
  }

  const lateral = Math.max(-1, Math.min(1, offset / step));
  const forward = sign * Math.sqrt(1 - lateral * lateral);
  if (!clear(along + forward * step, across + lateral * step)) return command;
  return horizontal ? { ...command, moveX: forward, moveZ: lateral } : { ...command, moveX: lateral, moveZ: forward };
}
