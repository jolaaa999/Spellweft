# Spellweft 法术绘制

当前发行版由 [VfxManager](VfxManager.ts) 读取战斗事件，交给 [SpellLayer](weave/SpellLayer.ts) 等程序化绘制模块。图形采用顶点批次和着色器。法术与地表判定在 combat-core 进行，渲染质量不影响战斗结果。构建入口见 [Vite 配置](../../vite.config.ts)。

运行 `node apps/web/src/vfx/tests/run.mjs` 检查特效逻辑，运行 `pnpm art:verify` 核对地表与历史图集。旧图集只参与资源校验和兼容测试。下方为早期测试模块的设计记录。

## 早期元素视觉预设

> 独立视觉特效模块：只消费战斗事件与状态，不参与任何战斗规则计算。
> 本轮（VFX-0.2）在上一轮火球的基础上，把「一类元素」沉淀成数据档案，
> 并补齐 **冰霜 / 闪电 / 奥术 / 冻结反馈 / 传送 / 挖掘碎屑** 六种表现。

---

## 0. 本轮交付清单

| 能力 | 状态 | 驱动方式 |
| --- | --- | --- |
| 火 / 冰 / 雷 / 奥术 四种元素的投射物外观 | 完成 | 投射物状态里的 `element` 字段（数据驱动，无需枚举 spellId） |
| 冻结反馈（霜环 + 冰晶 + 冰雾 + 冷色闪光） | 完成 | 显式指令 `playFreeze()`（核心暂无冻结事件，等接入方驱动） |
| 传送的消失 / 出现 | 完成 | 显式指令 `playTeleport(position, "vanish" \| "appear")`（核心暂无传送事件） |
| 挖掘：地形直击 + 地形爆破碎屑 | 完成（消费侧） | 核心事件 `terrain-hit` / `terrain-explosion`（由 Combat Core 在 `main` 主线实现，本模块基线待同步） |
| 命中特效按元素区分（闪光颜色/环/碎屑/额外要素） | 完成 | `projectile-hit` 的 `element` |
| 暂停冻结（游戏暂停时特效不推进） | 完成 | `setPaused(true/false)` |
| 切换场景 / 重开游戏时资源正确释放 | 完成 | `reset()` / `dispose()`（语义见第 7 节） |
| 粒子预算、LOD 降级、资源复用在多元素下依然成立 | 完成 | 自动 |
| 独立演示验证 | 完成 | Playground + 32 项浏览器像素断言 |

---

## 1. 边界（架构约束）

| 归属 | 内容 |
| --- | --- |
| **本模块负责** | 发光核心、外晕、元素粒子（火焰/霜雾/电火花/奥术微光）、尾迹、命中闪光与环、爆炸冲击波、碎屑、冻结与传送的纯视觉反馈、渐隐、粒子预算与降级 |
| **本模块不负责** | 伤害计算、施法冷却、法力扣除、命中判定、爆炸范围判定、地形破坏、冻结/减速等状态效果、世界物质反应 |
| **数据流向** | `combat-core` →（只读事件 + 只读状态）→ `VfxManager` → Babylon 场景。**没有任何反向写入** |

类型层面同样是硬的：

- `types.ts` 用**结构类型**重新描述需要的数据，VFX 不 import 任何核心包的运行时实现；
- `combatCompat.ts` 在编译期断言 `CombatEvent` 可直接喂给 `VfxManager`、`ProjectileState` 可直接用于 `syncProjectiles`。
  核心侧改字段，这里立刻编译失败，而不是等到战斗里发现特效错位；
- 把整个 `src/vfx/` 删掉，战斗逻辑与单测完全不受影响。

**没有伪造任何战斗事件**：传送与冻结在核心侧目前**不存在**对应事件，所以它们只以显式指令的形式存在
（默认不会被调用，接入方何时调用由集成层决定）。

挖掘用的 `terrain-hit` / `terrain-explosion` 由 **Combat Core 在 `main` 主线实现**（本模块基线待同步）；
VFX 侧按该契约消费；未加载区块用 `blockedByUnloaded` 标记，**不得当作实体墙命中**。

---

## 2. 目录结构

```
apps/web/src/vfx/
├── types.ts            # 数据契约（VfxEvent / VfxProjectileState / VfxStats / 档位 / 传送变体）
├── combatCompat.ts     # 编译期结构兼容断言（只 import type）
├── ElementPresets.ts   # ★ 元素档案：配色 / 尺寸 / 尾迹 / 命中要素（新增元素只改这里）
├── VfxBudget.ts        # 粒子预算与降级策略（纯函数，可单测）
├── ParticlePresets.ts  # 粒子预设数据 + 系统构建 + 档位计划表（8 个预设）
├── VfxPool.ts          # 贴图 / 材质 / 网格模板 / 粒子系统 的复用池
├── TrailSampler.ts     # 尾迹采样（纯数学，可单测）
├── TrailVfx.ts         # 尾迹 ribbon 渲染（固定顶点缓冲，每帧只更新数据）
├── ProjectileVfx.ts    # ★ 通用元素投射物 bundle：核心 + 外晕 + 主粒子 + 次粒子 + 尾迹
├── ImpactVfx.ts        # ★ 命中/爆炸/冻结/传送/挖掘：闪光 + 环 + 碎屑 + 额外要素
├── VfxManager.ts       # 唯一对外入口（consumeEvents / syncProjectiles / update / 显式指令）
├── playground/         # 独立演示页（不改主游戏入口）
│   ├── index.html
│   └── main.ts
└── tests/
    ├── harness.ts        # 极简断言脚手架（不引入新依赖）
    ├── budget.test.ts    # 预算/降级纯逻辑
    ├── element.test.ts   # ★ 元素档案的数据合法性
    ├── trail.test.ts     # 尾迹采样纯数学
    ├── manager.test.ts   # NullEngine 无头运行时（生命周期/池/回收/预算/暂停/释放）
    ├── run.mjs           # 测试入口：node apps/web/src/vfx/tests/run.mjs
    └── render-check.mjs  # 浏览器实拍验证（无头 Edge + CDP + 像素统计）
```

★ = 本轮新增或有较大改动的文件。`FireballVfx.ts` / `ExplosionVfx.ts` 已由
`ProjectileVfx.ts` / `ImpactVfx.ts` 取代（单一元素扩展成元素族，硬编码换成档案数据）。

---

## 3. 接入说明（三步 + 两条可选指令）

游戏侧只需要在**已有的渲染循环**里按顺序调用三个方法。VFX 不持有时钟，步长由调用方给。

```ts
import { createVfx } from "./vfx/VfxManager";

// 1) 场景就绪后创建一次（内部会建 4 张程序化贴图 + 少量模板网格）
const vfx = createVfx(scene);

// 2) 每个固定步长里，按这个顺序：
vfx.consumeEvents(combat.events);        // 消费本步战斗事件（只读）
vfx.syncProjectiles(combat.projectiles); // 用投射物状态对齐特效（只读）
vfx.update(dt);                          // 推进特效（不推进战斗）

// 3) 可选：核心暂时没有事件的两种表现，由集成层在「规则已经生效」的时机调用
vfx.playFreeze(position, radius, duration);      // 冻结生效时
vfx.playTeleport(position, "vanish" | "appear"); // 传送前 / 传送后

// 4) 生命周期
vfx.setPaused(true);  // 暂停：特效停止推进（时间不再前进，粒子画面冻结）
vfx.reset();          // 重开游戏 / 切场景：清空所有特效实例，保留已建资源
vfx.dispose();        // 整个场景销毁：连材质贴图网格一起释放
```

**验收参考点**：`combat.events` 与 `combat.projectiles` 是逐帧全量/增量数据，
VFX 只按 `id` 对齐、只读字段。它不会调用 `combat.*` 的任何函数。

### 需要接到 GameApp 的位置（本轮**未**改动，因为 `GameApp.ts` 是并行开发禁区）

| 位置 | 现状 | 接入方式 |
| --- | --- | --- |
| `GameApp.ts` 构造末尾（`this.effects = new EffectSystem(...)` 附近） | 只有 `EffectSystem` | 追加 `this.vfx = createVfx(this.scene)` |
| 事件 switch（`case "explosion"` / `"projectile-hit"` / `"terrain-*"`） | 手写 burst/shockwave | 改为整批转交 `this.vfx.consumeEvents(state.events)`，并把旧的爆炸/命中表现移除，避免叠两层 |
| 每帧 `update(dt)` 之前 | 直接调 `this.effects.update(delta)` | 在它前面插入 `this.vfx.syncProjectiles(state.projectiles)` 与 `this.vfx.update(delta)` |
| 暂停 / 恢复 | 无 | `this.vfx.setPaused(paused)` |
| 重开局 `reset()` | `this.effects.reset()` | 追加 `this.vfx.reset()` |
| 场景销毁 | `this.effects.dispose()` | 追加 `this.vfx.dispose()` |
| 性能面板 | `hud.effects = this.effects.getActiveCount()` | 可换成 `this.vfx.getStats()`（见第 8 节字段） |

**注意**：现有 `effects.ts` 在 `explosion` 事件上已经画了冲击波和两团爆点。
如果两套同时接，爆炸会闪两遍——接入时应当把这两处表现迁到 VFX，而不是并存。

---

## 4. 事件与状态 → 特效映射

| 输入 | 表现 | 是否有战斗含义 |
| --- | --- | --- |
| `projectiles[]`（`owner === "player"` 且 `element` 已知） | 元素核心 + 外晕 + 主粒子 + 次粒子 + 尾迹，每帧按位置/速度/半径更新 | 无 |
| `cast` | 施法点小闪光 | 无（纯反馈） |
| `projectile-hit`（`source === "direct"`） | 按 `element` 区分：闪光色 / 冲击环 / 碎屑 / 冰系额外霜雾与冰晶、雷系额外电弧、奥术额外微光 | 无 |
| `explosion` | 瞬时闪光 + 冲击壳 + 地面冲击环 + 火焰粒子 + 碎屑粒子 + 渐隐 | 无；**半径直接取自事件**，光圈大小 = 真实伤害范围 |
| `terrain-hit`（Combat Core / main 主线实现） | 地形上的小碎屑喷溅；`blockedByUnloaded` = 未加载区块，**不当成实体墙命中**，只给更小更暗的反馈 | 无 |
| `terrain-explosion`（Combat Core / main 主线实现） | 土色尘土爆发 + 碎石，`cellsRemoved` 只缩放**视觉**强度（不参与地形计算） | 无 |
| `playFreeze(x, r, d)`（显式） | 霜环扩散 + 冰晶飞散 + 冷雾 + 冷色闪光 | 无 |
| `playTeleport(x, variant)`（显式） | `vanish`：亮→收缩；`appear`：暗→炸开 | 无 |
| 敌方投射物、预警、升级、结算 | 不处理（交给现有表现层，互不抢管） | — |

视觉参数与状态的对应关系：

- **位置** → 核心/外晕/粒子发射器/尾迹采样点；
- **速度与方向** → 粒子喷射方向（逆航向）、尾迹历史点。
  粒子系统是**世界空间**（`isLocal = false`）、尾迹记录**真实历史位置**，
  所以追踪法术转向时尾焰与尾迹会自然弯过去；
- **半径** → 核心/外晕尺寸、命中闪光大小；
- **爆炸半径** → 粒子数量、尺寸、三层冲击波最大尺寸。

---

## 5. 元素档案（新增元素只改这一张表）

`ElementPresets.ts` 里每个元素一条 `ElementProfile`，全部视觉参数都在数据里：

| 元素 | 核心 / 外晕 | 主粒子 | 次粒子 | 尾迹 | 命中 |
| --- | --- | --- | --- | --- | --- |
| `fire` | 白热芯 + 橙红晕 | `flame`（火焰，拖尾朝后） | `spark`（火星） | 橙红渐变、宽、飘 | 橙红闪光 + 环 + 火焰碎屑 |
| `ice` | 冰蓝芯 + 冷白晕 | `frostMist`（霜雾） | `iceShards`（冰晶） | 冷白青、中等、缓飘 | 冷白闪光 + 霜环 + 冰晶 + 额外霜雾 |
| `lightning` | 小刺眼芯 + 紫晕（更淡） | `arcSparks`（电弧火花） | `arcSparks`（更密更快） | 紫白、细、**折线抖幅大**（电芒） | 紫色闪光 + 电弧 + 火花 |
| `arcane` | 紫罗兰芯 + 柔晕 | `arcaneMotes`（微光） | 无 | 紫罗兰、中等、缓飘 | 紫罗兰闪光 + 环 + 微光 |

派生规则（不重复维护数字）：

- **元素档案现在是五条**：火 / 冰 / 闪电 / 奥术 / **毒素（poison）**。毒是游戏数据（`spell.thorn`、`spell.spore`）先有的元素，
  此前 VFX 白名单里没有它，这类法术会静默退回奥术紫；本轮补了独立档案（亮黄绿核心 + 孢子 + 下沉毒液滴），
  **没有修改 `packages/spell-core` 的 `ElementId`**，VFX 侧只是不再把它当未知元素。
- 每个元素的主/次粒子容量都 ≤ 全局档位额度（`TIER_PARTICLE_COST`），
  所以**不需要按元素单独维护预算表**，一份全局表就能夹住所有元素（单测守住这条）；
- 未知元素 id 不会「不画」，而是回退到中性档案 `arcane`（`FALLBACK_ELEMENT`），
  这样新元素上线忘了加档案时，最差是「颜色不对」而不是「施法没特效」；
- 元素路由是**数据驱动**的（`isKnownElement`），不是 spellId 白名单：
  以后新增 `spell.frost_nova` 只要 `element: "ice"` 就自动有冰系表现。

---

## 6. 粒子预算与 LOD 降级

`VfxBudget.ts` 里的默认预算（`DEFAULT_BUDGET`）：

| 项 | 值 | 说明 |
| --- | --- | --- |
| `fullBundles` | 4 | 满配投射物（主粒子 + 次粒子 + 长尾迹） |
| `liteBundles` | 4 | 轻量投射物（低密度主粒子 + 短尾迹，无次粒子） |
| `maxExplosions` | 6 | 同帧爆炸上限（超出挤掉最老的） |
| `maxImpacts` | 12 | 命中类特效（闪光/环/碎屑/冻结/传送）并发上限 |
| `particleBudget` | 1400 | 全局装饰粒子额度（按档位容量保守估算） |
| `maxExplosionFire / Debris` | 96 / 40 | 单次爆炸粒子上限 |

> 这里原来还有 `maxBundles: 24` / `maxTrails: 10` 两条「上限」，但它们**从未被任何代码读过**——
> 文档写着硬上限、实现里根本不存在，比不写更危险。本轮直接**删除**而不是补实现，理由：
> ① 视觉核心必须与投射物 1:1（「LOD 从不减少投射物数量」是验收判据），按数量截断等于把弹道藏起来；
> ② 尾迹数量天然被 `fullBundles + liteBundles` 夹住（minimal 档不画尾迹），再加一条就是第二个数字来源；
> ③ 真正的兜底是 `particleBudget`——它算的是「每帧要模拟多少粒子」，而不是「有多少个对象」。

**降级顺序（固定，先砍装饰、后砍信息）**：

```
满配(full) ──压力>100%──▶ 轻量(lite) ──继续超──▶ 核心(minimal)
主粒子+次粒子+长尾迹      主粒子(降密度)+短尾迹      只有发光核心
```

- 压力降到 `budget × 85%` 以下才升级回去（15% 滞回，避免阈值附近每帧抖动）；
- 降级优先砍**最新出现**的投射物，老的战斗信息更关键；
- 核心光点**永不删除**：任何档位下玩家都能看见弹道；
- 成本按**每个 bundle 的真实占用**记账（`BundleLoad.cost`）：描述符法术取 `min(容量, 发射率 × 寿命)`，
  不再用「按火球标定的 190」去估火花弹的 350——否则预算看起来没超、实际超一倍；
- 统计口径可核对：`lodReport()` 返回 `projectiles / bundles / full+lite+minimal / particles / pressure`，
  其中 `projectiles === bundles === 档位之和` 必须成立（LOD 从不改动真实投射物数量）。
- 投射物的**数量、位置、命中判定、伤害**完全不受降级影响。
- **预算只覆盖「持续发射」的投射物 bundle**。短命一次性爆发（爆炸/命中/冻结/传送/挖掘）
  由 `maxExplosions` / `maxImpacts` 两条并发配额 + `maxExplosionFire` / `maxExplosionDebris`
  两条单次上限封顶，**不计入 `particleBudget`**；它们只以 `stats.impactParticles`
  （本帧声明发射的粒子数）形式暴露给性能面板，否则「一次爆炸」会把持续预算吃光、误降级所有投射物。

尾迹的 LOD 是「点数减半 + 存活时间减半」，肉眼看是**变短**而不是「变糊」。

---

## 7. 资源复用与释放语义

### 复用（代码位置见 `VfxPool.ts`）

1. **贴图**：4 张程序化 `RawTexture`（glow / spark / flame / ring），整个进程只生成一次；
2. **材质**：按 `(贴图种类, 色调, 是否顶点色)` 缓存。上界 = 元素数 × 5 种用途（核心/外晕/尾迹/命中闪光/命中环）
   + 固定色（爆炸、尘土、冻结环、传送）≈ **28**，实测 4 元素同屏 21 个；
3. **网格**：模板 clone（共享几何体）+ free list 借还，施法路径上不 new / 不 dispose；
4. **粒子系统**：短命爆发系统（爆炸/命中/冻结/传送）按预设池化借还；
   投射物系统跟着 bundle 走，bundle 本身池化（`stats.bundleReuses`）；
5. **bundle**：`ProjectileVfx` 连同 2 个粒子系统 + 尾迹网格 + 2 个网格一起回收复用。
   换元素复用时只换材质与采样风格，**缓冲不重建**。

> 踩过的坑（已修，单测守住）：Babylon 的 `ParticleSystem.dispose()` 默认会**连贴图一起销毁**，
> 而贴图是全池共享的。换元素时销毁旧系统 → 共享贴图被销毁 → 之后所有系统 `isReady()` 永远 false，
> 肉眼表现是「换过一次元素后，某些元素彻底不发光」。现在统一 `dispose(false)`，贴图归池管理。

### 释放语义（暂停 / 切场景 / 重开）

| 场景 | 调用 | 行为 |
| --- | --- | --- |
| 游戏暂停 | `setPaused(true)` | 四件事一起门控：① `update()` 直接返回；② `syncProjectiles()` 直接返回（不再建 bundle、不再 push 尾迹采样点）；③ 所有 `vfx.*` 系统的 `updateSpeed` 置 0；④ **暂停期间新建的系统也按冻结处理**（`VfxPool.trackFrozenState`）。恢复时还原每个系统**冻结前的原值**（不硬写 `1/60`，外部调过的速度不会被覆盖）。不销毁任何对象 |
| 切场景 / 重开 | `reset()` | **完整清理**：每个 bundle 先 despawn 再 `hardReset()`（stop + reset，真的清掉已经发出去的粒子）+ `dispose()`；所有短命特效释放；`VfxPool.trimFree()` 把空闲网格/系统从场景里摘掉。清完 `scene.meshes` 回到模板基线、`stats.pool.live*` 归零。**材质/贴图/模板网格保留**，下次施法不重建材质、不重新编译 shader |
| 场景真正销毁 | `dispose()` | 全部 bundle、系统、网格、材质、贴图一起释放，池清空；之后对象不可再用 |

`reset()` 之后 `getStats()` 全零、画面回到基线（渲染验证里有断言），
且**场景对象数也归零**：`scene.particleSystems` 里不再有 `vfx.*`、`scene.meshes` 里只剩 `vfx.tpl.*`
模板、`pool.liveMeshes / liveSystems` 为 0（单测 `manager.test.ts`「reset 之后统计归零、特效与池中残留全部清出场景」
逐条断言）。这条比旧版更严：旧版把 bundle 塞进空闲表就完事，100 发齐射后 reset 仍常驻 222 个 mesh、17 个系统。

---

## 8. 运行时统计与实测性能

`getStats()` 字段：`bundles / fullBundles / liteBundles / minimalBundles / trails / explosions /
impacts / particles / impactParticles / drawCalls / particleBudget / pressure / degradations /
bundleReuses / elements / paused / updateAvgMs / updateP95Ms / pool{created*, reused*, live*} /
renderFrame / simulationTick`。

口径要点（这三个字段以前名不副实，本轮修正）：

- `trails` = **持有真实尾迹对象**的 bundle 数（`ProjectileVfx.hasTrailObject`），
  不是「档位允许画尾迹」。描述符法术里 `trail.mode = "none"` 的（原版火球、酸液弹）
  没有尾迹对象，旧实现按档位记数会虚报；
- `impactParticles` = 本帧短命特效**声明发射**的粒子数（`ImpactVfx.emittedBurstParticles`），
  **不计入 `particleBudget` / `pressure`**（见 §6 说明）；
- `drawCalls` = `scene.getActiveMeshes().length`（Babylon 不暴露真实 draw call 计数，
  用「当前参与渲染的网格数」作为上界近似，性能面板据此判断特效网格有没有失控）；
- `renderFrame` = **VFX 自己的渲染帧号**（每次 `update()` 推进 +1，暂停不推进）；
  `simulationTick` = **上游透传的模拟 tick**（`CombatEvent` 身份里的 `simulationTick`），
  上游从未提供身份时是 `null`。两者语义不同、**永不互相顶替**（ISSUE-20261029-077）：
  掉帧时一帧渲染可能对应多个模拟步，拿渲染帧当模拟 tick 对齐事件序号必然错位；
  页面 liveness 判据这类「画面在不在跑」的检查只看 `renderFrame`。
可以直接塞进现有 `PerfMonitor`（`PerfSample.effects`）或 `F3` 面板。
`elements` 是 `{ fire: 2, ice: 1, ... }` 形式的逐元素计数，方便排查「某元素没出现」。

**实测（无头 Edge + SwiftShader 软件渲染）**：

| 指标 | 值 |
| --- | --- |
| `VfxManager.update()` 平均 / p95（24 投射物同屏） | **0.12ms / 0.3ms** |
| 单发满配火球的真实活跃粒子 | 82–130 |
| 单发冰锥 / 雷弧的真实活跃粒子 | 39–50 / 30–47 |
| 单次爆炸的真实活跃粒子（火焰+碎屑） | 73 |
| 24 发同屏时估算粒子 / 预算 | 1040 / 1400（74%） |
| 4 元素同屏材质 / 贴图总数 | 21 / 4 |
| reset 后残留对象（100 发齐射 → reset） | 特效网格 0 / 粒子系统 0 / liveMeshes 0 / liveSystems 0 |
| 短命爆发粒子（挖掘，一次） | 声明发射 105 个，不计入持续预算 |

> 软件渲染下的耗时只说明 **CPU 侧逻辑开销可忽略**，不代表真实 GPU 帧率；
> 真实帧率需要在带显卡的机器上用 Playground 的 HUD 或 `F3` 面板看。

---

## 9. Playground（独立演示，不改主入口）

```powershell
pnpm --filter @spellweft/web dev
# 浏览器打开：
# http://localhost:5173/src/vfx/playground/index.html
```

按钮：**火球 / 冰锥 / 雷弧 / 奥术弹 / 全元素齐射 / 连续火球 / 多重施法（8 发，元素轮换）/
追踪转向 / 命中爆炸 / 冻结反馈 / 传送 / 挖掘（地形碎屑）/ 压力测试（24 发混合元素）/ 暂停 / 清空 / 质量滑杆**。

HUD 实时显示 FPS、投射物与档位分布、**元素分布**、命中/爆炸并发、**运行/暂停状态**、
估算粒子与预算压力、update 耗时、池的新建/复用、材质贴图数量、降级次数。

Playground 里的「投射物」是演示用的假数据（只做位置积分与「到点即爆」），
它**不实现任何战斗规则**，存在的意义是用和游戏完全相同的方式驱动 `VfxManager`。

---

## 10. 验证状态

### 已实际渲染验证（无头 Edge + SwiftShader，逐项断言）

`node apps/web/src/vfx/tests/render-check.mjs` —— **65 项全通过**（裸跑是 baseline=embedded 的**非验收模式**，见下）。

> **验收口径（2026-10-30 起，ISSUE-20261029-118 + TMP-vfx5-20261030-01）：必须「连跑 ≥12 次全绿、每次严格 65/65、exit 0、stderr 干净、baseline=gate」，单次或 5 连绿都不算通过。**
> 一次运行的失败率为 p 时，「连跑 k 次全绿」的概率是 (1−p)^k。本项目实测过 p≈10%
> （同一 HEAD 连跑 10 轮 9 绿 1 红；开发方另一台机器 7/10），于是 k=5 → 0.9^5 ≈ 59%：
> **一次「5 连绿」有约 41% 的概率是坏判据/坏实现蒙过去的**。10 轮 → 0.9^10 ≈ 35%，
> 所以口径之外还要求「10 轮里任何一次红都必须定位到具体判据，不许重跑抹掉」
> （`recordRetry()` 会把重试直接记成门禁失败，正是为了堵这条路）。
> 跑法：`node src/vfx/tests/render-check-repeat.mjs 12`。
> **日志不会被覆盖**（TMP-tester5-20261030-02）：每次运行写进
> `%TEMP%/vfx-render-repeat/round-<基线前 8 位>-<yyyyMMdd-HHmmss>/`，启动与收尾都打印该目录**绝对路径**；
> 同名目录已存在（同一秒内重复启动）直接 exit 2。旧版固定名 `round-NN.log` 会互相覆盖，
> 目录里还留着别的提交（62 条断言、旧指纹）的 round-05.log —— 那些**一律当历史证据，不当本轮证据**。

**门禁判据：三口径必须同时成立**（TMP-vfxrev2-20261030-06 定前两条，TMP-vfx5-20261030-01 补第三条）：

1. **进程退出码 === 0**；
2. **stdout 中恰好一条 `RESULT` 行，且它是最后一条非空输出**，且各字段符合期望：

```
RESULT passed=65 failed=0 total=65 expected=65 retries=0 cdpTimeouts=0 names=<16 位> body=<16 位> script=<16 位> baseline=gate base=<8 位> perfAvg=<ms|na> perfP95=<ms|na> exit=0
```

字段期望：`passed + failed = total = expected = 65`、`failed = 0`、`retries = 0`、`cdpTimeouts = 0`、
`exit = 0`、`exit` 与进程真实退出码一致、`passed` 与脚本自己登记的断言结果一致（汇总行不能自吹）、
`names` 等于当前断言**名**指纹、`body` 等于当前断言**体**指纹、`script` 等于**整脚本**指纹
（除三个指纹常量以外的全部源码）、`baseline` 与期望值来源一致
（`env` = 外部基线，`embedded` = 脚本内常量）。任意一条不成立 → 退出码强制为 1，
并把违约项打到 stderr。
`perfAvg` / `perfP95`（TMP-tester5-20261030-05）是 100 发压力场景的墙钟实测值，**只作事后判断的证据、
不参与通过判定**（判定在断言里）；场景没跑到时为 `na`。放进 RESULT 的原因：墙钟阈值是绝对值、
标定在特定机器上（§10.4），判红时要能一眼看出实测值离阈值多远、是不是「换机器导致的平移」。

**为什么同时钉名字和断言体（ISSUE-20261029-117）**：实测过把 `softPeak.softDiagonal * 1.15` 改成
`* 1.01`、`updateAvgMs < 1.5` 改成 `< 500`，**断言名一字不改** → 仍然 62/62 + exit 0。
只钉名字等于只钉「跑了哪些用例」，钉不住「用例怎么判」。现在 `body` 指纹覆盖每个
`check(...)` 调用的完整源码（阈值、比较符、算子都在里面）；只钉断言体还有漏洞——阈值可以被挪到
调用外面（`const ACID_CORE_MIN_SCALE = 0.42 * 2.6 * 0.3` 改成 `* 0.01`、`EXPECTED_CHECKS` 62 改小），
所以再加一层 `script` 指纹：**除三个指纹常量以外的全部源码**。
三份期望值都可以来自**外部基线**：`RENDER_CHECK_EXPECTED_DIGEST="<names>:<body>:<script>"`
由 `render-check-repeat.mjs` 从 `git show <rev>:render-check.mjs` 的**历史版本**算出后注入，
因此「同一次改动里既削弱断言、又改指纹常量」在验收口径下不再成立
（源码与算法见 `tests/acceptance-digest.mjs`）。

为什么必须两条一起看（四种实测背离形态）：汇总后 `process.exit(0)`（RESULT 写 exit=1、进程退 0）、
finally 内抛异常（RESULT 写 exit=0、进程退 1）、伪造 RESULT 行后再抛异常（stdout 留下假的 passed=62）、
汇总通过但 `exit(1)`（RESULT 写 exit=0、进程退 1）。只看退出码会放过第一种，只看 RESULT 行会放过后三种。
脚本在 `exit` 阶段拿**自己写出的 stdout** 做上述核对，因此两种口径的最终判定由同一个函数给出。

**口径③：门禁自核自身崩溃必须判红（TMP-vfx5-20261030-01）。**
`ffa0b77` 上 `auditGate` 的 else 块里把 `const expected` 声明了两次（TDZ），每轮都在 `exit` 阶段抛
`ReferenceError`，而 **Node 不会因为 exit 监听器里抛异常而改变退出码** —— 结果 18/18 轮「62/62 + exit 0」
后面各挂着一条堆栈，口径②除「RESULT 行数 / 最后一行」之外全部被跳过（passed 自吹、failed≠0、
retries≠0、RESULT 声明的 exit 与真实码、names/body/script 与基线都不再被检查）。现在的处置：
1. `auditGate` 的调用点 try/catch，捕获到异常就把退出码掰成 1、写 stderr（`✘ 门禁自核崩溃`）、记 `gate.auditCrash`；
2. `render-check-repeat.mjs` **另外**扫 stderr：出现未捕获异常栈或崩溃标记，该轮直接判红（不依赖退出码）。

**非验收模式（TMP-vfx5-20261030-03）：`baseline=embedded` 的裸跑不算验收。**
期望指纹缺省取自脚本内常量，于是「改断言 + 同步改指纹常量」在裸跑下可以整体变绿（实测：酸液下限
6 帧/250ms 改成 2 帧/50ms 并同步改写三个常量 → 62/62 + exit 0）。因此：
- 裸跑时 RESULT 之前会打三条**非验收模式**警告，RESULT 里标 `baseline=embedded`；
- 设 `RENDER_CHECK_REQUIRE_ENV_BASELINE=1` 时 embedded 直接判红（开发期可选）；
- **验收一律走 `render-check-repeat.mjs`**：它从 git 里的**已审核提交**（脚本内常量 `REVIEWED_BASE_REV`，
  40 位 SHA，**缺省不再是 HEAD**）取基线算指纹注入，并独立核对 RESULT 的 names/body/script 与 baseline=env。
  基线更新规则写在那个文件头：只由总控/集成负责人在独立审核判「通过」后更新。

以下任意情况同样判**失败**（退出码 1，并逐条打印「门禁问题」）：未捕获异常、浏览器进程意外退出、
单帧等待超时或总超时、没跑到结束里程碑、断言条数不等于 65（少跑 = 有断言没执行到，多跑 = 脚本被改过）、
发生过重试。汇总行在收尾清理**之前**打印，所以哪怕关浏览器卡住，结论也已经落下来了（ISSUE-20261029-078）。

断言与场景：

本轮（V-9）把「靠像素峰值判成败」的判据换成了**与帧率无关的确定性判据**，原因见 §10.1：

- WebGL2 上下文可用；
- 渲染循环在推进（`renderFrame` 45→111 之类的样本，防「页面起来了但没在跑」；
  这里**必须**用渲染帧号：模拟 tick 只来自上游事件身份，Playground 不造身份，值为 `null`）；
- 火球：基线 69px → 峰值 **4240px**，真实活跃粒子峰值 125，平均色 `rgb(231,180,114)`（暖），包围盒对角 420px；
- 爆炸：瞬时峰值 **5633px**，包围盒 368→935px（150ms 内扩散），1150ms 后衰减到 48px，粒子峰值 73；
- 追踪弹：尾迹包围盒 577px、质心位移 192px；
- 冰霜：峰值 3911px、`rgb(162,196,217)`（蓝 > 红）；
- 冻结：高亮 1621px、命中特效 1、`rgb(159,172,193)`，2.7s 后自行消失；
- 闪电：峰值 1297px、包围盒 222px、有彩色均值 `rgb(173,127,178)`（绿通道最低 → 紫）；
- 传送：消失 1109px / 出现 1001px，1.5s 后收干净；
- **挖掘（引擎侧计数）**：爆炸类 1 / 命中 1 / **声明发射粒子 105** / 运行中系统 4；配色 `rgb(145,126,111)`，暖色度 34 对尘土预设 35、火系预设 127；
- 四元素同屏：`{fire:1, ice:1, lightning:1, arcane:1}`，材质 22（上界 28）、贴图 4；
- 暂停：暂停前后高亮完全相同（2554px → 2554px），恢复后继续推进；
- **清空（对象级）**：bundles/爆炸/命中/活跃粒子/特效网格/粒子系统/运行中系统全为 0，画面回到基线（57px vs 69px）；
- 24 发同屏：满配 4 / 轻量 4 / 核心 16，估算粒子压回 74% 预算。

法术对照场景（同样在 65 项内）：

- 火花弹：生成瞬间读到 `descriptorBundles 1 / spell.spark_bolt 1`，采样窗口峰值粒子 180，6 帧高亮 1366–2953px，重心 x 434–458（真实运动），`rgb(182,188,200)`（冷白）；
- 火球：命中时引擎侧 `爆炸 1 / 爆发粒子 40`，配色 `rgb(164,121,88)` 对预设 `rgb(201,129,74)`（R≥G≥B 火系色域内）；
- 酸液弹：描述符 1、峰值 582px、`rgb(133,150,77)`（黄绿，与火球橙红分得开）；
- LOD 对账（100 发同帧）：`projectiles 100 / bundles 100 / tierSum 100`、估算粒子 1396 / 预算 1400 → 压力 100%；
- 密度：火花弹单发峰值 151（容量 350），4 发 741（按发数线性增长）；
- 去重：同一 tick 同位置重复爆炸只演一次（爆炸 1 / 去重 1）；
- 毒素（第五元素）：`{poison:1}`、`rgb(133,160,71)`（绿最高、蓝最低）。

### 10.1 渲染验证的判据原则（本轮重写）

- **顺序类判据**：每个场景进入前先 `clear()` 再**轮询等待 pending 归零**（`waitFor`），
  残留非零直接**抛错**（前置条件，不是断言）——跨场景残影会污染后面的像素与配色结论，实测出现过
  「火球被上一条火花弹的冷白盖住」的假失败；
- **存在性判据**：用引擎侧计数（`stats.explosions / impactParticles`、`sceneCounts()` 的
  网格与系统数、`activeParticles()`），像素峰值只写进日志作参考，因为软件渲染 ~10fps 时
  「最亮那一帧」等于在测帧率（同一份代码实测 88px ↔ 2654px）；
- **配色判据**：不再写死绝对阈值，而是对**预设色域**做通道关系判定
  （火系 R≥G≥B 且暖色度 `R−B` 明显更高；土色贴近尘土预设；闪电绿通道最低）。
  瞬时闪光用页面内 `requestAnimationFrame` 逐帧采样器取「整段最亮帧」，
  避免 CDP 往返错过 0.3 秒的闪光窗口。

### 10.2 三条临界判据改成了「确定性的量」（ISSUE-20261029-119）

原判据的共同病根是**拿观测分布的中心当判定线**：11 轮实测的抖动全部落在判定线附近，
于是同一份实现时而绿时而红。现在三条判据的判定量都换成了与帧率/采样落点无关的引擎侧量：

| 判据 | 旧写法（已删除） | 新写法 | 为什么与实现正交 |
| --- | --- | --- | --- |
| 冲击波在扩散 | 最亮帧的 `softDiagonal` × 1.15（实测比值 1.25–2.51，最差余量 8.7%；分母来自「最亮那一帧」） | 页面内**逐帧**读真实 `vfx.groundRing` 网格的世界缩放：终值必须落在设计包络 `radius×2.35..2.6`（设计值 2.5），且首帧 ≤2.0×半径、最大值/首帧 ≥1.3 | 判定量是渲染器实际使用的几何尺寸；**任何**「缩小冲击环 / 一出生就全尺寸 / 干脆不建环」的实现都掉出这条带，而帧率只影响采样帧数（另有 ≥8 帧的采样下限） |
| update 是否真的在推进 | `updateAvgMs < 1.5`（绝对值 + 少样本均值，实测 0.20–1.76ms，8.8× 波动） | 100 发在场时逐帧判三件事：`renderFrame` 每帧 +1、真实活跃粒子 ≤ 预算×1.35、可见 vfx 网格数 ≥ 活跃 bundle 数、**且核心网格的世界坐标逐帧发生位移** | 这些都是整数计数/几何事实，不含墙钟量。「某档位/某类特效被跳过更新」会让核心网格停在原地（坐标不变）→ 掉红；「超发粒子」会被预算夹住 |
| update 的**墙钟**开销（TMP-vfx5-20261030-05） | ~~墙钟只打印告警~~（`updateAvgMs >= 0`、`p95 >= avg` 是恒真式 → 性能退化彻底不可见） | 新增一条**可失败**判据：100 发那次的 `updateAvgMs ≤ 2.0ms` **且** `updateP95Ms ≤ 6.0ms` | 阈值取自本机实测带（avg 0.18–0.72ms / p95 0.3–1.0ms，逐轮数据见 §10.4）；注入「update 里加 5ms 空转」→ avg 5.x ms、p95 5.x ms，双双越线。**抓不到**：profiler 计时窗口之外的变慢、<1ms/帧 的退化（写在常量注释里） |
| 酸液弹连续可见 + 液滴发射 | 6 次 45ms sleep 采像素，≥4 帧 >100px（尾部帧常年 93–130，判定线正好在分布中心） | 逐帧读 `vfx.proj.core.*` 的核心网格（可见 + 透明度 ≥0.8 + 尺寸 ≥ 半径×coreScale 的一半），要求**连续可见 ≥250ms 且覆盖 ≥6 帧**；再加**发射率**判据：真实 `ParticleSystem.emitRate`（系统名 `vfx.<aura.presetId>`）≥ 描述符 `aura.emitRate × 0.9` | 「连续可见」用真实网格的**时长**；数量级鉴别力放在**发射率**上（注入「`applyNoitaPlan` 里 emitRate × 0.5」→ 14 → 7，掉红）。**抓不到什么（逐字写清）**：活跃粒子峰值只判「有没有在发」——**发射数减半时峰值只从 4–5 掉到 2**，离任何稳健下界都太近，不能当数量判据；单次发射的 count 被改小也不在覆盖内（由 `noita.test.ts` 的描述符数学负责） |

另有一条**采样机制**修正（TMP-vfx5-20261030-06）：「爆炸粒子系统确实发射了火焰与碎屑」原用 50ms CDP 轮询读活跃粒子，
爆炸爆发粒子只活零点几秒，软渲染 ~10fps 下轮询落点一跳就整段错过（实测 21 轮里 1 轮「每帧都读到 0」而变红，复跑不复现）。
现在改读**同一套逐帧引擎探针**（`requestAnimationFrame` 每帧一次，与冲击环判据同一机制）：
实测 158 帧里 37 帧有活跃粒子、峰值 73；「读到 0」只剩「这一轮真的没发粒子」一种解释。

上述判据（含 TMP-vfx5-20261030-06 的爆炸粒子判据）的「错误实现必然变红」证据见 §10.3。

### 10.3 变异证据（每条新判据都实测过会红）

**怎么做的**：在**独立 worktree**（`git worktree add --detach .worktrees/mut-fix6 4564a76`，与实现用的
`vfx-r2` 分开）里一次只改一处，然后用**验收口径**跑一轮
`node src/vfx/tests/render-check-repeat.mjs 1`（基线提交 `0471bde`，`baseline=env`），
记录 exit / 变红的断言名 / 实测值，再 `git checkout -- <file>` 还原并确认 `git status --porcelain` 为空。
下表「实测」列全部是**真实跑出来的红行原文**；没跑过的条目不允许出现在这里。

| # | 变异（独立 worktree，一次一处） | 期望变红的判据 | 实测（exit / 变红断言 / 实测值） |
| --- | --- | --- | --- |
| **D1** | `ImpactVfx.ts` 地面冲击环 `fromScale: radius * 1.1` → `radius * 2.5`（一出生即全尺寸） | 冲击波在扩散 | **exit 1** ｜`✘ 冲击波在扩散（引擎侧地面冲击环从 1.1×半径 长到 2.5×半径）` — 引擎侧 groundRing 缩放**首帧 6.00 → 最大 6.00**（半径 2.4，设计包络 2.64..6.00），冲击环可见 15 帧 |
| **D2a** | `ProjectileVfx.ts` `applyNoitaPlan` 里 `this.aura.emitRate = plan.aura.emitRate * 0.5` | 酸液「发射率真的落到引擎对象上」 | **变异没生效（绿）**：同一轮 `液滴 emitRate 实测 14`（= 描述符 14）。原因：`sync()` 每帧用 `this.noitaAuraRate` 覆写 `aura.emitRate`（`ProjectileVfx.ts:325-327`），这行写完即被覆盖。**「变异没生效」≠「判据没牙」**（AUDIT_PROTOCOL §1.3），对照行是下面的 D2 |
| **D2** | `ProjectileVfx.ts` `this.noitaAuraRate = plan.aura.emitRate` → `* 0.5`（真实发射率减半，能活过每帧覆写） | 酸液「发射率真的落到引擎对象上」 | **exit 1** ｜`✘ 酸液弹连续可见 ≥250ms、液滴在发，且发射率真的落到引擎对象上…` — 连续可见 118 帧/1440ms、活跃粒子峰值 3（仅存在性）/ **液滴 emitRate 实测 7（描述符 14，下限 12.60）** |
| **D3** | `ProjectileVfx.ts` 删掉 `this.coreMesh.position.set(...)`（核心不再跟随投射物，`isVisible` 照旧为 true） | 100 发 update 每帧真实推进 | **exit 1** ｜`✘ 100 发压力下 update 每帧真实推进且粒子守恒…` — 100 发在场帧 90 / renderFrame 推进 89 / 活跃粒子峰值 783（预算 1400）/ 可见网格≥bundle 的帧 90 / **核心真的在动的帧 0** |
| **M4** | `VfxManager.update()` 在 profiler 计时窗口内加 5ms 空转（每帧固定开销退化） | 100 发 update 的**墙钟**耗时 | **exit 1** ｜`✘ 100 发 update 的墙钟耗时在实测带上（性能退化必须可见）` — **avg 5.17ms（上限 2）/ p95 5.7ms（上限 6）**；三档 10/50/100 发全在 5.1ms 量级，RESULT 里 `perfAvg=5.17 perfP95=5.7` |
| **M5** | `ImpactVfx.acquireBurst` 的 `system.manualEmitCount = emitted` → `0`（爆发系统一个粒子都不发，模块仍自报 `emitted`） | 爆炸粒子系统确实发射了火焰与碎屑 | **exit 1** ｜`✘ 爆炸粒子系统确实发射了火焰与碎屑（逐帧引擎探针，只看爆炸爆发系统）` — 逐帧探针 180 帧中 **0 帧**有活跃粒子 / `vfx.explosion*` 当帧活跃 0 帧、峰值 0 / **声明的爆发粒子峰值 73**（模块自报与真实引擎对象背离，判据只认后者） |
| **M6** | 门禁削弱：`ACID_RATE_FLOOR_RATIO = 0.9` → `0.1`（**断言体一字不改**，只改 check 外面的常量） | 门禁自证（`script` 指纹） | **exit 1** ｜`- 整脚本与基线不一致（指纹 ac66dd1351a7d5d7，期望 1312409699197530，基线来源 env）`；RESULT 里 passed=63 failed=0 但 exit=1，`REPEAT total=1 passed=0 failed=1` |

原始证据（stdout 全量 + 逐轮日志，目录绝对路径）：

| 变异 | 日志目录 |
| --- | --- |
| D1 | `%TEMP%/vfx-render-repeat/round-0471bde2-20261030-202202` |
| D2a（未生效对照） | `…/round-0471bde2-20261030-202332` |
| D2 | `…/round-0471bde2-20261030-202458` |
| D3 | `…/round-0471bde2-20261030-202554` |
| M4 | `…/round-0471bde2-20261030-202715` |
| M5 | `…/round-0471bde2-20261030-202823` |
| M6 | `…/round-0471bde2-20261030-202915` |

> 保留 D2a 这一行是刻意的：只跑 D2a 会得出「酸液判据形同虚设」的**错误**结论，
> 实际是改到了会被每帧覆写的那一行。判据本身在 D2 下精确变红（emitRate 14 → 7）。

截图落在系统临时目录：`spellweft-vfx-{fireball,explosion,stress,ice,freeze,lightning,teleport,dig,elements}.png`、
`spellweft-noita-{bolt-frame0..5,fireball-flight,fireball-explosion,acid,acid-frame0..4,stress100,lod100}.png`、`spellweft-poison.png`。

> 具体数值在软件渲染下每次有 ±20% 抖动（帧率、粒子寿命采样相位都会影响瞬时统计），
> 因此判定阈值都留了足够余量，脚本可以重复跑。

### 10.4 墙钟判据的实测带与标定环境（TMP-tester5-20261030-05）

`updateAvgMs ≤ 2.0ms` / `updateP95Ms ≤ 6.0ms` 是**绝对墙钟**判据。阈值从哪来、能撑多远、换机器怎么办，都在这一节。

**标定环境**：Windows + Intel Core i7-14650HX（24 线程）+ Node v22.17.0 + 无头 Edge（SwiftShader 软件 WebGL）
+ 端口独占、无并发负载的单机。**换机器（含换 CI 机型）必须重新标定这两个常量**，
慢机器判红不等于实现退化；也不许为了让慢机器变绿而调大常量。

| 轮次 | 跑的提交 | 100 发 avg | 100 发 p95 | 同轮 10 发 avg | 同轮 50 发 avg | 100/10 比值 | exit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | 1343820（旧固定名日志） | 0.28 | 0.3 | 0.27 | 0.10 | 1.04 | 0 |
| R2 | 1343820 | 0.18 | 0.3 | 0.12 | 0.22 | 1.50 | 0 |
| R3 | 1343820 | 0.18 | 0.3 | 0.13 | 0.11 | 1.38 | 0 |
| R4 | 1343820 | 0.72 | 1.0 | 0.10 | 0.13 | 7.20 | 0 |
| R5 | 0471bde（新命名空间日志） | 0.64 | 0.3 | 0.17 | 0.12 | 3.76 | 0 |
| R6 | 0471bde | 0.69 | 0.7 | 0.09 | 0.52 | 7.67 | 0 |
| R7 | 0471bde | 0.40 | 0.7 | 0.13 | 0.12 | 3.08 | 0 |

实测带：**avg 0.18–0.72ms**（对 2.0ms 有 2.8× 余量）、**p95 0.3–1.0ms**（对 6.0ms 有 6× 余量）。
另一套更重的档位分布历史上测到过 avg 1.76ms / p95 3.9ms（ISSUE-20261029-119）——
对 1.76ms 只剩 1.14× 余量，所以那一档若再现会**判红**，这是刻意的（它确实是更重的分布），
真出现了要给出解释，而不是改常量。

**为什么没有改成「100 发 ≤ 同轮 10 发 × K」的相对基线**：看最后一列 —— 10 发那档自己只有
0.09–0.27ms，比值跨轮从 1.04 一路摆到 7.67。要让这种比值不误杀得取 K ≥ 8~10，而 10 发为 0.09ms 时
K=10 的上限只剩 0.9ms（比现在的 2.0ms **更紧**）；K 取 20 又形同没有判据。更要紧的是：
「每帧固定加 5ms 空转」这种退化在比值下会被约掉（M4 实测：10/50/100 发三档全变 5.1ms，比值 ≈ 1），
相对化会把这条判据现有的鉴别力让掉。所以保留绝对上限 + 显式标定说明 + RESULT 带 `perfAvg` / `perfP95`。
判红时先看这两个实测值：能分辨「实现真的慢了」还是「机器慢 / 被别的进程占了」。

### 已完成逻辑/静态验证（无像素）

`node apps/web/src/vfx/tests/run.mjs` —— **97 项全通过**（NullEngine 无头）：

- 预算/降级：档位额度由预设容量推导、新投射物按活跃数量定档、超预算优先降级最新、
  配额生效、滞回升级、锁档不升级、爆炸粒子数随半径与质量缩放并被夹住；
- 元素档案：五个元素档案齐全（含 poison）且 id/label 唯一、未知元素回退、容量被全局预算夹住、
  命中要素引用的预设真实存在、配色合法、尾迹停靠点递增且首尾 alpha 正确、
  雷系比火系更细更快；
- 尾迹：间距合并（**慢速投射物也能攒出尾迹**，回归测试守着一个真实 bug）、容量上限、
  过期淘汰、头部最亮/尾部透明、未使用顶点塌陷、90° 转向后宽度稳定且头部到位、
  正视航向不产生 NaN、颜色插值、折线抖幅可配置；
- 管理器：单发/多重施法分档、元素路由与 **bundle 换元素复用不销毁共享贴图**、
  非玩家与未知元素被忽略、消失后渐隐并回收、再次施法不新建网格与粒子系统、
  追踪转向不崩溃、爆炸并发被夹住、`terrain-hit`/`terrain-explosion`/`playFreeze`/`playTeleport`
  的事件与指令路径、暂停不推进、reset 后统计归零且计数回到基线、dispose 安全、性能采样有输出；
- 本轮（V-8/V-11~V-15）新增：去重计数守恒、跨 tick / 同 tick 不同位置的去重键、暂停门控四件事
  （含「暂停中新建系统也冻结」「恢复还原原 updateSpeed」）、池化系统归还复位（方向/尺寸/颜色）、
  `hardReset` 真的清空粒子、`reset` 后场景对象数归零、尾迹跳变保护（含「高速弹 60/115 单位/秒仍有尾迹」
  与「maxStep 传 NaN/0/负数不静默关保护」）、统计口径三项、`renderFrame` 与 `simulationTick` 分离
  （渲染多帧模拟未前进时 simulationTick 不变、无上游身份时为 `null`、跨域数字**真的相等时**也不误去重）；
- 本轮（第三轮修复）新增 7 条：
  - 尾迹三条：**按速度推导的上界比绝对上限更紧时必须按速度判瞬移**（速度 8、dt 0.1 一步走 5 米 → 判瞬移；
    把 `stepLimit` 退回「只用绝对上限」这条立刻变红）、**两层 SPEED 叠乘 287.5 单位/秒仍有尾迹**
    （上限按 46 × 2.5² 重算，少乘一层会断段）、**余量只覆盖 1.5 倍掉帧**（150 ms 帧长不误杀、200 ms 判瞬移）；
  - 物质请求四条：**见过上游事件之后的飞行期请求仍为 `null`**、**无身份事件不继承上一条事件的 tick**、
    **同帧同弹不同位置的两条爆炸 eventId / seed 必须不同**、**上游 tick 为 NaN / Infinity 时按未提供处理且不污染去重**；
- `vue-tsc --noEmit` 类型检查通过（含 `combatCompat.ts` 的结构兼容断言）。

### 尚未验证 / 已知限制

1. **真实 GPU 帧率**：无头环境是 SwiftShader 软件渲染，只能证明逻辑开销与视觉输出，不能代表显卡帧率；
2. **与 GameApp 的实际接入**：本轮禁止改 `GameApp.ts`，游戏里跑的仍是旧的 `effects.ts`，
   元素特效目前只在 Playground 中可见（接入步骤见第 3 节）；
3. **传送 / 冻结需要集成层驱动**：核心侧没有这两个事件，模块只提供 `playTeleport` / `playFreeze`，
   默认不会被调用。若集成层忘记接，表现是「冻结只掉血不结冰」，不会报错；
4. **观感评审**：只做了像素统计与截图，没有真人美术评审；色彩/亮度曲线可能还要按整体美术调一轮；
5. **粒子系统数量**：每个 bundle 满配时带 2 个粒子系统；24 发同屏因为降级实际是 4×2 + 4×1 + 16×0 = 12 个系统。
   若要支持 50+ 投射物，建议改成「单系统多发射器」（架构留了空间，但没实现）；
6. **碎屑是粒子而非刚体碎片**：视觉够用，但没有碰撞与落地堆积；
7. **敌方投射物不接管**：`isSupportedProjectile` 只收 `owner === "player"`，敌方弹道仍由原有渲染层负责，
   避免同一颗弹画两遍；
8. **尾迹瞬移上限只覆盖 ≤2 层 SPEED 叠乘**（`MAX_SPEED_STACKS = 2`）：上限 = 46 × 2.5² × 0.1 s × 1.5 = 43.125 米。
   叠乘层数在原理上**没有上界**（`upgrade.wand.capacity` 可重复获取），而覆盖到 4 层需要 179.7 米/帧的上限，
   那等于关掉瞬移保护（66 单位跳变就再也拦不住）。所以 ≥3 层 SPEED 的极端构筑会**每帧被判瞬移、尾迹断段**
   （纯视觉，不影响任何战斗数值）；需要时调用方显式调大 `TrailSampler` 的 `maxStep`。
   取 2 层的依据：`evaluator.ts:212` 是 `speedMultiplier *=`（叠乘），5 槽法杖能凑出「2×SPEED + 1 发弹」= 287.5 单位/秒；
9. **速度余量 1.5 只覆盖 150 ms 以内的掉帧**：`dt` 用的是 VfxManager 自己累加并被 `min(0.1 s)` 夹紧的时间，
   位置却来自真实模拟步，两者比值 = 真实帧长 / 100 ms。帧长超过 150 ms 时会被判一次瞬移（尾迹重开一段，
   纯视觉）。上一轮取 2 倍（覆盖 200 ms）的代价是让高速帧里 5.75–9.2 米的小瞬移不再被拦，已按实测取舍收紧；
10. **物质请求的 `eventId` 与渲染帧绑定**：`eventId = spellId|trigger|material|projectileId|renderFrame|位置(1cm)|声明序号`。
    同一段事件流重放时 id 完全一致，但**渲染帧数变化会让 id 变化**——所以它只能当「一次声明的身份」，
    不能当跨会话稳定的权威命令 id（权威命令的产生权归 Combat / World 规则层，见 §1.2 与 ISSUE-20261029-057）。

---

## 11. 调试钩子

Playground 暴露了 `window.__vfxPlayground`，供自动化验证使用（不影响游戏）：

```ts
__vfxPlayground.spawnProjectile({ element?, homing?, speed?, from?, toward? }) // 生成一颗投射物
__vfxPlayground.spawnFireball(options?)        // 同上，兼容旧脚本（= 火焰）
__vfxPlayground.freeze(x, y, z, radius, dur)   // 冻结反馈
__vfxPlayground.teleport(x, y, z, variant)     // 传送（"vanish" | "appear"）
__vfxPlayground.dig(x, z)                      // 挖掘：地形直击 + 地形爆炸
__vfxPlayground.explode(x, y, z, radius)       // 在指定世界坐标制造爆炸
## 12. Noita 对照复现（VFX-0.3R.1）

目标从「原创好看」改成「**照原版复现**」，因此有一层与元素档案并列的**法术级描述符**，优先级高于元素档案：

```
spellId ──▶ noita/NoitaVfxReference.ts（原版测量值 + 单位，逐条标来源）
        ──▶ noita/NoitaSpellVfx.ts     （换算 + 容量/保真度 + 视觉适配值 + 偏差说明）
        ──▶ ProjectileVfx / ImpactVfx  （按描述符画）
          （查不到描述符 → 回退 ElementPresets 的元素通用表现）
```

已交付 3 个经原版文件核对的效果：

| 法术 | 原版 action | Spellweft spellId | 复现状态 |
| --- | --- | --- | --- |
| 火花弹 Spark bolt | LIGHT_BULLET | spell.spark_bolt | 装饰粒子完整复现（原版就只有 cosmetic 发射器），密度 ≈65% |
| 火球 Fireball | FIREBALL | spell.fireball | 部分复现：形状/爆炸/节拍照抄，真实 fire 物质**等 World Core** |
| 酸液弹 Acid ball | ACIDSHOT | 无（核心还没有该法术） | 部分复现，**仅演示，未接入战斗** |

此段是早期离线对照实验的记录。当前发行版的地表反应与相应测试见 [战斗地表测试](../../../../packages/combat-core/tests/surfaces.test.ts)。

### 12.1 关键取舍

1. **核心形状按原版语义分三种**：streak（火花弹：原版是被速度拉长的 dummy 精灵）、flameBall（火球：additive 精灵 + 真实 fire 物质）、droplet（酸液弹：液体、慢、会翻滚）。
2. **发射器参数逐字段覆盖预设**：`BuildSystemOptions` 的 life / size / power / gravity 覆盖入口让原版数值直接进运行时，而不是改成常量表。
3. **粒子速度用「相对弹速的比例」换算**：否则尾焰会超车到弹头前面。
4. **装饰粒子与真实物质严格分开**：
   - 原版 `emit_cosmetic_particles=1` 的发射器才谈密度保真度（火花弹两个发射器，保真度 0.65 / 0.64）；
   - 原版 `create_real_particles=1` 的发射器（火球 fire、酸液 acid）在原版引擎里**速度与寿命被忽略**，
     我们只能标 `cosmetic-approximation`、`fidelity = null`，另报「节拍是否一致」（`cadenceFidelity = 1`）；
   - 近似不会被写成完整复现：描述符里 `reproduction.cosmetic = "partial"`、`reproduction.realMaterial = "pending-world-core"`。
5. **密度受预算硬约束**：满配容量 350 = `particleBudget 1400 / fullBundles 4`，火花弹按 `350 / 540 ≈ 0.648` 等比缩容，发射率由 `容量 / 最长寿命` 反推。
6. **物质请求只是声明，且已冻结**：`consumeMaterialRequests()` 标了 `@deprecated-not-for-integration`，
   **禁止接入正式路径**（任何集成层、`GameApp`、战斗路径都不得调用它）。物质命令的产生权在 Combat / World 规则层：
   VFX 关闭、bundle 提前回收、视觉去重命中都不允许改变权威命令的数量与内容，而本方法恰恰是从视觉 bundle 反查描述符得到的，
   所以它只能用于契约测试与演示页观测。字段口径（material / spellId / sourceProjectileId / eventId / renderFrame /
   simulationTick / originWorldPosition / emissionDirection / amount / trigger / seed / source）保留给未来的权威契约对照；
   `eventId` 的确定性建立在 `renderFrame` 上，`simulationTick` 只在「由带身份的 CombatEvent 触发」时透传，否则为 `null`（不伪造模拟步）；
   `amount` 绝不变成本地装饰粒子的数量或寿命。
7. **事件去重三层**：对象引用（WeakSet）→ 上游 `eventId` → 「同一模拟 tick 内」的内容指纹（`sequence` 可区分多重施法）。
   第三层的 tick 维度**只认上游 `simulationTick`**：上游给了就按上游 tick 判同帧；上游没给（本分支基线）则退化成
   「同一**渲染帧**内」去重，属保守策略——掉帧会让一帧里塞进多个模拟步，这时宁可多演一次，
   也不把跨帧的合法事件并成一次。两个域分别记账，数值撞车（渲染帧 42 vs 模拟 tick 42）不会互相误判。
8. **LOD 只改「画多少」，不改真实投射物数量**：`lodReport()` 里 `projectiles === bundles === full+lite+minimal` 必须成立。

### 12.2 调试钩子

```ts
__vfxPlayground.spawnNoita("sparkBolt" | "fireball" | "acidBall", { speedScale?, spreadIndex?, spreadCount?, far? })
__vfxPlayground.stress(100, "sparkBolt")   // 同帧全量生成（口径确定），far 弹道不会被命中清掉
__vfxPlayground.descriptor("fireball")     // 描述符（含 fidelity / cadenceFidelity / reproduction）
__vfxPlayground.lodReport()                // 真实投射物 / 视觉核心 / 档位之和 / 预算压力
__vfxPlayground.takeMaterialRequests()     // 取走真实物质请求（取完即清空）
```

> `far: true` 表示「目标点推到 200 单位外」，用于统计与帧序列场景——它只改演示页的弹道长度，
> 不影响 VFX 侧任何参数；不加 `far` 时弹丸会正常命中并触发爆炸。
