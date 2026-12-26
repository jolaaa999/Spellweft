/**
 * 遭遇战（精英巢穴 / 祭坛冒险）结算的唯一判定。
 *
 * 为什么单独抽成纯函数：这条规则是「不许伪造战斗胜利」的落点 ——
 * 只有本波真的全部阵亡才算清完，别处的敌人死亡、走近、按键都不能顶替。
 * 抽出来才能用确定性单测钉住，而不必依赖 SwiftShader 的低帧率实时战斗。
 */
export interface EnemyLike {
  id: number;
}

/**
 * 这一波敌人是否已经清空。
 *
 * @param enemyIds 拉起这一波时记下的敌人 id（来自 Combat Core 的 spawnEnemy 返回值）
 * @param enemies  当前存活的敌人列表（真实 CombatState.enemies）
 * @returns true = 全部阵亡，可以结算奖励；false = 还有活口，或压根没拉起敌人
 */
export function encounterCleared(enemyIds: readonly number[], enemies: readonly EnemyLike[]): boolean {
  // 一个都没拉起（生成失败/地点不在）时不构成"清完"，绝不能让调用方当成胜利发奖
  if (enemyIds.length === 0) return false;
  return !enemies.some((enemy) => enemyIds.includes(enemy.id));
}
