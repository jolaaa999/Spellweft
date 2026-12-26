# 与 Combat Core 的预期接入接口

本文描述 **world-core 期望被 Combat Core 如何使用**。它是接口约定，不是已经实现的接线——
本轮仍然不把 world-core 接进当前游戏（`GameApp.ts` 未改动）。

## 0. 三条必须遵守的约定（否则会长出难查的 bug）

1. **未加载 ≠ 空气**。区块按需生成，未生成的区块里什么都可能是石头。
   判断「能不能走 / 弹丸会不会穿墙」时用 `isSolidKnown`（`true/false/null`）或
   `getCellStatus`（`"unloaded"/"empty"/"solid"`），**不要**用 `isSolid`——
   它为了让老代码能跑，把未加载当成 `false`（可通行）。
2. **破坏力单位是耐久点，坐标单位是世界单位**。不要把 `radius`/`power` 写反，
   也不要在适配层写死 `* 64` 之类的比例：唯一比例是 `layout.cellSize`。
3. **逻辑不能依赖事件队列**。事件有界可丢；权威数据用 `takeChangedChunks()`、
   脏区块、或直接读单元格。

## 1. 边界：谁负责什么

| 事项 | 负责方 |
| --- | --- |
| 单元里是什么物质、积了多少伤害、哪个区块脏了/改了 | world-core |
| 玩家/敌人位置、速度、被击退、命中判定、法术结算 | combat-core |
| 把区块数据画成网格/精灵、粒子、音效 | 表现层（apps/web） |
| 世界生成（地形、洞穴、矿脉） | worldgen（未来） |
| 未加载区域怎么处理（挡住 / 先加载 / 异步等待） | **整合层**（world-core 只如实报告状态） |

world-core **不认识** 玩家、敌人、法杖、伤害类型，也不知道时间步长。

## 2. 建议的接口形状

```ts
// combat-core/src/terrain.ts（建议放在 combat-core 里，而不是 import 实现）
export interface TerrainContactInfo {
  readonly normalX: number;
  readonly normalZ: number;
  readonly penetration: number;
}

/** 三态：不知道就别猜 */
export type TerrainSolidity = "solid" | "empty" | "unloaded";

export interface TerrainService {
  /** 权威查询：unloaded 表示「未知」，调用方必须自己决定策略 */
  solidityAt(x: number, z: number): TerrainSolidity;
  /** 便利查询；unloaded 按可通行处理（只在「已知区域」内使用） */
  isSolid(x: number, z: number): boolean;
  /** 圆形与地形的接触（按渗透深度降序）；touchesUnloaded 说明结果不完整 */
  queryContacts(x: number, z: number, radius: number): {
    blocked: boolean;
    contacts: readonly TerrainContactInfo[];
    touchesUnloaded: boolean;
  };
  /** 地形射线；未命中且 crossedUnloaded 时不能断言「畅通」 */
  castRay(
    origin: { x: number; z: number },
    direction: { x: number; z: number },
    maxDistance: number,
  ): {
    distance: number;
    normalX: number;
    normalZ: number;
    crossedUnloaded: boolean;
  } | null;
  /** 圆形爆炸破坏；power 的单位是耐久点，radius 是世界单位 */
  explode(x: number, z: number, radius: number, power: number): {
    cellsRemoved: number;
    removedByMaterial: Record<number, number>;
    incomplete: boolean;   // 有单元落在未加载区块，加载后需要重新结算
  };
}
```

适配层：

```ts
export function makeTerrainService(grid: WorldGrid): TerrainService {
  return {
    solidityAt: (x, z) => grid.getCellStatus(x, z),
    isSolid: (x, z) => grid.isSolid(x, z),
    queryContacts: (x, z, radius) => grid.queryTerrainCircle(x, z, radius),
    castRay: (origin, direction, maxDistance) => {
      const result = grid.castTerrainRay(origin, direction, maxDistance);
      return result.hit
        ? {
            distance: result.hit.distance,
            normalX: result.hit.normalX,
            normalZ: result.hit.normalZ,
            crossedUnloaded: result.crossedUnloaded,
          }
        : result.crossedUnloaded
          ? { distance: maxDistance, normalX: 0, normalZ: 0, crossedUnloaded: true }
          : null;
    },
    explode: (x, z, radius, power) => {
      const result = grid.explode({ x, z, radius, power }); // 对象参数，避免 radius/power 写反
      return {
        cellsRemoved: result.cellsRemoved,
        removedByMaterial: result.removedByMaterial,
        incomplete: result.incomplete,
      };
    },
  };
}
```

收益：combat-core 的单测可以塞一个假 `TerrainService`（全实心/全空气/全未知），
不需要构造真实世界；将来换成分块流式地形或服务端权威地形也不用改战斗逻辑。

## 3. 典型用法

### 3.1 单位移动（俯视角，XZ 平面）

```ts
function moveWithTerrain(grid: WorldGrid, pos: Vec2, delta: Vec2, radius: number): Vec2 {
  let x = pos.x + delta.x;
  let z = pos.z + delta.z;

  // 迭代 2 次足够处理「贴墙 + 墙角」这种复合接触；不需要物理引擎
  for (let iteration = 0; iteration < 2; iteration += 1) {
    const { blocked, contacts, touchesUnloaded } = grid.queryTerrainCircle(x, z, radius);
    if (touchesUnloaded) {
      // 未知区域：保守处理（当作墙 / 请求加载 / 冻结移动），不要直接放行
      return pos;
    }
    if (!blocked) break;
    const deepest = contacts[0];              // 已按渗透深度降序
    x += deepest.normalX * deepest.penetration;
    z += deepest.normalZ * deepest.penetration;
  }
  return { x, z };
}
```

`penetration` 已经是「沿法线推出所需距离」，直接乘即可，不需要自己算投影。

### 3.2 弹道与远程法术

快速弹丸必须做**扫掠**，不要按帧采样位置（否则会穿墙）：

```ts
const delta = { x: velocity.x * dt, z: velocity.z * dt };
const len = Math.hypot(delta.x, delta.z);
const result = grid.castTerrainRay(projectilePos, delta, len);
if (result.hit) {
  // 命中点 = hit.x / hit.z，命中面法线 = (hit.normalX, hit.normalZ)
  // 爆炸法术：沿法线外推 1e-3 再炸，避免爆心落在「已经被打掉的那个单元」的错误位置
} else if (result.crossedUnloaded) {
  // 射线经过了尚未生成的区域：弹丸可能还有命中，别急着判定为「打空」
}
```

`direction` 不需要归一化，`distance` 与 `maxDistance` 都是世界单位距离。

### 3.3 爆炸破坏与地形交互

- 地形伤害由 world-core 负责（`explode({x,z,radius,power})`），单位伤害仍由 combat-core 自己算。
- `power` 与 `MaterialDefinition.durability` 同量纲（耐久点）。
  参照值：木 160 / 土 80 / 岩 300（岩石还有 0.5 抗性，等效需要 600 点原始破坏力）。
- 想「不修改世界地预估伤害」时用纯函数 `explosionDamage(distance, radius, power, resistance)`，
  不要自己重写衰减公式（公式一改就会和实现分叉）。
- `incomplete === true` 表示爆炸有单元落在未加载区块：等这些区块加载后需要补算，
  否则玩家会看到「读档回来墙还是好的」。

### 3.4 每帧顺序（建议）

```
1. 输入 / AI 决策
2. 单位移动 + 位移解析（queryTerrainCircle，注意 touchesUnloaded）
3. 弹丸扫掠（castTerrainRay）→ 命中结算
4. 爆炸破坏（explode）
5. 实体伤害结算（combat-core 自己的逻辑）
6. takeChangedChunks() → 音效强度 / 存档脏区 / 统计（权威）
7. drainDirtyChunks() → 通知渲染重建（权威）
8. drainEvents() → 粒子特效（可能丢，只做表现）
```

第 5 步顺序会影响「炸掉地板后敌人是否立刻掉落/受伤」，建议**先破坏地形，再结算实体伤害**。

## 4. 坐标与单位对齐

| 概念 | world-core | combat-core 现状 |
| --- | --- | --- |
| 水平面 | `{ x, z }`（`Vec2`） | `Vec3`（`x, y, z`） |
| 垂直方向 | 不参与（v1） | `y` 是跳跃/高度 |
| 长度单位 | 世界单位；`cellSize` 是唯一换算比例 | 同一世界单位（`arenaHalfSize = 60`） |
| 破坏力单位 | 耐久点（与 `durability` 同量纲） | 需要映射：法术伤害 → 破坏力（建议 1:1，或按「1 点法术伤害 = 2 点破坏力」调手） |

接入时直接取 `Vec3` 的 `x/z`；`y` 由战斗层自己维护，世界核心不做高度判定。

## 5. 三种通知的用法（不要混用）

| 通道 | 用在哪 | 会丢吗 |
| --- | --- | --- |
| `takeChangedChunks()` | 音效强度、存档脏区、成就/统计、AI「地形变了」 | 不会 |
| `drainDirtyChunks()` | 渲染重建 | 不会 |
| `drainEvents()` | 碎屑粒子、贴花、屏幕震动 | **会**（有界队列） |

开发构建建议：`droppedEventCount > 0` 就打印警告——它说明「有人漏了 drain」，
但**绝不能**因此判定「游戏逻辑出错」，逻辑本该走前两条通道。

## 6. 性能预算（实测见 docs/PERFORMANCE.md）

| 操作 | 实测 | 每帧预算参考 |
| --- | --- | --- |
| `isSolid` / `isSolidKnown` | ≈ 0.30 µs | 每帧 1000 次 ≈ 0.3 ms |
| `castTerrainRay` | ≈ 0.6 µs | 每帧 500 次 ≈ 0.3 ms |
| `explode`（半径 6） | ≈ 106 µs | 每帧 3 次 ≈ 0.32 ms |
| `takeChangedChunks` / `drainDirtyChunks` | 与区块数线性 | 可忽略 |

结论：地形侧不是瓶颈。真正的开销在「区块网格重建」，发生在表现层——
脏区块重建**不要在同一帧全做完**，应分帧排队。

## 7. 明确不在本阶段的范围

- 战斗核心不需要（也不应该）直接操作 `Chunk.material` 数组。
- 没有「地形穿透伤害」「塌落压伤」「燃烧传播」等规则（等流体/化学阶段）。
- 没有垂直方向碰撞（v1 地形没有高度概念）。

## 8. 区块被逐出时的查询语义（0.3 新增）

大世界会逐出远处区块（释放内存）。对战斗侧来说，**已逐出区块 = 不可判定区域**，
与「未生成」在单元级完全相同（都返回 `"unloaded"`），额外多了「它其实是可恢复的」这条信息。

| 查询 | 已逐出时的返回 | 战斗侧应该怎么做 |
| --- | --- | --- |
| `getCellStatus` / `getCell(...).status` | `"unloaded"` | 与未生成一样，**不要**当空气 |
| `isSolidKnown` | `null` | 未知；AI 决策要么当阻挡，要么先加载 |
| `queryTerrainCircle(...)` | `blocked=false`，`touchesUnloaded=true`，**`touchesEvicted=true`** | 允许移动但要标记「这一帧的判定不完整」 |
| `castTerrainRay(...)` | `hit=null`，`crossedUnloaded=true`，**`crossedEvicted=true`** | 弹丸不是「打空」，而是「飞向了未加载区域」 |
| `damageCell(...).reason` | **`"evicted-chunk"`** | 该格没被改动；要打就先 `loadChunk` |
| `explode(...)` | `cellsUnloaded` 计数，其中 **`cellsEvicted`** 是已逐出部分，`incomplete=true` | 这次爆炸**没有**改动那些格，加载后需要重算 |

关键约定：

1. **`crossedUnloaded` / `touchesUnloaded` 对已逐出区块仍为 `true`**（保守不变），
   `*Evicted` 只是更细的一层信息。所以既有「未知就按阻挡处理」的逻辑不用改。
2. **战斗热路径不做 I/O**：`damageCell` / `damageCircle` 不会为了打一格而读回整个区块。
   是否加载是整合层的调度决定（玩家附近应始终保持常驻）。
3. **不要靠 `crossedEvicted` 判断「是否安全」**：它只是告诉你「这里的信息是可以补上的」，
   而不是「这里是空的」。
4. 逐出后 `drainEvictedChunks()` 会通知表现层释放对应网格；`chunk-evicted` 事件只用于特效。
- 没有「未加载区域的自动流式加载」：world-core 只报告状态，加载策略属于关卡/流式层。
