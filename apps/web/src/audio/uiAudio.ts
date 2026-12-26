import { gameAudio } from "./GameAudioService";
import type { SoundId } from "./types";

/**
 * 给 Agent 10（Game Hub / 主菜单）用的 UI 音频 API。
 *
 * 使用方式（Vue 组件里）：
 *   import { uiAudio } from "../../audio";
 *   <button @mouseenter="uiAudio.hover('menu-start')" @click="uiAudio.click()" />
 *
 * 设计约束：
 * - **重复 hover 不能刺耳**：全局 55ms、同一目标 180ms 的最小间隔；
 * - 可以整体关闭（respects 用户的"关闭界面音效"设置）；
 * - UI 走独立总线，游戏暂停/升级时菜单反馈仍然清晰。
 */
export type UiSound =
  | "hover"
  | "click"
  | "confirm"
  | "cancel"
  | "back"
  | "pageOpen"
  | "pageClose"
  | "unlock"
  | "error"
  | "select"
  | "toggle";

const UI_SOUND_IDS: Record<UiSound, SoundId> = {
  hover: "ui.hover",
  click: "ui.click",
  confirm: "ui.confirm",
  cancel: "ui.cancel",
  back: "ui.back",
  pageOpen: "ui.page-open",
  pageClose: "ui.page-close",
  unlock: "ui.unlock",
  error: "ui.error",
  select: "ui.select",
  toggle: "ui.click",
};

const HOVER_GLOBAL_INTERVAL = 55;
const HOVER_TARGET_INTERVAL = 180;

export class UiAudio {
  private enabled = true;
  private lastHoverAt = 0;
  private readonly hoverAt = new Map<string, number>();

  /** 关闭后所有 UI 声音都不再请求播放（不影响已注册的全局解锁手势） */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.hoverAt.clear();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * 鼠标悬停。
   * @param key 触发目标标识（按钮 id / 路由名）。同一目标短时间内重复悬停只响一次，
   *            否则在列表里快速划过会变成"哒哒哒哒"的噪音。
   */
  hover(key = "default"): void {
    if (!this.enabled) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now - this.lastHoverAt < HOVER_GLOBAL_INTERVAL) return;
    const lastTarget = this.hoverAt.get(key);
    if (lastTarget !== undefined && now - lastTarget < HOVER_TARGET_INTERVAL) return;
    this.lastHoverAt = now;
    this.hoverAt.set(key, now);
    gameAudio.playSfx(UI_SOUND_IDS.hover);
  }

  play(kind: UiSound): void {
    if (!this.enabled) return;
    gameAudio.playSfx(UI_SOUND_IDS[kind]);
  }

  click(): void {
    this.play("click");
  }

  confirm(): void {
    this.play("confirm");
  }

  cancel(): void {
    this.play("cancel");
  }

  back(): void {
    this.play("back");
  }

  pageOpen(): void {
    this.play("pageOpen");
  }

  pageClose(): void {
    this.play("pageClose");
  }

  unlock(): void {
    this.play("unlock");
  }

  error(): void {
    this.play("error");
  }

  select(): void {
    this.play("select");
  }

  toggle(): void {
    this.play("toggle");
  }

  /**
   * 路由/页面切换专用：关闭旧页面的尾音 + 打开新页面提示，
   * 用极短间隔避免"两个声音叠在一起还有回声"。
   */
  transition(): void {
    if (!this.enabled) return;
    gameAudio.playSfx("ui.page-close");
    window.setTimeout(() => this.pageOpen(), 90);
  }

  /** 页面卸载时清掉 hover 节流记录，避免下次进入菜单时第一批 hover 被误丢 */
  reset(): void {
    this.hoverAt.clear();
    this.lastHoverAt = 0;
  }
}

export const uiAudio = new UiAudio();
