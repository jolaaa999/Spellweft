# @spellweft/progression-core

Spellweft 的成长与进度内核。

七个规则模块 + 装配管线 + 事件契约 + 局内外状态容器 + 长期存档，全部是**纯函数与纯数据**：
不依赖 Combat Core / Spell Core / 任何引擎，可以脱离游戏单独跑测试，也可以整份 `JSON.stringify` 存档。

> 与 Combat Core 的对接细节（事件名、结构、阶段、幂等、预算）见 [INTEGRATION.md](./INTEGRATION.md)。

---

## 1. 模块一览

| 文件 | 职责 |
| --- | --- |
| `src/rng.ts` | 确定性随机（mulberry32 + FNV-1a，与 combat-core 同算法） |
| `src/effect.ts` | 统一 `EffectDescriptor`、效果阶段、来源层、属性结算、技能修正 |
| `src/budget.ts` | 效果预算：动作数、派生事件数、链深、追加攻击 |
| `src/events.ts` | 事件契约：9 种战斗事件、事件账本、幂等派发、派生事件 |
| `src/talent.ts` | 全局天赋（账号级） |
| `src/character.ts` | 角色技能树（每角色一份）+ E/Q 操作栏 |
| `src/library.ts` | 永久法术库 + 本局起始法术抽样与合法性校验 |
| `src/relic.ts` | 遗物与遗物容器（叠层、触发） |
| `src/inventory.ts` | 物品目录、背包、仓库、堆叠 |
| `src/settlement.ts` | 局内收益结算 + 永久奖励领取账本（幂等） |
| `src/resources.ts` | 元资源钱包 |
| `src/pipeline.ts` | 四层效果装配（本轮新增） |
| `src/run.ts` | 局内外状态容器与一局生命周期（本轮新增） |
| `src/snapshot.ts` | 存档快照 v2 + v1 迁移（本轮重写） |

---

## 2. 效果模型

### 2.1 一条效果是什么

```ts
type EffectChannel = "stat" | "skill" | "item" | "relic-trigger" | "world";
```

- `stat`：改属性（`add` / `mul`）；
- `skill`：改 E / Q 的冷却、伤害、半径、持续时间、次数、或打语义 flag；
- `item`：发/扣物品；
- `world`：向战斗/世界层提出请求（`WorldRequest`）；
- `relic-trigger`：在某阶段到点时派发一组动作。

触发动作里**刻意不允许**再出现 `relic-trigger`：类型层面断掉无限递归，运行时再用链深预算兜底。

来自外部 JSON 的效果请过一遍 `validateEffectDescriptor` / `validateEffectList`，
它会把问题定位到字段路径（例如 `effect.actions[0]:unknown-request-kind`）。

### 2.2 执行阶段

```ts
type EffectPhase = "meta" | "run-start" | "live" | "run-end";
```

| 阶段 | 什么时候结算 |
| --- | --- |
| `meta` | 只影响局外面板，不进战斗 |
| `run-start` | 进局装配时一次性结算（属性、技能修正、进局请求与物品） |
| `live` | 战斗中由事件驱动（`on-cast` / `on-kill`…） |
| `run-end` | 结算前一次性触发 |

### 2.3 来源层与生效顺序

```ts
type EffectLayerId = "account-talent" | "character-tree" | "run-relic" | "run-item";
```

顺序被写死为 `EFFECT_LAYER_ORDER`：

1. **账号天赋**（全角色共享）
2. **角色技能树**（角色专属）
3. **局内遗物**
4. **背包物品被动**

为什么这个顺序：从"最永久"到"最临时"。数值上 `add` 与 `mul` 分两段结算，
所以层序**不影响数值**（有测试交叉验证"打乱顺序结果相同"）；层序决定的是
**标签、请求、触发的先后**——同分优先时先到者先执行。

### 2.4 属性结算

- 先累加所有 `add`，再连乘所有 `mul`；乘法不会凭空造出属性（没有基线就没有结果）；
- `DEFAULT_BASE_STATS` 里倍率类属性的中性值是 1；
- `resolveStats` 除结果外还返回 `adds` / `muls` 明细，便于解释"这个数字怎么来的"。

---

## 3. 装配：整合层唯一入口

```ts
const assembled = assembleProgression(runEffectInputs(meta, run, content), baseStats);
```

返回的 `AssembledProgression` 包含：

| 字段 | 说明 |
| --- | --- |
| `layers` | 带层与来源的完整列表（调试面板：这条加成从哪来） |
| `effects` | 按层序展开的扁平列表，事件派发原样使用 |
| `statResolution` / `stats` | 装配期属性结果与明细 |
| `skills` | E / Q 的运行时修正 |
| `runStartRequests` | 进局立即执行的请求 |
| `itemGrants` | 进局发放的物品 |
| `triggers` | 全部触发描述符（派发时按阶段过滤） |
| `actionBarSlots` | 恒为 `["E","Q"]` |

局外面板用 `assembleMetaProgression(metaEffectInputs(meta, content))`，它不会碰到任何局内状态。

---

## 4. 事件与预算

```ts
const result = dispatchCombatEvent({ effects: assembled.effects, event, ledger: run.events, budget: run.budget });
```

派发顺序：**去重 → 链深校验 → 单事件额度开启 → 逐动作记账 → 写入账本**。

- 重复的 `eventId`：`accepted: false`、`duplicate: true`、不产请求、不推进账本、不消耗额度；
- 预算默认值：`perEventActions=32`、`perRunTriggeredEvents=256`、`maxChainDepth=4`、
  `extraAttacksPerEvent=2`、`extraAttacksPerRun=20`；
- 被挡下的动作记进 `budget.throttled`（上限 64 条，超出只计数），`summarizeBudget` 直接出面板数字。

---

## 5. 局内 / 局外严格隔离

```ts
interface MetaProgressionState { talents; characters; library; stash; resources }   // 跨局保留
interface RunProgressionState  { runId; seed; startedAt; relics; backpack; startingSpells; budget; events; finished }
```

两条状态**没有任何共享引用，字段也没有交集**（`assertRunIsolation` 会校验）。

- 合并只读：`runEffectInputs(meta, run, content)`；
- 写回只有两个口子：`finishRun`（资源 + 仓库）与 `claimPermanentReward`（永久奖励）；
- `finishRun` **绝不改动**`talents` / `characters` / `library`（有测试用 JSON 快照比对）。

### 5.1 一局的生命周期

```ts
const run = createRunProgressionState({ runId, seed, startingSpells });
// …战斗…
const finished = finishRun({ meta, run, outcome: "extracted" | "death" | "boss-victory", itemCatalog, now });
```

| 结果 | 材料 | 非材料物品 | 遗物 |
| --- | --- | --- | --- |
| 撤离 / Boss 胜利 | 全额结算进钱包 | 搬进局外仓库 | 清空 |
| 死亡 | 按保留比例结算 | 直接损失 | 清空 |

背包在结束时总是清空：撤离时东西已经在仓库里，死亡时东西就是没了。

---

## 6. 结算与永久奖励幂等

两层保险，键不同、职责不同：

| 接口 | 幂等键 | 作用 |
| --- | --- | --- |
| `settleRun(state, { runId, outcome, haul })` | `runId` | 一局只结算一次，重复调用只回放第一次的凭据 |
| `claimPermanentReward(state, { runId, rewardId })` | `runId + ":" + rewardId` | 同一局的多笔永久奖励（结算 / Boss 首通 / 任务…）各发一次 |

为什么需要第二层：一次冒险往往不止一笔"永久"奖励，只用 `runId` 记账挡不住同一笔奖励被领两次。
两者都写进 `SettlementState.claims`，`normalizeSettlementState` 会把旧存档缺失的 `claims` 补齐。

---

## 7. 起始法术的可施放性

```ts
const roll = rollStartingSpells({ library, catalog, seed, count: 3, requireCastableCount: 1, maxManaCost: 40 });
if (!roll.ok) { /* no-castable-spell 等 */ }
const issues = validateStartingSpells(roll.roll, { library, catalog, seed });
```

- 抽样时**先**按"能直接打出去"的条件保底挑够名额，再随机补足——事后替换会让随机流不可复现；
- 保底判定 = `castableKinds`（默认 `["projectile"]`）且 `manaCost <= maxManaCost`；
- 整套可施放法术为空时明确失败（`no-castable-spell`），不给玩家一套按不出伤害的开局；
- `validateStartingSpells` 把存档里的抽样结果重新判一遍，问题码：
  `count-mismatch` / `duplicate` / `unknown-spell` / `missing-castable` / `cost-too-high`。

> 边界：本模块只管**本局起始法术**。法杖内部 Deck 抽取、法力、触发器规则属于 Spell Core，本包一行都不碰。

---

## 8. 操作约束：只有 E 与 Q

- `ACTION_BAR_SLOTS = ["E","Q"]`，`actionBarFor(tree, progress, extraEffects)` 恒返回 2 条；
- `assembleProgression().actionBarSlots` 复用同一常量，整合层拿到的永远只有两格；
- `validateCharacterSkillTree` 会在内容加载期报出 `unexpected-slot-R`、`missing-skill-E` 这类问题；
- 技能修正里的 `"flag"` 只是语义标签，不会长出新按键。

---

## 9. 存档快照 v2

```ts
const snapshot = createProgressionSnapshot(meta, run);   // { version: 2, meta, run? }
const restored = restoreProgressionSnapshot(json);       // 校验 → 迁移 → 补齐
if (restored.ok) { /* restored.snapshot, restored.migrated */ }
```

v1 → v2 的差异：

| 项 | v1 | v2 |
| --- | --- | --- |
| 顶层 | `profile` + `run` | `meta` + `run`（`meta` 就是 `MetaProgressionState`） |
| 起始法术 | `string[]` + `startingSpellSeed` | 完整抽样结果（含 `castableIds` / `guaranteedCastableId`） |
| 局内账本 | 无 | `budget`（预算）与 `events`（去重） |
| 资源 | 只有钱包 | 钱包 + `receipts` + `claims` |

**必须落盘的字段**：`run.budget`、`run.events`、`meta.resources.receipts`、`meta.resources.claims`。
少任何一个，玩家都能靠"存档-读档"重刷同一批遗物触发或同一笔永久奖励。

诊断用：`inspectProgressionSnapshot(json)` 返回具体问题码（`run-budget-missing`、`run-events-missing-ledger`…）。

---

## 10. 测试

```
cd packages/progression-core
node node_modules/vitest/vitest.mjs run          # 13 个文件 / 110 个用例
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
```

| 文件 | 覆盖重点 |
| --- | --- |
| `tests/effect.test.ts` | 属性两段结算、技能修正、外部数据校验 |
| `tests/order.test.ts` | **效果叠加顺序**：层序、稳定排序、顺序无关性、跨层累乘 |
| `tests/events.test.ts` | **事件重复执行**：幂等、链深、动作/追加攻击/追加触发预算 |
| `tests/pipeline.test.ts` | 装配、局外装配、E/Q 操作栏 |
| `tests/run.test.ts` | **局内外隔离**、一局生命周期、撤离/死亡差异 |
| `tests/claims.test.ts` | **结算幂等**、多笔永久奖励、旧状态补齐 |
| `tests/library.test.ts` | 永久解锁、**起始法术合法性**与可施放性保障 |
| `tests/snapshot.test.ts` | v2 往返、缺账本诊断、v1 迁移 |
| `tests/talent.test.ts` / `character.test.ts` / `relic.test.ts` / `inventory.test.ts` / `settlement.test.ts` | 各模块规则 |

---

## 11. 目录与依赖约束

```
packages/progression-core/
  src/           规则实现（无运行时依赖）
  src/data/      示例内容数据（天赋 / 角色 / 遗物 / 物品 / 法术）
  tests/         vitest 用例
  INTEGRATION.md Combat Core 对接契约
```

硬约束：

1. **不 import** `@spellweft/combat-core` / `@spellweft/spell-core`，也不 import 任何渲染层；
2. **不改动** `packages/game-data` / `combat-core` / `spell-core` / `apps/web` / 根配置；
3. 所有状态必须可 `JSON.stringify` 往返（禁 `Map` / `Set` / `class`）；
4. 任何数值调整走内容数据，不在逻辑里写魔法数字。

---

## 12. 集成注意

- 本包**没有运行时依赖**，因此不需要参与构建顺序；TypeScript 直接读 `src/index.ts`；
- 本轮为在 worktree 内装依赖使用了 `pnpm install --lockfile=false`，
  **`pnpm-lock.yaml` 未改动**（根配置属于其他 Agent 的范围）。合并回主分支后请执行一次 `pnpm install` 让 lockfile 记录新包；
- 事件派发依赖 `run.events` 的写回，回放/续玩场景务必持久化；
- 若需新增效果类型，先加 `EffectDescriptor` 变体与 `validateEffectDescriptor` 分支，再加消费方，避免出现"能写出但没人执行"的效果。
