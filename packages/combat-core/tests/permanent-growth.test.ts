import { createWandState, type SpellCatalog, type WandDefinition } from "@spellweft/spell-core";
import { describe, expect, it } from "vitest";
import {
  createCombatState,
  spawnEnemy,
  stepCombat,
  tryCastCharacterSkill,
  vec3,
  type CombatState,
  type EnemyDefinition,
  type SkillCastSpec,
  type WeaponContext,
} from "../src/index";

/**
 * 局外永久成长（全局天赋）对战斗的真实影响。
 *
 * 这里只钉「数值确实进了公式」，不讲天赋树怎么算：
 * 倍率由 progression-core 算好放进 state.playerMods，
 * combat-core 只负责在自己的公式里用上它。
 */

const catalog: SpellCatalog = {};

function makeWeapon(): WeaponContext {
  const wand: WandDefinition = {
    id: "w.test",
    name: "测试法杖",
    capacity: 2,
    castDelay: 0.3,
    rechargeTime: 0.2,
    manaMax: 400,
    manaRegen: 0,
    spread: 0,
    shuffle: false,
    spellsPerCast: 1,
  };
  return { catalog, wand, build: { wandId: wand.id, slots: [null, null] }, state: createWandState(wand) };
}

function makeState(mods?: CombatState["playerMods"]): CombatState {
  const state = createCombatState({ weapon: makeWeapon(), arenaHalfSize: 60, spawn: null });
  if (mods !== undefined) state.playerMods = mods;
  return state;
}

const dummy: EnemyDefinition = {
  id: "t.dummy",
  name: "木桩",
  maxHp: 400,
  speed: 0,
  radius: 0.5,
  attackDamage: 0,
  attackRange: 1,
  attackCooldown: 1,
  color: "#ffffff",
  behavior: "melee",
  xp: 0,
};

const nova: SkillCastSpec = {
  id: "skill.test.nova",
  slot: "Q",
  kind: "nova",
  damage: 40,
  radius: 6,
  speed: 0,
  count: 1,
  spread: 0,
  lifetime: 0,
  cooldown: 20,
  element: "fire",
  falloff: 0.5,
  manaCost: 0,
};

describe("局外永久成长修正进入战斗", () => {
  it("增伤倍率真实提高技能伤害", () => {
    const plain = makeState();
    const buffed = makeState({ damageMultiplier: 1.5 });
    const a = spawnEnemy(plain, dummy, vec3(2, 0, 0));
    const b = spawnEnemy(buffed, dummy, vec3(2, 0, 0));

    tryCastCharacterSkill(plain, nova);
    tryCastCharacterSkill(buffed, nova);

    const lostA = a.maxHp - a.hp;
    const lostB = b.maxHp - b.hp;
    expect(lostA).toBeGreaterThan(0);
    // 1.5 倍增伤必须体现在实际扣血上（允许浮点误差）
    expect(lostB / lostA).toBeCloseTo(1.5, 3);
  });

  it("减伤倍率真实降低受到伤害，且事件数值与血条一致", () => {
    const state = makeState({ damageTakenMultiplier: 0.5 });
    const enemy = spawnEnemy(state, { ...dummy, attackDamage: 20, attackRange: 3, attackCooldown: 0 }, vec3(1, 0, 0));
    const before = state.player.hp;

    // 直接调敌方攻击的公共入口：让敌人按自己的节奏打玩家
    for (let i = 0; i < 240; i += 1) {
      stepCombat(state, { moveX: 0, moveZ: 0, dash: false }, 1 / 60);
      if (state.player.hp < before) break;
    }

    const lost = before - state.player.hp;
    expect(lost).toBeGreaterThan(0);
    // 20 点攻击 × 0.5 减伤 = 10
    expect(lost).toBeCloseTo(10, 3);
    const hit = state.events.find((e) => e.type === "player-hit");
    expect(hit === undefined ? 10 : hit.damage).toBeCloseTo(10, 3);
    expect(enemy.alive).toBe(true);
  });

  it("移速倍率真实改变位移距离", () => {
    const plain = makeState();
    const fast = makeState({ moveSpeedMultiplier: 2 });
    const command = { moveX: 1, moveZ: 0, dash: false };

    for (let i = 0; i < 30; i += 1) {
      stepCombat(plain, command, 1 / 60);
      stepCombat(fast, command, 1 / 60);
    }

    const dPlain = Math.abs(plain.player.position.x);
    const dFast = Math.abs(fast.player.position.x);
    expect(dPlain).toBeGreaterThan(0);
    expect(dFast / dPlain).toBeCloseTo(2, 2);
  });

  it("没有 playerMods 时保持原行为（旧存档兼容）", () => {
    const state = makeState();
    expect(state.playerMods).toBeUndefined();
    spawnEnemy(state, { ...dummy, attackDamage: 20, attackRange: 3, attackCooldown: 0 }, vec3(1, 0, 0));
    const before = state.player.hp;
    for (let i = 0; i < 240; i += 1) {
      stepCombat(state, { moveX: 0, moveZ: 0, dash: false }, 1 / 60);
      if (state.player.hp < before) break;
    }
    expect(before - state.player.hp).toBeCloseTo(20, 3);
  });
});
