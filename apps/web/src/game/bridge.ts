/**
 * UI → 模拟 的动作桥。
 * Vue 组件不直接改战斗状态，所有操作都要经过这里的动作，
 * 由 GameApp 转交给 combat-core 的校验函数，保证状态仍由模拟层唯一持有。
 */
export interface GameActions {
  pickUpgrade(upgradeId: string): void;
  equipSpell(spellId: string, slotIndex: number): void;
  /**
   * 切换装备的法杖（背包里必须存在该 id）。
   * 只交换 weapon 与背包里的实例引用，不重算数值 → 冷却/法力/抽牌游标各归各的。
   */
  equipWand(wandId: string): void;
  /** 拾取当前世界掉落法杖；同时写入 loot.wand 领取锁，同一地点不可重复 */
  takeWandOffer(): void;
  /** 放弃当前世界掉落法杖（不写锁，掉落确定性保证再看到的是同一把） */
  declineWandOffer(): void;
  swapSlots(a: number, b: number): void;
  clearSlot(slotIndex: number): void;
  /** 编辑常驻施法槽（Always Cast）：spellId 为 null 表示清空该常驻槽 */
  setAlwaysCast(index: number, spellId: string | null): void;
  /** 槽位 → 常驻槽（一次性移动，不会让同一张卡出现两次） */
  moveSlotToAlways(slotIndex: number, alwaysIndex: number): void;
  /** 常驻槽 → 槽位 */
  moveAlwaysToSlot(alwaysIndex: number, slotIndex: number): void;
  togglePause(target?: "inventory"): void;
  /** 跳过纯表现的尾声，不重试、不发放、不改变结果。 */
  skipFinale?(): void;
  restart(): void;
  /** 主菜单：开始新冒险（永远是一张新地图） */
  startNewRun(): void;
  /** 主菜单：继续冒险（只有完整恢复成功才进游戏） */
  continueRun(): void;
  /** 暂停菜单：保存并退出（失败时必须留在当前冒险） */
  saveAndQuit(): void;
  setVolume(value: number): void;
  togglePerf(): void;
  /** 收起当前教学提示 */
  dismissTip(): void;
  /** 永久跳过教学提示 */
  muteTips(): void;
}

export interface GameBridge {
  /** HUD 仅在布局变化时提供实际占位，以免浮字遮住关键出招提示。 */
  headerZones?: readonly import("./critical/header").HeaderZone[];
  actions: GameActions | null;
  /** 界面提示（例如「该法术已在法杖中」） */
  notify(message: string): void;
  /**
   * 从存档接管一局失败时的回传通道。
   *
   * 为什么要这个回调：GameApp 不认路（它不知道大厅路由），而「恢复失败后悄悄
   * 用新局顶上」是绝对不允许的 —— 玩家会以为自己回到了原来那一局。
   * 失败必须交给 hub 处理：退回大厅、显示真实原因、保留原存档。
   */
  onResumeFailed: ((message: string) => void) | null;
}

export const bridge: GameBridge = {
  actions: null,
  notify: () => {},
  onResumeFailed: null,
};
