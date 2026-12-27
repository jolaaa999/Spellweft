import type { CombatEvent, CombatState } from "@spellweft/combat-core";
import type { ExpeditionBiome } from "../expedition/types";
import type { FinaleFrame, FinalePoint } from "./types";

const length = { victory: 1.85, gameover: .92 } as const;
const position = (p: FinalePoint) => ({ x: p.x, z: p.z });
const smooth = (x: number) => x * x * (3 - 2 * x);

/**
 * 演出只读已经生效的战斗终态。持久化、回执和关卡计时不读取此对象。
 * 每局仅接受一组实时终态事件。过门、继续、快速重开与重复派发都不能令它重播。
 */
export class FinaleSequence {
  private readonly played = new WeakSet<CombatState>();
  private owner?: CombatState;
  private shot?: FinaleFrame;
  private started = 0;
  private landed = false;

  get active() { return !!this.shot; }

  enter(s: CombatState): void {
    this.skip();
    if (s.run.phase === "victory" || s.run.phase === "gameover") this.played.add(s);
  }

  observe(s: CombatState, events: readonly CombatEvent[], route: readonly ExpeditionBiome[],
          now: number, suppressed: boolean): boolean {
    const kind = s.run.phase;
    if ((kind !== "gameover" && kind !== "victory") || this.played.has(s) || !events.length) return false;
    const guardian = events.find(e => e.type === "boss-defeated" && e.enemyId === s.boss.enemyId);
    if (kind === "victory") {
      if (!s.run.bossDefeated || !s.boss.defeated || !guardian || !events.some(e => e.type === "victory")) return false;
    } else if (s.player.alive || s.run.bossDefeated || !events.some(e => e.type === "player-died")) return false;
    this.played.add(s);
    if (suppressed || !Number.isFinite(now)) return false;
    const hero = position(s.player.position);
    const origin = guardian?.type === "boss-defeated" && kind === "victory" ? position(guardian.position) : hero;
    if (![hero.x, hero.z, origin.x, origin.z].every(Number.isFinite)) return false;
    this.started = now;
    this.landed = false;
    this.owner = s;
    this.shot = {
      kind, hero, origin, route: route.slice(0, 3), time: 0, progress: 0,
      duration: length[kind], reduced: false, seed: s.run.seed,
    };
    return true;
  }

  /** 单调的墙钟。即使等待磁盘写入或掉帧也不会延长演出。 */
  sample(s: CombatState, now: number, hide: boolean): FinaleFrame | undefined {
    const frame = this.shot;
    if (!frame) return;
    const time = (now - this.started) / 1000;
    if (hide || s !== this.owner || frame.kind !== s.run.phase || !Number.isFinite(time) || time >= frame.duration) {
      this.skip();
      return;
    }
    frame.time = Math.max(frame.time, time);
    frame.progress = frame.time / frame.duration;
    return frame;
  }

  /** 第一帧触地有一次低频反馈。已经进入回收尾段时不补放过去的声音。 */
  landing(): FinalePoint | undefined {
    const frame = this.shot;
    if (!frame || this.landed || frame.kind !== "victory" || frame.progress < .5) return;
    this.landed = true;
    if (frame.progress < .7) return frame.origin;
  }

  skip() {
    this.owner = undefined;
    this.shot = undefined;
  }
}

/** 先保留原有双人构图，落地后才将焦点移回织者。 */
export function lastLook(frame: FinaleFrame, close: boolean) {
  const win = frame.kind === "victory";
  const p = frame.progress;
  const release = win ? smooth(Math.min(1, Math.max(0, (p - .51) / .46))) : 0;
  const focus = win ? {
    x: frame.origin.x + (frame.hero.x - frame.origin.x) * release,
    z: frame.origin.z + (frame.hero.z - frame.origin.z) * release,
  } : undefined;
  // 单次余震而非连续抖屏。距离很远时先留足画幅。
  const distance = Math.hypot(frame.hero.x - frame.origin.x, frame.hero.z - frame.origin.z);
  const amount = Math.min(1, 8 / Math.max(distance, 1));
  const shock = win && p > .5 ? Math.sin(23 * (p - .5)) * Math.exp(-21 * (p - .5)) : 0;
  const movement = Math.sin(Math.PI * p);
  const push = (close ? .044 : win ? .093 : .067) * movement * amount;
  return { focus, response: { x: 0, z: .18 * shock, scale: 1 - push + .042 * shock } };
}
