import type { Scene } from "@babylonjs/core";
import { surfaceCenter, surfaceKey, type SurfaceCell, type SurfaceKind } from "@spellweft/combat-core";
import { InkBatch, Shape } from "../../../vfx/weave/InkBatch";
import { SurfaceGround } from "./SurfaceGround";

const TONES: Record<SurfaceKind, number> = {
  water: 0x64e8ff, oil: 0xe1a2ff, venom: 0xc8ff50, resin: 0xffbf50,
  current: 0x7affff, rime: 0xa2fcff, steam: 0xf4ffff,
  blaze: 0xff8b22, fume: 0xfe76ff, crystal: 0xffce86,
};
type Cells = ReadonlyMap<string, Readonly<SurfaceCell>>;
const fract = (x: number) => x - Math.floor(x);
const TAU = Math.PI * 2;

function emit(batch: InkBatch, cells: Cells, c: Readonly<SurfaceCell>, time: number, quality: number) {
  // 纹理相位独立于战斗 RNG。读档与暂停首帧直接通过格心、编号、模拟时钟重现。
  const seed = fract(Math.sin(c.x * 46.15 + c.z * 31.97 + c.id * 13.3) * 4654.37);
  const kind = c.kind;
  // 一至三格的小落点保留材质动作。满池仍按同一份稳定种子裁掉装饰。
  const sparse = cells.size < 4;
  const detail = cells.size > 42 ? .48 : cells.size > 16 ? .7 : 1;
  if (!sparse && seed > (.36 + quality * .64) * detail) return;
  const life = Math.min(1, (c.expiresAt - time) * 3.75);
  if (life <= 0) return;
  const age = Math.max(0, time - c.bornAt);
  const tone = TONES[kind];
  const cx = surfaceCenter(c.x), cz = surfaceCenter(c.z);
  const x = cx + 0.14 * Math.cos(seed * 40), z = cz + .15 * Math.sin(seed * 21);
  const phase = fract(seed * 7 + age * 1.25), pulse = Math.sin(phase * Math.PI);
  const a = life * life * (3 - 2 * life) * (.74 + .26 * pulse);
  const gust = Math.sin(time * 3.7 + x * 1.85 + z) * .095;
  if (age < .45 && seed < .48) {
    const t = age / .45, theta = seed * 57;
    const height = .08 + (1 - t) * t * (1.8 + 4 * seed);
    batch.stamp(Shape.Pearl, x + t * .52 * Math.cos(theta), height, z + t * .52 * Math.sin(theta),
      .045 + .075 * (1 - t), .064, theta, tone, a * (1 - t));
  }
  if (kind === "blaze" || kind === "fume") {
    const fire = kind === "blaze";
    const ember = fire ? 0xff4514 : 0xaa22f4;
    const hot = fire ? (seed < .47 ? 0xffbc28 : 0xff7921) : 0xfc6acf;
    const wind = .15 * Math.sin(time * 4.1 + cx * 1.7 + cz) + .20 * Math.sin(time * 2.25 + cz);
    const spread = fract(seed * 14.7);
    const flicker = fract(time * (1.32 + spread * .85) + seed * 5.3);
    const breathe = Math.sin(flicker * Math.PI);
    const rise = (.155 + .44 * spread) * (.46 + .66 * breathe);
    const angle = 1.35 - wind + gust * 2.25;
    // 不把格心逐个标成火把。连续的底火、错开的火尖和飘散余烬各用自己的节奏。
    batch.stamp(Shape.Glow, x, .10, z, .63, .61, 0, ember, a * (fire ? .51 : .32), true);
    if (seed < (fire ? .67 : .37) || sparse) {
      const height = rise * (fire ? 1 : .78);
      batch.stamp(Shape.Plume, x + height * Math.cos(angle), .075 + height * batch.upY, z + height * batch.upZ,
        height, .15 + .13 * breathe, angle, hot, a * (.59 + .40 * breathe), false, flicker);
    }
    if (!fire && seed < .78) {
      // 离地后由紫红过渡至浅绿，留出敌人的轮廓与血条。
      const r = .29 + phase * .46;
      batch.stamp(Shape.Mist, x + wind * phase, .14 + .78 * phase, z - .26 * phase,
        r, r * .84, .13 + gust * 2, phase < .52 ? 0xcb42fe : 0x99e777, a * pulse * .64);
    }
    if (quality > .35 && seed < (fire ? .49 : .36)) {
      const drift = .25 * Math.sin(time * 2 + seed * 16) + .28 * phase;
      batch.stamp(fire ? Shape.Thread : Shape.Pearl, x + drift + gust, .23 + phase * (1.11 + spread),
        z + .12 * Math.cos(time * 2.93 + x), fire ? .07 : .046, fire ? .021 : .049,
        angle - .4 * Math.cos(time * 2 + seed * 16), fire ? 0xffd775 : 0xc9ff55, a * pulse);
    }
  } else if (kind === "current") {
    const next = cells.get(surfaceKey(c.x + 1, c.z))?.kind === kind ? 1 :
      cells.get(surfaceKey(c.x, c.z + 1))?.kind === kind ? 2 : 0;
    if (next && (seed < .76 || sparse)) {
      const ex = next === 1 ? surfaceCenter(c.x + 1) : cx, ez = next === 2 ? surfaceCenter(c.z + 1) : cz;
      const flick = Math.sin(Math.floor(time * 14 + seed * 6) * 2.13);
      const mx = (cx + ex) * .5 + .085 * flick, mz = (cz + ez) * .5 - .11 * flick;
      batch.line(cx, .105, cz, mx, .18 + .11 * flick, mz, .032, .069, 0x7abaff, a, 0xf3ffff);
      batch.line(mx, .18 + .11 * flick, mz, ex, .105, ez, .07, .024, 0xf3ffff, a, 0x54fbff);
    }
    if (!next && sparse) batch.stamp(Shape.Bolt, cx, .13, cz, .22, .16, .4 + gust, tone, a * .83, true);
    else if (pulse > .85) batch.stamp(Shape.Star, x, .22 + .25 * phase, z, .22, .19, phase * 2, tone, a * .82);
  } else if (kind === "rime" || kind === "crystal") {
    if (sparse || seed < .43 || !cells.has(surfaceKey(c.x, c.z - 1))) {
      const height = (.12 + seed * .34) * Math.min(1, age * 7 + .4) * life;
      const turn = 1.05 + .91 * Math.cos(17 * seed);
      batch.stamp(Shape.Crystal, x, .075 + height * .55, z, height, .09, turn, tone, a * .91);
      batch.stamp(Shape.Crystal, x - .04, .09 + height * .46, z, height * .65, .037, turn, 0xffffff, a * .78);
    }
    if (pulse > .88) batch.stamp(Shape.Star, x, .16, z, .14, .17, seed * TAU, 0xffffff, a * (pulse - .88) * 6);
  } else if (kind === "steam") {
    batch.stamp(Shape.Mist, x + gust * 3, .28 + phase * 1.2, z, .3 + .4 * phase, .38,
      gust, tone, pulse * a * .49);
    batch.stamp(Shape.Dust, x - gust * 3, .38 + phase * .96, z, .10, .08, seed * TAU, tone, pulse * a * .53);
  } else if (sparse || seed < .38) {
    // 清水起涟漪，黏稠的油/毒/脂从内部泛出气泡。
    const r = kind === "water" ? .13 + .27 * phase : .059 + pulse * .07;
    batch.stamp(Shape.Circle, x, .084, z, r, r, 0, tone, a * pulse * .72, true);
    if (kind !== "water") batch.stamp(Shape.Pearl, x + .01, .1 + .26 * phase, z, .053, .064, 0, tone, a * pulse);
  }
}

/** 没有介质时不创建 GPU 资源，出现介质时只增加两次批量绘制。 */
export class SurfaceView {
  private ground?: SurfaceGround;
  private sparks?: InkBatch;
  private visible = false;
  private lastTime = -1;
  private lastQuality = -1;

  constructor(private readonly scene: Scene) {}

  update(cells: Cells, time: number, quality: number) {
    if (!cells.size) {
      if (this.visible) this.reset();
      return;
    }
    if (this.visible && this.lastTime === time && quality === this.lastQuality) return;
    this.lastTime = time;
    this.lastQuality = quality;
    this.visible = true;
    const ground = this.ground ??= new SurfaceGround(this.scene);
    const sparks = this.sparks ??= new InkBatch(this.scene, 1280, "vfx.surface.sparks");
    ground.draw(cells.values(), time);
    sparks.begin();
    for (const cell of cells.values()) emit(sparks, cells, cell, time, quality);
    sparks.flush();
  }

  get quads() { return this.sparks?.quads ?? 0; }

  reset() {
    this.visible = false;
    this.ground?.draw([], 0);
    this.sparks?.begin();
    this.sparks?.flush();
  }

  dispose() {
    this.ground?.dispose();
    this.sparks?.dispose();
    this.ground = undefined;
    this.sparks = undefined;
    this.visible = false;
  }
}
