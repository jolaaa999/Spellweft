import { Shape, type InkBatch } from "../../../vfx/weave/InkBatch";
import { BRASS, crest, LIGHT } from "../../relics/crest";
import { RELICS } from "../../relics/catalog";
import type { ExpeditionBiome } from "../types";
import { VIGIL_BEATS, type VigilFrame } from "../vigil/types";
import { FULL, MINT } from "../wards/view/brush";

const PI = Math.PI;
const SHADOW = 0x19304b;
const tones = new Map(RELICS.map(item => [item.id, Number.parseInt(item.color.slice(1), 16)]));
const shards: Record<ExpeditionBiome, Shape> = {
  forest: Shape.Petal, mine: Shape.Crystal, fungal: Shape.Pearl,
  ice: Shape.Needle, ruins: Shape.Clasp, abyss: Shape.Crescent,
};
const sides = [-1, 1];

export interface Ornament {
  ink: InkBatch;
  frame: VigilFrame;
  quality: number;
  reduced: boolean;
  time: number;
  opacity: number;
}

/** 三枚冕尖按顺时针逐次升起。顶端的当地徽记和原猎场、遗物的造型成对。 */
function spire(p: Ornament, slot: number, tone: number) {
  const { ink, frame: f, time, reduced } = p;
  const north = slot === VIGIL_BEATS;
  const angle = FULL * slot / VIGIL_BEATS;
  const dx = Math.sin(angle), dz = Math.cos(angle);
  const lit = f.beats >= slot;
  const filling = !lit && slot === f.beats + 1;
  const amount = lit ? 1 : filling ? f.progress : 0;
  const scale = north ? 1 : .64;
  const glint = reduced ? 0 : f.flash * (slot === f.beats ? 1 : .26);
  const lift = north ? .87 + .41 * amount : .47 + .37 * amount;
  const wave = reduced ? 0 : Math.sin(time * 2 + angle) * (f.inside ? .054 : .022);
  const y = lift + wave + glint * .29;
  const x = f.x + dx * (f.radius + .235);
  const z = f.z + dz * (f.radius + .235);
  const tint = lit ? BRASS : filling ? MINT : tone;
  const opacity = north || lit ? .96 : filling ? .82 : .55;
  const height = scale * (.28 + .21 * amount);
  // 冕尖在阵外，靠近玩家的一侧只放低矮的宝石，给攻击方向与角色轮廓留出空间。
  for (const side of sides) {
    const ax = x + side * dz * scale * .86, az = z - side * dx * scale * .86;
    const bx = x + side * dz * scale * .57, bz = z - side * dx * scale * .57;
    ink.line(ax, .16, az, x, y, z, .025, .065, tone, opacity * .37, tint, opacity);
    ink.line(ax, .16, az, bx, y + .06, bz, .046, .017, BRASS, opacity, LIGHT, opacity);
    ink.line(bx, y + .06, bz, x, .162, z, .017, .045, tint, opacity, BRASS, opacity * .56);
    ink.stamp(Shape.Crystal, bx, y + .093, bz, scale * .062, height * .42, -.3*side, LIGHT, opacity);
    if (p.quality >= .5) {
      ink.stamp(Shape.Petal, ax, .214, az, scale * .24, .078, .57 * side, tint, opacity);
      ink.stamp(Shape.Star, bx, y + .13, bz, height * .37, height * .57, 0, tint, opacity);
    }
  }
  if (north) {
    crest(ink, f.biome, tone, x, y, z, .425 + .085 * amount, .98, time, p.quality >= .5);
  } else {
    ink.stamp(Shape.Glow, x, y, z, .53, .55, 0, tint, opacity * .68);
    ink.stamp(Shape.Crystal, x, y, z, .172, .31, 0, BRASS, opacity);
    ink.stamp(Shape.Crystal, x, y, z, .128, .231, 0, lit ? LIGHT : SHADOW, opacity);
    if (lit || filling) ink.stamp(Shape.Star, x, y, z, .18, .28, wave, tint, opacity);
  }
}

/** 不让辉光沿整圈齐闪。金边过处，阵外长出半圈向外的叶、短冰棱或浪花。 */
function garden(p: Ornament, tone: number) {
  const { ink, frame: f, time, reduced, quality } = p;
  const n = quality > .8 ? 36 : quality > .4 ? 24 : 12;
  const high = quality > .8;
  const step = FULL / n;
  const mask = f.omens.length ? .36 : 1;
  const growth = f.beats + f.progress;
  const t = reduced ? 0 : time;
  const glyph = shards[f.biome];
  for (let i = 0; i < n; i++) {
    const sector = (i + .5) * VIGIL_BEATS / n;
    const a = (i + .5) * step;
    const edge = Math.min(1, Math.max(0, (growth - sector) * 7 + .42));
    const dx = Math.sin(a), dz = Math.cos(a);
    const twist = i % 2 ? 1 : -1;
    const rise = reduced ? 0 : .5 + .5 * Math.sin(2.56 * t + a * 6);
    const r = f.radius + .182 + edge * .072;
    const x = f.x + dx * r, z = f.z + dz * r;
    const grow = edge * (.83 + .34 * rise);
    const w = .14 + grow * .19;
    const tint = edge > .5 ? tone : MINT;
    const opacity = (.37 + .52 * edge) * mask;
    const heading = PI / 2 - a + twist * (.28 + .24 * rise);
    ink.stamp(glyph, x, .132, z, w, w * .51, heading, tint, opacity, true);
    if (quality < .5 || !edge) continue;
    const h = .16 + (.32 + .52 * rise) * edge;
    const u = x + dx * .21 + dz * twist * .091, v = z + dz * .21 - dx * twist * .091;
    ink.line(x, .126, z, u, h, v, .051, .012, tone, .51 * opacity, LIGHT, opacity);
    ink.stamp(Shape.Crystal, u, h, v, .047, .091, heading, LIGHT, opacity);
    if (high && i % 2) ink.stamp(Shape.Star, u, h, v, .134, .211, twist * .38, tint, .86 * opacity);
  }
}

/** 蓄满时向阵外抛出一簇弧形飞屑，第三拍再打开第二层。轨迹只由当次反馈的进度决定。 */
function release(p: Ornament, tone: number) {
  const { ink, frame: f, quality } = p;
  if (p.reduced || f.flash <= 0 || !f.beats) return;
  const final = f.beats === VIGIL_BEATS;
  const n = quality > .8 ? 24 : quality > .4 ? 15 : 9;
  const t = 1 - f.flash;
  const tint = f.result === "blocked" ? BRASS : f.result === "evaded" ? MINT : tone;
  for (let i = 0; i < n; i++) {
    const a = (i + .5 * f.rank) * FULL / n;
    const dx = Math.sin(a), dz = Math.cos(a);
    const drift = (i % 3 - 1) * t * .65;
    const push = (final ? 1.26 : .63) + (i % 5) * .14;
    const r = f.radius + .15 + t * push;
    const h = (final ? 1.82 : .95) * (.54 + (i % 7) * .077);
    const y = .17 + 4 * h * t * (1 - t);
    const x = f.x + dx * r + dz * drift, z = f.z + dz * r - dx * drift;
    const w = (final ? .187 : .131) * (.67 + .45 * f.flash);
    if (quality >= .5) {
      const prior = Math.max(0, t - .115);
      const behind = (t - prior) * push;
      ink.line(x - dx * behind, .17 + 4 * h * prior * (1 - prior), z - dz * behind, x, y, z,
        .016, .05, tone, .07 * f.flash, LIGHT, .96 * f.flash);
    }
    ink.stamp(shards[f.biome], x, y, z, w, w * .58, a - t * 4, tint, .94 * f.flash);
    if (final) {
      const d = f.radius + .31 + t * push * .51;
      ink.stamp(Shape.Star, f.x + dx*d, y*.57, f.z + dz*d, w*.92, w*1.56, a, LIGHT, .88*f.flash);
    }
  }
}

export function paintCrown(p: Ornament) {
  const tone = tones.get(p.frame.biome) ?? MINT;
  const ink = p.ink;
  ink.begin();
  ink.gain = p.opacity * (p.reduced ? .81 : 1);
  garden(p, tone);
  for (let slot = 1; slot <= VIGIL_BEATS; slot++) spire(p, slot, tone);
  release(p, tone);
  ink.flush();
}
