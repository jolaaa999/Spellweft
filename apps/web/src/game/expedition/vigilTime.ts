import { beatSeconds, VIGIL_BEATS, requiredVigilSeconds, type Station } from "./vigil/types";

/** 与正式寻踪共用同一计算式。检查历史站点时取击杀数所能给出的上界。 */
export const trailGoal = (rank: Station) => 90 + 20 * rank;
export function trailByTime(seconds: number, caught = Infinity) {
  return .65 * seconds + Math.min(.72 * seconds, .12 * caught);
}
export const trailByDevice = (trial: boolean, risk: boolean) => trial ? 22 : risk ? 16 : 10;

/** 每一站都在寻踪结束后才可能守印，所用时间不能同时抵扣两项。
 * 回顾页会截断到整秒。累计最高纪录未保存机关明细时，用三站全部完成的上限。
 */
export function plausibleTime(seconds: number, beats: number, seals: number,
    trials = 3, opened = 3, risks = 3, kills?: number) {
  const available = seconds + 1 - requiredVigilSeconds(beats);
  const optional = Math.min(trials, seals) * trailByDevice(true,false) +
    Math.min(opened, seals) * trailByDevice(false,false) +
    Math.min(risks, seals) * (trailByDevice(false,true) - trailByDevice(false,false));
  let needed = 0;
  for (const station of [1, 2, 3] as const) if (station <= seals) needed += trailGoal(station);
  return available >= 0 && trailByTime(available, kills) + optional + 1e-7 >= needed;
}

export interface VigilStop {
  vigilBeats?: number;
  vigilSealAt?: number;
  departedAt?: number;
}

/** 进入下一站之前一定已寻踪、击破精英并守满三拍。未启用的局不能附带额外凭据。 */
export function validStop(stop: VigilStop, rank: Station, trial: boolean, chest: "safe" | "risk" | null,
    since: number, enabled: boolean): boolean {
  const { vigilBeats, vigilSealAt: sealed, departedAt } = stop;
  if (!enabled) return vigilBeats === undefined && sealed === undefined && departedAt === undefined;
  const bonus = (trial ? trailByDevice(true, false) : 0) + (chest ? trailByDevice(false, chest === "risk") : 0);
  return vigilBeats === VIGIL_BEATS && validSealTime(sealed, rank, since, bonus) &&
    typeof departedAt === "number" && Number.isFinite(departedAt) &&
    departedAt - sealed + 1e-6 >= VIGIL_BEATS * beatSeconds(rank);
}

export function validSealTime(at: unknown, rank: Station, since: number, bonus: number, kills?: number): at is number {
  return typeof at === "number" && Number.isFinite(at) && at >= since &&
    trailByTime(at - since, kills) + bonus + 1e-7 >= trailGoal(rank);
}
