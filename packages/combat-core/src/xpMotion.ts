import { clamp } from "./math";
import type { CombatState, XpOrbState } from "./types";

const MAX_SPEED = 80;

function ease(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

/** 只移动经验晶体。年龄、触碰半径、发放及升级仍由 updatePickups 处理。 */
export function moveXpOrb(orb: XpOrbState, state: CombatState, distance: number, dt: number): void {
  if (!(distance > 0 && dt > 0 && Number.isFinite(distance) && Number.isFinite(dt))) return;
  const target = state.player.position;
  const nx = (target.x - orb.position.x) / distance;
  const nz = (target.z - orb.position.z) / distance;
  const gap = distance - (state.playerMods?.pickupRadiusBonus ?? 0);
  // 以天赋扩大的拾取边界为准，在最后五米平滑加速。漂得久的晶体也能追上跑动的玩家。
  const pull = ease((6 - gap) / 5);
  const drift = Math.min(19, 2.4 + orb.age * 1.5);
  const rush = Math.min(22, 16 + orb.age * 2);
  // 固定的微小速差让同处掉落的多颗晶体错开入体，不消耗刷怪或升级的随机序列。
  const variation = ((orb.id % 13) * 7 % 13 - 6) / 6;
  const targetSpeed = orb.magnet ? 23 + distance * 3.2 : drift + (rush - drift) * pull;
  const speed = Math.min(MAX_SPEED, targetSpeed * (1 + .09 * variation));

  // 用上一固定步的速度分解出向心和切向分量。相邻掉落左右分流，近身时减小侧偏。
  // 身位突然反转时限制旧切线的影响，避免晶体围着玩家打转。
  const vx = clamp(orb.vx ?? 0, -MAX_SPEED, MAX_SPEED);
  const vz = clamp(orb.vz ?? 0, -MAX_SPEED, MAX_SPEED);
  const follow = 1 - Math.exp(-dt * (orb.magnet ? 20 : 10 + 16 * pull));
  const arc = .31 * Math.exp(-orb.age * 2.5) + 1.55 * pull * (1 - pull);
  const bend = (orb.id % 2 ? 1 : -1) * arc * (1 - .17 * variation);
  const inward = Math.max(.24 * speed, (vx * nx + vz * nz) * (1 - follow) + speed * follow);
  const side = (vz * nx - vx * nz) * (1 - follow) + speed * bend * follow;
  const tangent = clamp(side, -.68 * inward, .68 * inward) * ease((gap - 1) / 1.45);

  // 位移不越过玩家，远处拾光者和长帧也遵守同一个速度上限。
  const scale = Math.min(1, MAX_SPEED / Math.hypot(inward, tangent), distance / (inward * dt));
  orb.vx = (nx * inward - nz * tangent) * scale;
  orb.vz = (nz * inward + nx * tangent) * scale;
  orb.position = {
    x: orb.position.x + orb.vx * dt,
    y: orb.position.y,
    z: orb.position.z + orb.vz * dt,
  };
}
