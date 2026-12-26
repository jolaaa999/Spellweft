import type { ElementId } from "@spellweft/spell-core";
import { clamp, type Vec3 } from "./math";
import { sweepTerrain } from "./terrain";
import {
  MAX_SURFACE_CELLS, MAX_SURFACE_POWER, MAX_SURFACE_VOLUME, SURFACE_PROFILES, SURFACE_SIZE,
  surfaceCenter, surfaceKey, surfaceProduct,
} from "./surfaceProfile";
import type { CombatState, EnemyState, ProjectileState, SurfaceCell, SurfaceProduct, SurfaceStrike } from "./types";

const DIRECTIONS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
const MAX_DEPOSITS = 16;
const MAX_HITS = 48;
const MAX_BURSTS = 16;
const FLOW_HZ = 12;
const grid = (value: number) => Math.floor(value / SURFACE_SIZE);
type Point = { x: number; z: number };
type Strike = (state: CombatState, source: SurfaceStrike, target: EnemyState, damage: number) => void;
type Wet = (target: EnemyState) => void;

function room(state: CombatState, x: number, z: number): boolean {
  const wx = surfaceCenter(x), wz = surfaceCenter(z);
  if (Math.max(Math.abs(wx), Math.abs(wz)) > state.arenaHalfSize) return false;
  const terrain = state.terrain;
  if (!terrain) return true;
  // 小格占四块可破坏微单元。在格心查询会漏掉其中三块。
  const r = SURFACE_SIZE * 0.25;
  return terrain.solidityAt(wx - r, wz - r) === "empty" && terrain.solidityAt(wx + r, wz - r) === "empty" &&
    terrain.solidityAt(wx - r, wz + r) === "empty" && terrain.solidityAt(wx + r, wz + r) === "empty";
}

function clear(state: CombatState, at: Point, cellX: number, cellZ: number): boolean {
  if (!state.terrain) return true;
  return !sweepTerrain(state.terrain, at, { x: surfaceCenter(cellX) - at.x, z: surfaceCenter(cellZ) - at.z }, 1);
}

/** 格子可容纳介质不代表两格间一定连通。只在实际转移前探测这一段。 */
function connected(state: CombatState, from: SurfaceCell, x: number, z: number): boolean {
  return !state.terrain || clear(state, { x: surfaceCenter(from.x), z: surfaceCenter(from.z) }, x, z);
}

function announce(state: CombatState, cell: SurfaceCell, kind: SurfaceProduct) {
  if (state.surfaceEventsThisStep >= MAX_BURSTS) return;
  state.surfaceEventsThisStep++;
  state.events.push({ type: "surface-reaction", projectileId: cell.id, kind,
    position: { x: surfaceCenter(cell.x), y: 0.06, z: surfaceCenter(cell.z) } });
}

function transform(state: CombatState, cell: SurfaceCell, product: SurfaceProduct) {
  cell.kind = product;
  cell.bornAt = state.time;
  cell.expiresAt = state.time + SURFACE_PROFILES[product].lifetime;
}

/** 每次落地有固定体积。先铺设介质，再以母弹元素催化；子弹从下一步开始飞行。 */
export function depositSurface(state: CombatState, p: ProjectileState): void {
  const medium = p.weave?.medium;
  if (!medium || p.owner !== "player" || state.surfaceDepositsThisStep >= MAX_DEPOSITS) return;
  state.surfaceDepositsThisStep++;
  const cx = grid(p.position.x), cz = grid(p.position.z);
  const power = clamp(1 + p.damage / 18, 1, MAX_SURFACE_POWER);
  const cells = state.surfaces;
  let announced = false;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const x = cx + dx, z = cz + dz;
      if (!room(state, x, z) || !clear(state, p.position, x, z)) continue;
      const key = surfaceKey(x, z);
      const old = cells.get(key);
      const amount = 12 - (Math.abs(dx) + Math.abs(dz)) * 4;
      const cell: SurfaceCell = {
        x, z, power, id: p.id, spellId: p.spellId, kind: medium, bornAt: state.time,
        volume: Math.min(MAX_SURFACE_VOLUME, amount + (old?.kind === medium ? old.volume : 0)),
        expiresAt: state.time + SURFACE_PROFILES[medium].lifetime,
      };
      const contact = old && SURFACE_PROFILES[old.kind].transfers;
      const product = surfaceProduct(medium, p.element) ?? (contact && surfaceProduct(medium, contact));
      if (product) {
        transform(state, cell, product);
        if (!announced) announce(state, cell, product);
        announced = true;
      }
      // 覆盖旧物质时移到队尾。老液滴先退场，不按摄像机或随机数选择。
      cells.delete(key);
      if (cells.size >= MAX_SURFACE_CELLS) cells.delete(cells.keys().next().value!);
      cells.set(key, cell);
    }
  }
}

/** 只扫掠实际飞行过的那一段。高速光束不能直接跳过一格宽的池子。 */
export function sweepSurfaces(state: CombatState, element: ElementId, from: Vec3, to: Vec3): void {
  if (!state.surfaces.size || element === "arcane" || element === "poison") return;
  const dx = to.x - from.x, dz = to.z - from.z;
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return;
  // 二维 DDA。每次前进到下一条格线，取格内线段的中点检查阻挡。
  // 起止点恰好在边界时跳过零长度的区间，同时穿过两条格线只访问对角格。
  const stepX = Math.sign(dx), stepZ = Math.sign(dz), eps = 1e-10;
  let x = grid(from.x), z = grid(from.z);
  let t = 0, signaled: SurfaceProduct | undefined;
  for (let i = 0; i < 1024; i++) {
    const tx = stepX ? ((x + Number(stepX > 0)) * SURFACE_SIZE - from.x) / dx : Infinity;
    const tz = stepZ ? ((z + Number(stepZ > 0)) * SURFACE_SIZE - from.z) / dz : Infinity;
    const end = Math.min(1, tx, tz);
    if (end - t > eps) {
      const cell = state.surfaces.get(surfaceKey(x, z));
      const product = cell && surfaceProduct(cell.kind, element);
      if (cell && product && room(state, x, z)) {
        const mid = (end + t) * .5;
        if (clear(state, { x: from.x + dx * mid, z: from.z + dz * mid }, x, z)) {
          transform(state, cell, product);
          if (product !== signaled) announce(state, cell, product);
          signaled = product;
        }
      }
    }
    if (end >= 1 - eps) break;
    if (tx <= end + eps) x += stepX;
    if (tz <= end + eps) z += stepZ;
    t = end;
  }
}

/** 爆破写入地形前与持续场每次脉冲时调用。墙体与尚未加载的边界阻隔传导。 */
export function catalyzeArea(state: CombatState, element: ElementId, at: Vec3, radius: number, rayOrigin: Vec3 = at): void {
  if (!state.surfaces.size || element === "arcane" || element === "poison") return;
  const signaled = new Set<SurfaceProduct>();
  for (const cell of state.surfaces.values()) {
    const kind = surfaceProduct(cell.kind, element);
    if (!kind || Math.hypot(surfaceCenter(cell.x) - at.x, surfaceCenter(cell.z) - at.z) > radius ||
        !room(state, cell.x, cell.z) || !clear(state, rayOrigin, cell.x, cell.z)) continue;
    transform(state, cell, kind);
    if (!signaled.has(kind)) announce(state, cell, kind);
    signaled.add(kind);
  }
}

/** 体积守恒的四邻域铺展。新生成的边缘下个流动步才可前进，反应也每次只传一格。 */
function spread(state: CombatState, step: number) {
  const cells = state.surfaces;
  const front: [SurfaceCell, SurfaceProduct, boolean][] = [];
  for (const [key, cell] of cells) {
    if (!room(state, cell.x, cell.z)) cells.delete(key);
  }
  const initial = Array.from(cells.values());
  for (const cell of initial) {
    const profile = SURFACE_PROFILES[cell.kind];
    if (cell.volume <= profile.hold && !profile.transfers) continue;
    const first = (cell.x * 13 + cell.z * 7 + step) & 3;
    for (let i = 0; i < 4; i++) {
      const [dx, dz] = DIRECTIONS[(first + i) & 3]!;
      const x = cell.x + dx, z = cell.z + dz, key = surfaceKey(x, z);
      const adjacent = cells.get(key);
      if (adjacent && adjacent.kind !== cell.kind) {
        const kind = profile.transfers && surfaceProduct(adjacent.kind, profile.transfers);
        if (kind && connected(state, cell, x, z)) front.push([adjacent, kind, kind !== cell.kind]);
        continue;
      }
      const amount = Math.floor((cell.volume - (adjacent?.volume ?? 0)) / 2);
      if (amount <= 0 || cell.volume <= profile.hold) continue;
      if (!adjacent && (cells.size >= MAX_SURFACE_CELLS || !room(state, x, z))) continue;
      if (!connected(state, cell, x, z)) continue;
      const moved = Math.min(amount, cell.volume - profile.hold);
      if (adjacent) adjacent.volume += moved;
      else cells.set(key, { ...cell, x, z, volume: moved });
      cell.volume -= moved;
    }
  }
  let announced: Set<SurfaceProduct> | undefined;
  for (const [cell, product, newKind] of front) {
    // 多条前沿在同一步汇合，首个有效的接触优先。
    if (SURFACE_PROFILES[cell.kind].transfers || cell.kind === "steam") {
      if (cell.kind !== "rime" || product !== "steam") continue;
    }
    transform(state, cell, product);
    // 同类延伸不逐格重响，同一步骤接触不同介质时每种产物只报一次。
    if (newKind && !announced?.has(product)) {
      announce(state, cell, product);
      (announced ??= new Set()).add(product);
    }
  }
}

export function surfaceSpeed(state: CombatState, enemy: EnemyState): number {
  if (!state.surfaces.size) return 1;
  const { x, z } = enemy.position;
  const cell = state.surfaces.get(surfaceKey(grid(x), grid(z)));
  if (!cell) return 1;
  const scale = SURFACE_PROFILES[cell.kind].speed;
  return enemy.isBoss ? Math.max(0.82, scale) : scale;
}

/** 一个脉冲只选择每只敌人脚下最强的一个格，避免大体型敌人按格数重复受伤。 */
function contact(state: CombatState, enemy: EnemyState): SurfaceCell | undefined {
  const at = enemy.position;
  const radius = Math.min(1.25, enemy.radius) + SURFACE_SIZE * 0.5;
  let best: SurfaceCell | undefined;
  let score = -1;
  const left = grid(at.x - radius), top = grid(at.z - radius);
  const span = Math.ceil(2 * radius / SURFACE_SIZE);
  for (let dz = 0; dz <= span; dz++) {
    for (let dx = 0; dx <= span; dx++) {
      const x = left + dx, z = top + dz;
      const cell = state.surfaces.get(surfaceKey(x, z));
      if (!cell || Math.hypot(surfaceCenter(x) - at.x, surfaceCenter(z) - at.z) > radius) continue;
      const value = SURFACE_PROFILES[cell.kind].damage * cell.power + (cell.kind === "water" ? 0.01 : 0);
      if (value <= score || !clear(state, at, x, z)) continue;
      best = cell;
      score = value;
    }
  }
  return best;
}

export function advanceSurfaces(state: CombatState, dt: number, strike: Strike, wet: Wet): void {
  const cells = state.surfaces;
  if (!cells.size) return;
  for (const [key, cell] of cells) if (state.time + 1e-7 >= cell.expiresAt) cells.delete(key);
  const step = Math.floor((state.time + 1e-7) * FLOW_HZ);
  if (!cells.size || step === Math.floor((state.time - dt + 1e-7) * FLOW_HZ)) return;
  spread(state, step);
  if (step % 3 !== 0) return;
  let remaining = MAX_HITS;
  for (const enemy of state.enemies) {
    if (remaining === 0 || state.run.phase !== "playing") break;
    if (!enemy.alive) continue;
    const cell = contact(state, enemy);
    if (!cell) continue;
    if (cell.kind === "water") wet(enemy);
    const { damage, element } = SURFACE_PROFILES[cell.kind];
    if (damage <= 0) continue;
    strike(state, { id: cell.id, spellId: cell.spellId, surface: cell.kind, element }, enemy, damage * cell.power);
    remaining--;
  }
}
