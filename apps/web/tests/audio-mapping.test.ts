import { describe, expect, it, vi } from "vitest";
import type { CombatEvent } from "@spellweft/combat-core";
import { CombatAudioBinding, resolveCombatSounds } from "../src/audio/combatAudio";
import type { GameAudioService } from "../src/audio/GameAudioService";
import { CLIP_PATHS, ELEMENT_SOUNDS, PRELOAD_CRITICAL, SOUNDS } from "../src/audio/library";
import type { SoundId } from "../src/audio/types";

/**
 * 音频映射的纯逻辑测试（不需要浏览器）。
 *
 * 这些断言对应任务书的硬要求：
 * - 事件 → 声音一一对应，元素不能混用同一个爆炸音；
 * - 同一事件只响一次；
 * - 高频事件有每帧预算；
 * - 每条声音都有真实发声层（不是空占位）。
 */

const vec = { x: 1, y: 0, z: 2 };

function cast(element: "fire" | "ice" | "lightning" | "arcane" | "poison" | null): CombatEvent {
  return {
    type: "cast",
    projectileCount: 1,
    manaCost: 4,
    position: vec,
    mode: "auto",
    aimSource: "auto",
    targetId: null,
    element,
  } as CombatEvent;
}

function hit(
  element: "fire" | "ice" | "lightning" | "arcane" | "poison",
  source: "direct" | "explosion" | "surface" = "direct",
): CombatEvent {
  return {
    type: "projectile-hit",
    projectileId: 11,
    enemyId: 22,
    damage: 9,
    position: vec,
    element,
    spellId: "p." + element,
    source,
  } as CombatEvent;
}

function explosion(element: "fire" | "ice" | "lightning" | "arcane" | "poison", radius = 2): CombatEvent {
  return {
    type: "explosion",
    projectileId: 11,
    position: vec,
    radius,
    affected: 1,
    element,
  } as CombatEvent;
}

describe("CombatEvent → 音效 映射", () => {
  it("四种元素的施放/命中/爆炸各用各的声音", () => {
    for (const element of ["fire", "ice", "lightning", "arcane"] as const) {
      expect(resolveCombatSounds(cast(element))[0].id).toBe(ELEMENT_SOUNDS[element].cast);
      expect(resolveCombatSounds(hit(element))[0].id).toBe(ELEMENT_SOUNDS[element].impact);
      expect(resolveCombatSounds(explosion(element))[0].id).toBe(ELEMENT_SOUNDS[element].explode);
    }
    const explodeIds = new Set(
      (["fire", "ice", "lightning", "arcane"] as const).map((element) => ELEMENT_SOUNDS[element].explode),
    );
    expect(explodeIds.size).toBe(4);
  });

  it("元素缺失时退到奥术，而不是不发声", () => {
    expect(resolveCombatSounds(cast(null))[0].id).toBe(ELEMENT_SOUNDS.arcane.cast);
  });

  it("溅射伤害不额外播命中音（由爆炸统一发声）", () => {
    expect(resolveCombatSounds(hit("fire", "explosion"))).toEqual([]);
  });

  it("直击在元素层之外再叠一层身体命中音，且音量更低", () => {
    const cues = resolveCombatSounds(hit("ice"));
    const body = cues.find((cue) => cue.id === "enemy.hit");
    expect(body).toBeDefined();
    expect(cues[0].id).toBe(ELEMENT_SOUNDS.ice.impact);
    expect(body!.gainScale ?? 1).toBeLessThan(1);
  });

  it("未加载地形挡下的命中不发声", () => {
    const event = {
      type: "terrain-hit",
      projectileId: 3,
      position: vec,
      normalX: 0,
      normalZ: 1,
      owner: "player",
      blockedByUnloaded: true,
    } as CombatEvent;
    expect(resolveCombatSounds(event)).toEqual([]);
  });

  it("玩家冲刺/受击/死亡各有独立反馈", () => {
    expect(resolveCombatSounds({ type: "player-dash", position: vec } as CombatEvent)[0].id).toBe("player.dash");
    expect(
      resolveCombatSounds({ type: "player-hit", sourceId: 1, damage: 3, sourceKind: "melee" } as CombatEvent)[0].id,
    ).toBe("player.hurt");
    expect(resolveCombatSounds({ type: "player-died" } as CombatEvent)[0].id).toBe("player.death");
  });

  it("经验球/升级/奖励/胜负都接上了", () => {
    expect(resolveCombatSounds({ type: "xp-picked", amount: 2, position: vec } as CombatEvent)[0].id).toBe("loot.xp");
    expect(resolveCombatSounds({ type: "level-up", level: 3 } as CombatEvent)[0].id).toBe("ui.levelup");
    expect(resolveCombatSounds({ type: "upgrade-applied", upgradeId: "upgrade.spell.fireball" } as CombatEvent)[0].id).toBe(
      "loot.spell",
    );
    expect(resolveCombatSounds({ type: "upgrade-applied", upgradeId: "upgrade.damage" } as CombatEvent)[0].id).toBe(
      "ui.upgrade",
    );
    expect(resolveCombatSounds({ type: "victory", elapsed: 300, kills: 9, level: 5 } as CombatEvent)[0].id).toBe(
      "ui.victory",
    );
  });

  it("落空/未知事件不发声（避免噪声）", () => {
    expect(resolveCombatSounds({ type: "enemy-attack-missed", enemyId: 1, position: vec } as CombatEvent)).toEqual([]);
    expect(resolveCombatSounds({ type: "unknown-future-event" } as unknown as CombatEvent)).toEqual([]);
  });
});

interface FakeAudio extends GameAudioService {
  played: SoundId[];
}

function fakeService(): FakeAudio {
  const played: SoundId[] = [];
  const service = {
    played,
    playSfx: vi.fn((id: SoundId) => {
      played.push(id);
      return true;
    }),
    setPhase: vi.fn(),
    setListener: vi.fn(),
  };
  return service as unknown as FakeAudio;
}

describe("CombatAudioBinding 播放策略", () => {
  it("地面脉冲不冒充直击，每种反应均有独立的纯合成提示", () => {
    expect(resolveCombatSounds(hit("lightning", "surface"))).toEqual([]);
    for (const kind of ["current", "rime", "steam", "blaze", "fume", "crystal"] as const) {
      const [cue] = resolveCombatSounds({ type: "surface-reaction", projectileId: 1, kind, position: vec });
      expect(cue.id).toBe("surface." + kind);
      expect(cue.position).toEqual({ x: 1, z: 2 });
      const spec = SOUNDS[cue.id];
      expect(spec.layers.every(layer => layer.kind !== "sample")).toBe(true);
      expect(spec.layers.length).toBeGreaterThanOrEqual(3);
      expect(spec.maxVoices).toBeLessThanOrEqual(2);
      expect(spec.minIntervalMs).toBeGreaterThanOrEqual(125);
    }
  });

  it("反应同类去重，每批最多两声，不挤掉直击预算", () => {
    const binding = new CombatAudioBinding(fakeService());
    const events: CombatEvent[] = (["current", "current", "current", "fume", "steam", "blaze"] as const)
      .map((kind, i) => ({ type: "surface-reaction", projectileId: i, kind, position: vec }));
    const first = binding.handleEvents([...events, hit("fire")]);
    expect(first.map(x => x.id)).toEqual(["surface.current", "surface.fume", "spell.fire.impact", "enemy.hit"]);
    expect(binding.handleEvents(events)).toEqual([]);
    expect(binding.handleEvents([{ ...events[0] }])).toHaveLength(1);
  });

  it("同一批事件重复投递只响一次", () => {
    const audio = fakeService();
    const binding = new CombatAudioBinding(audio);
    const events = [cast("fire"), hit("fire"), explosion("fire")];

    const first = binding.handleEvents(events);
    const second = binding.handleEvents(events);

    expect(first.length).toBeGreaterThanOrEqual(3);
    expect(second).toEqual([]);
    expect(audio.played.length).toBe(first.length);
  });

  it("同一帧内高频命中受预算限制", () => {
    const audio = fakeService();
    const binding = new CombatAudioBinding(audio);
    const events = Array.from({ length: 10 }, (_, index) => ({
      type: "projectile-hit",
      projectileId: 100 + index,
      enemyId: 200 + index,
      damage: 4,
      position: vec,
      element: "ice",
      spellId: "p.ice",
      source: "direct",
    })) as unknown as CombatEvent[];

    const played = binding.handleEvents(events);
    const impacts = played.filter((cue) => cue.id.includes(".impact"));
    expect(impacts.length).toBeLessThanOrEqual(3);
  });

  it("阶段同步只调用一次 setPhase", () => {
    const audio = fakeService();
    const binding = new CombatAudioBinding(audio);
    binding.handlePhase("playing");
    binding.handlePhase("playing");
    binding.handlePhase("paused");
    expect(audio.setPhase).toHaveBeenCalledTimes(2);
  });

  it("Boss 声音接口按 kind 映射", () => {
    const audio = fakeService();
    const binding = new CombatAudioBinding(audio);
    binding.notifyBoss({ kind: "telegraph" });
    binding.notifyBoss({ kind: "skill" });
    binding.notifyBoss({ kind: "defeat" });
    expect(audio.played).toEqual(["boss.telegraph", "boss.skill", "boss.defeat"]);
  });
});

describe("声音库完整性", () => {
  it("每条声音都有真实发声层", () => {
    for (const [id, spec] of Object.entries(SOUNDS)) {
      expect(spec.layers.length, id).toBeGreaterThan(0);
      expect(spec.gain, id).toBeGreaterThan(0);
      for (const layer of spec.layers) {
        if (layer.kind === "sample") expect(CLIP_PATHS[layer.clip], id).toBeTruthy();
        else expect(layer.duration, id).toBeGreaterThan(0);
      }
    }
  });

  it("爆炸类声音至少三层，保证质感不是单音", () => {
    for (const element of ["fire", "ice", "lightning", "arcane"] as const) {
      const id = ELEMENT_SOUNDS[element].explode;
      expect(SOUNDS[id].layers.length, id).toBeGreaterThanOrEqual(3);
    }
  });

  it("预加载清单里的素材都有路径", () => {
    expect(PRELOAD_CRITICAL.length).toBeGreaterThan(0);
    for (const clip of PRELOAD_CRITICAL) expect(CLIP_PATHS[clip]).toBeTruthy();
  });
});
