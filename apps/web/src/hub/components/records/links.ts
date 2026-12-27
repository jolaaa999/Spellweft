import type { HubProfile } from "../../data/content";
import type { RecordChapter } from "../../records/medals";
import { navigateTo } from "../../state/navigation";
import type { Metric } from "./ledger";

type Destination = { to: "records"; page: RecordChapter; id?: string; sort?: Metric }
  | { to: "wands"; id: string }
  | { to: "achievements" };

// 跨视图只传一次定位，不动出战选择、角色或存档。每个档案单独保管。
const marks = new WeakMap<HubProfile, Destination>();
export function openRecordPage(profile: HubProfile, target: Destination) {
  marks.set(profile, target);
  navigateTo(target.to === "wands" ? "/grimoire/wands" : "/journal/" + target.to);
}
export function takeRecordPage<T extends Destination["to"]>(profile: HubProfile, to: T) {
  const target = marks.get(profile);
  if (!target || target.to !== to) return;
  marks.delete(profile);
  return target as Extract<Destination, { to: T }>;
}
