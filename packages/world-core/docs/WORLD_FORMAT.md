# 世界数据格式（v2）

本文件是**存档 / 网络快照 / 跨版本迁移**的唯一权威说明。
任何绕过本文件的「临时字段」都会在下一次格式升级时炸掉。

- 格式版本常量：`WORLD_FORMAT_VERSION = 2`（`src/snapshot.ts`）
- 物质表版本常量：`MATERIAL_TABLE_VERSION = 1`（`src/materials.ts`）
- v2 相对 v1 的唯一变化：**快照自带 `materialTable`**，并引入 `materialMapping` 恢复策略。

---

## 1. 结构概览

```ts
interface WorldSnapshot {
  formatVersion: number;              // 2
  layout: {
    chunkSize: number;                // 例如 64
    cellSize: number;                 // 例如 1
    layerCount: number;               // v1 恒为 1
  };
  materialTable: {                    // v2 新增：id → key
    version: number;                  // 1
    entries: { id: number; key: string }[];  // 按 id 升序
  };
  worldRevision: number;
  chunks: SerializedChunk[];          // 按 layer → chunkX → chunkZ 升序
  checksum: number;                   // 全世界 FNV-1a 32 位（按 id 计算）
}

interface SerializedChunk {
  formatVersion: number;              // 2
  layer: number;
  chunkX: number;
  chunkZ: number;
  size: number;                       // 必须等于 layout.chunkSize
  revision: number;                   // 保留，恢复后原样写回
  material: Uint16Array;              // 长度 size * size
  damage: Uint16Array;                // 长度 size * size
}
```

### 为什么用 TypedArray 而不是 JSON 数组

一个 64×64 区块有 4096 个单元。两个 `Uint16Array` 是 16 KB 二进制；
如果把逐格数据写成 JSON 数组，单区块会膨胀到上百 KB 文本，
上千区块的存档会直接从「几 MB」变成「几百 MB」。因此只把**头信息** JSON 化。

### 为什么不需要 per-cell 的「是否已加载」标记

快照里**存在**的区块就是「已加载」，不存在就是「未加载」。
恢复时不能把缺失的区块补成空气，否则「未生成的区域」会被永久写实成空气，
世界生成再也无法区分「这里本来就空」和「这里还没生成」。

---

## 2. 物质 Key ↔ ID 契约

| 概念 | 类型 | 稳定性 | 用途 |
| --- | --- | --- | --- |
| `MaterialKey` | `string`（如 `"rock"`） | **跨版本稳定** | 世界生成、关卡配置、存档迁移、网络协议、玩家配置 |
| `MaterialId` | `number`（`Uint16`） | **局部编号**，可能因注册表调整而变 | 仅用于 TypedArray 存储与热路径比较 |

规则：

1. **持久化与跨进程边界一律用 key。** 存档里的 `materialTable` 就是这条规则的落地：
   有了它，即使未来给注册表加了新物质、调整了编号，旧存档依然可以按 key 正确落位。
2. **不要把 ID 写进任何配置文件 / 关卡文件 / 网络协议。** ID 只活在进程内内存和本格式的
   二进制块里（并且总是与 `materialTable` 一起出现）。
3. **比较两个世界的数据是否等价时比 key，不要比 id。**
   `worldChecksum` 按 id 计算，因此在「同一份数据、不同注册表编号」下校验和必然不同。

### 恢复策略 `materialMapping`

| 值 | 行为 | 适用场景 |
| --- | --- | --- |
| `"verify"`（默认） | 要求存档编号与目标注册表**完全一致**（恒等映射），否则抛错 | 正常加载；能在第一时间发现「注册表被改坏了」 |
| `"by-key"` | 按 key 把旧 id 重映射成目标 id | 注册表重新编号后的旧存档迁移 |

错误信息会明确指引：

- 目标注册表缺少 key → `目标注册表缺少存档用到的物质 key：lava（无法重映射，请先补齐注册表）`
- 编号冲突（同一个 id 指向不同 key）→ 提示改用 `"by-key"`
- 编号整体变了（例如某 key 换了 ID）→ 提示改用 `"by-key"`
- 快照里出现物质表之外的 ID → `无法重映射物质 ID 999`（说明存档损坏）

要点：**`"by-key"` 也能检出损坏**——重映射表里查不到的 ID 会直接报错，而不是静默写成空气。

---

## 3. 版本与迁移

### 3.1 版本比对

- `restoreWorldSnapshot` 严格比对 `snapshot.formatVersion === WORLD_FORMAT_VERSION`。
- `restoreChunk` 严格比对 `data.formatVersion`。
- 版本不匹配时抛错并给出迁移提示（v1 → v2 的提示是「v1 没有物质表，需先迁移到 v2」）。

### 3.2 v1 → v2 迁移

v2 只增加了 `materialTable` 字段。v1 存档迁移步骤：

1. 用**生成该存档时**的注册表把 `entries` 补出来：
   `materialTable = { version: 1, entries: [ { id, key }, ... ] }`（按 id 升序）。
   v1 存档没有这个信息，因此迁移必须由「当时的注册表」提供——请不要用今天的注册表猜。
2. 把 `formatVersion` 与每个 chunk 的 `formatVersion` 改成 2。
3. 目标注册表编号若与 v1 不同，用 `materialMapping: "by-key"` 恢复。
4. 恢复后 `validateWorld()` 必须通过，再用新版本重新导出一次快照。

### 3.3 未来升级清单（写在这里避免踩坑）

- 加字段：**只加可选字段**，并把 `WORLD_FORMAT_VERSION` 加一。
- 改语义（例如伤害单位、抗性公式）：必须加版本号 + 显式迁移函数，绝不允许「按内容猜」。
- 加物质：只在新注册表加，旧存档靠 `materialTable` 与 `"by-key"` 兼容；**不要复用旧 key 表达新语义**。
- 加 layer：`layer` 字段已在 chunk 与事件里存在，届时只需放开 `layerCount`。

---

## 4. 恢复语义（容易写错的地方）

| 事项 | 行为 | 原因 |
| --- | --- | --- |
| 布局来源 | 取自快照，而不是调用方参数 | 用错配置加载存档会让所有单元错位 |
| 校验和 | 不校验（仅供外部比对） | 重映射会改 ID，校验和必然不同 |
| 逐格物质校验 | **不做**（交给 `validateWorld`） | 加载阶段拒绝会让「部分可修复」的存档直接报废 |
| 数组长度 / 尺寸 / 版本 | **立即报错** | 这类错误无法修复，继续下去只会写坏数据 |
| `revision` | 原样写回 | 保证「导出 → 恢复 → 再导出」字节一致 |
| `worldRevision` | 原样写回 | 同上 |
| dirty | 恢复后区块为脏 | 表现层必须重建网格 |
| 事件 | 每个恢复的区块推 `chunk-created` | 表现层可据此建立节点 |
| `takeChangedChunks()` | 恢复后为空 | 恢复不是「玩家改动」，不该触发存档脏区/音效 |

---

## 5. 校验和不变量

- 算法：FNV-1a 32 位（`>>> 0` 保证无符号）。
- 混合顺序：`layer → chunkX → chunkZ → material[] → damage[]`，区块按 (layer, x, z) 升序。
- 同一世界的两个实例：`worldChecksum` 必须相同（确定性测试断言了这一点）。
- `chunkChecksum` 混合了坐标（layer / chunkX / chunkZ）与两块平面，因此「同样的数据搬到别的区块」不会碰撞。
- **`revision` 不在校验和里**：它是「数据被改过几次」的计数，不是数据本身。
  因此「逐出 → 恢复」可以做到校验和完全一致（0.3 的逐出/恢复就靠这一点验证数据没变）。

## 6. `validateWorld` 检查的不变量

| code | 含义 |
| --- | --- |
| `array-length` | 数组长度 ≠ size² |
| `unknown-material` | 物质 ID 不在注册表里 |
| `damage-on-empty` | 空气单元带着累积伤害 |
| `damage-exceeds-durability` | 伤害 ≥ 耐久却没被摧毁（破坏逻辑漏分支） |
| `solid-without-durability` | 固体物质耐久 0（打不碎） |
| `unsolid-with-durability` | 非固体物质却有耐久 |

---

## 7. 逐出状态与快照完整性（0.3 新增）

区块可以在**不丢数据**的前提下离开内存（逐出），因此「快照里应该有哪些区块」不再等于
「内存里有哪些区块」。规则如下：

1. **`createWorldSnapshot(grid)` 覆盖常驻 + 已逐出的全部区块。**
   已逐出区块的数据来源依次是：调用方提供的 `resolveEvictedChunk` → `WorldGrid` 自己的
   `ChunkStore` / `ChunkGenerator`。
2. **取不到数据就抛错**（`区块已逐出但取不到数据：...`，消息里带底层原因），
   绝不产出一份「看起来正常、实际少了一半地形」的存档。
3. **`chunks` 始终按 (layer, chunkX, chunkZ) 升序**：常驻与逐出是两批收集的，导出时重新排序，
   保证「同样的世界 → 同样的字节序列」。
4. **`snapshot.checksum` 覆盖全部区块**（与 `worldChecksum` 相同的混合方式），
   因此它**不受逐出影响**：同一世界逐出前后导出，校验和必须相同（有测试断言）。
   注意 `worldChecksum(grid)` 只覆盖**内存中常驻**的区块，两者在存在逐出区块时会不同——
   要比较完整世界请用快照的 `checksum`。
5. **区块载荷（`StoredChunkEntry`）与快照不是同一个格式**：载荷是逐出用的内部协议
   （`{ layer, chunkX, chunkZ, size, revision, modified, checksum, material, damage }`），
   快照则带上 `formatVersion` / `materialTable` / `worldRevision`。二者都可以转成对方，
   但**不要**把载荷直接当存档文件发布（它没有物质表，跨注册表不可移植）。

逐出/恢复的完整协议见 [RESIDENCY.md](./RESIDENCY.md)。
