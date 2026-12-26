/** 场地参数：一个方形竞技场 + 若干装饰障碍物 */
export const ARENA = {
  halfSize: 18,
  /** 场上维持的敌人数量 */
  enemyTargetCount: 7,
  /** 同一时间最多存在多少个敌人（含即将死亡的） */
  enemyMaxAlive: 12,
  /** 击杀后多久补充下一只（秒） */
  respawnDelay: 1.1,
  /** 装饰障碍物：P-1 不参与碰撞，只提供空间参照 */
  obstacles: [
    { x: -8, z: -6, width: 3, depth: 3, height: 2.2 },
    { x: 7, z: 5, width: 4, depth: 2, height: 1.6 },
    { x: 10, z: -9, width: 2, depth: 2, height: 2.8 },
    { x: -11, z: 8, width: 2.5, depth: 4, height: 1.4 },
    { x: 0, z: 12, width: 6, depth: 1.6, height: 1.8 },
  ],
} as const;
