import type { CombatEvent, CombatState, EnemyDefinition } from "@spellweft/combat-core";
import { eliteId, isExpeditionElite } from "../elites";
import { challenger } from "../opposition";
import type { Expedition } from "../progress";
import { echoDefinition, watchPair, type HuntPair } from "./bond";

type Death = Extract<CombatEvent, { type: "enemy-died" }>;

function invalid(): never {
  throw Error("远征狩猎记录与当前敌人、猎印或击杀明细不符");
}

/** 每个猎场始终只用本体的生成号记一枚猎印。残影与上一站精英共用图鉴条目，
 * 需要先按生成号核对独立的实体和未消费事件，再按物种汇总已经结算的击杀。 */
export function restoreHunts(
  s: CombatState, j: Expedition, saved: HuntPair[] | undefined, sightings?: Readonly<Record<string, number>>,
): void {
  const dual = j.ascent?.dual;
  const started = j.huntIds.length + Number(j.eliteId !== null);
  if (dual) {
    if (!Array.isArray(saved) || saved.length !== Math.max(0, started - 1)) invalid();
    j.pairs = [];
  } else if (saved !== undefined) invalid();

  const used = new Set<number>();
  const expected = new Map<string, number>();
  const deaths = new Map<number, Death>();
  for (const event of s.events) {
    if (event.type !== "enemy-died") continue;
    const previous = deaths.get(event.enemyId);
    if (previous && (isExpeditionElite(previous.definitionId) || isExpeditionElite(event.definitionId))) invalid();
    deaths.set(event.enemyId, event);
  }

  let previousId = 0;
  function examine(id: number, key: string, credited: boolean, template?: EnemyDefinition) {
    if (!Number.isSafeInteger(id) || id <= previousId || id >= s.nextEnemyId) invalid();
    previousId = id;
    used.add(id);
    const actor = s.enemies.find(e => e.id === id);
    const pending = deaths.get(id);
    if (pending && pending.definitionId !== key) invalid();
    if (actor && (actor.isBoss || actor.definitionId !== key)) invalid();
    if (actor?.alive) {
      if (actor.hp <= 0 || actor.hp > actor.maxHp || pending || credited) invalid();
      // 只核对双猎新增的固定身份，不重建计时、动作或防御状态。
      if (template && (actor.maxHp !== template.maxHp || actor.name !== template.name ||
          actor.attacks.length !== template.attacks?.length ||
          actor.attacks.some((a, i) => a.id !== template.attacks?.[i]?.id))) invalid();
      return actor;
    }
    // 核心击杀后尸体可能尚未清出数组。没有实体也没有死亡事件，不能视作击破。
    if (actor && (actor.hp > 0 || actor.ai.behavior !== "dead")) invalid();
    if (!credited && !pending) invalid();
    if (!pending) {
      // 双猎是新档特性。既没有队列里的真实死亡事件，也没有物种明细，不能只信已击破位。
      if (template && !sightings) invalid();
      expected.set(key, (expected.get(key) ?? 0) + 1);
    }
    return pending;
  }

  let minimum = 0;
  for (let index = 0; index < started; index++) {
    const stamped = index < j.huntIds.length;
    const primary = stamped ? j.huntIds[index] : j.eliteId!;
    const home = j.route[index];
    const current = index === j.route.length - 1;
    if (current) minimum = Math.max(minimum, j.enteredKills);
    if (!dual || index === 0) {
      const actor = examine(primary, eliteId(home), stamped);
      if (stamped || (actor && "type" in actor)) minimum++;
      continue;
    }

    const pair = saved?.[index - 1];
    if (!pair || pair.primary !== primary || pair.echo !== primary + 1 ||
        !Number.isSafeInteger(pair.startKills) || pair.startKills < minimum ||
        typeof pair.primaryDown !== "boolean" || typeof pair.echoDown !== "boolean" ||
        (pair.primaryDown && pair.echoDown) !== stamped) invalid();
    const previous = j.route[index - 1];
    const main = challenger(home, index + 1, true, j.ascent!.tier, previous);
    const shade = echoDefinition(previous, index + 1, j.ascent!.tier, main);
    const a = examine(primary, main.id, pair.primaryDown, main);
    const b = examine(pair.echo, shade.id, pair.echoDown, shade);
    const deadA = !a || "type" in a;
    const deadB = !b || "type" in b;
    minimum = pair.startKills + Number(deadA) + Number(deadB);
    const copy: HuntPair = { primary, echo: pair.echo, startKills: pair.startKills,
      primaryDown: pair.primaryDown, echoDown: pair.echoDown };
    j.pairs!.push(copy);
    if (!stamped) watchPair(copy, a, b);
    if (!current && j.enteredKills < minimum) invalid();
  }
  if (minimum > s.run.kills ||
      s.enemies.some(e => e.alive && isExpeditionElite(e.definitionId) && !used.has(e.id)) ||
      [...deaths.values()].some(e => isExpeditionElite(e.definitionId) && !used.has(e.enemyId))) invalid();

  if (sightings) {
    for (const [key, n] of expected) if (sightings[key] !== n) invalid();
    for (const [key, n] of Object.entries(sightings)) {
      if (isExpeditionElite(key) && n !== (expected.get(key) ?? 0)) invalid();
    }
  }
}
