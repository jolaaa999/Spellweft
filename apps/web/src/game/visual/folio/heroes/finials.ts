import type { Animate, Knot, Tool, V } from "../sculpt";
import { bronze, gilt, gold, metal, mix, star, type Design } from "./forms";

/** 轮廓上的活动件与人物共享原有骨架和一次绘制。底座缝入帽子，不随末端一起摆动。 */
function plume(t: Tool, d: Design, hat: number): Animate {
  const at: V = [-.352, 1.569, -.067];
  t.use(hat).oval(at, [.069, .088, .074], gold, { ...metal, rows: 4, seg: 8 });
  const feather = t.joint(at, hat);
  t.use(feather);
  // 厚度在中脊两侧形成明暗不同的笔面，缺口向后掠。
  const rows = [0, .14, .26, .37, .49, .61, .64, .78, .86, 1];
  function vane(v: number, across: number): V {
    const bow = Math.sin(v * Math.PI), barb = .128 * bow ** .71;
    const slit = v === .61 && across < 0 || v === .37 && across > 0;
    const width = barb * (slit ? .4 : 1) * across;
    return [at[0] - .362 * v - .089 * bow + .56 * width,
      at[1] + .406 * v + .083 * bow + .63 * width - .013 * Math.abs(across) * bow,
      at[2] - .426 * v + .516 * width];
  }
  t.surface(4, rows.length - 1, (u, v) => vane(rows[Math.round(v * (rows.length - 1))], 2 * u - 1),
    (u, v) => {
      const base = u < .5 ? 0x67358c : 0xc0558b;
      const quill = mix(v < .18 ? d.fold : base, 0xffad52, .2 + .73 * v);
      return u === .5 ? gilt : mix(quill, 0xffedd0, Math.max(0, (v - .63) * 2.58));
    }, { sharp: .73, metal: .07 });
  const end = vane(1, 0);
  t.mark("plume", end);
  t.stem(rows.map((v): Knot => {
    const [x,y,z] = vane(v,0);
    return [x, y + .004, z, .014 * (1 - v)];
  }), gold, { ...metal, seg: 4 });
  return (p, m) => {
    const free = (1 - m.fall) * (1 - m.victory) * (m.reducedMotion ? .35 : 1);
    const wave = .039 * Math.sin(m.time * 3.37 + .4) + .07 * m.move * Math.cos(m.stride - .5);
    p.set(feather, [
      free * (wave - .227 * (m.clothPitch ?? 0) - .092 * m.dash),
      free * (.415 * (m.clothTwist ?? 0) + .078 * (m.stroke ?? 0)),
      free * (.052 * m.move + .16 * (m.landing ?? 0) - .128 * (m.rebound ?? 0)),
    ]);
  };
}

function chime(t: Tool, d: Design, side: number, at: V) {
  const [x,y,z] = at;
  const cx = x + side * .061, cz = z + .044;
  t.stem([[x,y,z,.015],[x + side * .054,y - .069,z + .023,.019],[cx,y - .144,cz,.014]], gold, { seg: 5 });
  t.lathe([[y - .271,.076,.074,cx,cz,bronze], [y - .248,.081,.075,cx,cz,gilt],
    [y - .222,.056,.056,cx,cz,d.coat], [y - .17,.05,.05,cx,cz,d.gem],
    [y - .148,.036,.036,cx,cz,gilt], [y - .133,.018,.018,cx,cz,bronze]],
    gold, { ...metal, sharp: .87, seg: 8 });
  const end: V = [cx, y - .287, cz];
  t.mark(side < 0 ? "leftChime" : "rightChime", end);
  t.oval(end,[.031,.04,.031],d.fire,{ seg: 6, rows: 3, glow: .32 });
}

function streamer(t: Tool, d: Design, side: number, at: V) {
  function edge(v: number, cross: number): V {
    const r = .044 + .081 * Math.sin(Math.PI * v);
    const twist = 3.05*v + .73 * side;
    return [at[0] + side * (.104 * v + .094 * Math.sin(v * 4)) + cross * r * Math.cos(twist),
      at[1] - .406*v + .087*Math.sin(v*6.25) + cross*r*Math.sin(twist)
        + v ** 7 * .119 * (1 - Math.abs(cross)),
      at[2] - .555*v - .017*Math.abs(cross) + cross*r*.48];
  }
  t.surface(6,11,(u,v)=>edge(v,2*u-1), (u,v) => {
    if (u === 0 || u === 1) return bronze;
    if (v > .84 || Math.abs(u - .5) > .29) return gilt;
    return mix(d.trim, d.velvet, .56 + .41 * Math.sin(7*v + 4*u));
  },{ sharp: .49 });
  const [x,y,z] = edge(.71,0);
  star(t,[x,y,z-.022],.046,.062,gilt,4,[-.4,Math.PI,.15*side]);
  t.mark(side < 0 ? "leftRibbon" : "rightRibbon", edge(1,0));
}

export function ornaments(t: Tool, design: Design, hat: number): Animate {
  if (design.kind === "ember") return plume(t, design, hat);
  const frost = design.kind === "frost";
  const pins = [-1,1].map(side => {
    const at: V = frost ? [side * .554,1.29,.154] : [side * .483,1.56,-.212];
    t.use(hat).oval(at, [.044,.055,.052], gilt, { ...metal, seg: 6, rows: 4 });
    const id = t.joint(at, hat);
    t.use(id);
    if (frost) chime(t,design,side,at);
    else streamer(t,design,side,at);
    return { id, side };
  });
  return (p, m) => {
    const free = (1 - m.fall) * (1 - m.victory) * (m.reducedMotion ? .35 : 1);
    for (const {id,side} of pins) {
      const turn = m.clothTwist ?? 0, toss = m.clothPitch ?? 0;
      const swing = .06*Math.sin(m.time*3.2 + side) + side*.15*m.move*Math.sin(m.stride - .75);
      const roll = (.13+.1*(m.landing ?? 0))*side - .31*turn + .077*(m.stroke ?? 0);
      if (frost) p.set(id,[free*(swing + .26*toss + .27*m.dash),0,free*roll]);
      else p.set(id,[free*(.12+swing+.32*toss+.12*m.move+.18*m.dash),
        free*(.52*turn-.13*side),free*(.071*side+.53*roll)]);
    }
  };
}
