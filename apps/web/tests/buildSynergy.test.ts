import { BUILD_PRESETS, SPELLS, presetWand, type BuildPreset } from "@spellweft/game-data";
import { createWandState } from "@spellweft/spell-core";
import {
  createCombatState,
  drainEvents,
  spawnEnemy,
  stepCombat,
  vec3,
  type EnemyDefinition,
} from "@spellweft/combat-core";
import { INITIAL_LIBRARY } from "../src/hub/data/content";
import { describe, expect, it } from "vitest";

/**
 * 构筑协同的「数据 ⇄ 真实战斗」契约（第 43 轮 B2）。
 *
 * BUILD_PRESETS 里每套构筑都声明了自己靠什么元素反应吃收益。
 * 这里不跑单测里的假算例，而是把它丢进 combat-core 的真实战斗循环，
 * 看反应事件到底有没有按声明出现：
 * - 声明了反应却没出现 → 要么构筑装不出来，要么规则被改坏了；
 * - 声明「不靠反应」却出现了反应 → 数据说明过期，要同步更新。
 *
 * 三个木桩刻意靠得很近（间距 < CHAIN_RADIUS），因为导电连锁与蒸汽爆发
 * 本身就是「群体才吃得到」的收益，单体测试会误判成没生效。
 */

const dummy: EnemyDefinition = {
  id: "enemy.synergy-dummy",
  name: "协同木桩",
  maxHp: 1000000,
  radius: 0.9,
  speed: 0,
  attackDamage: 0,
  attackRange: 0,
  attackCooldown: 99,
  behavior: "melee",
  xp: 1,
  color: "#ffffff",
};

interface Observation {
  casts: number;
  damage: number;
  reactions: string[];
}

/** 从注册表读元素；修正器 / 多播 / 触发这类非投射物没有 element 字段 */
function elementOf(spellId: string): string | null {
  const spell = SPELLS[spellId] as { element?: string } | undefined;
  return spell?.element ?? null;
}

/** 与 fight 同构，但槽位由调用方直接给：用来验证「从这几张卡出发能不能真的打出反应」 */
function fightSlots(slots: readonly (string | null)[], steps: number): Observation {
  const mutableSlots = [...slots];
  const wand = { ...presetWand(BUILD_PRESETS[0]), slots: mutableSlots };
  const state = createCombatState({
    weapon: { catalog: SPELLS, wand, build: { wandId: wand.id, slots: mutableSlots }, state: createWandState(wand) },
    arenaHalfSize: 20,
  });
  spawnEnemy(state, dummy, vec3(6, 0, 0));
  spawnEnemy(state, { ...dummy, id: "enemy.starter-dummy-b" }, vec3(7.2, 0, 0));
  spawnEnemy(state, { ...dummy, id: "enemy.starter-dummy-c" }, vec3(6, 0, 1.6));

  let casts = 0;
  let damage = 0;
  const reactions: string[] = [];
  for (let step = 0; step < steps; step += 1) {
    stepCombat(
      state,
      {
        moveX: 0,
        moveZ: 0,
        dash: false,
        cast: {
          wantsToFire: true,
          aimDirection: vec3(1, 0, 0),
          targetId: null,
          aimSource: "manual",
          mode: "manual",
        },
      },
      1 / 60,
    );
    for (const event of drainEvents(state)) {
      if (event.type === "cast") casts += 1;
      else if (event.type === "projectile-hit") damage += event.damage;
      else if (event.type === "element-reaction") {
        damage += event.damage;
        reactions.push(event.kind);
      }
    }
  }
  return { casts, damage, reactions };
}

/** 真实战斗采样：只读 CombatEvent，不掺任何预览侧推算 */
function fight(preset: BuildPreset, steps: number): Observation {
  const wand = presetWand(preset);
  const state = createCombatState({
    weapon: { catalog: SPELLS, wand, build: { wandId: wand.id, slots: preset.slots }, state: createWandState(wand) },
    arenaHalfSize: 20,
  });
  spawnEnemy(state, dummy, vec3(6, 0, 0));
  spawnEnemy(state, { ...dummy, id: "enemy.synergy-dummy-b" }, vec3(7.2, 0, 0));
  spawnEnemy(state, { ...dummy, id: "enemy.synergy-dummy-c" }, vec3(6, 0, 1.6));

  let casts = 0;
  let damage = 0;
  const reactions: string[] = [];
  for (let i = 0; i < steps; i += 1) {
    stepCombat(
      state,
      {
        moveX: 0,
        moveZ: 0,
        dash: false,
        cast: {
          wantsToFire: true,
          aimDirection: vec3(1, 0, 0),
          targetId: null,
          aimSource: "manual",
          mode: "manual",
        },
      },
      1 / 60,
    );
    for (const event of drainEvents(state)) {
      if (event.type === "cast") casts += 1;
      else if (event.type === "projectile-hit") damage += event.damage;
      else if (event.type === "element-reaction") reactions.push(event.kind);
    }
  }
  return { casts, damage: Math.round(damage), reactions };
}

const WINDOW_STEPS = 900; // 15 秒：够洗牌法杖走完一轮以上，也够反应冷却过去
const observed = new Map<string, Observation>();
for (const preset of BUILD_PRESETS) observed.set(preset.id, fight(preset, WINDOW_STEPS));

describe("构筑协同：声明的元素反应必须在真实战斗里打出来", () => {
  for (const preset of BUILD_PRESETS) {
    it(preset.id + " 的协同声明与真实战斗一致", () => {
      const result = observed.get(preset.id)!;
      expect(result.casts, preset.id + " 一次都没打出来").toBeGreaterThan(0);

      if (preset.synergy.reaction === null) {
        // 声明「不靠反应」：真出现了反应就说明数据说明过期，必须同步
        expect(result.reactions, preset.id + " 声明不靠反应，却打出了 " + result.reactions.join(",")).toEqual([]);
        return;
      }
      expect(
        result.reactions,
        preset.id + " 声明 " + preset.synergy.reaction + "，实际只打出 " + (result.reactions.join(",") || "无"),
      ).toContain(preset.synergy.reaction);
    });
  }

  it("三套构筑的战斗指纹互不相同（伤害 / 出手数 / 反应组合）", () => {
    const fingerprints = BUILD_PRESETS.map((preset) => {
      const result = observed.get(preset.id)!;
      return [preset.id, result.damage, result.casts, [...new Set(result.reactions)].sort().join("+")].join("|");
    });
    expect(new Set(fingerprints).size).toBe(BUILD_PRESETS.length);
  });

  it("开局库能同时握住「制造潮湿」与「引爆潮湿」两只手（不手抄 id，全部从数据推导）", () => {
    // 直接读 hub 的权威初始库，而不是在测试里抄一份，避免两处漂移
    for (const spellId of INITIAL_LIBRARY) {
      expect(SPELLS[spellId], spellId + " 必须真实存在").toBeTruthy();
    }
    const elements = INITIAL_LIBRARY.map((id) => elementOf(id));
    // 反应规则（combat-core/reactions.ts）：冰命中留潮湿，雷打潮湿 → 导电连锁
    expect(elements, "开局库必须有湿润源，否则反应链摸不到").toContain("ice");
    expect(elements, "开局库必须有电系引爆源").toContain("lightning");
    // 火与触发仍然要靠研究/升级解锁，开局不白送
    expect(elements, "火系不该在开局库里").not.toContain("fire");
  });

  it("这两张开局织式真的能在战斗里打出导电连锁", () => {
    const wetId = INITIAL_LIBRARY.find((id) => elementOf(id) === "ice");
    const arcId = INITIAL_LIBRARY.find((id) => elementOf(id) === "lightning");
    expect(wetId, "开局库缺湿润源").toBeTruthy();
    expect(arcId, "开局库缺电系源").toBeTruthy();

    // 用「开局就能装出来的」槽位：冰 → 雷 → 冰 → 雷，跑真实战斗
    const observation = fightSlots([wetId!, arcId!, wetId!, arcId!, null], 900);
    expect(observation.casts, "连一次都没打出来，说明构筑装不起来").toBeGreaterThan(0);
    expect(
      observation.reactions,
      "开局组合没能触发导电连锁，玩家第一局看不到任何元素反应",
    ).toContain("conductive-chain");
  });
});
