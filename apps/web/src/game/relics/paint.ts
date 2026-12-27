import type { CombatState, Vec3 } from "@spellweft/combat-core";
import { Shape, type InkBatch } from "../../vfx/weave/InkBatch";
import { clearance, arc, FULL } from "../expedition/wards/view/brush";
import { BRASS, LIGHT, crest } from "./crest";
import { traceRelic } from "./flight";
import { RELICS } from "./catalog";
import { chargeOf, delay, remaining, type Carrier, type Flash } from "./state";

const tones = new Map(RELICS.map(r => [r.id, Number.parseInt(r.color.slice(1), 16)]));
const PI = Math.PI;
interface Paint {
  ink: InkBatch;
  player: Vec3;
  tone: number;
  rich: boolean;
  motion: boolean;
  t: number;
}

function companion(p: Paint, c: Carrier, charge: number, flare: number) {
  const { ink, player, tone, t, rich } = p;
  // 星灵在织者左侧。浮印留在右上肩，跟随真实身位，避开脚下预警。
  const x = player.x + 1.045 + .052 * Math.sin(t * 1.62);
  const y = player.y + 1.16 + .094 * Math.sin(t * 2.9);
  const z = player.z + .34;
  const light = .55 + .31 * charge;
  const radius = .25 + .013 * c.rank + .09 * flare;
  crest(ink, c.id, tone, x, y, z, radius, light, t, rich);
  for (let n = 0; n < c.rank; n++) {
    const a = PI + (n - (c.rank - 1) * .5) * .53;
    const d = radius * 1.41;
    const filled = charge * c.rank > n;
    ink.stamp(Shape.Crystal, x + d * Math.sin(a), y + d * Math.cos(a) * ink.upY, z + d * Math.cos(a) * ink.upZ,
      .045, .087, -a, filled ? LIGHT : BRASS, filled ? .93 : .39);
  }
  if (!rich || !p.motion || !flare) return;
  for (let i = 0; i < 5; i++) {
    const a = t * 2 + i * FULL / 5;
    const r = .72 - .36 * flare;
    ink.stamp(Shape.Star, x + Math.sin(a) * r, y + Math.cos(a) * r * ink.upY,
      z + Math.cos(a) * r * ink.upZ, .072, .115, a, tone, .8 * flare);
  }
}

function bloom(p: Paint, at: Vec3, yaw: number, t: number, opacity: number) {
  const { ink, rich, tone } = p;
  const r = .28 + 1.42 * t;
  ink.stamp(Shape.Blossom, at.x, .122, at.z, r, r, -yaw, tone, .58 * opacity, true);
  for (let i = 0; i < 6; i++) {
    const angle = yaw + i * PI / 3;
    const dx = Math.sin(angle), dz = Math.cos(angle);
    const x = at.x + dx * r, z = at.z + dz * r;
    const a = clearance(p.player, x, z) * opacity;
    const height = .24 + (rich ? .93 : .54) * Math.sin(PI * t);
    ink.stamp(Shape.Petal, x, height, z, .34, .16, PI / 2 - angle + t * 2, tone, a * .95);
    if (rich) {
      ink.line(at.x + .51 * r * dx, height * .55, at.z + .51 * r * dz, x, height, z,
        .012, .041, BRASS, .09 * a, tone, .91 * a);
      ink.stamp(Shape.Star, x, height + .09, z, .13, .23, angle + t, LIGHT, a);
    }
  }
}

function sparks(p: Paint, f: Flash, t: number, opacity: number) {
  const { ink, tone, rich } = p;
  const centre = f.target;
  const scale = .42 + t * 1.06;
  for (let i = 0; i < (rich ? 9 : 5); i++) {
    const a = f.yaw + i * FULL / (rich ? 9 : 5);
    const d = scale * (1 + .13 * (i % 3));
    const dx = Math.sin(a), dz = Math.cos(a);
    const x = centre.x + dx * d, z = centre.z + dz * d;
    const y = .32 + (.45 + i % 4 * .19) * Math.sin(PI * t);
    const v = opacity * clearance(p.player, x, z);
    ink.stamp(Shape.Crystal, x, y, z, .24, .074, a * 2 + t * 5, i % 2 ? tone : BRASS, v);
    if (rich) ink.line(centre.x + dx * d * .52, .17, centre.z + dz * d * .52,
      x, y, z, .074, .009, tone, .42 * v, LIGHT, v);
  }
  ink.stamp(Shape.Dust, centre.x, .13, centre.z, scale * 1.4, scale * 1.4, .6, tone, .47 * opacity, true);
}

function fan(p: Paint, f: Flash, t: number, opacity: number, ice: boolean) {
  const { ink, tone, rich } = p;
  const count = ice ? 5 : 3;
  for (let i = 0; i < count; i++) {
    const a = f.yaw + (i - (count - 1) / 2) * (ice ? .235 : .69);
    const d = .77 + 1.53 * t;
    const x = f.origin.x + d * Math.sin(a), z = f.origin.z + d * Math.cos(a);
    const y = .91 + Math.sin(PI * t) * (.4 + .16 * (i % 2));
    const v = opacity * clearance(p.player, x, z);
    if (ice) {
      ink.stamp(Shape.Crystal, x, y, z, .43, .093, PI / 2 - a, tone, v * .87);
      if (rich) ink.stamp(Shape.Snow, x, y + .2, z, .152, .152, a + t * 2.7, LIGHT, v * .81);
    } else {
      ink.stamp(Shape.Pearl, x, y, z, .179, .18, 0, LIGHT, v);
      for (const side of [-1, 1]) {
        const spread = .15 + .085 * Math.cos(11 * t + i);
        ink.stamp(Shape.Petal, x + side * spread, y + .089, z, .24, .134, side * .72, tone, v);
        if (rich) ink.stamp(Shape.Pearl, x + side * .105, y + .055, z, .11, .09, .35, BRASS, v * .82);
      }
    }
    if (rich) ink.line(x, y, z, x - .85 * Math.sin(a), .63, z - .85 * Math.cos(a),
      .034, .005, tone, v, tone, .042);
  }
}

function chime(p: Paint, f: Flash, t: number, opacity: number) {
  const { ink, tone, rich } = p;
  const c = f.second ? f.target : f.origin;
  const n = f.second ? 3 : 2;
  for (let i = 0; i < n; i++) {
    const r = .8 + t * 1.25 + i * .29;
    const a = f.yaw - 1 + i * .06;
    arc(ink, c, r, .39 + i * .21, a, 2 - i * .12, rich ? 11 : 6,
      .05 - i * .008, i % 2 ? LIGHT : tone, (.9 - i * .18) * opacity);
    for (const end of [a, a + 2 - i * .12]) {
      ink.stamp(Shape.Crystal, c.x + Math.sin(end) * r, .42 + i * .21, c.z + Math.cos(end) * r,
        .08, .195, t * 2 - end, BRASS, .84 * opacity);
    }
  }
}

function undertow(p: Paint, at: Vec3, t: number, opacity: number) {
  const { ink, tone, rich } = p;
  // 三圈断开的螺旋收进涡心。内里保留负形，让危险区域和法阵的实际外沿可读。
  const steps = rich ? 12 : 7;
  for (let j = 0; j < 3; j++) {
    const base = j * FULL / 3 + t * 2.7;
    let x = at.x, z = at.z, h = 0, joint = -1;
    for (let i = 0; i <= steps; i++) {
      const phase = i / steps, a = base + 2.27 * phase;
      const radius = .21 + (1 - t * .61) * phase * 2.18;
      const u = at.x + Math.sin(a) * radius, v = at.z + Math.cos(a) * radius;
      const y = .18 + .74 * (1 - phase);
      if (i) {
        const before = ink.quads;
        const w = .052 * phase;
        ink.line(x, h, z, u, y, v, .008 + w, .01 + w, tone, opacity * .43, tone, opacity * .69, joint);
        joint = ink.quads === before ? -1 : before;
      }
      x = u; h = y; z = v;
    }
    ink.stamp(Shape.Star, x, h, z, .195, .34, base, LIGHT, opacity);
  }
}

export function paint(ink: InkBatch, s: CombatState, c: Carrier, quality: number, motion: boolean) {
  const rich = quality >= .5;
  const p: Paint = { ink, rich, motion, player: s.player.position, tone: tones.get(c.id)!, t: motion ? s.time : 0 };
  const f = c.flash;
  const elapsed = f ? s.time - f.at : Infinity;
  const life = c.id === "abyss" ? .72 : .54;
  const phase = Math.max(0, Math.min(1, elapsed / life));
  const fade = Math.min(1, (1 - phase) * 1.9);
  companion(p, c, chargeOf(c, remaining(c, s.time)), motion ? fade : 0);

  if (rich && motion) traceRelic(ink, s, c, p.tone);
  // 花种和待发钟摆从战斗存档重绘，不能依赖已经消费完的 dash/cast 事件。
  if (c.pending && c.last !== null) {
    const { x, z } = c.pending;
    const fill = Math.min(1, (s.time - c.last) / delay(c));
    const radius = motion ? .26 + .19 * fill : .38;
    const weight = .37 + .54 * clearance(p.player, x, z);
    crest(ink, c.id, p.tone, x, .57, z, radius, weight, p.t, rich);
    arc(ink, c.pending, .63, .09, 0, FULL * fill, rich ? 18 : 10, .038, p.tone, .75 * weight);
  }
  if (!f || !fade || (c.id === "forest" && !f.second)) return;
  const t = motion ? 1 - (1 - phase) * (1 - phase) : .48;
  const alpha = fade * (motion ? .93 : .57);
  switch (c.id) {
    case "forest":
      bloom(p, f.origin, f.yaw, t, alpha);
      if (f.origin.x !== f.target.x || f.origin.z !== f.target.z) bloom(p, f.target, f.yaw + PI / 6, t, alpha);
      break;
    case "mine": sparks(p, f, t, alpha); break;
    case "fungal": fan(p, f, t, alpha, false); break;
    case "ice": fan(p, f, t, alpha, true); break;
    case "ruins": chime(p, f, t, alpha); break;
    case "abyss": undertow(p, f.origin, t, alpha); break;
  }
}
