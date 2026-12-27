import { afterEach, describe, expect, it, vi } from "vitest";
import type { CombatEvent } from "@spellweft/combat-core";
import { battleRate } from "../src/game/fieldPreferences";
import { CombatAudioBinding, resolveCombatSounds } from "../src/audio/combatAudio";
import type { GameAudioService } from "../src/audio/GameAudioService";
import { MusicDirector } from "../src/audio/MusicDirector";
import { renderMusicLoop } from "../src/audio/music";
import type { SoundId } from "../src/audio/types";

const at = { x: 4, y: 0, z: 2 };
const hurt = { type: "player-hit", sourceKind: "area", sourceId: 7, damage: 8 } as const;
const kill = (enemyId: number, definitionId = "enemy.slime"): CombatEvent =>
  ({ type: "enemy-died", enemyId, definitionId, position: at, xp: 2 });
function setup() {
  let time = 0;
  const playSfx = vi.fn((_id: SoundId, _options: { rateScale?: number; gainScale?: number }) => true);
  const binding = new CombatAudioBinding({ playSfx } as unknown as GameAudioService, () => time);
  return { playSfx, next: (elapsed: number, ...events: CombatEvent[]) => {
    time += elapsed;
    return binding.handleEvents(events).map(e => e.id);
  }};
}
afterEach(() => vi.unstubAllGlobals());

describe("战斗节奏与听觉层次", () => {
  it("默认从容，旧档与任意非法值不会导致停帧或加速", () => {
    expect([undefined, null, .8, .9, 1, 2, Infinity, -1, "1"].map(battleRate))
      .toEqual([.9, .9, .8, .9, 1, .9, .9, .9, .9]);
  });
  it("同一事件只响一次，跨帧连击起调，中断后回到低音", () => {
    const { next, playSfx } = setup();
    const one = kill(1);
    next(100, one);
    expect(next(10, one)).toEqual([]);
    next(140, kill(2));
    expect(next(120, kill(3))).toEqual(["enemy.death", "combat.momentum"]);
    expect(next(660, kill(4))).toEqual(["enemy.death"]);
    const pitch = playSfx.mock.calls.filter(([id]) => id === "enemy.death").map(([, opt]) => opt.rateScale!);
    expect(pitch[1]).toBeGreaterThan(pitch[0]);
    expect(pitch[2]).toBeGreaterThan(pitch[1]);
    expect(pitch[3]).toBe(pitch[0]);
  });
  it("清群达到上限后仍能听见一次精英破甲", () => {
    const { next } = setup();
    expect(next(1000, kill(1), kill(2), kill(3), kill(4, "enemy.slime.elite"), kill(5, "enemy.mage.elite")))
      .toEqual(["enemy.death", "enemy.death", "enemy.break"]);
  });
  it("仅实际受伤触发，受伤前后的清敌声都会给玩家反馈让位", () => {
    const { next, playSfx } = setup();
    expect(resolveCombatSounds({ ...hurt, damage: 0 })).toEqual([]);
    const light = resolveCombatSounds(hurt)[0];
    const heavy = resolveCombatSounds({ ...hurt, critical: true, damage: 34 })[0];
    expect(heavy.gainScale).toBeGreaterThan(light.gainScale!);
    expect(heavy.rateScale).toBeLessThan(light.rateScale!);
    next(100, kill(1), hurt);
    next(120, kill(2));
    next(110, kill(3));
    const levels = playSfx.mock.calls.filter(([id]) => id === "enemy.death").map(([, opt]) => opt.gainScale ?? 1);
    expect(levels).toEqual([.36, .36, 1]);
  });
  it("解码本地场景曲，拦住错误长度与错误响应", async () => {
    const fetch = vi.fn().mockResolvedValue({ok:true, arrayBuffer:async () => new ArrayBuffer(1)});
    vi.stubGlobal("fetch", fetch);
    const decoder = {decodeAudioData:vi.fn().mockResolvedValue({duration:64})};
    await renderMusicLoop("hall", 44100, decoder);
    expect(fetch.mock.calls[0][0]).toMatch(/assets\/audio\/score\/Lantern-Hall\.mp3$/);
    await expect(renderMusicLoop("battle", 44100, decoder)).rejects.toThrow("配乐长度异常");
    fetch.mockResolvedValue({ok:false, status:404});
    await expect(renderMusicLoop("battle", 44100, decoder)).rejects.toThrow("404");
    expect(decoder.decodeAudioData).toHaveBeenCalledTimes(2);
  });
  it("音乐包络只在战斗曲上生效，淡出能取消恢复，关停后不补播", async () => {
    const gain = { value:1, cancelScheduledValues:vi.fn(), cancelAndHoldAtTime: vi.fn(),
      setValueAtTime:vi.fn(), linearRampToValueAtTime:vi.fn() };
    const source = {connect:vi.fn(), start:vi.fn(), stop:vi.fn()};
    const ctx = {currentTime:10, sampleRate:48000, createGain:()=>({gain,connect:vi.fn()}),
      createBufferSource:()=>source, decodeAudioData:vi.fn().mockResolvedValue({duration:93})};
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ok:true, arrayBuffer:async () => new ArrayBuffer(1)}));
    const director = new MusicDirector(ctx as unknown as BaseAudioContext, {} as AudioNode);
    await director.play("battle");
    director.duckForHit();
    expect(gain.cancelAndHoldAtTime).toHaveBeenCalledWith(10);
    expect(gain.linearRampToValueAtTime.mock.calls.slice(-2)).toEqual([[.45,10.018],[1,10.38]]);
    director.stop(80);
    director.duckForHit();
    expect(gain.cancelScheduledValues).toHaveBeenCalledWith(10);
    expect(gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(.0001,10.08);
    expect(source.start).toHaveBeenCalledTimes(1);
  });
});
