import { Shape } from "../../../vfx/weave/InkBatch";
import { fleck, HONEY, PAPER, PEACH, rise, TURN, type Brush } from "./brush";

const G = 21;
const FLOOR = .105;

/** 初速以米/秒计。解析求出首次触地、反弹顶点和再次落地，最后沿地面摩擦滑停。 */
export function chipMotion(height: number, lift: number, speed: number, elapsed: number) {
  const t = Math.max(0, elapsed);
  const contact = Math.sqrt(lift * lift + 2 * G * height);
  const hit = (contact + lift) / G;
  if (t < hit) {
    return { y: height + (lift - G * t * .5) * t, reach: speed * t, hit, landed: false };
  }
  const bounce = .31 * contact, flight = 2 * bounce / G;
  const age = t - hit;
  const air = Math.min(age, flight);
  const slide = Math.min(.16, age - air);
  return {
    y: age >= flight ? 0 : Math.max(0, bounce - G * .5 * air) * air,
    reach: speed * (hit + .51 * (air + .66 * slide * (1 - slide / .32))),
    hit, landed: age >= flight,
  };
}

/** 胸腔崩裂、双膝落地是两次独立抛射。后者更贴地，速度主要向外。 */
function burst({ ink, frame: f, detail }: Brush, ground: boolean, count: number) {
  const base = f.time - (ground ? .5 * f.duration : 0);
  if (base < 0) return;
  const seed = f.seed ^ (ground ? 1759 : 971);
  for (let i = 0; i < count; i++) {
    const n = 8 * i;
    const t = base - fleck(seed,n) * (ground ? .085 : .18);
    if (t < 0) continue;
    const a = 2.399963 * i + .5 * fleck(seed,n+1);
    const height = ground ? .05 : 1.75 + .44 * fleck(seed,n+2);
    const lift = (ground ? 1.5 : 2.6) + (ground ? 2.9 : 4.2) * fleck(seed,n+3);
    const speed = (ground ? 2.65 : 1.68) + 3.29 * fleck(seed,n+4);
    const part = chipMotion(height, lift, speed, t);
    const fade = rise(0,.032,t) * (1 - rise(.04,.43,t-part.hit));
    if (fade < .01) continue;
    const dx = Math.cos(a), dz = Math.sin(a);
    const radius = (ground ? .74 : .24) + part.reach;
    const x = f.origin.x + radius*dx, z = f.origin.z + radius*dz;
    const y = part.y + FLOOR;
    const tint = i % 5 === 0 ? 0xffe4a7 : i % 3 ? HONEY : PEACH;
    const size = (.075 + fleck(seed,n+5) * .158) * (ground ? .72 : 1);
    const spin = a + Math.min(t, part.hit + .19) * (7 + 8 * fleck(seed,n+6));
    if (detail && part.y < 1.2) {
      ink.stamp(Shape.Petal,x,.069,z,size*1.1,size*.45,a,0x1c1739,.5*fade*(1-part.y/1.2),true);
    }
    if (detail && !part.landed && i % 3 !== 0) {
      const dt = Math.min(.056,t);
      const prior = chipMotion(height, lift, speed, t - dt);
      const span = part.reach - prior.reach;
      ink.line(x-span*dx,prior.y+FLOOR,z-span*dz,x,y,z,.009,size*.31,PEACH,0,tint,.86*fade);
    }
    const length = part.landed ? .8 : 1.08;
    ink.stamp(Shape.Crystal,x,y,z,length*size,.44*size,part.landed ? a : spin,tint,fade,part.landed);
    if (detail === 2 && Math.abs(t - part.hit) < .058 && i % 2 === 0) {
      ink.stamp(Shape.Star,x,y,z,.37,.19,a,PAPER,fade);
    }
  }
}

function tremor({ ink, frame: f, detail }: Brush) {
  const t = (f.progress - .5) / .31;
  if (t < 0 || t >= 1) return;
  const fade = 1 - rise(.28,1,t);
  const r = 1.12 + 4.21*(1-(1-t)**3);
  const { x,z } = f.origin;
  ink.stamp(Shape.Dust,x,.116,z,r*1.08,r*1.08,t*.22,0xe58452,.83*fade,true);
  ink.stamp(Shape.Circle,x,.139,z,r,r,0,HONEY,.94*fade,true);
  ink.stamp(Shape.Seal,x,.146,z,.83*r,.83*r,-.18*t,PAPER,.59*fade,true);
  const n = detail === 2 ? 24 : detail === 1 ? 16 : 8;
  for (let i = 0; i < n; i++) {
    const a = TURN * i / n;
    const radius = r + .12*Math.cos(a*8);
    ink.stamp(Shape.Crystal,x+radius*Math.cos(a),.153,z+radius*Math.sin(a),
      .23 + .19*(i%2), .083,a,i%2?PEACH:PAPER,.91*fade,true);
  }
}

export function shatter(p: Brush) {
  const { frame: f, ink, detail } = p;
  if (f.reduced || f.progress > .984) return;
  const { x,z } = f.origin;
  const t = f.progress;
  const flash = (.42 + .58*rise(0,.042,t)) * (1 - rise(.058,.295,t));
  const y = 1.94 - .63*rise(.15,.4,t);
  ink.stamp(Shape.Glow,x,y,z,2.65,2.54,0,HONEY,.91*flash);
  ink.stamp(Shape.Star,x,y,z,2.3,1.64,-.13,0xffd896,.94*flash);
  ink.stamp(Shape.Star,x,y,z,.63,2.51,.55,PAPER,.82*flash);
  tremor(p);
  burst(p,false,detail === 2 ? 42 : detail === 1 ? 26 : 13);
  burst(p,true,detail === 2 ? 26 : detail === 1 ? 16 : 8);
}
