import { GameApp } from "../game/GameApp";
import { gameAudio } from "./GameAudioService";

/**
 * Game Audio 集成冒烟页（开发/验收用，不属于正式 UI）。
 *
 * 目的：音频自检页只能证明"音频系统本身能响"，这一页要证明
 * **战斗事件真的接到了音频上**——施法、命中、爆炸、受伤、升级、暂停、返回菜单。
 * 页面启动的是真实 GameApp，不 mock 战斗规则。
 */

const canvas = document.getElementById("game");
if (!(canvas instanceof HTMLCanvasElement)) throw new Error("缺少 #game canvas");

const game = new GameApp(canvas, {});

// GameApp 自己会在 DEV 下挂 window.__spellweft；这里只补一个音频专用入口，
// 避免验收脚本依赖调试钩子的内部结构。
interface DebugHooks {
  advance: (seconds: number) => number;
  setControl: (next: { mode?: "auto" | "manual"; fireHeld?: boolean; aimX?: number; aimZ?: number }) => unknown;
  audio: () => unknown;
  audioDrops: () => unknown;
  state: () => unknown;
}

const hooks = (window as unknown as { __spellweft: DebugHooks }).__spellweft;

(window as unknown as { __gameSmoke: unknown }).__gameSmoke = {
  game,
  combat: () => game.getCombatState(),
  run: () => game.getCombatState().run,
  audio: () => gameAudio.getDebugState(),
  drops: () => gameAudio.getDropReasons(),
  /** 推进真实模拟；内部会走 stepCombat + drainEvents + handleEvents */
  advance: (seconds: number) => hooks.advance(seconds),
  fire: (held: boolean) => hooks.setControl({ fireHeld: held }),
  mode: (mode: "auto" | "manual") => hooks.setControl({ mode }),
  aim: (x: number, z: number) => hooks.setControl({ aimX: x, aimZ: z }),
  phase: () => game.getCombatState().run.phase,
  /** 最近的敌人位置（只读，用于把瞄准点对准真实威胁） */
  targets: () =>
    game
      .getCombatState()
      .enemies.map((enemy) => ({ x: enemy.position.x, z: enemy.position.z, hp: enemy.hp })),
  player: () => {
    const player = game.getCombatState().player;
    return { x: player.position.x, z: player.position.z, hp: player.hp, maxHp: player.maxHp };
  },
  /** 停掉 Babylon 渲染循环：headless 软件渲染会抢满 CPU，离线音频渲染会被饿死 */
  stopRender: () => {
    (game as unknown as { engine: { stopRenderLoop: () => void } }).engine.stopRenderLoop();
  },
  /** 降分辨率但不停止渲染循环：让软件光栅少画点像素，音频渲染线程才有 CPU */
  lowRes: () => {
    (game as unknown as { engine: { setHardwareScalingLevel: (level: number) => void } }).engine.setHardwareScalingLevel(4);
  },
  music: (scene: "hall" | "battle" | "none") => {
    if (scene === "none") gameAudio.stopMusic(400);
    else void gameAudio.playMusic(scene, 400);
  },
  dispose: () => game.dispose(),
};
