import type { Tool, V } from "../sculpt";
import { type Design, bronze, fur, gilt, gold, jewel, metal, mix, star, tau } from "./forms";

function mantle(t: Tool, d: Design): V {
  const frost = d.kind === "frost";
  const heights = [0, .13, .305, .49, .64, .784, .858, .895, .94, 1, 1.018];
  const cloth = (u: number, v: number, offset = 0): V => {
    const s = 2 * u - 1;
    const cut = Math.max(0, 1 - Math.abs(s) * 8) * (frost ? 0.055 : 0.162);
    const flute = Math.cos(4 * tau * u - .62 * v);
    const edge = .054 * Math.abs(s) ** 3 + (frost ? .037 : .061) * flute + cut;
    const width = (frost ? 0.26 : 0.225) + (frost ? 0.366 : 0.392) * v ** 1.3;
    return [s * width + 0.027 * Math.sin(3.7 * v) * v,
      0.91 - (frost ? 0.634 : 0.686) * v + edge * v ** 3,
      -.127 - .478 * v ** 1.31 + (.127 + .206 * v) * s * s
        + (.011 + .056 * v) * flute - offset];
  };
  t.surface(32, heights.length - 1, (u, v) => cloth(u, heights[Math.round(v * (heights.length - 1))]), (u, v) => {
    const k = Math.round(v * (heights.length - 1));
    const height = heights[k];
    const pleat = .5 - .5 * Math.cos(4 * tau * u - .62 * height);
    const inset = frost ? 0x73d4ec : 0xd691e7;
    const reflected = frost ? 0x2e6da4 : 0x9a4263;
    // 大片明暗跟着真实折面走。下摆是宽色织边、阴折和窄金线。
    if (k === 10) return bronze;
    if (k === 9) return mix(0xca7424, gilt, .14 + .86 * pleat);
    if (k === 8) return mix(d.lining, reflected, .63 * pleat);
    if (k === 7) return mix(d.fold, inset, .41 + .49 * pleat);
    if (k === 6) return mix(d.fold, d.trim, frost ? .09 : .52 * pleat);
    const depth = Math.abs(u-.5) * 2;
    const dye = mix(d.fold, d.coat, .21 + .64 * height + .17 * depth);
    return mix(dye, d.velvet, (.12 + .64 * pleat * pleat) * height);
  }, { sharp: .32 });
  // Sew the decoration directly to the drape, following its folds even at the hem.
  for (const s of [-1, 1]) {
    // 将金线从暗处的肩口引向外侧的明褶。底端落在织边上，避开中心徽记。
    t.surface(1, 9, (u, v) => cloth(.5 + s * (.075 + .29 * v + .022 * u),
      .19 + .69 * v, .017), (u, v) => mix(bronze, frost ? d.fire : gilt, .24 + .5 * u + .3 * v), metal);
    t.surface(1, 9, (u, v) => cloth(.5 + s * (.494 - u * .022), v, .008),
      (u, v) => mix(0xab5529, gold, .29 + .61 * v - .14 * u), metal);
  }
  const points = frost ? 6 : 4;
  const rim = [1, .84, .61, .45, 0];
  const enamel = [d.fold, frost ? d.fire : gilt, frost ? 0x72cae1 : gold, d.gem, d.fire];
  t.surface(points * 2, 4, (u, v) => {
    const r = rim[Math.round(4 * v)] * (Math.round(points * 2 * u) % 2 ? .42 : 1);
    return cloth(.5 + .155 * r * Math.sin(tau * u), .64 - .218 * r * Math.cos(tau * u), .024 + .047 * v);
  }, (_, v) => enamel[Math.round(v * 4)], { sharp: .69, metal: .36, glow: .105 });
  for (const s of [-1, 1]) {
    const [x, y, z] = cloth(.5 + s * .348, .81, .032);
    star(t, [x, y, z], .057, .078, frost ? d.fire : gilt, points, [-.53, Math.PI - s * .5, 0]);
  }
  return cloth(.25, 1);
}

function scarfEnds(t: Tool, d: Design): V {
  let edge: V = [0,0,0];
  for (const s of [-1, 1]) {
    // Storm's long stripe and short counter-tail separate into two silhouettes.
    const wide = s < 0;
    const stripes = [0, 0.052, 0.106, 0.162, 0.238, 0.49, 0.74, 0.811, 0.882, 0.938, 1];
    const fabric = (u:number, v:number): V => {
      const cross = stripes[Math.round(u * (stripes.length - 1))] - 0.5;
      const width = (wide ? 0.274 : 0.18) * (0.43 + 0.57 * Math.sin(2.13 * v));
      const twist = 0.25 + 1.2 * Math.sin(4.8 * v + (wide ? 0 : 0.56));
      const end = v ** 7 * (0.128 - 0.228 * Math.abs(cross));
      return [s * (0.047 + (wide ? 0.62 : 0.43) * v ** 1.36 + 0.058 * Math.sin(6.2 * v)
        + cross * width * Math.cos(twist)),
        0.939 - (wide ? 0.561 : 0.456) * v + 0.083 * Math.sin(7.2 * v) + cross * width * Math.sin(twist) + end,
        -0.102 - (wide ? 0.57 : 0.541) * v + 0.048 * Math.sin(8.8 * v) + cross * width * 0.42];
    };
    t.surface(stripes.length - 1, 15, fabric, (u, v) => {
      const k = Math.round(u * (stripes.length - 1));
      if (k === 0 || k === 10) return d.fold;
      if (k === 1 || k === 9) return gilt;
      if (k === 2 || k === 8) return 0x87283a;
      // 两条围巾在转折处露出莓红衬里，折线绣带沿斜裁边形成闪电。
      const stripe = Math.abs(v - .695 + .26 * Math.abs(u - .5));
      if (stripe < .062) return 0xffef9c;
      const light = .5 + .46 * Math.cos(7.2 * v + 2.2 * u);
      return stripe < .127 ? d.coat : mix(wide ? 0xaf3620 : 0x91345f, d.trim, light);
    }, { sharp: .4 });
    if (wide) edge = fabric(1, 1);
  }
  return edge;
}

export function cloak(t: Tool, d: Design): V {
  return d.kind === "storm" ? scarfEnds(t, d) : mantle(t, d);
}

export function gown(t: Tool, d: Design) {
  const ember = d.kind === "ember", frost = d.kind === "frost";
  if (ember) {
    t.surface(40, 4, (u, v) => {
      const a = tau * u;
      const flute = Math.cos(10 * a + v) * v;
      const r = 0.192 + 0.157 * v + 0.027 * flute;
      return [Math.sin(a) * r, 0.559 - 0.215 * v - 0.021 * flute, Math.cos(a) * r * 0.827];
    }, (u, v) => mix(0x9d80be, 0xffefef, v + 0.22 * Math.sin(10 * tau * u + v)));
  }
  const rows = [0, 0.22, 0.44, 0.7, 0.809, 0.875, 0.895, 0.979, 1, 1.025];
  t.surface(32, rows.length - 1, (u, v) => {
    const depth = rows[Math.round(v * (rows.length - 1))];
    const cut = ember ? 0 : (frost ? 0.39 : 0.948) * depth;
    const a = cut + u * (tau - 2 * cut);
    const f = Math.cos(a * 8 - 0.74 * depth) * depth ** 2;
    const r = 0.172 + (ember ? 0.215 : 0.239) * depth ** 1.35 + 0.021 * f;
    const drop = ember ? 0.251 : frost ? 0.316 : 0.239;
    const sweep = !ember && !frost ? -0.167 * Math.cos(a) * depth ** 2 : 0;
    return [r * Math.sin(a), 0.644 - drop * depth - 0.022 * f - sweep,
      r * Math.cos(a) * 0.827 - 0.041 * depth];
  }, (u, v) => {
    const k = Math.round(v * (rows.length - 1));
    if (k > 5) return [gold, gilt, gold, bronze][k - 6];
    if (!ember && (u === 0 || u === 1)) return gold;
    const light = 0.59 + 0.33 * Math.cos(tau * 8 * u - 0.5 * v);
    return mix(mix(d.fold, d.coat, light), d.velvet, v * 0.59);
  });
  if (ember) star(t, [0, 0.514, 0.218], 0.052, 0.056, gold, 4, [-0.54, 0, 0]);
  if (frost) {
    t.lathe([[0.341, 0.284, 0.239, 0, 0, fur], [0.368, 0.286, 0.238, 0, 0, fur],
      [0.38, 0.281, 0.232], [0.604, 0.167, 0.148]], d.lining, { seg: 14 });
    star(t, [0, 0.452, 0.218], 0.055, 0.061, gilt, 6, [-0.41, 0, 0]);
  }
}

function capelet(t: Tool, d: Design) {
  const frost = d.kind === "frost";
  const n = frost ? 48 : 24;
  t.surface(n, 6, (u, v) => {
    const a = tau * u;
    const scallop = frost ? 0.018 * Math.cos(a * 16) * v : 0;
    const w = 0.139 + (frost ? 0.254 : 0.204) * Math.sin(v * Math.PI * 0.49) + scallop;
    const z = 0.137 + (frost ? 0.117 : 0.086) * v + scallop;
    return [Math.sin(a) * w, 1.026 - v * 0.169 + 0.029 * Math.sin(a) ** 2 - scallop, Math.cos(a) * z];
  }, (u, v) => {
    if (frost) {
      const speck = Math.cos(8 * u * tau + v * 4);
      return mix(0xbba8b2, fur, 0.67 + 0.31 * Math.sin(u * tau * 16) - (v > 0.49 && speck > 0.87 ? 0.87 : 0));
    }
    return v === 1 ? gold : mix(d.coat, d.velvet, 0.52 * v + 0.31 * Math.cos(6 * tau * u));
  });
}

function collar(t: Tool, d: Design) {
  if (d.kind !== "storm") capelet(t, d);
  if (d.kind === "ember") {
    jewel(t, [0, 0.876, 0.238], 0.093, 0.102, d, [-0.127, 0, 0]);
    for (const s of [-1, 1]) {
      t.surface(4, 6, (u, v) => [s * (0.009 + 0.085 * v + 0.071 * u),
        0.847 - 0.237 * v - 0.033 * (1 - u) * v ** 5, 0.213 - 0.042 * Math.sin(Math.PI * v) - 0.019 * u],
      (u, v) => u === 0 || u === 1 || v === 1 ? gold : mix(d.trim, d.fire, 0.74 * v));
    }
  } else {
    const frost = d.kind === "frost";
    const dark = frost ? 0x790f2b : 0xb34c10;
    const light = frost ? 0xff4941 : 0xffda40;
    t.surface(20, 8, (u, v) => {
      const a = u * tau;
      const fold = -Math.cos(v * 2 * tau) * 0.021;
      const width = 0.23 + fold;
      return [Math.sin(a) * width, 0.841 + 0.185 * v - 0.031 * Math.cos(a) + 0.038 * Math.sin(a) * (1 - 1.8 * v),
        Math.cos(a) * (width * 0.9) + 0.012];
    }, (_u, v) => mix(dark, light, 0.59 - 0.39 * Math.cos(v * 2 * tau)));
    if (frost) {
      const pivot: V = [0.023, 0.833, 0.276];
      t.lathe([[0.76, 0.074, 0.074, pivot[0], pivot[2], bronze], [0.778, 0.073, 0.073, pivot[0], pivot[2], gilt],
        [0.802, 0.052, 0.052, pivot[0], pivot[2]], [0.846, 0.044, 0.044, pivot[0], pivot[2]],
        [0.866, 0.024, 0.024, pivot[0], pivot[2]]], gold, { ...metal, pivot, rotation: [-0.67, 0, 0.146] });
      t.oval([0.015, 0.774, 0.321], [0.021, 0.022, 0.021], 0x663015, { ...metal, seg: 6, rows: 4 });
    }
  }
}

function belt(t: Tool, d: Design) {
  const ember = d.kind === "ember";
  t.lathe([[0.609, 0.206, 0.168, 0, 0, bronze], [0.62, 0.209, 0.169],
    [0.679, 0.193, 0.16], [0.687, 0.181, 0.152, 0, 0, bronze]], ember ? d.fold : 0x62352a, { seg: 16 });
  if (ember) {
    star(t, [0, 0.647, 0.176], 0.062, 0.056);
    t.lathe([
      [0.443, 0.024, 0.024, 0.289, 0.168, gold], [0.461, 0.063, 0.063, 0.294, 0.172, 0xf58fff],
      [0.508, 0.078, 0.078, 0.29, 0.168, d.gem], [0.547, 0.066, 0.066, 0.279, 0.157, d.trim],
      [0.565, 0.036, 0.037, 0.27, 0.149, d.fire], [0.573, 0.038, 0.038, 0.263, 0.146, bronze],
      [0.597, 0.04, 0.041, 0.253, 0.135, gold], [0.616, 0.022, 0.022, 0.247, 0.127, bronze],
    ], d.gem, { seg: 10, sharp: 0.62, metal: 0.25, glow: 0.12 });
    t.stem([[0.239, 0.6, 0.121, 0.012], [0.191, 0.657, 0.091, 0.013], [0.157, 0.648, 0.046, 0.011]], gold, metal);
    return;
  }
  t.surface(4, 8, (u, v) => {
    const x = 0.184 - 0.392 * v + 0.063 * u;
    return [x, 0.557 + 0.352 * v + 0.046 * u, 0.184 - 1.6 * x * x];
  }, u => u === 0 || u === 1 ? bronze : 0x532e28);
  t.stem([[-0.062, 0.606, 0.19, 0.011], [-0.062, 0.682, 0.19, 0.011], [0.062, 0.682, 0.19, 0.011],
    [0.062, 0.606, 0.19, 0.011], [-0.062, 0.606, 0.19, 0.011]], gold, { ...metal, seg: 5 });
  t.lathe([
    [0.434, 0.086, 0.048, 0.263, 0.175, 0x5e332d], [0.46, 0.118, 0.067, 0.255, 0.171],
    [0.552, 0.121, 0.062, 0.241, 0.15], [0.561, 0.123, 0.078, 0.241, 0.15, 0xe39a51],
    [0.625, 0.106, 0.069, 0.213, 0.134, 0xb16536], [0.636, 0.097, 0.059, 0.213, 0.13],
  ], 0x8c4c30, { seg: 10 });
  t.oval([0.252, 0.553, 0.228], [0.027, 0.027, 0.013], gold, { ...metal, seg: 8, rows: 4 });
}

export function tunic(t: Tool, d: Design) {
  t.lathe([[0.522, 0.192, 0.142], [0.601, 0.184, 0.149], [0.683, 0.169, 0.138],
    [0.779, 0.188, 0.149], [0.875, 0.242, 0.164], [0.917, 0.224, 0.14],
    [0.963, 0.142, 0.113], [1.09, 0.094, 0.092]], (u, v) => mix(d.fold, d.coat, 0.51 + 0.21 * Math.cos(tau * 5 * u + v)),
  { seg: 16 });
  belt(t, d);
  collar(t, d);
}
