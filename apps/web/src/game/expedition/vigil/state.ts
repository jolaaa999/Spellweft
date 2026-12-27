import type { ExpeditionBiome, ExpeditionPoint } from "../types";
import { PATTERNS, type Bearing } from "./patterns";
import { beatSeconds, VIGIL_BEATS, type Station, type VigilFrame } from "./types";

export interface VigilSite extends ExpeditionPoint {
  rank: Station;
  biome: ExpeditionBiome;
}

export type Impact = NonNullable<VigilFrame["result"]>;
export interface VigilPulse extends Bearing {
  left: number;
  impact?: Impact;
}

/** 跟随战斗的 60 Hz 固定步，计数均为整步。预警一旦发出，离阵只停蓄力。 */
export const HZ = 60;
export const WINDUP = 96;
export const RECOVERY = 18;
export const FLASH = 33;
export const waveAt = 36;
export const ticksPerBeat = (rank: Station) => HZ * beatSeconds(rank);
export const warningAt = (rank: Station) => ticksPerBeat(rank) - WINDUP - RECOVERY;
export const siteKey = (site: VigilSite) => [site.rank, site.biome, site.x, site.z].join("/");

export interface VigilState {
  version: 1;
  beats: number;
  /** 只记本站这一拍的阵内时间。跨过 waveAt 即表示已尝试增援。 */
  charge: number;
  /** 首次在阵内站定时绑定本猎场。 */
  station: string | null;
  /** 只在一次完整答印后追加，最多三项。 */
  answers: Impact[];
  flash: number;
  pulse?: VigilPulse;
}

export function newVigil(): VigilState {
  return { version: 1, beats: 0, charge: 0, station: null, answers: [], flash: 0 };
}

function invalid(): never { throw Error("星冕守印与所在猎场、猎印或战斗时钟不符"); }
const ticks = (n: number, max: number) => Number.isSafeInteger(n) && n >= 0 && n <= max;
const impact = (v: unknown): v is Impact => v === "hit" || v === "evaded" || v === "blocked";
const object = (raw: unknown, keys: string[]) =>
  !!raw && typeof raw === "object" && !Array.isArray(raw) && Object.keys(raw).every(k => keys.includes(k));

function readPulse(raw: unknown, full: number, charge: number): VigilPulse {
  if (!object(raw, ["left", "impact", "yaw", "sheltered"])) return invalid();
  const p = raw as VigilPulse;
  if (!Number.isFinite(p.yaw) || Math.abs(p.yaw) > Math.PI || typeof p.sheltered !== "boolean" ||
      !ticks(p.left, WINDUP) ||
      (p.left > 0 ? p.impact !== undefined || charge > full - RECOVERY - p.left : !impact(p.impact))) {
    return invalid();
  }
  const base = { left: p.left, yaw: p.yaw, sheltered: p.sheltered };
  return p.impact === undefined ? base : { ...base, impact: p.impact };
}

/** 播放中的预警从当前步继续。只恢复已锁定的方向，伤害和范围由规则重新计算。 */
export function readVigil(raw: unknown, site: VigilSite, secured: boolean, elapsedAtStation: number): VigilState {
  if (!object(raw, ["version", "station", "beats", "answers", "charge", "flash", "pulse"]) ||
      !site || ![1, 2, 3].includes(site.rank) || typeof site.biome !== "string" || !Object.hasOwn(PATTERNS, site.biome) ||
      !Number.isFinite(site.x) || !Number.isFinite(site.z) || typeof secured !== "boolean" ||
      !Number.isFinite(elapsedAtStation) || elapsedAtStation < 0) return invalid();

  const { version, station, beats, charge, answers, flash, pulse } = raw as VigilState;
  const full = ticksPerBeat(site.rank);
  if (version !== 1 || !ticks(beats, VIGIL_BEATS) || !ticks(charge, beats === VIGIL_BEATS ? 0 : full - 1) ||
      !Array.isArray(answers) || answers.length !== beats || !Array.from(answers).every(impact) ||
      !ticks(flash, FLASH) || (flash > 0 && (!beats || charge + flash > FLASH))) return invalid();

  const active = beats > 0 || charge > 0;
  if (active ? !secured || station !== siteKey(site) : station !== null) return invalid();
  const copy: VigilState = { version, station, beats, charge, answers: [...answers], flash };
  let elapsed = charge;
  if (charge >= warningAt(site.rank)) {
    const p = readPulse(pulse, full, charge);
    if (p.impact && p.impact !== "evaded" && charge === warningAt(site.rank)) return invalid();
    copy.pulse = p;
    // 落地前躲出圈可能一直停在蓄力起点，因此还要单独核对已播放的预警步数。
    elapsed = Math.max(elapsed, warningAt(site.rank) + WINDUP - p.left);
  } else if (pulse !== undefined) return invalid();
  if (beats) elapsed = Math.max(elapsed, FLASH - flash);
  if (beats * full + elapsed > elapsedAtStation * HZ + 1e-5) return invalid();
  return copy;
}
