import type { RelicKey } from "../../../game/relics/catalog";

/** 珐琅从迎光的浅色到背光的暗色，轮廓和金属框沿用同一画法。 */
export const enamel: Record<RelicKey, readonly [string, string, string, string]> = {
  forest: ["#f8ffbf", "#74e794", "#139879", "#103946"],
  mine:   ["#fff8a7", "#ffac39", "#e5421b", "#68142b"],
  fungal: ["#fff1e1", "#ffafe7", "#b650a5", "#412257"],
  ice:    ["#ffffff", "#a6f9ff", "#319dd5", "#26366f"],
  ruins:  ["#fffdc5", "#ffca52", "#d36c26", "#6c303c"],
  abyss:  ["#f3eeff", "#a7a4ff", "#6654c4", "#191e55"],
};

export function ink(uid: string) {
  const paint = (key: string) => "url(#" + uid + "-" + key + ")";
  return {
    gold: paint("gold"), brass: paint("brass"), steel: paint("steel"),
    crystal: paint("crystal"), heart: paint("heart"), halo: paint("halo"),
    pearl: "#" + uid + "-pearl", star: "#" + uid + "-star",
  };
}
export type Pigments = ReturnType<typeof ink>;
