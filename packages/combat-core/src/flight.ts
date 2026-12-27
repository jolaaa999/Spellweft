import { observations } from "./observations";
import type { PlannedProjectile } from "@spellweft/spell-core";
import { clamp, vec3, vec3Scale, type Vec3 } from "./math";
import type { CombatState, EnemyState, ProjectileState } from "./types";
import { sweepTerrain } from "./terrain";

const EPS = 1e-7;
const horizontalSpeed = (v: Vec3) => Math.hypot(v.x, v.z);
function rotate(v: Vec3, radians: number) {
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  return vec3(v.x * c + v.z * s, v.y, v.z * c - v.x * s);
}

export function flightStart(state: CombatState, plan: PlannedProjectile, origin: Vec3, aim: Vec3) {
  const shape = plan.weave;
  if (!shape) return { position: { ...origin }, velocity: vec3Scale(aim, plan.speed) };
  const speed = horizontalSpeed(aim);
  const forward = speed > EPS ? vec3(aim.x / speed, 0, aim.z / speed) : vec3(0, 0, 1);
  const angle = shape.angleOffset ?? 0;
  const offset = shape.lateralOffset ?? 0;
  const position = { ...origin };
  // 编队的侧移也要扫墙。墙后的那一束从原点出发，不能借阵列穿过薄墙。
  if (offset) {
    const shift = vec3(forward.z * offset, 0, -forward.x * offset);
    if (!state.terrain || !sweepTerrain(state.terrain, origin, shift, 1)) {
      position.x += shift.x;
      position.z += shift.z;
    }
  }
  return { position, velocity: vec3Scale(rotate(forward, angle), plan.speed), weave: { ...shape } };
}

/** 只修改速度。真实位移统一走同一个地形/实体扫掠，包括绕行与折返。 */
export function shapeVelocity(p: ProjectileState, player: Vec3, dt: number) {
  const v = p.velocity;
  const t = p.age;
  const speed = horizontalSpeed(v);
  switch (p.weave?.motion) {
    case "wave":
    case "helix": {
      const spiral = p.weave.motion === "helix";
      const omega = spiral ? 14 : 9;
      const phase = (p.id % 2 ? 1 : -1) * (spiral ? 0.78 : 0.57);
      // 积分正弦偏转量而非逐 Tick 累加一个常数，保证轨迹不会向一侧漂移。
      const change = Math.sin((t + dt) * omega) - Math.sin(t * omega);
      p.velocity = rotate(v, phase * change);
      if (spiral && dt > 0) {
        p.velocity.y = 0.34 * (Math.cos(omega * t) - Math.cos(omega * (t + dt))) / dt;
      }
      break;
    }
    case "accelerate":
      if (speed > EPS) p.velocity = vec3Scale(v, Math.min(78 / speed, Math.exp(dt * 1.75)));
      break;
    case "mine":
      if (speed > EPS && p.payload && t + dt + EPS >= 0.23) p.restingYaw = Math.atan2(v.x, v.z);
      if (t + EPS >= 0.23) p.velocity = vec3(0, 0, 0);
      else if (t + dt > 0.23) p.velocity = vec3Scale(v, (0.23 - t) / dt);
      break;
    case "return": {
      if (t < 0.38 * p.lifetime) break;
      const dx = player.x - p.position.x;
      const dz = player.z - p.position.z;
      const d = Math.hypot(dx, dz);
      const travel = Math.max(1, speed);
      // 最后一段恰好停在脚下，命中仍要先于终止判定。
      if (d <= travel * dt) p.lifetime = Math.min(p.lifetime, t + d / travel);
      p.velocity = d > EPS ? vec3(dx * travel / d, 0, dz * travel / d) : vec3(0, 0, 0);
      break;
    }
    case "orbit": {
      const x = p.position.x - player.x;
      const z = p.position.z - player.z;
      const d = Math.hypot(x, z);
      if (d < EPS) break;
      const radial = clamp(9 * (2.65 - d), -20, 20);
      const tangent = (p.id % 2 === 0 ? -1 : 1) * Math.min(14, 6 * d);
      p.velocity = vec3((x * radial + z * tangent) / d, 0, (z * radial - x * tangent) / d);
      break;
    }
  }
}

export function pointAfter(start: Vec3, v: Vec3, seconds: number) {
  return vec3(start.x + v.x * seconds, start.y + v.y * seconds, start.z + v.z * seconds);
}

/** 水平线段与圆最早交点。没有交点返回 Infinity，静止陷阱也适用。 */
function contactTime(start: Vec3, v: Vec3, endTime: number, centre: Vec3, radius: number) {
  const dx = start.x - centre.x;
  const dz = start.z - centre.z;
  if (Math.abs(dx) > radius + Math.abs(v.x) * endTime || Math.abs(dz) > radius + Math.abs(v.z) * endTime) {
    return Infinity;
  }
  const c = dx * dx + dz * dz - radius * radius;
  if (c <= 0) return 0;
  const b = dx * v.x + dz * v.z;
  if (b >= 0) return Infinity;
  const a = v.x * v.x + v.z * v.z;
  const discriminant = b * b - a * c;
  return discriminant >= 0 && a > EPS ? (-b - Math.sqrt(discriminant)) / a : Infinity;
}

/** 按飞行顺序处理穿透。墙的另一侧即使有贴墙目标也不能越界命中。 */
export function flightContacts(state: CombatState, p: ProjectileState, seconds: number, blocked: boolean) {
  const hits: { enemy: EnemyState; time: number }[] = [];
  const speed = horizontalSpeed(p.velocity);
  const maxDist = seconds * speed;
  for (const enemy of state.enemies) {
    if (!enemy.alive || p.struckEnemyIds?.includes(enemy.id)) continue;
    const reach = enemy.radius + p.radius;
    const time = contactTime(p.position, p.velocity, seconds, enemy.position, reach);
    if (time > seconds + EPS) continue;
    if (blocked && speed > EPS) {
      const projection = ((enemy.position.x - p.position.x) * p.velocity.x
        + (enemy.position.z - p.position.z) * p.velocity.z) / speed;
      if (projection >= maxDist - EPS) continue;
    }
    // 体积接触会先于中心射线到墙。只为已经相交的候选检查表面到靶心的短线段。
    if (state.terrain) {
      const at = pointAfter(p.position, p.velocity, Math.min(seconds, time));
      const gap = { x: enemy.position.x - at.x, z: enemy.position.z - at.z };
      if (sweepTerrain(state.terrain, at, gap, 1)) continue;
    }
    // 旧弹命中后以该 Tick 的采样点为爆心。仅在整段飞越目标、遇墙或使用新弹道时取交点。
    const legacyHit = !blocked && !p.weave && !p.payload && !p.struckEnemyIds
      && Math.hypot(p.position.x + p.velocity.x * seconds - enemy.position.x,
        p.position.z + p.velocity.z * seconds - enemy.position.z) <= reach;
    hits.push({ enemy, time: legacyHit ? seconds : Math.min(seconds, time) });
  }
  return hits.sort((a, b) => a.time - b.time || a.enemy.id - b.enemy.id);
}

export function tryReflect(p: ProjectileState, nx: number, nz: number): boolean {
  if (!p.weave?.bounces || p.weave.bounces < 1) return false;
  const norm = Math.hypot(nx, nz);
  if (norm < EPS) return false;
  nx /= norm;
  nz /= norm;
  const v = p.velocity;
  const dot = v.x * nx + v.z * nz;
  if (dot >= -EPS) return false;
  p.weave.bounces -= 1;
  p.velocity = vec3(v.x - 2 * dot * nx, v.y, v.z - 2 * dot * nz);
  p.position.x += nx * 0.002;
  p.position.z += nz * 0.002;
  return true;
}

/** 碎片按固定相位向外辐射。只继承母弹已经过天赋加成的直击伤害。 */
export function scatterFragments(state: CombatState, p: ProjectileState, available: number) {
  const count = Math.min(8, Math.floor(p.weave?.split ?? 0));
  const speed = clamp(horizontalSpeed(p.velocity) * 0.8, 13, 32);
  const phase = Math.atan2(p.velocity.x, p.velocity.z);
  for (let i = 0; i < Math.min(count, available); i++) {
    const angle = phase + i * 2 * Math.PI / count;
    state.projectiles.push({
      id: state.nextProjectileId++, owner: "player", spellId: p.spellId,
      position: { ...p.position }, velocity: vec3(Math.sin(angle) * speed, 0, Math.cos(angle) * speed),
      damage: p.damage * 0.38, radius: clamp(p.radius * 0.7, 0.09, 0.34),
      lifetime: 0.65, age: 0, alive: true, element: p.element, homing: false,
      payload: null, triggered: false, chain: 0, explosion: null,
      // 碎片从命中表面向外离开，不能刚生成就全部回灌母弹已经击中的目标。
      struckEnemyIds: p.struckEnemyIds?.slice(),
    });
    observations(state)?.launch(state.nextProjectileId - 1, p.spellId, p.id);
  }
}
