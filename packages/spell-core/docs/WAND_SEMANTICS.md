# 法杖抽牌语义（Spell-0.3.1 校正版）

本文只讲**法杖解释器这一层**的规则：一张牌怎么被抽出来、什么时候洗牌、Always Cast 怎么收费。
法术效果本身（投射物、爆炸、修正器数值）见 SPELL_SEMANTICS.md 与 NOITA_SPELL_PORTING_MATRIX.md。

术语对齐原版（wiki Expert Guide: Draw 分的是三堆，我们照抄这三堆的名字）：

| 术语 | 含义 |
| --- | --- |
| 槽位 slot | 法杖物理面板上的一格，索引固定；玩家编辑的是它 |
| 牌组 Deck / drawPile | 本轮**抽取顺序**，元素是槽位下标；洗牌只改这个数组 |
| 弃牌 Discard | 本轮已经抽出去的槽位下标；装填时清空（牌回牌组） |
| 抽取额度 draw | 「本次施法还能再抽几个法术」的计数，来自 spellsPerCast 与多重施法 |
| 装填 reload | 牌组抽空后进入充能、弃牌回牌组（洗牌法杖此时重排） |

---

## 1. 牌组模型

运行时状态 `WandRuntimeState.deck`：

```ts
interface WandDeckState {
  drawPile: number[];   // 本轮抽取顺序（槽位下标）
  drawIndex: number;    // 下一个要读的 drawPile 位置
  discard: number[];    // 本轮已经抽出去的槽位下标
  slotCount: number;    // 生成 drawPile 时的槽位数
  rngSeed: number;      // 确定性随机状态（mulberry32）
  shuffleCount: number; // 已经洗过几次（首次装备 / 重建 / 每次装填各算一次）
}
```

规则：

1. **读取顺序 = drawPile 顺序**；一次施法从 `drawIndex` 向后读，不回头。
2. **空槽跳过**：不消耗抽取额度，但**推进读取位置**（P0 已有行为）。
3. **弃牌累积**：每读一张就进 `discard`；装填前不会再被抽到。
4. **装填**：`discard` 清空、`drawIndex` 归零，牌组回到完整一副。
5. `deckCursor` 保留为兼容字段 = 下一次要读的槽位下标；牌组结构的真相在 `deck` 里。
6. 状态缺 `deck`（旧存档）或槽位数变了（构筑被改）→ 重建，规则见第 3.4 节。

为什么把「槽位」和「牌组」拆开：洗牌只能影响抽取顺序。如果洗牌直接改 `slots`，
修正器作用域、法力账单的 `slotIndex`、预览里的「这张牌来自哪个槽位」全都会跟着变，
排错时分不清是规则错了还是顺序变了。

---

## 2. Non-Shuffle（`shuffle: false`）

- 每轮 `drawPile` 都是 `[0, 1, ..., n-1]`；装填后重复同一顺序。
- `shuffleCount` 恒为 0，`plan.shuffleApplied` 恒 false。
- 证据：wiki Wands#Shuffle「A non-shuffle wand will cast spells from left to right」；
  Expert Guide: Draw「The reload moves all spells from the Discard back to the Deck and orders
  them the same way they were initially placed」。

## 3. Shuffle（`shuffle: true`）

### 3.1 原版的四种洗牌时机

wiki Wands#Shuffle 原文：*"If Shuffle is Yes, then the effective order of spells on the wand
will be shuffled whenever: ...you switch to the wand; ...multicasts, modifiers, or other spells
that draw cause the wand to wrap; ...the wand recharges; or ...Wand Refresh refreshes the wand"*。

Expert Guide: Draw 的定义段进一步明确：*"On shuffle wands, the order of these spells is
randomized in one of the following scenarios: **before the first cast of the wand**, on wand
reload, on wand wrap, on Wand Refresh cast."*

### 3.2 我们的实现（逐条对照）

| 原版时机 | 我们 | 实现位置 |
| --- | --- | --- |
| 首次施法前 / 切换到该法杖 | ✅ 已实现 | `deck.ts` 的 `createInitialDeck`（洗牌法杖首次生成牌组时洗一次） |
| 装填（recharge） | ✅ 已实现 | `deck.ts` 的 `buildNextCycleDeck` |
| 构筑变化后重建 | ✅ 按「重新装备」处理（洗一次） | `deck.ts` 的 `normalizeDeck` |
| draw 造成的 wrap | ❌ 未实现（我们还没有 wrap 机制，见 3.5） | — |
| Wand Refresh | ❌ 未实现（没有这张法术） | — |

其余规则：

- 洗的是**整副牌（含空槽）**，只改 `drawPile`，不动 `slots`、不动抽取额度；
- 洗牌用 Fisher–Yates，随机数只来自注入的 `CastRng`；没注入时由 `deck.rngSeed` 派生 mulberry32，
  并把推进后的种子写回状态（不注入也完全可复现，预览与实战一致）；
- 一轮之内**绝不重排**：wiki 明说 *"They do not shuffle or randomly select a spell each time
  they need to draw a spell"*。

### 3.3 本轮修正了什么（上一轮的错误结论）

上一轮按字段名 `shuffle_deck_when_empty` 的字面语义实现为「第一轮走槽位顺序，抽空才第一次洗」，
并把「首轮是否洗」标成待核查。**这个结论是错的**：原版在第一次施法前就洗过了。

- 证据：上面两段 wiki 原文（两条独立页面互相印证）；
- 修改点：`deck.ts` 抽出 `createInitialDeck`，洗牌法杖在这里就洗一次；
  `normalizeDeck` 重建时也走它，所以「首次装备」与「改构筑后重新装备」共用同一段代码；
- 行为差异：洗牌法杖的**第一发**现在就是随机顺序；`shuffleCount` 从 1 起算，
  每次装填 +1（不再是 `[1,2,3]` 而是 `[1,2,3,4]`）；
- 未改动：抽取预算、触发器展开、多重施法、法力、装填节奏一律没动（有对应测试守着）。

### 3.4 重建的三种情况

| 情况 | 行为 |
| --- | --- |
| 状态里没有 `deck`（旧存档） | 重建；洗牌法杖洗一次，非洗牌法杖按槽位顺序并从 `deckCursor` 起读 |
| `slotCount` 与当前槽位数不符（玩家改构筑） | 同上（洗牌法杖视为重新装备，盘面从头开始） |
| `deckCursor` 与牌组对不上（外部手工改写） | 不洗，按槽位下标在牌组里重新定位 |

两种洗牌重建都**沿用旧 rngSeed**（从旧的随机状态继续推进），否则改一次构筑就会把随机序列打回起点。

### 3.5 与原版的已知差异

- **wrap（跨轮循环抽取）没实现**：原版里多重施法/修正器/触发弹在牌组抽空时会「绕过牌尾」继续抽
  （并因此触发一次洗牌）。我们在牌组读空时就结束本次施法并进入充能
  （P0 设计，README 有记录）。因此「wrap 洗牌」这一条无法实现，标为未实现而不是「已对齐」。
- **「切换到该法杖」无法单独感知**：spell-core 只拿到状态与构筑，没有装备事件。
  现在用「牌组重建」近似这个时机；如果战斗侧希望「每次切枪都重洗」，需要由它触发一次重建
  （见 HANDOFF.md 的集成项）。

---

## 4. Always Cast

### 4.1 规则（本轮定稿）

```ts
interface WandDefinition {
  alwaysCast?: (string | null)[]; // 顺序固定，省略 = 没有 Always Cast
}
```

1. **每次施法先读一遍**，位置在牌组抽取**之前**，与牌组共享同一个修正器上下文
   （所以「Always Cast: 伤害增强」强化整根法杖打出的每一发）。
   依据：wiki Wands#Always Casts「Each cast from the wand will have the Always Cast spell or
   modifier added to the **front of the block**」。
2. **不消耗抽取额度**：它不在牌组里，不占 `spellsPerCast` 的那一次抽取。
3. **不参与洗牌**：它不在 `drawPile` 里，洗牌与它无关；每轮、每一发都在。
4. **法力：正费用一律免除**，见 4.2。
5. **施法延迟 / 充能增量照常计入**：它每次都被执行。依据：wiki「Other than the above changes,
   Always Casts behave identically to a normal spell and all of the other modifications apply」，
   以及原版 `c.fire_rate_wait` 是逐次累加的。
6. **不作用于触发器内部**：载荷是独立的 shot state，Always Cast 不进去。
   依据：wiki「Keep in mind this means it won't apply to shot states within a Trigger/Timer」。
   实现上载荷子上下文拿到的 Always Cast 序列是空数组。
7. **Always Cast 的触发弹不触发载荷**：依据：wiki「Always Cast spells with Timer or Trigger
   variations applied will never activate their trigger/timer function」。
   所以我们既不展开载荷、也不让载荷占牌位，轨迹里留一条 `trigger-disabled`。
8. **上限 4 张**（`MAX_ALWAYS_CAST_SLOTS`）：依据原版本地数据
   `data/scripts/perks/perk_gamble_spawn.lua` 的 `always_casts < 4` 判断。解释器不截断，预览给警告。
9. **空牌组仍然不能施法**：Always Cast 不构成「有牌可抽」，`empty-wand` 依旧拒绝。
10. **使用次数**：作为 Always Cast 时视为**无限**。依据：wiki「Spells which normally have
    limited charges will be unlimited as an Always Cast」。本轮只落契约（见 4.4）。
11. 未实现类型（material / utility）在 Always Cast 里同样进轨迹（`unsupported`，
    `origin: "always-cast"`），不静默忽略。

### 4.2 法力结算（本轮修正的核心）

原版规则原文：*"Always Casts **don't cost more than 0 mana** ergo they're free unless it's
something like Add Mana or Blood Magic. Mana To Damage's cost is 0 but its action modifies the
mana amount so it is an exception."*

翻译成可实现的一条式子：**Always Cast 卡的法力贡献 = min(0, 卡面费用)**。

| 情形 | 牌组卡 | Always Cast 卡 |
| --- | --- | --- |
| 正费用（火球 10） | 扣 10 | 扣 **0**（记 `waivedMana: 10`） |
| 零费用 | 0 | 0 |
| 负费用（Add Mana −50） | 给 50 | **照常给 50** |
| 净收益超过法力上限 | 钳到 `manaMax` | 同 |

实现要点：

- 账单结构没变，仍然逐项列（`ManaBillEntry`），只多了可选的 `waivedMana`；
- 守恒关系不变式继续成立：`sum(manaBill.manaCost) === CastPlan.manaCost`；
- `ManaBillEntry.manaCost` 的语义明确为「**实际**扣掉的法力」，负数 = 给法力；
- 未实现：Mana To Damage（费用 0 但改法力总量的例外卡）。这类法术我们没有，标为待核查。

对应测试：`tests/always-cast.test.ts` 的「法力结算」小节（正费用免除 / 负费用生效 / 上限钳制 /
与普通法术组合 / 牌组费用仍然导致 no-mana）。

### 4.3 本地数据侧的旁证

| 结论 | 证据（本地合法副本 `.noita-ref/`） |
| --- | --- |
| Always Cast 是固定卡而不是牌组卡 | `scripts/gun/procedural/wands.lua` 用 **`AddGunActionPermanent`**，普通卡用 `AddGunAction` |
| 不占可用牌组容量 | `perks/perk_gamble_spawn.lua`：`always_casts = deck_capacity - EntityGetWandCapacity(wand)` |
| 上限 4 张 | 同处 `if (always_casts < 4) ... else GamePrintImportant("$log_always_cast_failed")` |
| 排在牌组之前 | 同处遍历法杖子实体时 `for i = always_casts + 1, #c` 才是普通牌 |
| 与抽取逻辑确实会互相影响 | `gun_action_utils.lua` 注释「Arvi (9.12.2020): DRAW_MANY cards were causing oddities as always casts」 |

（注意：本地 Lua **看不出**法力是否免除——那是引擎侧结算，所以这一条只能靠 wiki 机制资料确认，
来源与抓取日期记在第 13 节。）

### 4.4 使用次数契约（本轮只落契约）

- 类型：`SpellDefinitionBase.maxUses?: number`（undefined = 无限），本轮解释器**不消耗次数**；
- 已确定规则：作为 Always Cast 时视为无限（wiki）；
- 为后续实现预留的约定：扣次数时**只对 `slotIndex >= 0` 的读取扣**（Always Cast 卡的
  slotIndex 是 `-(序号+1)`，天然可区分），且`CastPlan.alwaysCastSpells` 已经能列出本次读过哪些；
- 明确不做：`max_uses` 的完整实现（按卡计数、耗尽后进弃牌、UI 显示）不在本轮范围。

### 4.5 与原版不同的适配行为

- **多重施法作为 Always Cast**：原版不会自然生成（wiki：自然生成的 Always Cast 不含
  Utility / Multicast / Material / Other 类），我们**允许**并让它给本次施法加抽取数。
  这是显式扩展，不是原版可复现的构筑；测试里也这么标注。
- **超上限不截断**：原版 perk 是直接拒绝添加，我们只警告，因为截断会让构筑「看起来有卡却不生效」。

---

## 5. 使用次数（原版 max_uses）

有限次数的卡记在**卡**上（不是法术 id 上），每次真正执行扣一次，扣到 0 之后这张卡就作废。

```ts
interface WandRuntimeState {
  uses?: WandUsesEntry[];   // { slot, spellId, remaining }
}

interface SpellDefinitionBase {
  maxUses?: number;         // 省略 = 无限（原版没写 max_uses 的卡就是无限）
}
```

规则与证据：

1. **只有写明了 max_uses 的卡才有次数**。本地 160 条 action 里 136 条有该字段，取值 1..1000；
   没写的（例如 BURST_2 这类多重施法）就是无限。
2. **执行一次扣一次**。抽取、载荷里执行、多重施法带出来的都算。载荷里的卡与它在外层是**同一张卡**，
   所以共用同一个计数。
3. **耗尽即跳过**：这张卡直接进弃牌堆、不执行、不计费、不加延迟，
   **通常不占抽取额度**——后面的牌继续抽。依据 wiki Expert Guide: Draw：
   *"If the spell is out of charges ... instead of going into the Hand it goes straight into the Discard
   and the spell after it gets drawn instead (the spell is effectively skipped)."*
   以及 wiki Spells#Uses：*"Wands will just skip over any depleted spells"*。
   轨迹里记 `action: "depleted"`，计划里给 `plan.depletedSpells`，预览给 `cast.depleted` 与警告。

3a. **末牌例外**：同一段 wiki 原文紧接着写
   *"This happens so long as the failed spell isn't the very last spell in the Deck, in which case it
   eats 1 Draw but still gets discarded."*
   ——失败的那张卡若正好是**牌堆里最后一张法术**，它仍然吃掉 1 次抽取（照样进弃牌堆）。
   实现：跳过时判断「这张之后还有没有法术」，没有了就 `drawsLeft -= 1`，
   轨迹说明写成「末牌例外：仍占 1 次抽取」。
   判定标准取「之后还有没有**法术**」而不是「还有没有槽位」：原版说的是 last *spell*，尾部空槽不算法术。
   为什么要有这条：会 wrap 的原版里，如果末牌耗尽的卡不占抽取额度，就等于白送一次跨轮抽取。
   我们暂时没有 wrap（见 3.5 / 第 11 节），所以它在**当前模型里观察不到玩法差异**，
   但规则本身按原版编码，等 wrap 落地时不会变成「免费的额外法术」。
4. **耗尽卡不产生任何开销**：不扣法力、不加施法延迟、不加充能。数值上等价于「这张卡不存在」，
   测试里用一张 manaCost 30 / castDelayDelta 0.4 的卡直接对齐。
5. **作为 Always Cast 时无限次数**：wiki Wands#Always Casts *"Spells which normally have limited
   charges will be unlimited as an Always Cast"*。所以我们既不扣、也不写记录。
6. **槽位换卡就重新计**：次数记录带 `spellId`，与当前槽位不一致时整条作废、按定义从满开始。
   这一条是为了避免「新卡带着旧卡的剩余次数」这种读档/改构筑后才会暴露的怪现象。
7. **次数属于必须存档的运行时状态**（见第 9 节）。少存一份，玩家读档就能白拿资源。
8. **不修改传入状态**：次数表在施法过程中就地扣减的是内部副本，最后整份写回新状态。

与原版的已知差异：

- 原版还有「扣别人次数的法术」（Divide By / Requirement 系列）以及「某些组合不扣次数」
  （wiki Spells 举例：Matter Eater 配 Long-Distance Cast 不消耗次数）。这些**都没有实现**，
  见第 14 节的待核查清单。
- 耗尽卡的末牌例外已按原版实现（见 3a）。因为**没有 wrap**，牌堆读完必然装填，
  所以它目前不改变任何可观察结果；测试用轨迹说明把这条规则钉住，防止以后被当成死代码删掉。
- **法力不足的逐卡跳过没有实现**：原版「法力不够的那张卡进弃牌堆、继续抽下一张」，
  我们是**整次施法原子失败**（P0 设计，见第 11 节）。因此末牌例外在「法力不足」路径上没有对应分支：
  这条路我们压根没有走「跳过单张卡」的模型。这是明确的模型差异，不是遗漏的实现细节。

## 6. Reload 边界

| 情形 | 行为 |
| --- | --- |
| 本次施法读到牌组末尾 | 施法后进入充能（`rechargeTime`），弃牌清空、`drawIndex` 归零；洗牌法杖此时重排 |
| 牌组剩下的位置全是空槽 | 同样算牌尾，**立刻装填，不空放**（P0 已修） |
| 充能未结束 | `recharging`，状态完全不变（不扣法力、不推游标） |
| 构筑变化（槽位数变化） | 下一次施法前重建牌组（见 3.4） |

`CastPlan` 里让 UI 不必靠猜的字段：

```ts
endsCycle: boolean;      // 本次施法是否触发了装填
shuffleApplied: boolean; // 本次施法之后是否执行了装填洗牌（首次装备的洗牌不体现在这里）
drawOrder: number[];     // 本次施法使用的抽取顺序（槽位下标）
alwaysCastSpells: string[]; // 本次施法读到的 Always Cast 法术
```

---

## 7. 触发时机与载荷作用域

### 7.1 三种触发时机

原版有三类（wiki Trigger：*"There are three types of trigger"*）：命中（Trigger）、定时（Timer）、
消亡（Expiration Trigger，游戏内 UI 叫 Death Trigger）。

```ts
type TriggerHook = "on-hit" | "on-timer" | "on-death";

interface PlannedTriggerPayload {
  hook: TriggerHook;
  conditions: TriggerCondition[];   // { kind: "hit" | "timer" | "expire"; atSeconds?: number }
  projectiles: PlannedProjectile[];
  manaCost: number;
  depth: number;
  chain: number;
}
```

为什么要输出**条件数组**而不是一个枚举：定时触发天然有「命中或到点，谁先到谁生效」两个条件，
写死成枚举，运行时就没法区分「命中就放」和「只等时间到」。

| hook | conditions | 依据 |
| --- | --- | --- |
| `on-hit` | `[{ kind: "hit" }]` | wiki Trigger：命中地形或实体时释放 |
| `on-timer` | `[{ kind: "hit" }, { kind: "timer", atSeconds }]` | wiki Timer：*"If an obstacle is hit before that duration has passed it will act similarly to a Trigger instead."* |
| `on-death` | `[{ kind: "expire", atSeconds }]` | wiki Expiration Trigger：*"casts another spell after the projectile has run out of lifetime or is destroyed"* |

时长换算（权威且本地可复核）：

- 原版固定 **60 帧/秒**（wiki Spells 脚注：*"Noita typically runs at 60fps, so to convert frames to
  seconds divide by 60"*；解释器导出 `NOITA_FRAMES_PER_SECOND = 60`）；
- `atSeconds = min(timerFrames / 60, lifetime)`：wiki Timer *"If longer, it fires when the projectile
  lifetime ends"*；
- 帧数来自本地数据：`add_projectile_trigger_timer(xml, frames, draws)` 的第二个参数——
  light_bullet 定时弹 10 帧、spitter 定时弹 40 帧、tentacle 定时弹 20 帧、bullet_slow 定时弹 100 帧。
- 消亡触发的 `atSeconds` 就是投射物寿命；wiki 也说明它可以用「改寿命」的方式调时机。

**实现边界**：解释器只输出「什么时候该放」这份纯数据。命中判定、计时器、投射物寿命都属于战斗运行时
（World Core / Babylon 侧），spell-core 不调用任何世界或表现代码。

### 7.2 载荷作用域（本轮修正）

| 属性 | 载荷内是否影响整根法杖 | 依据 |
| --- | --- | --- |
| 施法延迟 castDelay | **不影响**（隔离） | wiki Trigger「Payload Isolation」+ Spells：*"Cast delay is ... ignored entirely for spells inside Trigger payloads"* |
| 充能修正 recharge | **影响**（不隔离） | wiki Spells：*"All spells on a wand which modify Recharge time contribute to the final value ..., **including those inside Triggers**"* |
| 修正器（伤害/速度/半径/追踪） | 隔离 | wiki Trigger：「damage increasing modifiers applied to the payload do not affect the Trigger projectile」 |
| 法力 | 影响（同一次施法的总账） | 载荷在施法阶段一次性结算 |
| 使用次数 | 影响（同一张卡） | 见第 5 节 |

**本轮修掉的缺陷**：上一版只计入了载荷的施法延迟隔离，却**漏加了载荷的充能修正**。
wiki Spells 与 Trigger 两处原文都明确「充能修正连同载荷一起计入」，所以现在
`recharge += child.recharge`（测试：`tests/trigger-kinds.test.ts` 的「载荷的施法延迟被忽略、
充能修正照常计入」与其对照组）。

### 7.3 嵌套与多重施法

- 载荷是**独立的上下文**：修正器状态从零开始，修改器不外泄、也不内泄；
- 载荷的抽取额度独立于外层：载荷里的多重施法只扩大载荷自己的抽取数；
- 嵌套受预算约束：`maxNestingDepth = 4`、`maxTriggerChains = 8`，触顶时**只丢弃载荷**，
  触发弹本身照常发射（轨迹记 `budget-exhausted`）；
- 载荷占牌位：载荷里读掉的槽位在同一轮里不会再被外层读到，这一点与「洗牌只改顺序」一致。

### 7.4 与原版的已知差异

- 原版 wrap 可以发生在载荷作用域里（wiki Trigger 提到用 Wand Refresh 在载荷里塞一整根法杖的玩法）。
  我们没有 wrap，所以做不到；
- 原版「穿透投射物 + 定时」会沿飞行路径**反复释放同一份载荷**（wiki Timer）。我们没有穿透机制，
  载荷一律只释放一次；
- 原版法力不够时是「优先保触发弹、省略部分载荷」，我们是整次施法原子失败（见第 11 节）。

## 8. 确定性随机状态

- 解释器里**没有** `Math.random()`（`tests/shuffle.test.ts` 有一条架构测试扫全目录）。
- 随机只出现在一处：洗牌。两条路径：
  1. **注入**：`evaluateCast({ rng })`，随机状态所有权归调用方（战斗侧应注入 `RunState.rng`，
    才能做到「同种子整局复现」+「不同局不同顺序」）；注入模式下**不**改写 `state.deck.rngSeed`；
  2. **默认**：由 `deck.rngSeed`（初始 = `deriveWandSeed(wandId)`）派生 mulberry32，
     推进后的种子写回状态。不注入也完全可复现。
- 存档恢复：`rngSeed` 必须随牌组一起存，否则读档后洗牌序列会回到起点（见第 9 节）。

---

## 9. 存档契约（法杖运行时状态）

模块：`packages/spell-core/src/save.ts`

```ts
export const WAND_STATE_SAVE_VERSION = 2;   // v2 起包含使用次数（uses）
export interface WandStateSave { version: number; state: WandRuntimeState }

serializeWandState(state): WandStateSave          // 深拷贝，纯数据，可直接 JSON.stringify
restoreWandState(save, { wand, slotCount }): WandRuntimeState
isWandStateSave(value): boolean
```

**必须保存的字段**（缺一不可，否则恢复后行为会变）：

| 字段 | 为什么必须存 |
| --- | --- |
| `deck.drawPile` | 本轮抽取顺序；不存就等于帮玩家重洗一次 |
| `deck.drawIndex` | 读到第几张；不存会重复抽已经打出去的牌 |
| `deck.discard` | 本轮已经抽出去的牌（可从 drawIndex 重算，但我们照存，方便核对） |
| `deck.slotCount` | 判断牌组是否与当前构筑匹配 |
| `deck.rngSeed` | 洗牌序列的当前位置；不存则读档后重新开始 |
| `deck.shuffleCount` | 判断这一轮是否已经随机过、以及调试用 |
| `uses` | 每张有限次数卡还剩几次。少存一档，读档后玩家刚用掉的法术会「变回满次数」，等于白送资源 |
| `mana` / `nextCastAt` / `rechargeUntil` / `castCount` / `deckCursor` | 法力、冷却窗口、施法计数 |

**不需要存在这里的**：`WandDefinition`（capacity / shuffle / spellsPerCast / alwaysCast / 伤害数值）
与构筑（每个槽位放了什么）——它们属于数据与构建存档，读档时把同一份定义和槽位传回 `restoreWandState` 即可。

**恢复策略**：

1. 牌组合法（槽位数一致、`drawPile` 是 0..n-1 的排列）→ **原样沿用，绝不重洗**；
2. 牌组非法或缺失（旧存档 / 槽位被改）→ 重建，但**沿用存档里的 rngSeed**；
3. 越界字段一律钳到合法区间，不抛异常（读档路径上崩掉等于存档作废）；
4. `deckCursor` 一律由牌组重新派生，不信任存档里的旧值；
5. 兼容两种输入：带 `version` 的信封 + 裸 `WandRuntimeState`，以及 **v1 老存档**（没有 `uses`，
   读出来按「全部满次数」处理，行为与 v1 时代一致）；
6. 次数表逐条校验：槽位越界丢弃、`spellId` 为空丢弃、`remaining` 负数夹到 0、同槽位重复以后写的为准。
   法杖被改短（槽位数变少）时，多出来的记录自然被丢掉。

**边界说明（很重要）**：这里只保证「法杖运行时状态」恢复一致。
**不是**整个游戏世界存档恢复——怪物、掉落、地形、随机地图、玩家位置等由 World Core / Save Core 负责，
本模块既不知道也不校验它们。

对应测试：`tests/save.test.ts`（路径 A 一口气跑 12 次 vs 路径 B 跑 5 次→JSON 存读→继续 7 次，
逐次比较 drawOrder / manaBill / 触发结构 / 装填标记 / 最终牌组；另有「读档不重洗」
「旧格式裸状态」「损坏牌组修复」「字段越界钳制」「非洗牌法杖恢复」）。

---

## 10. 与 Combat Core 的集成要求

1. **法杖运行时状态必须整份保存**（`weapon.state` 就是 `WandRuntimeState`），
   切枪/暂停/退出都不能重建它——重建一次就等于重洗+重置游标。
2. **RNG 注入**：`tryCast` 里把 `RunState.rng` 传进 `evaluateCast({ rng })`，
   这样同一根法杖每局顺序不同、同局可复现；不注入也能跑，但同一法杖每局都一样。
3. **Always Cast 需要数据侧支持**：`WandDefinition.alwaysCast` 目前没人填（game-data 里两根法杖都没填），
   所以线上行为不变；要让玩家看到效果，需要在数据里加字段。
4. **法力上限**：`evaluateCast` 现在会把结果钳在 `[0, manaMax]`（负费用卡会净加法力）；
   战斗侧 `regenerateMana` 已经在钳，不需要改。
5. **触发时机**：`plan.projectiles[i].onHit.conditions` 是运行时唯一的触发依据。
   命中型看 `hit`；定时型同时有 `hit` 与 `timer`（谁先到谁生效）；
   消亡型只有 `expire`（跟着投射物寿命走，不要当成命中）。
   目前 combat-core 只在命中时释放载荷，定时/消亡还没有接入（见 HANDOFF.md 第 8 节）。
6. **使用次数**：`state.uses` 必须整份往返（切枪、读档都不能重建）。
   被跳过的卡只会出现在 `plan.depletedSpells` 与轨迹里，运行时不需要额外处理；
   但 UI 若要显示「这张用完了」，请读这两个字段而不是自己数。
7. **存档**：Save Core 序列化 `WandRuntimeState` 时请直接用
   `serializeWandState` / `restoreWandState`，不要自己挑字段——少存一个字段就是一类「读档后行为变了」的 bug。

---

## 11. 与原版有意不同的适配行为（汇总）

| 项 | 原版 | 我们 | 理由 |
| --- | --- | --- | --- |
| wrap（跨轮抽取 + wrap 洗牌） | 有 | 无（牌组空即装填） | P0 设计，改动会牵动触发器与多播的全部语义 |
| 无牌可抽时的法力不足处理 | 单张卡进弃牌，施法继续 | 整次施法原子失败（`no-mana`） | P0 设计：避免半截攻击 |
| 「切换到法杖」重洗 | 有 | 用「重建牌组」近似 | 解释器没有装备事件输入 |
| Multicast 作为 Always Cast | 不会自然出现 | 允许（加抽取数） | 显式扩展，便于构筑 |
| Always Cast 超 4 张 | perk 拒绝添加 | 允许并警告 | 不静默吞掉玩家配置 |

---

## 12. 不变式（测试守着）

1. `sum(manaBill.manaCost) === CastPlan.manaCost`，含 Always Cast、负费用与嵌套载荷；
2. 一轮之内 `drawPile` 不变，一轮结束后每张牌恰好被抽一次；
3. 同种子 ⇒ 相同 `drawOrder` 序列、相同 `rngSeed`、相同 `shuffleCount`；
4. 非洗牌法杖的 `drawOrder` 永远是 `[0..n-1]`，`shuffleApplied` 恒 false；
5. 预算触顶时不推进游标（没执行过的牌必须留在牌组里）；
6. `evaluateCast` 不修改传入的 `state`（牌组与状态都是值语义）；
7. Always Cast 正费用贡献恒为 0；负费用贡献恒等于卡面值；
8. 存档 → 恢复 → 继续施法，与一口气跑完完全一致（`tests/save.test.ts`），包括使用次数；
9. 有限次数卡：执行次数 + 剩余次数 = 定义次数；耗尽后该卡不再产生法力、延迟、充能与投射物；
   耗尽卡只有在「其后已无任何法术」时才占 1 次抽取（末牌例外），其余情况一律不占；
10. 触发条件：`on-hit` 恒为 `[{kind:"hit"}]`，`on-timer` 恒含 `hit+timer` 且
    `atSeconds <= lifetime`，`on-death` 恒为 `[{kind:"expire"}]`；
11. 载荷内修正器只改载荷内的投射物；载荷的 `recharge` 计入整根法杖，载荷的 `castDelay` 不计入。

---

## 13. 证据与抓取记录

本地合法持有的目标版本参考数据（开发者自有游戏副本，不进仓库）：

| 项 | 值 |
| --- | --- |
| 参考目录 | `.noita-ref/`（gitignore） |
| 分支 | `master` |
| `_version_hash.txt` | `9dbd52ced019a643169a2db02f46c77f8766c6e5` |
| `gun_actions.lua` 里带 `max_uses` 的 action | 136 / 160（取值 1..1000，未写 = 无限） |
| `add_projectile_trigger_timer(xml, frames, draws)` 帧数 | light_bullet 10、spitter 40、tentacle 20、bullet_slow 100 |
| `add_projectile_trigger_death(xml, draws)` | decoy / mine / pipe_bomb 三条（消亡触发） |
| `gun_actions.lua` sha256 | `32f559479b1282a44a1b0f2c9c936b650661da5e0269675441f69555e0be27a5` |

机制资料（本轮抓取时间 2026-10-28，引文为原文）：

| 页面 | 用途 |
| --- | --- |
| https://noita.wiki.gg/wiki/Wands （#Shuffle / #Always Casts） | 洗牌四种时机；Always Cast 的收费、触发、次数规则 |
| https://noita.wiki.gg/wiki/Guide:_Wand_Mechanics | 非洗牌 / 洗牌的基本抽取模型、多重施法与洗牌的相互作用 |
| https://noita.wiki.gg/wiki/Expert_Guide:_Draw | Deck / Hand / Discard 三堆定义；「before the first cast of the wand」；reload 行为；**耗尽卡的跳过规则** |
| https://noita.wiki.gg/wiki/Trigger | 三种触发时机；载荷抽取计数；载荷隔离（延迟忽略 / 充能计入）；法力不足时优先保触发弹 |
| https://noita.wiki.gg/wiki/Timer | 定时触发时长 = 帧数 / 60；中途命中按命中触发；定时长于寿命时截断到寿命；穿透会反复释放 |
| https://noita.wiki.gg/wiki/Expiration_Trigger | 消亡触发（游戏内 Death Trigger）的定义与时长由寿命决定 |
| https://noita.wiki.gg/wiki/Spells | 「one second = 60 frames」；Uses 定义与跳过行为；Recharge 修正**包含载荷**；Cast delay **忽略载荷** |

---

## 14. 仍然存在的语义争议 / 待核查

1. **wrap 洗牌**：实现 wrap 之前无法验证「wrap 时洗牌」的具体范围（整副牌还是剩余牌）。
2. **切枪重洗的范围**：原版「switch to the wand」重洗时是否把弃牌堆也一起重排，本地资料未写清；
   我们现在用「重建 = 重新装备 = 洗整副牌」近似。
3. **Mana To Damage 这类例外**（费用 0 但改法力总量）：我们既没有这张卡，也没有对应机制；
   一旦要移植，需要给 `SpellDefinition` 增加独立的「法力修正」通道，而不是复用 `manaCost`。
4. **Blood Magic**：原版是「用血代替法力」，属于 World Core / 生命系统范畴，未实现。
5. **`max_uses` 完整语义**（耗尽后进弃牌还是不可抽、UI 显示）：只落了无限/无限契约，其余未做。
6. **「扣别人次数」的法术**（Divide By / Requirement / 部分终局法术）：原版会扣其它卡的使用次数，
   我们完全没有这套机制；本地 Lua 只能看到 max_uses 字段，扣减规则要靠 wiki 或实测确认。
7. **「某些组合不扣次数」**：wiki Spells 给了 Matter Eater + Long-Distance Cast 的例子，
   原因推测是载荷/复制机制导致同一张卡不被「执行」，但我们没有 Long-Distance Cast，无法验证，不做实现。
8. **定时 + 穿透的重复释放**：原版穿透投射物会沿路径反复释放载荷，我们没有穿透机制，未实现也未验证。
9. **法力不足时的载荷省略**：原版「优先保触发弹、省略部分载荷」，我们整次原子失败；
   若要改成原版行为，需要在载荷展开时按「剩余法力」逐张裁决，属于较大的模型改动。
10. **Always Cast 与「Spells/Cast 额度」的直接关系**：原版行为（不占额度）目前靠「容量分离 + 设计意图」
   与 wiki 描述共同支撑，没有引擎级证据；如果将来发现它其实占额度，
   把 `evaluator.ts` 里 Always Cast 预读的 `consumeDraw` 改成 true 即可（一处改动）。
