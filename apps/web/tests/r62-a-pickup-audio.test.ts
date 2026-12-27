import { describe, expect, it, vi } from "vitest";
import { vec3, type CombatEvent } from "@spellweft/combat-core";
import { CombatAudioBinding, resolveCombatSounds } from "../src/audio/combatAudio";
import type { GameAudioService } from "../src/audio/GameAudioService";
import { SOUNDS } from "../src/audio/library";

const pickup = (amount = 8): CombatEvent => ({ type: "xp-picked", amount, position: vec3(1, .75, 0) });

/** 观察战斗绑定交给共享服务的指令，测试进程无需启动音频设备。 */
function recorder() {
  let time = 0;
  const playSfx = vi.fn((..._args: Parameters<GameAudioService["playSfx"]>) => true);
  const service = { playSfx, setPhase: vi.fn(), setListener: vi.fn() };
  const binding = new CombatAudioBinding(service as unknown as GameAudioService, () => time);
  const at = (ms: number, ...events: CombatEvent[]) => {
    time = ms;
    return binding.handleEvents(events).map(c => c.id);
  };
  const heard = () => playSfx.mock.calls.filter(([id]) => id === "loot.xp").map(([, options]) => options!);
  return { at, binding, playSfx, heard };
}

describe("经验到账音效", () => {
  it("单帧成群吸取只响一次，无效经验和重复投递无声，跨帧密集拾取不积压", () => {
    const { at, binding, heard } = recorder();
    binding.setListener(2, -4);
    expect(at(0, pickup(0), pickup(-1), pickup(Infinity), pickup(NaN))).toEqual([]);
    expect(resolveCombatSounds(pickup(NaN))).toEqual([]);
    const batch = Array.from({ length: 240 }, () => pickup());
    expect(at(10, ...batch)).toEqual(["loot.xp"]);
    expect(heard()[0]).toMatchObject({ position: { x: 2, z: -4 } });
    expect(heard()[0].gainScale).toBeGreaterThan(1);
    expect(heard()[0].gainScale).toBeLessThan(1.2);
    for (let ms = 11; ms < 92; ms++) expect(at(ms, pickup())).toEqual([]);
    expect(at(93, pickup())).toEqual(["loot.xp"]);
    expect(at(1000, ...batch)).toEqual([]);
    expect(at(1001)).toEqual([]);
    expect(heard()).toHaveLength(2);
  });

  it("按实际响过的次数渐亮，持续收取有上限，间隔拉开或重开即复原", () => {
    const { at, binding, heard } = recorder();
    for (let i = 0; i < 32; i++) expect(at(i * 100, pickup())).toEqual(["loot.xp"]);
    const tones = heard();
    expect(tones[0]).toMatchObject({ rateScale: 1, gainScale: 1 });
    expect(tones[1].rateScale).toBeGreaterThan(tones[0].rateScale!);
    expect(tones[2].rateScale).toBeGreaterThan(tones[1].rateScale!);
    expect(tones[4].gainScale).toBeLessThan(tones[0].gainScale!);
    expect(tones.every(t => t.rateScale! <= 1.23 && t.gainScale! >= .8)).toBe(true);
    expect(at(3700, pickup())).toEqual(["loot.xp"]);
    expect(heard().at(-1)).toEqual(tones[0]);
    binding.reset();
    expect(at(3701, pickup())).toEqual(["loot.xp"]);
    expect(heard().at(-1)).toEqual(tones[0]);
  });

  it("高价值经验加重同一次碰响，多枚小晶体等量合收与它同色", () => {
    const { at, heard } = recorder();
    at(0, pickup());
    at(1000, pickup(28));
    at(2000, pickup(8), pickup(8), pickup(12));
    const [small, large, combined] = heard();
    expect(large.gainScale).toBeGreaterThan(small.gainScale!);
    expect(large.rateScale).toBeLessThan(small.rateScale!);
    expect(combined).toEqual(large);
  });

  it("危险、升级和爆炸优先，事件先后顺序不影响让声", () => {
    const warnings: CombatEvent[] = [
      { type: "enemy-telegraph", enemyId: 1, position: vec3(), kind: "melee", radius: 2, duration: .8 },
      { type: "player-hit", sourceId: 1, sourceKind: "area", damage: 8 },
      { type: "level-up", level: 2 },
      { type: "explosion", position: vec3(), projectileId: 1, radius: 5, affected: 3, element: "fire" },
    ];
    for (const alert of warnings) {
      for (const batch of [[alert, pickup()], [pickup(), alert]]) {
        const { at, heard } = recorder();
        expect(at(0, ...batch)).toEqual([resolveCombatSounds(alert)[0].id, "loot.xp"]);
        expect(heard()[0].gainScale).toBeLessThan(.6);
        at(1000, pickup());
        expect(heard()[1].gainScale).toBe(1);
      }
    }
  });

  it("服务拒绝、页面隐藏、暂停或终局均不累积，回来后不重放", () => {
    const { at, binding, playSfx, heard } = recorder();
    const denied = pickup(), hidden = pickup(), paused = pickup();
    playSfx.mockReturnValueOnce(false);
    expect(at(0, denied)).toEqual([]);
    vi.stubGlobal("document", { hidden: true });
    try {
      expect(at(100, hidden)).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
    binding.handlePhase("paused");
    expect(at(200, paused)).toEqual([]);
    binding.handlePhase("playing");
    expect(at(300, denied, hidden, paused)).toEqual([]);
    expect(at(310, pickup())).toEqual(["loot.xp"]);
    expect(heard().at(-1)).toMatchObject({ rateScale: 1, gainScale: 1 });
    for (const phase of ["victory", "gameover"] as const) {
      binding.handlePhase(phase);
      expect(at(500, pickup())).toEqual([]);
    }
    expect(playSfx).toHaveBeenCalledTimes(2);
  });

  it("每声使用同一组低优先级短音层，缺采样时仍有滑音和气声", () => {
    const spec = SOUNDS["loot.xp"];
    expect(spec).toMatchObject({ bus: "sfx", group: "loot", maxVoices: 3 });
    expect(spec.minIntervalMs).toBeGreaterThanOrEqual(80);
    expect(spec.priority).toBeLessThan(SOUNDS["enemy.telegraph"].priority!);
    expect(spec.pitchJitter).toBeUndefined();
    expect(spec.layers.some(l => l.kind === "sample" && l.clip === "ui.pickup")).toBe(true);
    expect(spec.layers.some(l => l.kind === "noise")).toBe(true);
    expect(spec.layers.some(l => l.kind === "tone" && l.mid && l.from < l.mid.freq)).toBe(true);
    for (const layer of spec.layers) {
      const duration = layer.kind === "sample" ? layer.maxDuration! : layer.duration;
      expect((layer.delay ?? 0) + duration).toBeLessThanOrEqual(.15);
    }
  });
});
