import type { Scene } from "@babylonjs/core";
import { InkBatch } from "../../../vfx/weave/InkBatch";
import type { FinaleFrame } from "../types";
import { rise, type Brush } from "./brush";
import { aureole, remnants } from "./halo";
import { shatter } from "./impact";
import { recover } from "./returns";

// 最密的一帧也不会同时用满崩裂 268、三道回收 159 与星环 150 片。
const CAPACITY = 592;

function valid(f: FinaleFrame): boolean {
  return (f.kind === "victory" || f.kind === "gameover") &&
    f.progress >= 0 && f.progress < 1 && f.duration > 0 && f.time >= 0 &&
    Number.isFinite(f.time + f.duration + f.seed) &&
    Number.isFinite(f.hero.x + f.hero.z + f.origin.x + f.origin.z);
}

function same(a: FinaleFrame, b: FinaleFrame): boolean {
  return a.kind === b.kind && a.seed === b.seed && a.reduced === b.reduced &&
    a.progress === b.progress && a.time === b.time && a.duration === b.duration &&
    a.origin.x === b.origin.x && a.origin.z === b.origin.z &&
    a.hero.x === b.hero.x && a.hero.z === b.hero.z &&
    a.route[0] === b.route[0] && a.route[1] === b.route[1] && a.route[2] === b.route[2];
}

/** 所有运动由终幕的绝对时钟投影。没有附加回调、缓动计时器或战斗随机消费。 */
export class FinaleArt {
  private ink?: InkBatch;
  private last?: FinaleFrame;
  private quality = -1;
  private disposed = false;
  private readonly actor = { x:0, y:0, z:0 };

  constructor(private readonly scene: Scene) {}

  update(frame: FinaleFrame | undefined, quality: number): void {
    if (this.disposed) return;
    if (!frame || !valid(frame)) {
      this.reset();
      return;
    }
    const detail = quality > .8 ? 2 : quality > .4 ? 1 : 0;
    const ink = this.ink ??= new InkBatch(this.scene, CAPACITY, "scenery.finale");
    if (this.last && this.quality === detail && same(this.last,frame)) {
      const axes = this.scene.activeCamera?.getViewMatrix().m;
      if (!axes || (ink.upY === axes[5] && ink.upZ === axes[9])) return;
    }
    this.actor.x = frame.hero.x;
    this.actor.z = frame.hero.z;
    ink.begin(this.actor);
    const brush: Brush = { ink, frame, detail };
    const t = frame.progress;
    if (frame.reduced) {
      // 静态构图整体淡入、淡出，无抛射、移动光带或闪烁。
      ink.gain = .56 * rise(0,.2,t) * (1-rise(.62,1,t));
    } else {
      ink.gain = 1 - rise(frame.kind === "victory" ? .891 : .72, 1, t);
    }
    if (frame.kind === "victory") {
      ink.cover = .66;
      shatter(brush);
      ink.cover = .38;
      aureole(brush);
      ink.cover = .12;
      recover(brush);
    } else {
      ink.cover = .15;
      remnants(brush);
    }
    ink.flush();
    this.quality = detail;
    // 接受调用者反复传入同一可变对象。不得保留玩家、敌人或旅程引用。
    this.last = { ...frame, origin: { ...frame.origin }, hero: { ...frame.hero }, route: frame.route.slice(0,3) };
  }

  reset(): void {
    if (this.disposed || !this.last) return;
    this.last = undefined;
    if (this.ink?.quads) {
      this.ink.begin();
      this.ink.flush();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.last = undefined;
    this.ink?.dispose();
    this.ink = undefined;
  }
}
