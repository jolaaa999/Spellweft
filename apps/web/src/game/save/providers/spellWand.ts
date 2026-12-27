import { createWandState, isDeckUsable, restoreWandState, serializeWandState, type WandStateSave } from "@spellweft/spell-core";
import type { WandDefinition } from "@spellweft/spell-core";
import { SPELLS, WANDS } from "@spellweft/game-data";
import type { ComponentSnapshot, RestoreContext, SnapshotContext, SnapshotProvider } from "@spellweft/save-core";
import { COMPONENT, type SaveTarget } from "../types.ts";

export interface SpellWandSnapshot {
  /** 扩展字段可选，旧档仍使用原来完整的武器与背包。 */
  wandRun?: SaveTarget["wandRun"];
  wandId: string;
  /** 法杖定义的完整副本：升级会改 capacity / castDelay / manaMax，不能只存 id 再按内容表重建 */
  wand: WandDefinition;
  /** 构筑槽位（长度 = 法杖容量） */
  slots: (string | null)[];
  /** 牌堆运行时：drawPile / drawIndex / discard / shuffleCount / rngSeed / 使用次数 */
  wandState: WandStateSave;
  /**
   * 存档时 `state.uses` 是否存在。
   *
   * 为什么要单独记一个布尔：spell-core 只在「有剩余次数」时写 uses，
   * 于是「从未装过有限次数卡（undefined）」与「装过但已用完（[]）」在 payload 里长得一样。
   * 两者行为不同（前者新建、后者沿用空数组），不记这个布尔就无法逐字节还原。
   * 缺省视为 true：那是 0.4A 存档的语义（恢复时补成数组），老档因此仍然可读。
   */
  usesPresent?: boolean;
  /**
   * 背包里的其它法杖（Wand & Spell 0.3）。
   * 可选：0.2 及更早的存档没有这个字段，恢复时按「只有一把法杖」处理。
   */
  stash?: SavedWandInstance[];
}

/** 存档里一把法杖的最小持久化形态（wand 全量 + 槽位 + 运行时状态） */
interface SavedWandInstance {
  id: string;
  wand: WandDefinition;
  slots: (string | null)[];
  wandState: WandStateSave;
}

export const spellWandProviderVersion = 1;

/** Web 快照允许在首次装填前或刚扩容尚未施放时保存。
 * 保留未装填的种子和原抽序，由正常的下一次施法装填一次。 */
function restoreDeck(save:WandStateSave,wand:WandDefinition,slotCount:number) {
  const state=restoreWandState(save,{wand,slotCount});
  const previous=save.state.deck;
  if (!previous) return state;
  if (previous.slotCount===-1 && Array.isArray(previous.drawPile) && previous.drawPile.length===0 && previous.drawIndex===0 &&
      Array.isArray(previous.discard) && !previous.discard.length && Number.isInteger(previous.rngSeed)) {
    state.deck=createWandState(wand,{rngSeed:previous.rngSeed}).deck;
    // 位置未被使用过，沿用存档中的合法游标和洗牌次数。
    state.deckCursor=Number.isSafeInteger(save.state.deckCursor) && save.state.deckCursor>=0 &&
      save.state.deckCursor<slotCount ? save.state.deckCursor : 0;
    if (state.deck && Number.isSafeInteger(previous.shuffleCount) && previous.shuffleCount>=0) {
      state.deck.shuffleCount=previous.shuffleCount;
    }
  } else if (previous.slotCount>0 && previous.slotCount<slotCount && isDeckUsable(previous,previous.slotCount)) {
    // 扩容后未出手的牌堆仍是旧容量。用核心校验旧抽序，保持使用次数按新容量读取。
    const before=restoreWandState(save,{wand,slotCount:previous.slotCount});
    state.deck=before.deck;
    state.deckCursor=before.deckCursor;
  }
  return state;
}


/**
 * 法杖运行时 provider。
 *
 * 为什么用 spell-core 的 serializeWandState / restoreWandState 而不是自己抄一遍字段：
 * 牌堆与 RNG 的一致性规则属于 Spell Core（洗牌时机、耗尽末牌例外、使用次数扣除），
 * 存档层只搬运，不重新实现；任何字段增减都应该由 Spell Core 自己升级 WandStateSave.version。
 */
export function createSpellWandProvider(target: SaveTarget): SnapshotProvider<SpellWandSnapshot> {
  return {
    id: COMPONENT.spell,
    version: spellWandProviderVersion,
    required: true,
    capture(context: SnapshotContext): SpellWandSnapshot {
      void context;
      const weapon = target.combat.weapon;
      return {
        ...(target.wandRun && { wandRun: structuredClone(target.wandRun) }),
        wandId: weapon.wand.id,
        wand: { ...weapon.wand, alwaysCast: weapon.wand.alwaysCast ? [...weapon.wand.alwaysCast] : undefined },
        slots: [...weapon.build.slots],
        wandState: serializeWandState(weapon.state),
        usesPresent: Array.isArray(weapon.state.uses),
        // 背包里的其它法杖：故意逐把序列化 state，冷却/法力/游标必须原样回来
        stash: (target.combat.wandStash ?? []).map((held) => ({
          id: held.id,
          wand: { ...held.wand, alwaysCast: held.wand.alwaysCast ? [...held.wand.alwaysCast] : undefined },
          slots: [...held.build.slots],
          wandState: serializeWandState(held.state),
        })),
      };
    },

    restore(snapshot: ComponentSnapshot<SpellWandSnapshot>, context: RestoreContext): void {
      const data = snapshot.data;
      if (data.wandRun) {
        const { runId, pickups, start, library } = data.wandRun;
        if (library !== undefined && (!Array.isArray(library) ||
            new Set(library).size !== library.length ||
            library.some(id => typeof id !== "string" || !Object.hasOwn(SPELLS, id)))) {
          throw new Error("本局法术准入记录无效");
        }
        if (typeof runId !== "string" || !/^run\.[\w.-]+$/.test(runId) || !Array.isArray(pickups) ||
            pickups.some((pickup) => !pickup || typeof pickup.templateId !== "string" ||
              pickup.runWandId !== runId + ":" + pickup.templateId) ||
            (start !== undefined && (!start || !Number.isSafeInteger(start.capacity) || start.capacity <= 0 ||
              !start.definition || start.definition.id !== start.templateId || start.definition.capacity !== start.capacity ||
              !Array.isArray(start.slots) || start.slots.length !== start.capacity || !start.slots.some(Boolean) ||
              start.slots.some((id) => id !== null && (typeof id !== "string" || !Object.hasOwn(SPELLS, id)))))) {
          throw new Error("法杖收藏快照无效");
        }
        target.scratch.wandRun = structuredClone(data.wandRun);
      }
      const definition = WANDS[data.wandId];
      if (!definition && !data.wand) {
        // 内容表与存档都没有定义：不能拿别的法杖顶着，否则牌组长度、容量、法力全是假的
        throw new Error("存档里的法杖 " + data.wandId + " 在当前内容表里不存在，且存档未携带定义");
      }
      // 世界掉落法杖（wand.loot.*）不在内容表里，定义以存档为准；内容表法杖仍用表内定义做基线，
      // 这样旧存档里的数值修正能继续生效，而掉落法杖也能原样恢复。
      const wand: WandDefinition = {
        ...(definition ?? data.wand),
        ...data.wand,
        alwaysCast: data.wand.alwaysCast ? [...data.wand.alwaysCast] : undefined,
      };
      if (data.slots.length !== wand.capacity) {
        throw new Error(
          "法杖槽位数量与容量不一致：槽位 " + String(data.slots.length) + "，容量 " + String(wand.capacity),
        );
      }
      for (const slot of data.slots) {
        if (slot !== null && !SPELLS[slot]) throw new Error("存档槽位里的法术 " + slot + " 在当前内容表里不存在");
      }
      for (const always of wand.alwaysCast ?? []) {
        if (always !== null && !SPELLS[always]) {
          throw new Error("存档常驻法术 " + always + " 在当前内容表里不存在");
        }
      }
      const savedState = data.wandState.state;
      const state = restoreDeck(data.wandState,wand,data.slots.length);
      // 如果存档本来没有 uses，保留可选字段的原来形状，便于固定步摘要比较。
      if (data.usesPresent === false) {
        delete state.uses;
      } else if (savedState.uses !== undefined) {
        state.uses = savedState.uses.map((entry) => ({ ...entry }));
      } else if (!Array.isArray(state.uses)) {
        state.uses = [];
      }
      target.scratch.weapon = {
        catalog: SPELLS,
        wand,
        build: { wandId: wand.id, slots: [...data.slots] },
        state,
      };
      // 背包法杖：逐把还原成 WandInstance 放 scratch，等 combat provider 装配
      if (Array.isArray(data.stash) && data.stash.length > 0) {
        target.scratch.wandStash = data.stash.map((saved) => {
          // 世界掉落法杖（wand.loot.*）本来就不在内容表里，存档里的定义就是权威来源；
          // 只有内容表法杖才用表内定义做基线，避免旧档被改过的数值被覆盖。
          const definition = WANDS[saved.wand?.id ?? ""];
          if (!definition && !saved.wand) {
            throw new Error("存档背包里的法杖缺少定义：" + String(saved.id));
          }
          const heldWand: WandDefinition = definition ? { ...definition, ...saved.wand } : { ...saved.wand };
          return {
            id: saved.id,
            wand: heldWand,
            build: { wandId: heldWand.id, slots: [...saved.slots] },
            state: restoreDeck(saved.wandState, heldWand, saved.slots.length),
          };
        });
      }
      context.warnings.push(
        "法杖已恢复：" + wand.name + "（洗牌 " + String(wand.shuffle) + "，洗牌次数 " + String(state.deck?.shuffleCount ?? 0) + "）",
      );
    },

    validate(raw: unknown): { ok: true } | { ok: false; message: string } {
      const data = raw as SpellWandSnapshot;
      if (!data || typeof data.wandId !== "string") return { ok: false, message: "法杖 id 缺失" };
      if (!Array.isArray(data.slots)) return { ok: false, message: "槽位缺失" };
      if (!data.wandState || typeof data.wandState.version !== "number") {
        return { ok: false, message: "法杖运行时状态缺失" };
      }
      return { ok: true };
    },
  };
}

/** 采集时用的空法杖状态兜底：只在「新建一局」路径上用到，不参与恢复 */
export function freshWandState(wand: WandDefinition) {
  return createWandState(wand);
}
