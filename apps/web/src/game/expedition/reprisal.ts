import type { CombatState } from "@spellweft/combat-core";
import { angle, nearest, shoot, type Shot } from "../draft/shot";
import type { ExpeditionBiome } from "./types";

interface Retort {
  name: string;
  shot: Shot;
  count: number;
  span: number;
}

/** 青印沿用法术飞弹预算、命中、暴击与程序化绘制。它不是法杖额外读牌，不推进触发次数。 */
const echoes: Record<ExpeditionBiome, Retort> = {
  forest: {
    name: "枝芽回刺", count: 7, span: 2.86,
    shot: { element: "poison", speed: 13, life: 1.12, damage: 13, radius: .225, home: true, weave: { pierce: 1 } },
  },
  mine: {
    name: "焰矿迸射", count: 3, span: 1.18,
    shot: { element: "fire", speed: 11.8, life: 1.34, damage: 18, radius: .31, blast: 1.94 },
  },
  fungal: {
    name: "回旋孢环", count: 5, span: Math.PI * 2,
    shot: { element: "poison", speed: 10.8, life: 1.48, damage: 13, radius: .27, weave: { motion: "return", pierce: 2 } },
  },
  ice: {
    name: "镜羽扇雪", count: 5, span: 1.76,
    shot: { element: "ice", speed: 16, life: 1.12, damage: 15, radius: .21, weave: { pierce: 3, bounces: 1 } },
  },
  ruins: {
    name: "回钟传电", count: 3, span: 1.9,
    shot: { element: "lightning", speed: 22.5, life: .73, damage: 17, radius: .24, weave: { motion: "beam", chain: 2 } },
  },
  abyss: {
    name: "星潮护轨", count: 4, span: Math.PI * 2,
    shot: { element: "arcane", speed: 11.5, life: 2.15, damage: 14, radius: .27, weave: { motion: "orbit", pierce: 5 } },
  },
};

export function retortName(biome: ExpeditionBiome) {
  return echoes[biome].name;
}

export function answerSeal(s: CombatState, biome: ExpeditionBiome) {
  const { count, shot, span } = echoes[biome];
  const origin = s.player.position;
  const target = s.enemies.find(e => e.alive && e.isBoss)?.position ?? nearest(s, origin, 16);
  const yaw = angle(origin, target, s.player.yaw);
  const step = span / (span === Math.PI * 2 ? count : count - 1);
  for (let i = 0; i < count; i++) {
    shoot(s, "eclipse.seal." + biome, origin, yaw + (i - (count - 1) / 2) * step, shot);
  }
  s.player.dashCooldown = 0;
}
