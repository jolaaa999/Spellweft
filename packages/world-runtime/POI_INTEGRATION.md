# WorldGen POI 接入说明（Integration-0.1）

本轮把 `@spellweft/worldgen-core` v0.2（commit `32e53ee`）的特殊地点真正接进运行时。
范围：出生位置、地点运行时对象、真实可达性校验、确定性、重复生成防护。
**没有**做：完整 Boss AI、任务系统、撤离结算、背包、地点 UI（见文末「未接入」）。

## 1. 模块分工

| 文件 | 职责 |
| --- | --- |
| `src/locations.ts` | `SpecialLocation` → `RuntimeLocation` 投影；`LocationDirectory` 索引（按 id / kind / chunk） |
| `src/locationProgress.ts` | 地点进度账本：`activated`（去重）、`discovered`、`cleared`、`claimedRewards`；快照/恢复 |
| `src/reachability.ts` | 真实网格上的可达性：`cellVerdict`、`findTilePath`、`findTilePaths`、`auditLocationArrival`、`auditWorldArrival`、`auditCorridorPassability` |
| `src/constants.ts` | `PLAYER_TERRAIN_FOOTPRINT`（= `terrainFootprint(0.55)` = 0.48） |
| `src/adapter.ts` | `findSpawnPoint()` 改为地点锚点 + 真校验；新增 `locations` / `terrain` / `ensureChunkOfTile` / `ensureRectBaked` / `isTileStandable` / `createLocationProgress` / `safeZones` |

依赖方向保持不变：`worldgen-core（数据）→ world-runtime（适配/烘焙）→ world-core（权威地形）`，
world-runtime 只用 combat-core 的 `TerrainService` 形状与 `terrainFootprint` 规则，不参与战斗规则。

## 2. 出生位置

`findSpawnPoint(footprintRadius?)` 返回 `SpawnResolution`：

```ts
{ x, z, tile, source, locationId, footprintRadius }
```

`source` 只有四种，**没有**「默默用区域中心」这一种：

1. `location-anchor` —— spawn 地点的 `anchor`，正常世界走这条；
2. `location-nearby` —— 锚点被场景占住时，在 `max(4, safeRadius)` 环内找最近可站格；
3. `location-entry` —— 生成器保证入口是通的，作为第三顺位；
4. `legacy-region-search` —— **仅**用于没有 POI 的旧世界（`locations.enabled = false` 或 v0.1 数据），
   在起始区域中心 24 格内环搜，并且同样走真实网格校验。

三条都失败时**抛错**（`拒绝回退到区域中心`）：宁可让问题暴露，也不要把玩家塞进岩层里。

关键点：**校验用烘焙后的 World Core 网格，不是 `sampleTile`。**
`sampleTile` 只回答「生态层期望这里是什么」，地点场景（铺地、道具、矿脉）是 chunk 生成阶段才落地的。
实测同一点 `sampleTile = solid/forest.thorn`，烘焙后是 `empty`；反过来也遇到过需要偏移的情形。
拿 `sampleTile` 判出生点会得到错误结论。

副作用：`findSpawnPoint()` 会确保出生区块已烘焙（同步一次，约 4ms），这是拿真实地形校验的前提。

## 3. 地形足迹（本轮修掉的真实 bug）

地形是**格子**碰撞（world-core 用「圆 vs 格 AABB」），而生成的通路窄处只有 1 格宽。
玩家战斗半径 0.55 > 0.5，因此在 1 格宽处必被两侧墙同时接触：

| 半径 | open_route 连接格被挡 | 主走廊格被挡（3 种子合计） |
| --- | --- | --- |
| 0.55 | 46/579 · 25/343 · 27/301 | 45/2494 · 124/3311 · 27/2648 |
| 0.50 | 1/579 · 0 · 0 | 20 · 10 · 8 |
| 0.48 | 0 · 0 · 0 | 0 · 0 · 0 |

于是引入 `terrainFootprint(radius) = min(radius, 0.48)`（combat-core `TERRAIN_FOOTPRINT_LIMIT`），
**只用于移动解算与可达性判定**；受击/命中仍用实体自己的 `radius`，不会让玩家更难被打中。
出生点校验、可达性校验、combat-core 的 `resolveActorMove` 现在共用这一个数——
否则就会出现「出生点判定能站、实际走不动」。

## 4. 可达性验收（可复现）

`auditWorldArrival(runtime)` 一次给出：

```
spawn        出生点 + 是否可站 + 来源
boss         出生区 → Boss 入口：reachable / steps / visited
extractions  出生区 → 每个撤离点：reachable / steps
corridors    主走廊中心线 tiles / blocked
locations    open_ok / requires_dig / blocked + 问题清单
clipped      BFS 是否被搜索边界截断（true 时「不可达」不可信）
```

判据：

- `open_route`：连接线按足迹整条可走 + 入口可站 + 主通路到入口 BFS 成功 → `open_ok`；
- `dig_route`：连接线上必须**还剩**实体格（且不少于 `access.digTiles`）→ `requires_dig`。
  运行时从不主动挖开连接线，挖矿是玩家行为。

实测（种子 `spellweft-20261027`，世界 768×768 tile）：
41 个地点全部 `open_ok` 或 `requires_dig`，出生区 → Boss 1327 步可达，3 个撤离点全部可达，主走廊 0 堵点。

踩过的坑（已写进 `findTilePath` 的默认值）：
用「两点包围盒 + 3 chunk 余量」做搜索会得到**假阴性**（余量 96 格时判「走不到 Boss」，余量 288 格才走通），
因为走廊是折线，会绕出任意包围盒。默认已改为世界边界，并加 `clipped` 标记。

## 5. 不会重复生成

`LocationProgress`（`runtime.createLocationProgress()`）：

- `onChunkLoaded(cx, cz)` 返回**首次激活**的地点；`onChunkUnloaded` 故意不清 `activated`，
  所以区块卸载重载不会再吐一次地点 → 实体/标记不会翻倍；
- `claimReward(locationId, rewardKey)` 第二次返回 `false` → 奖励不会重复发放；
- `snapshot()` / `restoreLocationProgress()`：JSON 契约，数组排序稳定，未知地点 id 丢弃并报告，版本不符抛错。

地点 `locationId` 就是 worldgen 的 `location.id`（`loc.<kind>.<region>.<n>`），确定性由生成器保证，
同种子重建世界后旧进度快照可以直接接着用（有测试覆盖）。

> 边界：这里只有**内存状态 + 可序列化契约**，没有接入文件存档，更没有任何云端存档。

## 6. 内容接入状态

- 地点内容只从 `location.content` 读（`structures/materials/enemies/resources/events`），
  不消费 `chunk.spawns(source="location")`，避免同一地点刷两遍；
- `safeZones()` 已可用（spawn / extraction 的 `anchorWorld` + `safeRadius`），
  但**还没有**接进动态刷怪的排除逻辑；
- P1 的地点标记 / 非战斗内容（宝箱、碑文）本轮**未接入**：`apps/web/src/game/GameApp.ts`
  当前有另一位 Agent 的未提交修改，改它必然冲突，按「不得覆盖其他 Agent 工作」的要求留到下一轮。

## 7. 未接入 / 下一阶段依赖

| 项 | 状态 | 依赖 |
| --- | --- | --- |
| 地点实体/标记实例化（`onChunkLoaded` → 场景对象） | 数据与去重就绪，渲染未接 | 需要改 `GameApp.ts`（先解决并行冲突） |
| 安全区禁刷怪 | 数据就绪 | combat-core `updateSpawner` 需要接收安全区列表 |
| 发现状态进存档 | 快照契约就绪 | save-core 落盘 |
| `dig_route` 挖掘进度 | 只校验障碍，未记录已挖格 | 需要 world-core 的 dirty 回调 → progress |
| 完整 Boss AI / 撤离结算 / 地点 UI | 未开始 | 各自独立任务 |
| chunk 动态卸载 | 未做（内存单调增长） | 地点去重已按「不依赖卸载」设计 |
