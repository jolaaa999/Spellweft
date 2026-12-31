import { Shape } from "./InkBatch";

export const TAU = 2*Math.PI;
export const palette = {
  fire:      { ink: 0xff4818, light: 0xffbf38, glint: 0xfff397, tail: 0xe22037, speck: Shape.Pearl },
  ice:       { ink: 0x309aff, light: 0x65f5ff, glint: 0xe4ffff, tail: 0x3873ff, speck: Shape.Crystal },
  lightning: { ink: 0x8864ff, light: 0xffd34e, glint: 0xfffdda, tail: 0xb453ff, speck: Shape.Star },
  poison:    { ink: 0x19df85, light: 0xb4f93c, glint: 0xfff99f, tail: 0x11b698, speck: Shape.Petal },
  arcane:    { ink: 0x9e48ff, light: 0xe787ff, glint: 0xffebff, tail: 0x5651ff, speck: Shape.Star },
  mend:      { ink: 0x10dfaf, light: 0x5affde, glint: 0xeeffad, tail: 0x008897, speck: Shape.Petal },
};

export function inkFor(element?: string | null) {
  switch (element) {
    case "fire": case "ice": case "lightning": case "poison": case "mend": return palette[element];
    default: return palette.arcane;
  }
}

/** 同属雷系的两张牌共用规则色名，表现上用不同色温、弹心和碎屑。 */
const first = {
  spark: { element: "lightning", shape: Shape.Sunburst,
    pen: { ink: 0xff9414, light: 0xffde4f, glint: 0xfff6c1, tail: 0xf14060, speck: Shape.Flare } },
  arc: { element: "lightning", shape: Shape.Thunderhead,
    pen: { ink: 0x7642fb, light: 0x72dfff, glint: 0xf3fdff, tail: 0xc045ff, speck: Shape.Bolt } },
  ice: { element: "ice", shape: Shape.RimeLance,
    pen: { ink: 0x2089ff, light: palette.ice.light, glint: 0xe0ffff, tail: 0x453bcf, speck: Shape.Crystal } },
} as const;

export type Signature = typeof first[keyof typeof first];

/** 只在真实元素吻合时使用专属表现。附魔换色后，优先让玩家看到当前属性。 */
export function signature(spellId: string | undefined, element?: string | null): Signature | undefined {
  const stroke = spellId === "spell.spark_bolt" ? first.spark : spellId === "spell.spark" ? first.arc
    : spellId === "spell.icicle" ? first.ice : undefined;
  return stroke?.element === element ? stroke : undefined;
}

/** 投光沿用弹心实际色板，起始金火花、蓝紫雷弧和冰锥也走各自的地表纹理。 */
export function lightOf(c: ReturnType<typeof inkFor>): Shape {
  if (c === palette.fire || c === first.spark.pen) return Shape.EmberLight;
  if (c === palette.ice || c === first.ice.pen) return Shape.FrostLight;
  if (c === palette.lightning || c === first.arc.pen) return Shape.StormLight;
  return c === palette.poison || c === palette.mend ? Shape.VenomLight : Shape.AstralLight;
}

export const infusions = {
  water: { color: 0x39ceff, shape: Shape.Drop },
  oil:   { color: 0xc78aff, shape: Shape.Crescent },
  venom: { color: 0xa4eb35, shape: Shape.Seed },
  resin: { color: 0xffa62a, shape: Shape.Crystal },
};
export const fieldInk = {
  burn: palette.fire, frost: palette.ice, venom: palette.poison,
  storm: palette.lightning, gravity: palette.arcane, mend: palette.mend,
};

/** 主轮廓表达弹道，内刻表达元素。换成另一种运动后仍认得火芯、霜脊和电叉。 */
export function etchOf(c: ReturnType<typeof inkFor>): Shape {
  if (c === first.spark.pen) return Shape.Sunburst;
  if (c === first.arc.pen) return Shape.Thunderhead;
  if (c === first.ice.pen) return Shape.RimeLance;
  return c === palette.fire ? Shape.Cinder : c === palette.ice ? Shape.IceVein :
    c === palette.lightning ? Shape.Discharge : c === palette.poison || c === palette.mend ? Shape.Bramble : Shape.Aster;
}
