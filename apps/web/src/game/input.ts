import type { InputCommand } from "@spellweft/combat-core";

/** 离散动作键：只在按下瞬间触发一次 */
const ACTION_KEYS = [
  "Escape",
  "F3",
  "KeyC",
  "KeyR",
  // F：切换「手动瞄准 / 自动锁敌」
  "KeyF",
  // E / Q：角色主动技能（小技能 / 大招）。走离散动作键，
  // 按住不会连发，冷却由模拟时间裁定，天然无法连点绕过。
  "KeyE",
  "KeyQ",
  // V：循环切换法杖变体（洗牌 / Always Cast 的入口）
  "KeyV",
  // H：饮下一瓶治疗药剂（大厅冒险准备里携带）
  "KeyH",
  // M：打开/关闭探索地图（只读，不推进模拟）
  "KeyM",
  // G：调查/采集眼前的地点（魔力遗迹、矿脉、宝库、精英巢穴）
  // 与 F（瞄准切换）分开：一个键两种语义会让玩家误触掉一次领奖机会
  "KeyG",
  // Z / X：秘库·祭坛的二选一（稳妥领取 / 冒险引战）。
  // 只在祭坛提示出现时有效，其余时刻无副作用。
  "KeyZ",
  "KeyX",
  // 1–9：调试构筑切换（1–5 是 P0 验收构筑，6–9 是 P-1 预设）
  "Digit1",
  "Digit2",
  "Digit3",
  "Digit4",
  "Digit5",
  "Digit6",
  "Digit7",
  "Digit8",
  "Digit9",
];

/** 鼠标状态：只保留「在哪、按住没有、是否还有效」，不含任何游戏规则 */
export interface PointerState {
  /** 光标的视口坐标（clientX / clientY）；画布内坐标由 AimRig 统一换算 */
  clientX: number;
  clientY: number;
  /** 是否在画布内且坐标可用 */
  valid: boolean;
  /** 左键是否按住（UI 上的点击不会让它是 true） */
  firing: boolean;
}

/**
 * 键鼠输入。
 * 只负责把设备状态翻译成「世界空间移动方向 + 冲刺 + 光标位置/左键」，
 * 不包含任何游戏规则，方便后续替换为手柄或虚拟摇杆。
 */
export class Input {
  private readonly down = new Set<string>();
  /** 失焦、暂停和离场作废此前排队的存档期输入。 */
  private epoch=0;
  get revision(){return this.epoch;}
  private dashQueued = false;
  private dashX=0;
  private dashZ=0;
  private dashUntil=0;
  private carryDash=false;
  private press?:{at:number;pointer:PointerState};
  private readonly skillKeys=new Map<"E"|"Q",number>();
  private suspended = false;
  private pointer: PointerState = { clientX: 0, clientY: 0, valid: false, firing: false };
  private canvas: HTMLCanvasElement | null = null;
  onAction: ((code: string) => void) | null = null;
  /** 任意按键都会触发，用于解锁音频 */
  onAnyKey: (() => void) | null = null;

  constructor() {
    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);
    window.addEventListener("blur", this.handleBlur);
  }

  /** 大厅和试法庭使用独立的按键状态。进入后台时丢弃旧现场尚未消费的按键。 */
  setSuspended(value: boolean): void {
    this.suspended = value;
    if (value) this.handleWindowBlur();
  }

  readCommand(consume=true): InputCommand {
    let moveX = 0;
    let moveZ = 0;
    if (this.down.has("KeyW") || this.down.has("ArrowUp")) moveZ += 1;
    if (this.down.has("KeyS") || this.down.has("ArrowDown")) moveZ -= 1;
    if (this.down.has("KeyA") || this.down.has("ArrowLeft")) moveX -= 1;
    if (this.down.has("KeyD") || this.down.has("ArrowRight")) moveX += 1;

    const dash = this.dashQueued;
    if(consume)this.dashQueued=false;
    return { moveX, moveZ, dash };
  }

  /** 仅从固定步读取一次。120 Hz 画面上的空帧不能吞掉本次按键。 */
  forStep(cooldown:number,dashing:number,dt:number):InputCommand {
    const move=this.readCommand(false);
    const moving=!!(move.moveX||move.moveZ);
    if(dashing<=dt)this.carryDash=false;
    if(this.dashQueued&&performance.now()>this.dashUntil)this.dashQueued=false;
    if(this.dashQueued && cooldown<=dt && (moving||this.dashX||this.dashZ)) {
      this.dashQueued=false;
      this.carryDash=true;
      if(moving){this.dashX=move.moveX;this.dashZ=move.moveZ;}
      return {moveX:this.dashX,moveZ:this.dashZ,dash:true};
    }
    if(this.carryDash&&!moving)return {moveX:this.dashX,moveZ:this.dashZ,dash:false};
    if(this.carryDash&&moving){this.dashX=move.moveX;this.dashZ=move.moveZ;}
    move.dash=false;
    return move;
  }

  /** 只允许在真实冷却的最后 130ms 预输入，每个键至多留一次。 */
  queueSkill(slot:"E"|"Q",left:number):boolean {
    if(this.suspended||!(left>0&&left<=.13))return false;
    this.skillKeys.set(slot,performance.now()+165);
    return true;
  }
  readySkill(now:number,skills?:Record<"E"|"Q",{readyAt:number}>){
    for(const [slot,until] of this.skillKeys){
      if(performance.now()>until){this.skillKeys.delete(slot);continue;}
      if(now>=(skills?.[slot]?.readyAt??0)){
        this.skillKeys.delete(slot);
        return slot;
      }
    }
  }
  clearBuffer(){
    this.dashQueued=false;
    this.carryDash=false;
    this.dashX=this.dashZ=this.dashUntil=0;
    this.press=undefined;
    this.skillKeys.clear();
  }
  confirmShot(){this.press=undefined;}

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (this.suspended) return;
    // 空格默认会滚动页面，必须拦下来
    if (event.code === "Space") event.preventDefault();
    this.onAnyKey?.();
    if (event.repeat) return;

    this.down.add(event.code);
    if (event.code === "ShiftLeft" || event.code === "ShiftRight" || event.code === "Space") {
      const move=this.readCommand(false);
      this.dashX=move.moveX;this.dashZ=move.moveZ;
      this.dashUntil=performance.now()+140;
      this.dashQueued = true;
    }
    if (ACTION_KEYS.includes(event.code)) this.onAction?.(event.code);
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.down.delete(event.code);
  };

  /** 失焦时清空按键，避免切回来角色一直往一个方向跑 */
  private readonly handleBlur = (): void => {
    this.epoch++;
    this.down.clear();
    this.clearBuffer();
  };

  /**
   * 绑定画布上的鼠标：只监听画布本身，所以点 HUD、升级卡、暂停菜单都不会被当成开火。
   * pointerup 挂在 window 上——在画布外松手也必须停火，否则会「一直按着」。
   */
  bindPointer(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    canvas.addEventListener("pointerdown", this.handlePointerDown);
    canvas.addEventListener("pointermove", this.handlePointerMove);
    canvas.addEventListener("pointerleave", this.handlePointerLeave);
    window.addEventListener("pointerup", this.handlePointerUp);
    window.addEventListener("pointercancel", this.handlePointerLeave);
    window.addEventListener("blur", this.handleWindowBlur);
  }

  readPointer(includeTap=false): PointerState {
    if(includeTap&&this.press&&!this.pointer.firing){
      if(performance.now()-this.press.at<=140)return this.press.pointer;
      this.press=undefined;
    }
    return this.pointer;
  }

  /** 只读：当前是否按住左键（配合暂停/结算在应用层再判一次） */
  isFiring(): boolean {
    return this.pointer.firing;
  }

  /** 收起背包后不能补发进面板前按住的施法或冲刺。 */
  releaseControls(): void { this.handleWindowBlur(); }

  clearFiring(): void {
    this.press=undefined;
    this.pointer = { ...this.pointer, firing: false };
  }

  private updatePointer(event: PointerEvent): void {
    const canvas = this.canvas;
    if (!canvas) return;
    // 只记录视口坐标；换算成世界坐标是 AimRig 的事，输入层不引入相机概念
    this.pointer = { ...this.pointer, clientX: event.clientX, clientY: event.clientY, valid: true };
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    // 只认左键；右键留给将来的取消/预览
    if (this.suspended || event.button !== 0) return;
    this.updatePointer(event);
    this.pointer = { ...this.pointer, firing: true };
    this.press={at:performance.now(),pointer:this.pointer};
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (this.suspended) return;
    this.updatePointer(event);
  };

  private readonly handlePointerLeave = (): void => {
    this.press=undefined;
    // 光标离开画布：不再有可用的瞄准点，顺手停火，避免「鼠标出去了还在开火」
    this.pointer = { ...this.pointer, valid: false, firing: false };
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    this.pointer = { ...this.pointer, firing: false };
  };

  private readonly handleWindowBlur = (): void => {
    this.epoch++;
    // 切窗口/失焦：键盘与鼠标一起清空（既有行为是清键盘，现在连开火也停）
    this.down.clear();
    this.clearBuffer();
    this.pointer = { ...this.pointer, valid: false, firing: false };
  };

  dispose(): void {
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    window.removeEventListener("blur", this.handleBlur);
    window.removeEventListener("pointerup", this.handlePointerUp);
    window.removeEventListener("pointercancel", this.handlePointerLeave);
    window.removeEventListener("blur", this.handleWindowBlur);
    const canvas = this.canvas;
    if (canvas) {
      canvas.removeEventListener("pointerdown", this.handlePointerDown);
      canvas.removeEventListener("pointermove", this.handlePointerMove);
      canvas.removeEventListener("pointerleave", this.handlePointerLeave);
    }
  }
}
