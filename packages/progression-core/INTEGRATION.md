# 与 Combat Core 的集成契约

本文是 `@spellweft/progression-core` 交给整合 Agent 的接口说明：**Combat Core 需要广播哪些事件、
事件长什么样、什么阶段触发、幂等怎么保证、预算怎么记账**。

前提：本包**不修改** Combat Core、Spell Core 与 Web，只要求它们在固定节点广播事件；
成长系统只回 `WorldRequest`（请求），执行权始终在战斗侧。

---

## 1. 进局装配（一次性）

```ts
import {
  assembleProgression, runEffectInputs, actionBarFor,
} from "@spellweft/progression-core";

// meta: MetaProgressionState（局外）  run: RunProgressionState（局内）  content: 内容数据
const assembled = assembleProgression(
  runEffectInputs(meta, run, content),
  // baseStats 必须给出倍率类属性的基线，否则 mul 无处可乘（乘法不会凭空造属性）
  { maxHealth: 100, maxMana: 120, manaRegen: 8, damageMultiplier: 1, moveSpeed: 1, damageReduction: 1 },
);
```

| 字段 | 用法 |
| --- | --- |
| `assembled.stats` | 覆盖 CombatState 的基础属性（只含被效果触及的键，其余保持战斗侧原值） |
| `assembled.skills` | 乘到 E / Q 的冷却与伤害上（`cooldownMultiplier`、`damageMultiplier`…） |
| `assembled.runStartRequests` | 进局立即执行的请求（例如 `heal`） |
| `assembled.itemGrants` | 进局发放的物品（`channel: "item"`） |
| `assembled.effects` | **事件派发时原样传回**，不要自己筛 |
| `assembled.actionBarSlots` | 恒为 `["E","Q"]`，不要自己拼操作栏 |
| `assembled.layers` | 调试面板用：每条加成来自哪一层、哪个来源 |

只在局外面板展示永久收益时用 `assembleMetaProgression(metaEffectInputs(meta, content))`，它不碰任何局内状态。

---

## 2. 事件契约

### 2.1 事件种类与触发阶段

| kind | 触发阶段 | Combat Core 何时广播 | 建议 amount / tags | 幂等 id 建议 |
| --- | --- | --- | --- | --- |
| `run-start` | `run-start` | 装配完成后，每局一次 | — | `runId + ":run-start:0"` |
| `combat-start` | `combat-start` | 每场战斗/每波开始 | `amount` = 波次 | `runId + ":combat-start:" + wave` |
| `cast` | `on-cast` | 一次施法真正生效（法杖打出了东西） | `sourceId` = 法杖/法术 id，`amount` = 法力花费 | `runId + ":cast:" + castSeq` |
| `hit` | `on-hit` | 投射物命中目标 | `amount` = 伤害，`targetId`，`tags` = [元素] | `runId + ":hit:" + projectileId + ":" + targetId` |
| `kill` | `on-kill` | 敌人死亡 | `amount` = 1（或经验值），`targetId` | `runId + ":kill:" + enemyId` |
| `damage-taken` | `on-damage-taken` | 玩家受伤（无敌帧结算之后） | `amount` = 实际扣血 | `runId + ":damage-taken:" + hitSeq` |
| `pickup` | `on-pickup` | 拾取物品/资源 | `amount` = 数量，`targetId` = 物品 id | `runId + ":pickup:" + pickupId` |
| `room-clear` | `on-room-clear` | 清怪 / 房间结束 | — | `runId + ":room-clear:" + roomId` |
| `run-end` | `run-end` | 撤离 / Boss 胜利 / 死亡之后、结算之前 | — | `runId + ":run-end:0"` |

阶段映射在代码里是常量 `COMBAT_EVENT_PHASES`，不要在不同模块里各写一份。

### 2.2 数据结构

```ts
interface CombatEvent {
  eventId: string;        // 一局内唯一，幂等的唯一依据
  runId: string;          // 同一局的所有事件共享
  kind: CombatEventKind;  // 见上表
  tick: number;           // 单调递增的逻辑步 / 帧号
  depth?: number;         // 链深，Combat Core 原生事件为 0
  amount?: number;        // 标量：伤害、数量、波次
  tags?: string[];        // 元素、暴击、来源标注
  targetId?: string;      // 被打的敌人 / 拾取的物品
  sourceId?: string;      // 技能 id / 法术 id / 法杖 id
}
```

### 2.3 广播姿势

```ts
const result = dispatchCombatEvent({
  effects: assembled.effects,   // 装配期拿到的那一份
  event: { eventId, runId, kind, tick, amount, tags, targetId, sourceId },
  ledger: run.events,           // 局内事件账本（必须持久化，见第 6 节）
  budget: run.budget,           // 局内预算状态（就地记账）
});

run = { ...run, events: result.ledger };   // 账本要写回，否则读档后去重失效
for (const request of result.requests) applyWorldRequest(request);
```

### 2.4 幂等约束（硬要求）

1. **eventId 一局内唯一且稳定**。同一个逻辑事件重复广播时**必须用同一个 eventId**。
2. 成长系统内部用 `EventLedger` 去重：重复投递 = **零副作用**（不产请求、不推进账本、不消耗动作额度、不写预算日志）。
3. 账本容量默认 256，超限淘汰最老记录。**不要用不同 eventId 重复广播同一事件**来绕过幂等。
4. 派生事件必须用 `deriveEvent(parent, { kind, index })` 生成 id（`父id>kind#序号`），不要自己拼随机串。
5. 结算幂等与事件幂等是两层独立保险：`settleRun` 按 `runId` 去重，
   `claimPermanentReward` 按 `runId + ":" + rewardId` 去重。重复调用只返回第一次的凭据。

### 2.5 事件链与递归

- 由效果 `WorldRequest` 引起的战斗结果，必须作为**派生事件**重新广播，且 `depth = parent.depth + 1`。
- `maxChainDepth` 默认 4，超过即拒绝（不产请求、不进账本）。
- 追加攻击 / 追加触发不要自己在 Combat Core 里递归展开，统一走 `extra-attack` / `extra-trigger` 请求 + 预算。

---

## 3. WorldRequest 执行建议

| request | 建议实现 | 约束 |
| --- | --- | --- |
| `spawn-pickup` | 生成经验球 / 拾取物 | 由此产生的拾取事件必须走派生事件 |
| `damage-area` | 调用现有范围伤害 API | 因此产生的受伤/死亡事件必须 depth + 1 |
| `heal` | 治疗 | 不得超过最大生命 |
| `grant-resource` | 局内暂存，结算时交给 `claimPermanentReward` | 不要直接写钱包 |
| `reveal-area` / `open-rift` / `reroll-reward` | 世界层 | 与本包无关，仅转发 |
| `extra-attack` | 重复一次攻击判定 | 不重新扣法力、不再广播 `cast`；受双上限约束 |
| `extra-trigger` | 入队一个后续触发 | depth + 1；受单局派生事件额度约束 |

---

## 4. 预算（`run.budget`）

| 配置项 | 默认 | 含义 |
| --- | --- | --- |
| `perEventActions` | 32 | 单次事件最多派发多少条动作 |
| `perRunTriggeredEvents` | 256 | 一局最多允许多少「被效果派生出来的事件」 |
| `maxChainDepth` | 4 | 事件链最大深度 |
| `extraAttacksPerEvent` | 2 | 单次事件最多追加几次攻击 |
| `extraAttacksPerRun` | 20 | 一局最多追加几次攻击 |

被挡下的动作会计入 `run.budget.throttled`（上限 64 条，超出只记计数），
每次派发也会在结果的 `throttled` 里给出本次的拦截原因，方便定位"为什么这件遗物没生效"。
用 `summarizeBudget(run.budget)` 可以直接拿到面板要的数字。

---

## 5. 操作约束：只有 E 与 Q

- Combat Core 的按键表固定两个技能槽；**技能树/遗物只能改这两个技能的效果，不能新增按键**。
- 装配期用 `assembled.actionBarSlots`（恒为 `["E","Q"]`）或 `actionBarFor(tree, progress, extraEffects)` 生成操作栏。
- `"flag"` 类技能修正（例如 `"ignite"`）只是语义标签，表现由战斗侧解释，**不要**据此长出新按钮。
- 内容配置由 `validateCharacterSkillTree` 兜底：出现 E / Q 之外的槽位会直接报 `unexpected-slot-*`。

---

## 6. 存档与续玩

1. 用 `createProgressionSnapshot(meta, run)` 生成 v2 快照，`restoreProgressionSnapshot(value)` 读取（自动迁移 v1）。
2. **必须持久化 `run.budget` 与 `run.events`**：
   否则读档后事件去重与预算会归零，玩家能靠"存档-读档"反复触发同一批遗物。
3. **必须持久化 `meta.resources.receipts` 与 `meta.resources.claims`**：
   这是"同一局不重复发奖"的唯一依据。
4. 快照是纯 JSON，`JSON.stringify` 往返无损（有测试守）。

---

## 7. 自检清单（整合完成后逐条确认）

- [ ] 进局调了一次 `assembleProgression`，并把 `stats` / `skills` 应用到了 CombatState。
- [ ] 九个事件都在对应节点广播，`eventId` 稳定且一局内唯一。
- [ ] 派生事件用 `deriveEvent` 生成，`depth` 递增。
- [ ] 每次派发都把 `result.ledger` 写回 `run.events`。
- [ ] `requests` 由战斗/世界层执行，成长系统没有反向 import Combat Core。
- [ ] 操作栏来自 `actionBarFor` 或 `actionBarSlots`，没有第三个技能键。
- [ ] 结算与永久奖励都通过 `settleRun` / `claimPermanentReward`，没有直接改钱包。
- [ ] 存档里带上了 `budget` / `events` / `receipts` / `claims`。
