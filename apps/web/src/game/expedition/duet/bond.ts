import type { CombatEvent, CombatState, EnemyDefinition, EnemyState } from "@spellweft/combat-core";
import { eliteId } from "../elites";
import { challenger } from "../opposition";
import type { EclipseTier } from "../ascent";
import type { Expedition } from "../progress";
import type { ExpeditionBiome } from "../types";

export interface HuntPair {
  primary: number;
  echo: number;
  startKills: number;
  primaryDown: boolean;
  echoDown: boolean;
}

export function isPaired(j: Expedition) {
  return j.ascent?.dual === true && j.camp.rank > 1;
}

export function activePair(j: Expedition): HuntPair | undefined {
  if (!isPaired(j) || j.secured || j.eliteId === null) return;
  return j.pairs?.[j.camp.rank - 2];
}

/** 不复用对手的运行时状态。定义 ID 沿用原生物，上一站的战果不会与它共享生命或冷却。 */
export function echoDefinition(
  previous: ExpeditionBiome, rank: number, tier: EclipseTier, primary: EnemyDefinition,
): EnemyDefinition {
  const original = challenger(previous, rank, true, tier);
  const attacks = original.attacks!.map(a => ({ ...a, windup: a.windup + .18 }));
  return {
    ...original, name: "残影·" + original.name, color: "#8ee9fa", isBoss: false,
    maxHp: Math.round(primary.maxHp * .4), xp: Math.round((original.xp ?? 8) * .4),
    windup: attacks[0].windup, attacks,
  };
}

type Death = Extract<CombatEvent, { type: "enemy-died" }>;
type Witness = EnemyState | Death | undefined;
interface Witnesses { primary: Witness; echo: Witness }

/** 对局内留住实体引用，区分真实死亡与离屏移除。恢复时也允许经过核对、尚未消费的死亡事件。 */
const witnesses = new WeakMap<HuntPair, Witnesses>();

export function watchPair(pair: HuntPair, primary: Witness, echo: Witness) {
  witnesses.set(pair, { primary, echo });
}

export function openPair(s: CombatState, j: Expedition, primary: EnemyState, echo: EnemyState) {
  const pair = { primary: primary.id, echo: echo.id, startKills: s.run.kills, primaryDown: false, echoDown: false };
  j.pairs!.push(pair);
  watchPair(pair, primary, echo);
  // 让本体先起手。两者均由战斗核心选择、预警、释放招式。
  echo.ai.cooldowns = echo.ai.cooldowns.map(cd => Math.max(cd, 1.25));
}

function confirms(w: Witness, event: Death): boolean {
  if (!w || w.definitionId !== event.definitionId) return false;
  if ("type" in w) return w.enemyId === event.enemyId;
  return w.id === event.enemyId && !w.isBoss && !w.alive && w.hp <= 0 && w.ai.behavior === "dead";
}

export function recordPairDeath(s: CombatState, j: Expedition, e: Death): "ignore" | "first" | "complete" {
  const pair = activePair(j);
  if (!pair || pair.primary !== j.eliteId) return "ignore";
  const actor = witnesses.get(pair);
  const primary = e.enemyId === pair.primary;
  const previous = j.route.at(-2);
  if (!actor || !previous || (!primary && e.enemyId !== pair.echo) ||
      (primary ? pair.primaryDown : pair.echoDown) ||
      e.definitionId !== eliteId(primary ? j.camp.biome : previous) ||
      !confirms(primary ? actor.primary : actor.echo, e) ||
      s.enemies.some(other => other.id === e.enemyId && other.alive) ||
      s.run.kills - pair.startKills <= Number(pair.primaryDown) + Number(pair.echoDown)) return "ignore";
  if (primary) pair.primaryDown = true;
  else pair.echoDown = true;
  return pair.primaryDown && pair.echoDown ? "complete" : "first";
}

export function quarry(s: CombatState, j: Expedition): EnemyState | undefined {
  if (j.eliteId === null) return;
  const primary = s.enemies.find(e => e.id === j.eliteId && e.alive);
  if (primary) return primary;
  const pair = activePair(j);
  if (pair) return s.enemies.find(e => e.id === pair.echo && e.alive);
}

const committed = (e: EnemyState) => e.windupTimer > 0 || e.ai.lungeLeft > 0;

/** 只推迟尚未起手的一方，错开两组前摇。分时让招，不阻断一方在墙后时另一方进攻。 */
export function weaveAttacks(s: CombatState, j: Expedition) {
  const pair = activePair(j);
  if (!pair || pair.primaryDown || pair.echoDown) return;
  const actors = witnesses.get(pair);
  const a = actors?.primary, b = actors?.echo;
  if (!a || !b || !("alive" in a) || !("alive" in b) || !a.alive || !b.alive) return;
  const busyA = committed(a), busyB = committed(b);
  if (busyA && busyB) return;
  const waiting = busyA ? b : busyB ? a : Math.floor(s.time * 4) % 2 === 0 ? b : a;
  const gap = busyA || busyB ? .15 : .04;
  for (let i = 0; i < waiting.ai.cooldowns.length; i++) {
    if (waiting.ai.cooldowns[i] < gap) waiting.ai.cooldowns[i] = gap;
  }
}
