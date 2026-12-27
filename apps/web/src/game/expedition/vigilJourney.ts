import type { CombatState } from "@spellweft/combat-core";
import type { Expedition } from "./progress";
import type { JourneyPort } from "./runtime";
import { advanceVigil, vigilFrame, type VigilSite } from "./vigil";
import { VIGIL_BEATS } from "./vigil/types";

/** 已有猎印才点燃阵圈。地标始终取自当前地图，不另行选点或保存坐标。 */
export function vigilSite(j: Expedition): VigilSite {
  const point = j.camp.sites.find(site => site.kind === "hunt");
  if (!point) throw Error("缺少守印猎场");
  return point;
}

export function guarding(j: Expedition): boolean {
  return !!j.ascent?.vigil && j.secured && !j.summoned && j.vigil?.beats !== VIGIL_BEATS;
}

export function earnedBeats(j: Expedition): number | undefined {
  if (!j.ascent?.vigil) return;
  return (j.camp.rank - 1) * VIGIL_BEATS + (j.vigil?.beats ?? 0);
}

export function currentVigil(j: Expedition, s: CombatState) {
  if (!j.vigil || !j.secured || j.summoned || !s.player.alive ||
      s.run.phase === "gameover" || s.run.phase === "victory") return;
  const frame = vigilFrame(j.vigil, vigilSite(j), s.player.position);
  return frame.beats < VIGIL_BEATS || frame.flash > 0 ? frame : undefined;
}

export function advanceGuard(s: CombatState, j: Expedition, dt: number, port: JourneyPort) {
  if (!j.vigil || !j.secured || j.summoned || port.interacting?.() || j.devices.some(d =>
      d.kind === "cache" && (d.choosing || d.remaining > 0))) return;
  const before = j.vigil.beats;
  advanceVigil(j.vigil, vigilSite(j), s, dt, port);
  if (before < VIGIL_BEATS && j.vigil.beats === VIGIL_BEATS &&
      j.camp.sites.some(site => site.id === j.tracker && site.kind === "hunt")) j.tracker = null;
}
