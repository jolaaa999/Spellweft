import { describe, expect, it, vi } from "vitest";
import type { CombatEvent } from "@spellweft/combat-core";
import type { GameAudioService } from "../src/audio/GameAudioService";
import { CombatAudioBinding, resolveCombatSounds } from "../src/audio/combatAudio";
import { CLIP_PATHS, SOUNDS } from "../src/audio/library";
import { TACTILE_SOUNDS } from "../src/audio/tactileSounds";
import type { SoundId } from "../src/audio/types";

const position = { x: 12, y: 0, z: -5 };
type Hit = Extract<CombatEvent, { type: "projectile-hit" }>;
function hit(source: Hit["source"], critical = true): Hit {
  return {
    type: "projectile-hit", source, critical, damage: 12, position, targetPosition: { ...position, x: 13 },
    projectileId: 22, enemyId: 1, element: "fire", spellId: "p.fire",
  };
}
const hurt = { type: "player-hit", sourceId: 2, damage: 10, sourceKind: "area" } as const;
const tell = { type: "enemy-telegraph", enemyId: 3, position, kind: "melee", radius: 3, duration: .6 } as const;
const area = { type: "enemy-aoe", enemyId: 3, position, radius: 3, damage: 9, hit: false } as const;
const explosion = { type: "explosion", projectileId: 22, position, radius: 2, affected: 3, element: "fire" } as const;
const cast = { type: "cast", projectileCount: 8, position, manaCost: 3, mode: "auto", aimSource: "auto", targetId: null, element: "ice" } as const;
const dead = (enemyId: number): CombatEvent => ({ type: "enemy-died", enemyId, definitionId: "enemy.slime", xp: 2, position });

/** 只记录对共享服务的请求，不创建图、解码、播放或解除自动播放保护。 */
function fixture(now = () => 100) {
  const playSfx = vi.fn((_id: SoundId, _options: { position?: { x: number; z: number } }) => true);
  const service = { playSfx, setListener: vi.fn(), setPhase: vi.fn(), unlock: vi.fn(), playMusic: vi.fn() };
  const binding = new CombatAudioBinding(service as unknown as GameAudioService, now);
  const ids = (...events: CombatEvent[]) => binding.handleEvents(events).map(c => c.id);
  return { binding, service, ids };
}

describe("手感 · 战斗声", () => {
  it("保留普通命中的两层与元素，暴击只替换身体层，使用受击中心", () => {
    expect(resolveCombatSounds(hit("direct", false)).map(c => c.id)).toEqual(["spell.fire.impact", "enemy.hit"]);
    expect(resolveCombatSounds(hit("direct"))).toMatchObject([
      { id: "spell.fire.impact", position: { x: 12, z: -5 } },
      { id: "critical.strike", position: { x: 13, z: -5 } },
    ]);
    expect(resolveCombatSounds(hit("chain"))).toMatchObject([
      { id: "spell.fire.impact", gainScale: .56 }, { id: "critical.strike" },
    ]);
    for (const source of ["field", "surface", "explosion"] as const) {
      expect(resolveCombatSounds(hit(source, false))).toEqual([]);
      expect(resolveCombatSounds(hit(source))).toMatchObject([{ id: "critical.strike" }]);
      expect(resolveCombatSounds({ ...hit(source), damage: 0 })).toEqual([]);
    }
  });

  it("敌方暴击前摇和真正受创独立，普通落空保持安静", () => {
    const { ids } = fixture();
    expect(ids(tell, { ...tell, critical: true }, hurt, { ...hurt, critical: true })).toEqual([
      "enemy.telegraph", "critical.warning", "player.hurt", "critical.hurt",
    ]);
    expect(ids({ type: "enemy-attack-missed", enemyId: 3, position })).toEqual([]);
  });

  it("连射、溅射、身体音及敌方暴击各有限额，重投同一事件不补播", () => {
    const { ids } = fixture();
    const burst = Array.from({ length: 25 }, (_, i) => [
      { ...cast }, hit("direct", false), hit("field"), hit("chain"), { ...explosion }, dead(i),
      { ...hurt, critical: true }, { ...tell, critical: true },
    ]).flat();
    const played = ids(...burst);
    const count = (id: SoundId) => played.filter(value => value === id).length;
    expect(count("spell.ice.cast")).toBe(2);
    expect(count("spell.fire.impact")).toBe(3);
    expect(count("spell.fire.explode")).toBe(2);
    expect(count("enemy.hit")).toBe(2);
    expect(count("enemy.death")).toBe(2);
    expect(count("critical.strike")).toBe(1);
    expect(count("critical.warning")).toBe(1);
    expect(count("critical.hurt")).toBe(1);
    expect(count("combat.momentum")).toBe(0);
    expect(ids(...burst)).toEqual([]);
  });

  it("只认可真实范围漏击，玩家外缘距圈至多 0.7 米，同一批仅一次", () => {
    const { ids, binding, service } = fixture();
    expect(ids({ ...area })).toEqual([]);
    binding.setListener(15.55, -5, .55);
    expect(ids({ ...area })).toEqual([]);
    binding.setListener(16.25, -5, .55);
    expect(service.setListener).toHaveBeenLastCalledWith(16.25, -5);
    expect(ids({ ...area }, { ...area })).toEqual(["combat.near-miss"]);
    expect(ids({ ...area, hit: true })).toEqual([]);
    binding.setListener(16.251, -5, .55);
    expect(ids({ ...area })).toEqual([]);
    binding.setListener(16, -5, .55);
    expect(ids({ ...area }, { ...hurt })).toEqual(["player.hurt"]);
    binding.reset();
    expect(ids({ ...area })).toEqual([]);
  });

  it("三名不同敌人同批死亡才有余势，暴击在前或在后都会让余势静音", () => {
    const { ids, binding } = fixture();
    expect(ids(dead(1), dead(1), dead(2))).toEqual(["enemy.death", "enemy.death"]);
    expect(ids(dead(3), dead(4), dead(5), dead(6))).toEqual(["enemy.death", "enemy.death", "combat.momentum"]);
    expect(ids(dead(7), dead(8), dead(9), hit("surface"))).not.toContain("combat.momentum");
    binding.reset();
    expect(ids(hit("surface"), dead(7), dead(8), dead(9))).not.toContain("combat.momentum");
  });
});

describe("手感 · 远征与脚步", () => {
  it("八类远征信号使用独立短声，传送到达与取物均有声层延迟", () => {
    const { binding, service } = fixture();
    const kinds = ["cache", "reward", "trial", "seal", "gate", "arrive", "boss", "mistake"] as const;
    for (const kind of kinds) binding.signal(kind, position);
    expect(service.playSfx.mock.calls.map(([id]) => id)).toEqual(kinds.map(kind => "trail." + kind));
    expect(service.playSfx).toHaveBeenCalledWith("trail.arrive", { position });
    for (const id of ["trail.arrive", "trail.reward"] as const) {
      expect(SOUNDS[id].layers.every(layer => (layer.delay ?? 0) >= .06)).toBe(true);
    }
  });

  it("触地不复制起跳音，爆炸、受伤和暴击时让位，冷却后恢复原步态", () => {
    let now = 100;
    const { ids, service, binding } = fixture(() => now);
    binding.contact(undefined, position);
    binding.contact("launch", position);
    expect(service.playSfx).not.toHaveBeenCalled();
    ids({ type: "player-dash", position });
    binding.contact("step", position);
    binding.contact("stop", position);
    expect(service.playSfx.mock.calls.map(([id]) => id)).toEqual(["player.dash", "foot.step"]);
    for (const event of [explosion, hurt, hit("surface")]) {
      now += 300;
      ids(event);
      const before = service.playSfx.mock.calls.length;
      binding.contact("turn", position);
      expect(service.playSfx).toHaveBeenCalledTimes(before);
      now += 250;
      binding.contact("turn", position);
      expect(service.playSfx).toHaveBeenLastCalledWith("foot.turn", { position });
    }
    binding.handlePhase("paused");
    now += 500;
    binding.contact("stop", position);
    expect(service.playSfx).toHaveBeenLastCalledWith("foot.turn", { position });
    binding.handlePhase("playing");
    binding.contact("stop", position);
    binding.reset();
    binding.contact("land", position);
    expect(service.playSfx.mock.calls.slice(-2).map(([id]) => id)).toEqual(["foot.stop", "foot.land"]);
  });

  it("共享服务拒绝发声时不自行解锁、不改音乐，不在恢复后重播被拒事件", () => {
    const { binding, service, ids } = fixture();
    service.playSfx.mockReturnValue(false);
    const event = hit("direct");
    expect(ids(event)).toEqual([]);
    binding.signal("arrive", position);
    binding.contact("step", position);
    const before = service.playSfx.mock.calls.length;
    service.playSfx.mockReturnValue(true);
    expect(ids(event)).toEqual([]);
    expect(ids()).toEqual([]);
    expect(service.playSfx).toHaveBeenCalledTimes(before);
    expect(service.unlock).not.toHaveBeenCalled();
    expect(service.playMusic).not.toHaveBeenCalled();
  });

  it("新声全走原音效总线，单声有上限，有独立噪声层且不引入音调或长采样", () => {
    const cues = Object.keys(TACTILE_SOUNDS);
    expect(cues.filter(id => !id.startsWith("ward."))).toHaveLength(17);
    expect(cues.filter(id => id.startsWith("ward.")).sort()).toEqual(["ward.active", "ward.broken", "ward.healed"]);
    for (const [id, spec] of Object.entries(TACTILE_SOUNDS)) {
      expect(SOUNDS[spec.id], id).toBe(spec);
      expect(spec.id).toBe(id);
      expect(spec.bus).toBe("sfx");
      expect(spec.maxVoices).toBe(1);
      expect(spec.minIntervalMs).toBeGreaterThanOrEqual(100);
      expect(spec.layers.some(layer => layer.kind === "noise")).toBe(true);
      for (const layer of spec.layers) {
        expect(layer.kind).not.toBe("tone");
        if (layer.kind === "sample") expect(CLIP_PATHS[layer.clip]).toBeTruthy();
        const length = layer.kind === "sample" ? layer.maxDuration! : layer.duration;
        expect(length + (layer.delay ?? 0)).toBeLessThanOrEqual(.45);
      }
      if (id.startsWith("foot.")) {
        expect(spec.gain).toBeLessThan(.45);
        expect(spec.priority).toBeLessThan(SOUNDS["enemy.hit"].priority!);
      }
    }
  });
});
