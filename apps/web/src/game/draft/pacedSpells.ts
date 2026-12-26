import { SPELLS } from "@spellweft/game-data";
import type { MotionTiming, SpellCatalog, SpellDefinition } from "@spellweft/spell-core";

/** 冒险、试法与图鉴共用。敌方、主动蓄力和场地时钟各自独立。 */
export const SHOT_PACE = .75;

function pace(spell: SpellDefinition): SpellDefinition {
  if (spell.kind !== "projectile" && spell.kind !== "trigger") return spell;
  const path = spell.weave?.motion;
  // 光束同帧抵达，驻留物和绕身术由各自运动模型计时。加速术延长寿命会放大末端射程。
  if (spell.speed <= 0) return spell;
  const original = { speed: spell.speed, lifetime: spell.lifetime };
  const flight = { speed: spell.speed * SHOT_PACE, lifetime: spell.lifetime / SHOT_PACE };
  const timingByMotion: Required<MotionTiming> = {
    mine: original, beam: original, orbit: original, accelerate: original,
    wave: flight, helix: flight, return: flight,
  };
  return { ...spell, ...(path ? timingByMotion[path] : flight), timingByMotion };
}

export const PLAY_SPELLS: SpellCatalog = Object.fromEntries(Object.entries(SPELLS).map(([id, spell]) => [id, pace(spell)]));
