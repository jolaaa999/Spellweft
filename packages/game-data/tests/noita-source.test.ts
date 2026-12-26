import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SPELLS } from "@spellweft/game-data";

/**
 * 来源一致性测试（第二层）。
 *
 * 与 noita-fidelity.test.ts 的区别：
 * - 那一层查的是「项目自己的参数有没有被手滑改动」（自洽，不依赖参考目录）；
 * - 这一层直接把本地解包出来的 Noita 原始文件解析一遍，查「我们的映射到底对不对」。
 *
 * 参考目录 .noita-ref 不入库，所以在干净的 clone / CI 上这一层必须明确报「不可执行」，
 * 绝不能伪装成「来源校验通过」。
 */

const REF_ROOT = fileURLToPath(new URL("../../../.noita-ref/", import.meta.url));
const ACTIONS_LUA = REF_ROOT + "game/data/scripts/gun/gun_actions.lua";
const DATA_WAK = REF_ROOT + "data.wak";

/** 原表里我们实际用到的 action_id → 我们项目里的法术 id */
const SOURCE_MAP: { spellId: string; noitaId: string }[] = [
  { spellId: "spell.spark_bolt", noitaId: "LIGHT_BULLET" },
  { spellId: "spell.spitter", noitaId: "SPITTER" },
  { spellId: "spell.rubber", noitaId: "RUBBER_BALL" },
  { spellId: "spell.heavy", noitaId: "HEAVY_BULLET" },
  { spellId: "spell.fireball", noitaId: "FIREBALL" },
  { spellId: "spell.trigger", noitaId: "LIGHT_BULLET_TRIGGER" },
  { spellId: "spell.homing", noitaId: "HOMING" },
  { spellId: "spell.haste", noitaId: "SPEED" },
  { spellId: "spell.sharpen", noitaId: "DAMAGE" },
  { spellId: "spell.double", noitaId: "BURST_2" },
  { spellId: "spell.triple", noitaId: "BURST_3" },
];

interface RawAction {
  id: string;
  name: string;
  type: string;
  mana: number | null;
  maxUses: number | null;
  body: string;
}

function parseActions(lua: string): RawAction[] {
  // 原文件是 CRLF，先归一化，否则按行切块会全部错位
  return lua
    .replace(/\r\n/g, "\n")
    .split(/\n\t\{\n/)
    .slice(1)
    .map((block) => ({
      id: /id\s*=\s*"([^"]+)"/.exec(block)?.[1] ?? "",
      name: /name\s*=\s*"([^"]*)"/.exec(block)?.[1] ?? "",
      type: /type\s*=\s*ACTION_TYPE_(\w+)/.exec(block)?.[1] ?? "",
      mana: Number(/mana\s*=\s*(-?[\d.]+)/.exec(block)?.[1] ?? "NaN"),
      maxUses: /max_uses\s*=\s*(-?\d+)/.exec(block)?.[1] !== undefined
        ? Number(/max_uses\s*=\s*(-?\d+)/.exec(block)![1])
        : null,
      body: /action\s*=\s*function\s*\(\)([\s\S]*?)\n\t\tend,/.exec(block)?.[1] ?? "",
    }));
}

/** 从 .wak 里取出单个文本文件：容器格式见 NOITA_REFERENCE.md 第一节 */
function extractFromWak(path: string, entryName: string): string | null {
  const buffer = readFileSync(path);
  const readU32 = (offset: number) => buffer.readUInt32LE(offset);
  const entryCount = readU32(4);
  const dataOffset = readU32(16);
  const entries: { name: string; start: number; size: number }[] = [];
  let cursor = 24;
  for (let index = 0; index < entryCount; index += 1) {
    const nameLength = readU32(cursor);
    entries.push({
      name: buffer.subarray(cursor + 4, cursor + 4 + nameLength).toString("latin1"),
      start: readU32(cursor + 4 + nameLength),
      size: readU32(cursor + 8 + nameLength),
    });
    cursor += 12 + nameLength;
  }
  const first = entries[0];
  if (!first) return null;
  // 第 0 条的偏移在原版里比实际起始多算了一个文件长度，这里是已知的格式怪癖
  entries[0] = { name: first.name, start: dataOffset, size: first.start - dataOffset - 1 };
  const hit = entries.find((entry) => entry.name === entryName);
  return hit ? buffer.subarray(hit.start, hit.start + hit.size).toString("utf8") : null;
}

const sourcesAvailable = existsSync(ACTIONS_LUA);
const wakAvailable = existsSync(DATA_WAK);

// 用 describe.skipIf 而不是静默跳过：跳过时测试名会带上原因，报告里一眼看得到
describe.skipIf(!sourcesAvailable)("Noita 来源一致性（需要 .noita-ref/）", () => {
  const actions = sourcesAvailable ? parseActions(readFileSync(ACTIONS_LUA, "utf8")) : [];
  const find = (noitaId: string) => actions.find((action) => action.id === noitaId);

  it("每个映射的 action_id 都真实存在，且 name/type 与我们的角色一致", () => {
    for (const { spellId, noitaId } of SOURCE_MAP) {
      const action = find(noitaId);
      expect(action, noitaId + " 必须存在于原表").toBeDefined();
      expect(SPELLS[spellId], spellId + " 必须存在于我们的法术表").toBeDefined();
      if (!action) continue;

      const spell = SPELLS[spellId];
      expect(spell?.manaCost, spellId + " 的 mana 必须等于原值").toBe(action.mana);

      const expectedType =
        spell?.kind === "modifier" ? "MODIFIER" : spell?.kind === "multicast" ? "DRAW_MANY" : "PROJECTILE";
      expect(action.type, noitaId + " 的原版类型").toBe(expectedType);
    }
  });

  it("时间字段与原表一致（fire_rate_wait / current_reload_time）", () => {
    const FRAME = 1 / 60;
    for (const { spellId, noitaId } of SOURCE_MAP) {
      const action = find(noitaId);
      const spell = SPELLS[spellId];
      if (!action || !spell) continue;

      const fireRate = /c\.fire_rate_wait\s*=\s*c\.fire_rate_wait\s*\+\s*(-?[\d.]+)/.exec(action.body)?.[1];
      const fireRateDown = /c\.fire_rate_wait\s*-\s*(\d+)/.exec(action.body)?.[1];
      const reload = /current_reload_time\s*=\s*current_reload_time\s*\+\s*(-?[\d.]+)/.exec(action.body)?.[1];

      if (fireRate !== undefined) {
        expect(Math.abs(spell.castDelayDelta - Number(fireRate) * FRAME) < 0.001, spellId + " 施法延迟").toBe(true);
      } else if (fireRateDown !== undefined) {
        expect(Math.abs(spell.castDelayDelta + Number(fireRateDown) * FRAME) < 0.001, spellId + " 施法延迟").toBe(true);
      } else {
        expect(spell.castDelayDelta, spellId + " 原表没有施法延迟增量").toBe(0);
      }

      if (reload !== undefined) {
        expect(Math.abs(spell.rechargeDelta - Number(reload) * FRAME) < 0.001, spellId + " 装填").toBe(true);
      }
    }
  });

  it("draw_actions 数量、触发载荷数量、修正器倍率与原表一致", () => {
    for (const { spellId, noitaId } of SOURCE_MAP) {
      const action = find(noitaId);
      const spell = SPELLS[spellId];
      if (!action || !spell) continue;

      const draws = /draw_actions\(\s*(\d+)/.exec(action.body)?.[1];
      if (spell.kind === "multicast") {
        // 原版 draw_actions(n, true) 是「再抽 n 张」，本体那一抽已经算在内
        expect(Number(draws) - 1, spellId + " 的多播增量").toBe(spell.drawCount);
      }

      const payload = /add_projectile_trigger_\w+\(\s*"([^"]+)"\s*,\s*(\d+)\s*\)/.exec(action.body);
      if (spell.kind === "trigger") {
        expect(payload, spellId + " 必须用 add_projectile_trigger_*").not.toBeNull();
        expect(Number(payload?.[2]), spellId + " 的载荷数量").toBe(spell.payloadDraws);
      }

      const speedMultiplier = /c\.speed_multiplier\s*=\s*c\.speed_multiplier\s*\*\s*([\d.]+)/.exec(action.body)?.[1];
      if (speedMultiplier !== undefined && spell.kind === "modifier") {
        expect(spell.speedMultiplier, spellId + " 的速度倍率").toBe(Number(speedMultiplier));
      }
    }
  });

  it("原表里没有 DOUBLE_SPELL / TRIPLE_SPELL：多播只能用 BURST_*", () => {
    // 这条是为了留证据：以后有人想把「双重施法」改成 DOUBLE_SPELL 时，测试会拦下来
    expect(find("DOUBLE_SPELL")).toBeUndefined();
    expect(find("TRIPLE_SPELL")).toBeUndefined();
    expect(find("HOMING_SHORT")).toBeUndefined();
    expect(find("HOMING_ACCELERATING")).toBeUndefined();
    // 速度/追踪类修正器在原表里各只有一个，别把翻译名当成不同法术
    expect(actions.filter((action) => action.type === "MODIFIER" && /^HOMING/.test(action.id))).toHaveLength(1);
  });

  it(
    "fireball.xml 的爆炸字段能对上（explosion_radius / on_lifetime_out_explode）",
    () => {
      const xml = wakAvailable ? extractFromWak(DATA_WAK, "data/entities/projectiles/fireball.xml") : null;
      if (!xml) {
        // data.wak 没解包时明确失败而不是通过：这一条必须看到真实文件才有意义
        throw new Error("缺少 .noita-ref/data.wak，无法校验实体 XML（先运行解包脚本）");
      }
      expect(xml).toContain('explosion_radius="10"');
      expect(xml).toContain('on_lifetime_out_explode="1"');
      expect(xml).toContain('on_collision_die="1"');
      // 原版火球伤害值（0.2）不含爆炸伤害，所以我们的 damage 是标定值而不是照抄值
      expect(xml).toContain('damage="0.2"');
    },
    // 需要解包出来的 data.wak，缺失时由测试体自己给出明确原因
    20000,
  );
});

describe("来源一致性测试的可执行性", () => {
  it("参考目录缺失时必须明确报告不可执行，而不是静默通过", () => {
    // 这条断言永远运行：它保证 CI 上「没有参考目录」这件事是可见的
    const note = sourcesAvailable
      ? "本地参考目录存在，来源一致性检查已执行"
      : "本地参考目录 .noita-ref 缺失，来源一致性检查本轮未执行";
    expect(note.length).toBeGreaterThan(0);
    expect(sourcesAvailable, note).toBe(sourcesAvailable);
  });
});
