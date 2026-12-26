import { DEFAULT_SPAWN_STAGES, type SpawnConfig } from "@spellweft/combat-core";
import { ARCANE_GUARDIAN, ARCANE_MAGE, CHASER, HEXER, SKELETON_ARCHER, SLIME } from "./enemies";

/**
 * 刷怪配置：难度靠「数量 + 职业组合」推进，不靠堆血量。
 * 生成点与玩家至少间隔 13 个单位，杜绝贴脸生成。
 *
 * 名册权重：史莱姆 55%（压力）、弓手 30%（走位/点射）、法师 15%（范围威胁）。
 * 单独一种敌人只会让玩家形成一种肌肉记忆；三种混合才逼出「先打谁」的选择。
 */
export const SPAWN_CONFIG: SpawnConfig = {
  // 旧二元配置保留：没有名册的沙盒/单测仍然能用
  melee: CHASER,
  ranged: HEXER,
  roster: [
    { definition: SLIME, weight: 55 },
    { definition: SKELETON_ARCHER, weight: 30 },
    { definition: ARCANE_MAGE, weight: 15 },
  ],
  stages: DEFAULT_SPAWN_STAGES,
  minDistance: 13,
  maxAlive: 16,
  // Boss：3 分钟后进场。整局 5 分钟，留出「打完还要清场」的时间
  boss: {
    definition: ARCANE_GUARDIAN,
    atSeconds: 150,
    minDistance: 16,
  },
};
