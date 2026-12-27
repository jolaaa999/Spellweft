import type { ExpeditionBiome } from "../expedition/types";

export type RelicKey = ExpeditionBiome;
export type RelicRank = 1 | 2 | 3;
export interface EquippedRelic { id: RelicKey; rank: RelicRank }
export interface RelicInfo {
  id: RelicKey;
  name: string;
  biome: string;
  guardian: string;
  trigger: string;
  color: string;
  lore: string;
  /** 逐阶叠加。第三阶保留前两阶的动作。 */
  steps: readonly [string, string, string];
  /** 两次激活之间的最短模拟秒数。 */
  rhythm: number;
}

export const RELICS: readonly RelicInfo[] = [
  {
    id: "forest", name: "鹿角花灯", biome: "低语森林", guardian: "枝灯鹿王", color: "#9be89a",
    trigger: "冲刺时", rhythm: 3.2, lore: "细角托着一颗发光的种子，只有奔跑时才会开花。",
    steps: ["冲刺起点留下花种，半秒后绽出六根毒刺。", "花种盛放时留下剧毒花圃。", "冲刺方向前方再开一朵花，两簇荆棘交错。"],
  },
  {
    id: "mine", name: "熔心钻锥", biome: "深凿矿脉", guardian: "熔钻甲王", color: "#ffae68",
    trigger: "直击暴击时", rhythm: 4, lore: "黑铁层层咬合，一粒未熄的炉火在尖端旋转。",
    steps: ["向暴击处发射一枚贯穿火钻。", "火钻碎裂时弹出一圈灼热矿屑。", "暴击处裂开一道持续燃烧的熔痕。"],
  },
  {
    id: "fungal", name: "月蛾孢囊", biome: "菌潮秘境", guardian: "烛孢月蛾", color: "#eb9ce2",
    trigger: "每收取六颗经验晶体", rhythm: 3.6, lore: "月蛾的翅脉盛着细密孢粉，吸饱微光就会破茧。",
    steps: ["收集六颗晶体，孵出三枚追敌孢子。", "孢子穿过第一名敌人，继续寻找猎物。", "追击时在最近敌人脚下铺开毒雾。"],
  },
  {
    id: "ice", name: "雪鸮尾羽", biome: "霜寂冰域", guardian: "霜矛雪鸮", color: "#92dfff",
    trigger: "施放 E 或 Q 后", rhythm: 4, lore: "雪鸮俯冲时落下的一枚羽刃，尾梢仍凝着霜。",
    steps: ["技能出手时向敌群扫出五枚冰羽。", "冰羽穿刺并回旋，扫过归途上的敌人。", "最近的敌人脚下凝出一道减速霜阵。"],
  },
  {
    id: "ruins", name: "回声钟摆", biome: "残响遗迹", guardian: "暮钟司铎", color: "#ffdc8d",
    trigger: "法杖每九次出弹", rhythm: 3, lore: "钟楼早已坍塌，摆锤仍记得第九声钟响。",
    steps: ["第九次出弹，向最近的敌人发射雷矛。", "短暂延迟后，第二声钟响再发一枚。", "第二声在目标脚下唤出持续落雷。"],
  },
  {
    id: "abyss", name: "夜潮星螺", biome: "深渊裂隙", guardian: "夜潮星鳐", color: "#b7a5ff",
    trigger: "元素反应或每十次击杀", rhythm: 5.5, lore: "贴近螺口，能听见星鳐从深海向天穹游去。",
    steps: ["在反应或击杀位置打开短暂的引力漩涡。", "涡心升起一圈向外飞散的星芒。", "星芒穿刺回旋，在聚拢的敌群间再次交汇。"],
  },
];

const byKey = new Map(RELICS.map(info => [info.id, info]));
export function isRelicKey(value: unknown): value is RelicKey {
  return typeof value === "string" && byKey.has(value as RelicKey);
}
export function relicById(id: RelicKey): RelicInfo {
  const entry = byKey.get(id);
  if (!entry) throw Error("未知的遗物");
  return entry;
}
export function validRelic(value: unknown): value is EquippedRelic {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const relic = value as Partial<EquippedRelic>;
  return isRelicKey(relic.id) && (relic.rank === 1 || relic.rank === 2 || relic.rank === 3);
}
