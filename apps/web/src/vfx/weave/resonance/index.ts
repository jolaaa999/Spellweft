import type { LinkCue, LinkFigure, LinkFrame } from "../../../game/draft/resonance/types";
import { hash01 } from "../../TrailSampler";
import type { InkBatch } from "../InkBatch";
import { inkFor, TAU } from "../SpellFlight";
import { charge, finale } from "./bloom";
import { Brush, clamp, type Pulse } from "./brush";
import { crown, fork, petal, rain, spiral, veil, well, wing } from "./motifs";

const MAX_PULSES = 10;
const seconds: Record<LinkFigure, number> = {
  petal: .53, fork: .36, wing: .46, well: .54, crown: .57,
  spiral: .65, veil: .58, rain: .68, finale: 1.36,
};
const paint = { petal, fork, wing, well, crown, spiral, veil, rain, finale };

function valid({ at, yaw }: LinkFrame | LinkCue): boolean {
  return Number.isFinite(at.x) && Number.isFinite(at.y) && Number.isFinite(at.z) && Number.isFinite(yaw);
}

/** 只接收共鸣已发生的快照。没有自己的计时器、发射器或绘制批次。 */
export class ResonanceArt {
  private readonly brush = new Brush();
  private readonly pulses: Pulse[] = [];
  private actor: LinkFrame | null = null;
  /** 共享这一帧已校验的值副本，飞翼与角色避让均不另读游戏状态。 */
  get frame(): LinkFrame | null { return this.actor; }

  push(cue: LinkCue): void {
    if (!valid(cue) || !Number.isFinite(cue.seed) || !Number.isFinite(cue.radius) || cue.radius <= 0) return;
    const list = this.pulses;
    if (list.length === MAX_PULSES) {
      // 连续击杀不挤掉未开完的盛放。其余事件保留最新的落点。
      const first = list.findIndex(p => p.kind !== "finale");
      list.splice(Math.max(0,first),1);
    }
    list.push({
      kind: cue.kind, at: { ...cue.at }, main: inkFor(cue.element), alt: inkFor(cue.accent),
      tier: cue.tier, radius: cue.radius, yaw: cue.yaw, seed: TAU*hash01(cue.seed), t: 0,
    });
  }

  sync(frame: LinkFrame | null): void {
    if (!frame || !valid(frame)) {
      this.actor = null;
      return;
    }
    const pose = this.actor ??= { ...frame, at: { ...frame.at } };
    pose.at.x = frame.at.x;
    pose.at.y = frame.at.y;
    pose.at.z = frame.at.z;
    pose.element = frame.element;
    pose.accent = frame.accent;
    pose.yaw = frame.yaw;
    pose.tier = frame.tier;
    pose.charge = Number.isFinite(frame.charge) ? clamp(frame.charge) : 0;
  }

  draw(ink: InkBatch, now: number, dt: number, quality: number, limit: number): void {
    const step = Number.isFinite(dt) ? Math.max(0,dt) : 0;
    const list = this.pulses;
    let lastBloom = -1;
    // 即使这一帧没有顶点可用，旧脉冲也按模拟时间退场。
    for (let i = 0; i < list.length;) {
      const p = list[i];
      p.t += step/seconds[p.kind];
      if (p.t >= 1) {
        list.splice(i,1);
        continue;
      }
      if (p.kind === "finale") lastBloom = i;
      i++;
    }
    const end = Math.min(ink.capacity,ink.quads + Math.floor(limit));
    if (!Number.isFinite(end) || end <= ink.quads) return;
    const rich = quality >= .58;
    const b = this.brush, actor = this.actor;
    if (actor?.tier) {
      const budget = Math.min(rich ? 28 : 10, Math.floor((end-ink.quads)/(list.length ? 6 : 1)));
      if (budget > 0) {
        b.begin(ink,actor.at,actor,budget,rich && budget >= 20,1);
        charge(b,actor,Number.isFinite(now) ? now : 0);
      }
    }
    if (!list.length) return;
    const room = end - ink.quads;
    const reserve = lastBloom < 0 ? 0 : Math.ceil(.61*room);
    const ordinary = list.length - (lastBloom >= 0 ? 1 : 0);
    const count = Math.min(ordinary, Math.max(1, Math.floor((room-reserve)/16)));
    let skip = ordinary-count;
    const share = count ? Math.min(rich ? 58 : 26, Math.floor((room-reserve)/count)) : 0;
    for (let i = 0; i < list.length && share > 0; i++) {
      if (i === lastBloom) continue;
      if (skip > 0) { skip--; continue; }
      const p = list[i];
      // 同处连续触发时只压低重叠的笔触，异地的落星和花雨保留对比。
      let overlap = 0;
      for (const q of list) {
        if (q === p) continue;
        const dx = p.at.x - q.at.x, dz = p.at.z - q.at.z;
        const reach = .55*(p.radius + q.radius);
        overlap += (1-q.t)*Math.max(0,1-(dx*dx+dz*dz)/(reach*reach));
      }
      b.begin(ink,p.at,actor,share,rich && share >= 56,.75/Math.sqrt(1+1.2*overlap));
      paint[p.kind](b,p);
    }
    // 普通图形省下的片数也交给最后一次盛放。每条线、每枚印记仍逐片守住 end。
    if (lastBloom >= 0 && ink.quads < end) {
      const p = list[lastBloom], budget = end - ink.quads;
      b.begin(ink,p.at,actor,budget,rich && budget >= 160,1);
      finale(b,p);
    }
  }

  reset(): void {
    this.actor = null;
    this.pulses.length = 0;
  }
}
