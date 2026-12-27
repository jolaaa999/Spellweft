import { triggerTrap, type CombatState } from "@spellweft/combat-core";
import { answerSeal, retortName } from "../reprisal";
import type { ExpeditionPoint as Point } from "../types";
import { contains, lockAim, PATTERNS, project } from "./patterns";
import {
  FLASH, HZ, WINDUP, siteKey, ticksPerBeat, warningAt, waveAt,
  type VigilSite, type VigilState,
} from "./state";
import { VIGIL_BEATS, VIGIL_RADIUS, type VigilFrame } from "./types";

export { newVigil, readVigil, type VigilSite, type VigilState } from "./state";

export interface VigilPort {
  ambush(count: number, x: number, z: number): number;
  message(text: string): void;
  effect?: (kind: "trial" | "reward" | "mistake", at: Point) => void;
}

// 读档的额外反应步只属于本次接管，不进入存档，也不移动已锁定的落点。
const grace = new WeakMap<VigilState, number>();
export function resumeVigil(state?: VigilState): void {
  const left = state?.pulse?.left;
  if (state && left && left < HZ && !grace.has(state)) grace.set(state, HZ - left);
}

const inside = (site: Point, p: Point) =>
  (p.x - site.x) ** 2 + (p.z - site.z) ** 2 <= VIGIL_RADIUS ** 2 + 1e-9;

function playing(s: CombatState): boolean {
  return s.run.phase === "playing" && s.player.alive && s.player.hp > 0 && !s.run.bossDefeated;
}

/** 三波从阵地的不同侧靠近。阵外只指定来向，实际出生位置仍由区域站位器验证。 */
function reinforce(site: VigilSite, beat: number, port: VigilPort): void {
  const bearing = Math.PI * (beat * 2 / 3 + site.rank / 4);
  const n = port.ambush(3 + site.rank + beat, site.x + Math.cos(bearing) * 7, site.z + Math.sin(bearing) * 7);
  if (n > 0) port.message("守印 " + (beat + 1) + "/3　" + n + " 名援敌逼近");
}

function step(r: VigilState, site: VigilSite, s: CombatState, port: VigilPort): void {
  const extra = grace.get(r);
  if (extra && extra > 0) {
    grace.set(r, extra - 1);
    return;
  }
  if (r.flash > 0) r.flash--;
  if (r.beats === VIGIL_BEATS) return;
  const foot = s.player.position;
  if (inside(site, foot)) {
    if (r.station === null) r.station = siteKey(site);
    r.charge++;
    if (r.charge === waveAt) reinforce(site, r.beats, port);
  }
  const pulse = r.pulse;
  if (!pulse) {
    if (r.charge === warningAt(site.rank)) {
      r.pulse = { ...lockAim(site, r.beats, s), left: WINDUP };
    }
    return;
  }

  if (pulse.left > 0 && --pulse.left === 0) {
    // 同拍多个几何重叠也只判一次。阵外保证安全，未蓄满的部分须回阵补足。
    const caught = inside(site, foot) && project(site, r.beats, pulse).some(part => contains(part, foot));
    const lost = caught ? triggerTrap(s, 10 + site.rank * 2 + r.beats * 2) : 0;
    pulse.impact = !caught ? "evaded" : lost > 0 ? "hit" : "blocked";
    if (lost > 0) port.effect?.("mistake", foot);
    return;
  }
  if (!pulse.impact || r.charge !== ticksPerBeat(site.rank)) return;
  // 先封存落点和完成拍数，再通过既有施法管线答印。重载不再产生这一拍的攻击或增援。
  r.answers.push(pulse.impact);
  r.beats++;
  r.charge = 0;
  r.flash = FLASH;
  delete r.pulse;
  answerSeal(s, site.biome);
  const complete = r.beats === VIGIL_BEATS;
  port.effect?.(complete ? "reward" : "trial", site);
  port.message((complete ? "守印完成" : "守印 " + r.beats + "/3") + "　" + retortName(site.biome) + " · 冲刺就绪");
}

/** 固定步入口。只有获得本站猎印、未交互且仍处于战斗中时调用。 */
export function advanceVigil(
  state: VigilState, site: VigilSite, combat: CombatState, dt: number, port: VigilPort,
): void {
  if (!Number.isFinite(dt) || dt <= 0 || (state.beats === VIGIL_BEATS && !state.flash)) return;
  // 正式战斗每次只调用 1 步。合并的步也必须逐步跨过预警、落地和蓄满三个边界。
  const steps = Math.min(6, Math.floor(dt * HZ + 1e-9));
  for (let i = 0; i < steps && playing(combat); i++) step(state, site, combat, port);
}

export function vigilFrame(r: VigilState, site: VigilSite, player: Point): VigilFrame {
  const { beats, charge, pulse } = r;
  const full = ticksPerBeat(site.rank);
  const complete = beats === VIGIL_BEATS;
  const here = inside(site, player);
  const extra = grace.get(r) ?? 0;
  const showing = pulse && pulse.left > 0;
  const plan = PATTERNS[site.biome];
  const hint = complete ? "三拍已成" :
    showing ? (pulse.sheltered ? "远离外沿的红印" : plan.hint) :
    !here ? (beats || charge ? "回阵继续蓄力" : "进入猎场光环") :
    pulse?.impact === "hit" ? "受击 · 留阵反击" :
    pulse?.impact === "blocked" ? "护身挡下 · 留阵反击" :
    pulse?.impact === "evaded" ? "避开 · 留阵反击" : "留阵蓄力 · 离阵保留进度";
  return {
    x: site.x, z: site.z, rank: site.rank, biome: site.biome, radius: VIGIL_RADIUS,
    beats, inside: here, progress: complete ? 1 : charge / full, remaining: complete ? 0 : (full - charge + extra) / HZ,
    omens: showing ? project(site, beats, pulse) : [],
    warning: showing ? 1 - (pulse.left + extra) / WINDUP : 0,
    result: pulse?.impact ?? (r.flash ? r.answers.at(-1) : undefined),
    flash: r.flash / FLASH, name: plan.name, hint,
  };
}
