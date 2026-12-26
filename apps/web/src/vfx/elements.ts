/** 正式施法允许的元素。只含数据，不引用旧的粒子材质和发射器。 */
export const WOVEN_ELEMENTS = ["fire", "ice", "lightning", "poison", "arcane"] as const;
const known = new Set<string>(WOVEN_ELEMENTS);
export function isKnownElement(element: string): boolean { return known.has(element); }

/** 连锁命中的逻辑坐标常在脚底。主弧和电离子的显示中心要落到同一受击高度。 */
export const CHAIN_CONTACT_Y = .75;
