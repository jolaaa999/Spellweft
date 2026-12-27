import type { CombatState } from "@spellweft/combat-core";
import { expedition } from "../progress";
import { activePair } from "./bond";

/** 仅供渲染识别当前的残影。已记录首杀或者离开该站时不返回旧编号。 */
export function echoEnemyId(s: CombatState): number | undefined {
  const j = expedition(s);
  const pair = j && activePair(j);
  return pair && !pair.echoDown && s.enemies.some(e => e.id === pair.echo && e.alive)
    ? pair.echo : undefined;
}
