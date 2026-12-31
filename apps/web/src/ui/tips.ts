import type { HudState } from "./hud";

/** 教学呈现和倒计时共用可见性，场景编译、地图与交互窗口都不占阅读时间。 */
export function coachVisible(state: Pick<HudState,"phase"|"menu"|"entering"|"map"|"altarPrompt"|"wandOffer"|"journey">): boolean {
  return state.phase==="playing" && state.menu==="none" && !state.entering && !state.map.open &&
    !state.altarPrompt && !state.wandOffer && !state.journey?.prompt;
}

/**
 * 首轮教学提示。
 *
 * 设计原则：
 * 1. 不做长篇教程，只在玩家**第一次接触某个机制**时弹一条短提示。
 * 2. 每条提示只出现一次，记录在 localStorage，重开一局不再打扰。
 * 3. 玩家可以随时「跳过教学」，之后不再出现任何提示。
 */

export type TipId =
  | "control"
  | "move"
  | "dash"
  | "auto-attack"
  | "xp"
  | "levelup"
  | "pause-edit"
  | "reorder"
  | "wand-switch";

export interface TipDefinition {
  id: TipId;
  title: string;
  text: string;
}

export const TIPS: TipDefinition[] = [
  {
    id: "control",
    title: "起步与瞄准",
    text: "WASD 走位。自动锁敌时按住左键可指定方向，按 F 切换手动施法。",
  },
  { id: "move", title: "掠影反击", text: "移动时按 Shift 或空格冲刺。横闪避开来弹，或在落招前冲出范围，法杖会自动回击。冲刺不免伤。" },
  { id: "dash", title: "把握时机", text: "留意两项技能间的箭头。亮起时横向闪过来弹，或冲出将要落下的攻击圈，触发一次反击。" },
  {
    id: "auto-attack",
    title: "自动攻击",
    text: "法杖会自动锁定附近的敌人。按 F 切换手动，按住左键施法。",
  },
  { id: "xp", title: "经验", text: "靠近击败敌人后散落的绿晶，收集经验。升级时战斗会暂停。" },
  { id: "levelup", title: "升级", text: "按 1 / 2 / 3 或点击卡片选择奖励。升级期间战斗暂停，可以慢慢选。" },
  { id: "pause-edit", title: "编辑法杖", text: "按 Tab 打开背包，选中槽位再点法术就能装填。拖动可交换顺序，按 Esc 继续战斗。" },
  { id: "reorder", title: "顺序就是构筑", text: "法术按槽位顺序执行。修正器只作用于它之后抽到的投射物——换顺序就会换结果。" },
  {
    id: "wand-switch",
    title: "换法杖",
    text: "按 V 循环切换法杖：骰子法杖会在每次装填时洗牌，常驻法杖每次施法都先放一遍常驻法术。HUD 上会标出当前法杖的特性。",
  },
];

const STORAGE_KEY = "spellweft.tips.v1";

interface StoredTips {
  seen: TipId[];
  muted: boolean;
}

export class TipTracker {
  private readonly storageKey: string;
  private seen = new Set<TipId>();
  private muted = false;

  constructor(storageKey = STORAGE_KEY) {
    this.storageKey = storageKey;
    this.load();
  }

  private load(): void {
    try {
      const raw = window.localStorage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<StoredTips>;
      if (Array.isArray(parsed.seen)) {
        this.seen = new Set(parsed.seen.filter((id): id is TipId => typeof id === "string"));
      }
      this.muted = parsed.muted === true;
    } catch {
      // 隐私模式或坏数据：退化成「每次都提示」，不影响游戏
    }
  }

  private save(): void {
    try {
      window.localStorage.setItem(
        this.storageKey,
        JSON.stringify({ seen: [...this.seen], muted: this.muted } satisfies StoredTips),
      );
    } catch {
      // 忽略持久化失败
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** 是否应该展示：没静音、也没看过 */
  shouldShow(id: TipId): boolean {
    return !this.muted && !this.seen.has(id);
  }

  markSeen(id: TipId): void {
    if (this.seen.has(id)) return;
    this.seen.add(id);
    this.save();
  }

  mute(): void {
    this.muted = true;
    this.save();
  }

  /** 换设备时本地教学记录可能为空。拿到猎印的冒险只保留主动操作的教学，不写入已读。 */
  take(id: TipId, hasSeal = false): TipDefinition | null {
    if (hasSeal && id !== "pause-edit" && id !== "reorder" && id !== "wand-switch") return null;
    // 第一次指引已说明自动瞄准，不在玩家刚走起来时重复盖一条同义说明。
    if (id==="auto-attack" && this.seen.has("control")) return null;
    if (!this.shouldShow(id)) return null;
    const definition = TIPS.find((tip) => tip.id === id) ?? null;
    this.markSeen(id);
    return definition;
  }

  seenCount(): number {
    return this.seen.size;
  }
}
