import { afterEach, describe, expect, it, vi } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { NullEngine, Scene } from "@babylonjs/core";
import { pendingTelegraphs, spawnEnemy, vec3 } from "@spellweft/combat-core";
import { ARCANE_GUARDIAN } from "@spellweft/game-data";
import SpellCourt from "../src/hub/trial/SpellCourt.vue";
import { Input } from "../src/game/input";
import { GameApp } from "../src/game/GameApp";
import { EnemyTelegraphView } from "../src/game/enemyTelegraphView";
import { VfxManager } from "../src/vfx/VfxManager";
import { bossSpawnHook } from "../src/game/boss";
import { createRig } from "./support";

vi.mock("../src/audio/GameAudioService", () => ({ gameAudio: {} }));
afterEach(() => { vi.unstubAllGlobals(); });

describe("挂起后的输入和提示", () => {
  it("离开现场时清除已按键和冲刺，后台不再占用大厅空格或其他动作键", () => {
    const events = new EventTarget();
    vi.stubGlobal("window", events);
    const input = new Input();
    const action = vi.fn();
    input.onAction = action;
    const press = (code: string) => events.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { code }));
    try {
      press("KeyW");
      press("ShiftLeft");
      input.setSuspended(true);
      action.mockClear();
      expect(press("Space")).toBe(true);
      press("KeyQ");
      press("KeyD");
      expect(action).not.toHaveBeenCalled();
      input.setSuspended(false);
      expect(input.readCommand()).toEqual({ moveX: 0, moveZ: 0, dash: false });
      expect(press("Space")).toBe(false);
      expect(input.readCommand().dash).toBe(true);
    } finally {
      input.dispose();
    }
  });

  it("试法庭先释放此前的按键，再过滤系统快捷键", async () => {
    vi.stubGlobal("HTMLInputElement", class {});
    vi.stubGlobal("HTMLSelectElement", class {});
    vi.stubGlobal("HTMLButtonElement", class {});
    type Court = { renderer: { key(code: string, down: boolean): void; unlockAudio(): void };
      keyboard(e: Partial<KeyboardEvent>): void };
    const component = SpellCourt as unknown as { setup(props: object, context: object): Court };
    let court!: Court;
    await renderToString(createSSRApp({ setup() {
      court = component.setup({ session: { slots: ["spell.icicle"] }, quality: "low" }, { expose() {} });
      return () => null;
    } }));
    const down = new Set<string>();
    court.renderer = { key(code, active) { if (active) down.add(code); else down.delete(code); }, unlockAudio() {} };
    for (const code of ["KeyW", "Space"]) {
      const key = { code, preventDefault() {}, stopPropagation() {} };
      for (const mod of ["ctrlKey", "metaKey", "altKey"]) {
        court.keyboard({ ...key, type: "keydown", [mod]: true });
        expect(down.size).toBe(0);
        court.keyboard({ ...key, type: "keydown" });
        expect(down.has(code)).toBe(true);
        court.keyboard({ ...key, type: "keyup", [mod]: true });
        expect(down.size).toBe(0);
      }
    }
  });

  it("恢复首帧处理光束前恢复粒子，下一帧不重播", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const vfx = new VfxManager(scene, { spellweft: true });
    const app = Object.assign(Object.create(GameApp.prototype), {
      vfx, recentEvents: [], audioBinding: { handleEvents() {} }, combat: { time: 1, run: { phase: "playing" } },
    });
    try {
      vfx.setPaused(true);
      app.handleEvents([{ type: "weave-beam", projectileId: 1, element: "ice",
        from: vec3(0, 0, 0), position: vec3(0, 0, 6) }], false);
      vfx.update(1 / 60);
      expect(vfx.getStats().impacts).toBe(1);
      app.handleEvents([], false);
      vfx.update(1 / 60);
      expect(vfx.getStats().impacts).toBe(1);
    } finally {
      vfx.dispose();
      engine.dispose();
    }
  });

  it("恢复到震地前摇后半段，按锁定落点及剩余时间接续，未消费的事件不重复发", () => {
    const { combat } = createRig().target;
    const enemy = spawnEnemy(combat, ARCANE_GUARDIAN, vec3(10, 0, 10));
    bossSpawnHook.update({ state: combat, elapsed: 0, biomeId: null });
    enemy.ai.attackSpecId = "guardian.slam";
    enemy.ai.targetX = 1.25;
    enemy.ai.targetZ = 2.75;
    enemy.windupTimer = 0.47;
    const [{ event, age, remaining }] = pendingTelegraphs(combat);
    expect(event.position).toEqual(vec3(1.25, 0, 2.75));
    expect(remaining).toBeCloseTo(0.47);
    combat.events.push(event);
    expect(pendingTelegraphs(combat)).toHaveLength(0);
    combat.events.length = 0;
    const engine = new NullEngine();
    const view = new EnemyTelegraphView(new Scene(engine));
    try {
      expect(view.add(event, age)).toBe(true);
      view.update(0);
      for (let i = 0; i < 4; i++) view.update(0.1);
      expect(view.activeCount).toBe(1);
      view.update(0.08);
      expect(view.activeCount).toBe(0);
      enemy.windupTimer = 0;
      expect(pendingTelegraphs(combat)).toHaveLength(0);
    } finally {
      view.dispose();
      engine.dispose();
    }
  });
});
