import type { Scene } from "@babylonjs/core";
import { InkBatch, Shape } from "../vfx/weave/InkBatch";
import { hash2 } from "./noise";
import type { GuideMode } from "./fieldPreferences";
import type { JourneyReadout } from "./expedition/readout";
import type { ExpeditionView } from "./expedition/types";
import { gateStars } from "./passage/gateStars";
import { allowsLights, guideFlight } from "./passage/guide";
import { land, type Arrival } from "./passage/settle";

const STYLES = {
  forest:   { tint: 0xffe889, accent: 0xbdf478, lift: -.35, drift: .35, n: 54 },
  mine:     { tint: 0xfbad5a, accent: 0x95bfff, lift: .48, drift: .11, n: 35 },
  ruins:    { tint: 0xffc371, accent: 0xe5d0aa, lift: .23, drift: .17, n: 49 },
  fungal:   { tint: 0x61ffce, accent: 0xa9b3ff, lift: .43, drift: -.22, n: 63 },
  ice:      { tint: 0xcff6ff, accent: 0xefffff, lift: -1.5, drift: -.77, n: 90 },
  abyss:    { tint: 0xe186ff, accent: 0xff778c, lift: .68, drift: -.14, n: 52 },
  frontier: { tint: 0xffc45b, accent: 0xff7c4c, lift: -.58, drift: .83, n: 69 },
} as const;
const TAU = Math.PI * 2;
const part = (x: number) => x - Math.floor(x);
const clamp = (x: number) => Math.min(1, Math.max(0, x));

/**
 * 视野周围的轻粒子。坐标由世界位置和模拟时钟决定，跨帧不重排，暂停、低帧率、
 * 冷读均不需要补发。地表法术、敌方火线使用自己的批次，永不抢占它们的配额。
 */
export class Airborne {
  private readonly brush: InkBatch;
  private readonly reduced = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  private entry?: Arrival;
  mode: GuideMode = "auto";

  arrival(point?: Arrival) { this.entry = point; }
  private readonly dots = Array.from({ length: 90 }, (_, id) => ({
    x: hash2(id, 1, 14081) * 32, z: hash2(id, 2, 14089) * 25,
    phase: hash2(id, 3, 14107), scale: hash2(id, 4, 14143), drift: hash2(id, 5, 14149),
  }));
  constructor(scene: Scene) {
    // 90 粒天气、10 片抵达叶纹与至多 11 个引导点共用一趟绘制。
    this.brush = new InkBatch(scene, 304, "scenery.drift");
  }

  update(center: {x: number; z: number}, biome: string, seconds: number, quality: number,
      route?: JourneyReadout, danger = false, field?: ExpeditionView): void {
    const b = this.brush;
    b.begin();
    const style = Object.hasOwn(STYLES, biome) ? STYLES[biome as keyof typeof STYLES] : undefined;
    if (this.entry && (seconds < this.entry.time || seconds - this.entry.time >= 1.04)) this.entry = undefined;
    if (this.entry && !danger) land(b, this.entry, seconds, quality > .45, this.reduced);
    if (allowsLights(route, this.mode, danger)) {
      guideFlight(b, route, center, seconds, quality > .45, this.reduced);
    }
    if (!style || quality < .4) { b.flush(); return; }
    if (field && !danger) gateStars(b, field, this.reduced);
    if (this.reduced) seconds = 0;
    const count = Math.floor(style.n * Math.min(1, quality) * (this.reduced ? .4 : 1));
    const autumn = biome === "frontier", leaves = autumn || biome === "forest", snow = biome === "ice";
    for (let i = 0; i < count; i++) {
      const d = this.dots[i];
      const a = seconds * (.73 + d.drift * .62) + d.phase * TAU;
      const t = part(d.phase + seconds * style.lift * (.19 + d.scale * .08));
      const u = d.x + seconds * style.drift * (.68 + d.drift * .5) + Math.sin(a) * (leaves ? .69 : .18);
      const v = d.z + .31 * Math.cos(a * 1.27) + .33 * Math.sin(a * .25);
      const x = u - Math.round((u - center.x) / 32) * 32;
      const z = v - Math.round((v - center.z) / 25) * 25;
      const near = (x - center.x) ** 2 + (z - center.z) ** 2;
      const blend = clamp((near - 4) * .12) * clamp((200 - near) * .016);
      const weight = Math.sin(t * Math.PI);
      const opacity = blend * weight * (.34 + .22 * d.drift);
      if (opacity < .035) continue;
      const y = .2 + 4.3 * t;
      const pigment = d.drift < .5 ? style.accent : style.tint;
      const size = .03 + .065 * d.scale;
      if (leaves && (i % (autumn ? 2 : 4) === 0)) {
        b.stamp(Shape.Petal, x, y, z, size * 1.85, size * (.46 + .32 * Math.cos(a)), .6 * Math.sin(a) - .4, pigment, opacity);
      } else if (snow) {
        b.stamp(i % 6 === 0 ? Shape.Snow : Shape.Dust, x, y, z, size * 1.26, size, a * .38, pigment, opacity * .8);
      } else {
        const shimmer = .68 + .3 * Math.sin(2.3 * a);
        b.stamp(Shape.Glow, x, y, z, size * 4.7, size * 4.3, 0, pigment, opacity * .65 * shimmer);
        b.stamp(biome === "ruins" ? Shape.Star : Shape.Dust, x, y, z, size, size * 1.24, a, pigment, opacity * shimmer);
      }
    }
    b.flush();
  }

  dispose() { this.brush.dispose(); }
}
