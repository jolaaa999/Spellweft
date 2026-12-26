/**
 * Boss 模块用到的敌人定义 id。
 *
 * 单独抽出来是为了让 combat-core 不 import game-data（包依赖方向不能反过来）：
 * 具体定义由上层（apps/web）注入，这里只约定 id 字符串。
 */
export const ARCANE_GUARDIAN_ID = "enemy.guardian";
