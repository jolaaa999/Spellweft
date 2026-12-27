import type { CombatState, Vec3 } from "@spellweft/combat-core";
import { relicById, validRelic, type EquippedRelic, type RelicKey } from "./catalog";

export interface RelicStatus extends EquippedRelic {
  count: number;
  readyIn: number;
  charge: number;
  hint: string;
  pips: number;
  goal: number;
}

export interface Anchor {
  x: number;
  z: number;
  yaw: number;
}

/** 花种和第二声钟响互斥，定时点由最近激活的模拟时刻推导。 */
export interface RelicSave extends EquippedRelic {
  version: 1;
  count: number;
  pips: number;
  last: number | null;
  pending?: Anchor;
}

/** 短暂的光痕不进存档。种子等待期间的可见提示直接读 pending。 */
export interface Flash {
  at: number;
  origin: Vec3;
  target: Vec3;
  yaw: number;
  second: boolean;
}

export interface Carrier extends RelicSave {
  seen: WeakSet<object>;
  flash?: Flash;
}

export const carriers = new WeakMap<CombatState, Carrier>();
export const goals: Record<RelicKey, number> = { forest: 0, mine: 0, fungal: 6, ice: 0, ruins: 9, abyss: 10 };
export const EPS = 1e-7;
export function delay(item: EquippedRelic) {
  return item.id === "forest" ? .5 : item.id === "ruins" && item.rank >= 2 ? .32 : 0;
}

function carrier(s: CombatState, data: RelicSave): Carrier {
  // 已存在的帧事件属于存档前或绑定前的动作。后续 drainEvents 也不会让它们重新生效。
  return { ...data, seen: new WeakSet(s.events) };
}

export function attachRelic(s: CombatState, item: EquippedRelic): void {
  if (!s.run.progressionEnabled) return;
  if (!validRelic(item) || carriers.has(s)) throw Error("本局的遗物装配无效");
  carriers.set(s, carrier(s, { version: 1, id: item.id, rank: item.rank, count: 0, pips: 0, last: null }));
}

export function remaining(c: RelicSave, now: number): number {
  if (c.last === null) return 0;
  const wait = c.last + relicById(c.id).rhythm - now;
  return wait > EPS ? wait : 0;
}

export function chargeOf(c: RelicSave, readyIn: number): number {
  const goal = goals[c.id];
  return Math.min(goal ? c.pips / goal : 1, 1 - readyIn / relicById(c.id).rhythm);
}

export function readRelic(s: CombatState): RelicStatus | undefined {
  const c = carriers.get(s);
  if (!c) return;
  const info = relicById(c.id);
  const readyIn = remaining(c, s.time);
  const goal = goals[c.id];
  const charge = chargeOf(c, readyIn);
  let hint = goal ? c.pips + "/" + goal : info.trigger;
  if (c.pending) hint = c.id === "forest" ? "花种待放" : "余音待发";
  else if (readyIn) hint = (goal ? hint + " · " : "") + (Math.ceil(readyIn * 10) / 10).toFixed(1) + " 秒";
  else if (c.id === "abyss") hint = "反应或击杀 " + hint;
  else if (c.id === "ruins") hint = "出弹 " + hint;
  else if (c.id === "fungal") hint = "拾光 " + hint;
  return { id: c.id, rank: c.rank, count: c.count, pips: c.pips, goal, readyIn, charge, hint };
}

export function clearRelicScene(s: CombatState): void {
  const c = carriers.get(s);
  if (!c) return;
  delete c.pending;
  delete c.flash;
}

export function captureRelic(s: CombatState): RelicSave | undefined {
  const c = carriers.get(s);
  if (!c) return;
  const { version, id, rank, count, pips, last } = c;
  const live = s.player.alive && !s.run.bossDefeated && s.run.phase !== "victory" && s.run.phase !== "gameover";
  return { version, id, rank, count, pips, last, ...(live && c.pending && { pending: { ...c.pending } }) };
}

function invalid(): never {
  throw Error("遗物的计数、冷却或待发记录与冒险不符");
}

/** 各阶一个冷却周期内允许存活的弹和场。火钻与弹尾碎片不会同时存活。 */
const limits = {
  forest: { element: "poison", shots: [6, 6, 12], field: "venom", areas: [0, 1, 2] },
  mine:   { element: "fire", shots: [1, 6, 6], field: "burn", areas: [0, 0, 1] },
  fungal: { element: "poison", shots: [3, 3, 3], field: "venom", areas: [0, 0, 1] },
  ice:    { element: "ice", shots: [5, 5, 5], field: "frost", areas: [0, 0, 1] },
  ruins:  { element: "lightning", shots: [1, 2, 2], field: "storm", areas: [0, 0, 1] },
  abyss:  { element: "arcane", shots: [0, 8, 8], field: "gravity", areas: [1, 1, 1] },
} as const;

/** 同一件遗物的弹与场寿命均短于冷却，最多只可能留下最近一次的效果。 */
function checkActive(s: CombatState, data?: RelicSave) {
  const source = data ? "relic." + data.id : "";
  const limit = data && limits[data.id];
  let shots = 0, fields = 0;
  if (limit && data?.count) {
    shots = limit.shots[data.rank - 1];
    fields = limit.areas[data.rank - 1];
    if (data.pending) {
      shots = data.id === "ruins" ? 1 : 0;
      fields = 0;
    }
  }
  for (const p of s.projectiles) {
    if (!p.spellId.startsWith("relic.")) continue;
    if (p.spellId !== source || p.owner !== "player" || p.payload || p.explosion ||
        p.element !== limit?.element || --shots < 0) invalid();
  }
  for (const f of s.fields) {
    if (!f.spellId.startsWith("relic.")) continue;
    if (f.spellId !== source || f.kind !== limit?.field || --fields < 0) invalid();
  }
}

/** 只恢复真实状态，技能、发射、扣费和展示事件均不在恢复时重放。 */
export function restoreRelic(s: CombatState, data: RelicSave | undefined): void {
  if (data === undefined) return checkActive(s);
  if (!validRelic(data) || data.version !== 1 || carriers.has(s) || !s.run.progressionEnabled) invalid();
  const { id, rank, count, last, pips, pending } = data;
  const rhythm = relicById(id).rhythm;
  if (!Number.isSafeInteger(count) || count < 0 || count > s.run.tick + 1 ||
      !Number.isSafeInteger(pips) || pips < 0 || pips >= Math.max(1, goals[id]) ||
      (count === 0) !== (last === null) ||
      (last !== null && (!Number.isFinite(last) || last < 0 || last > s.time ||
        (count - 1) * rhythm > last + EPS))) invalid();
  // 每个晶体仅有一次拾取；法杖每固定步至多成功出弹一次。预先点亮的刻度也计入上界。
  if ((id === "fungal" && count * goals.fungal + pips > s.nextOrbId - 1 - s.pickups.length) ||
      (id === "ruins" && count * goals.ruins + pips > s.run.tick) ||
      (id === "abyss" && pips > s.run.kills) ||
      (id === "mine" && count > (s.critical?.outgoing ?? 0))) invalid();
  const clean: RelicSave = { version: 1, id, rank, count, last, pips };
  if (pending !== undefined) {
    if (!pending || typeof pending !== "object" || Array.isArray(pending) || !delay(data) || last === null ||
        last + delay(data) <= s.time - EPS || !Number.isFinite(pending.x) || !Number.isFinite(pending.z) ||
        Math.max(Math.abs(pending.x), Math.abs(pending.z)) > s.arenaHalfSize + .001 ||
        !Number.isFinite(pending.yaw) || Math.abs(pending.yaw) > Math.PI ||
        Math.hypot(pending.x - s.player.position.x, pending.z - s.player.position.z) > 32) invalid();
    clean.pending = { x: pending.x, z: pending.z, yaw: pending.yaw };
  }
  checkActive(s, clean);
  carriers.set(s, carrier(s, clean));
}
