import { hash01 } from "../../TrailSampler";
import type { InkBatch } from "../InkBatch";
import { inkFor, TAU } from "../SpellFlight";
import { Brush } from "../resonance/brush";
import { strike, type Hit } from "./strokes";

const MAX_HITS = 8;

/** 只读暴击落点的快照。帧时间、画质、可用片数全部由现有光流批次提供。 */
export class CriticalArt {
  private readonly hits: Hit[] = [];
  private readonly brush = new Brush();
  private readonly reduced = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  private serial = 0;

  push(at: { x: number; y: number; z: number }, element: string, incoming: boolean, damage: number): void {
    if (!(damage > 0) || !Number.isFinite(damage) || !Number.isFinite(at.x) ||
        !Number.isFinite(at.y) || !Number.isFinite(at.z)) return;
    const size = incoming ? .92 + .26*damage/(damage+32) : .51 + .15*damage/(damage+32);
    const y = Math.max(.86,at.y);
    const hits = this.hits;
    // 多重弹在同一受击者身上只展开一次。连续命中不反复把正在爆开的笔触拉回原点。
    for (let i = hits.length-1; i >= 0; i--) {
      const h = hits[i];
      if (h.incoming !== incoming || h.t > .105) continue;
      const dx = h.at.x-at.x, dy = h.at.y-y, dz = h.at.z-at.z;
      if (dx*dx+dy*dy+dz*dz < .12) {
        h.size = Math.max(h.size,size);
        return;
      }
    }
    if (hits.length >= MAX_HITS) {
      const ordinary = hits.findIndex(h => !h.incoming);
      if (ordinary < 0 && !incoming) return;
      hits.splice(Math.max(0,ordinary),1);
    }
    hits.push({ at: { x: at.x, y, z: at.z }, incoming, size, pen: inkFor(element), t: 0,
      seed: TAU*hash01(++this.serial) });
  }

  draw(ink: InkBatch, _now: number, dt: number, quality: number, limit: number): void {
    const hits = this.hits;
    if (!hits.length) return;
    const step = Number.isFinite(dt) ? Math.max(0,dt) : 0;
    let priority = -1;
    // 零预算帧也照常退场，暂停时只取原样。不能拿真实时间补算一次爆发。
    for (let i = 0; i < hits.length;) {
      const h = hits[i];
      h.t += step/(h.incoming ? this.reduced ? .4 : .62 : .37);
      if (h.t >= 1) {
        hits.splice(i,1);
        continue;
      }
      if (h.incoming) priority = i;
      i++;
    }
    const full = quality > .45;
    const room = Math.min(full ? 160 : 48, ink.capacity-ink.quads, Math.floor(limit));
    if (!hits.length || !Number.isFinite(room) || room < 1) return;
    const end = ink.quads + room;
    // 最新一次玩家受击最后画，至少预留四成。极少量剩余片时优先给近期落点完整的一对侧翼。
    const left = priority < 0 ? room : Math.floor(.6*room);
    const others = hits.length - (priority >= 0 ? 1 : 0);
    const count = Math.min(others,Math.max(1,Math.floor(left/6)));
    const share = count ? Math.floor(left/count) : 0;
    let skip = others-count;
    for (let i = 0; i < hits.length && share > 0; i++) {
      if (i === priority) continue;
      if (skip > 0) { skip--; continue; }
      const h = hits[i];
      // 在镜头投影中估计遮叠，远处独立的暴击不随近处的弹幕变暗。
      let overlap = 0;
      for (const q of hits) {
        if (q === h) continue;
        const dx = h.at.x-q.at.x;
        const dy = (h.at.y-q.at.y)*ink.upY + (h.at.z-q.at.z)*ink.upZ;
        const d = Math.max(0,1-(dx*dx+dy*dy)/9);
        overlap += d*d*(1-q.t);
      }
      this.paint(ink,h,h.incoming ? share : Math.min(share,14),full,(h.incoming ? 1 : .82)/(1+.85*overlap));
    }
    if (priority >= 0) this.paint(ink,hits[priority],end-ink.quads,full,1);
  }

  private paint(ink: InkBatch, hit: Hit, budget: number, full: boolean, gain: number): void {
    // Brush 每次 stamp / line 都检查自己的末片。轨迹和碎片左右分开，中轴留给角色。
    this.brush.begin(ink,hit.at,null,budget,full && budget >= 64,gain);
    strike(this.brush,hit,this.reduced);
  }

  reset(): void {
    this.hits.length = this.serial = 0;
  }
}
