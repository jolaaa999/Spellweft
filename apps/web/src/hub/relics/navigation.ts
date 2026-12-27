import type { RelicKey } from "../../game/relics/catalog";
import type { HubProfile } from "../data/content";
import { navigateTo } from "../state/navigation";

/** 只用于一次跨页定位。切换档案、浏览器刷新不会改变出发装配。 */
const selections = new WeakMap<HubProfile, RelicKey>();
export function showForge(profile: HubProfile, id: RelicKey) {
  selections.set(profile, id);
  navigateTo("/workshop/relics");
}
export function takeForgeSelection(profile: HubProfile) {
  const key = selections.get(profile);
  selections.delete(profile);
  return key;
}
