/**
 * 区块状态序列化 / 恢复 / 校验。
 *
 * 设计取向：
 * - 数据格式保持「TypedArray + 极简头信息」，不做 JSON 化的逐格数组
 *   （64×64 格 JSON 化后是几 MB 的文本，存档会直接爆）。
 * - 快照按 layer / chunkX / chunkZ 升序排列，因此同样的世界永远产出同样的字节序列，
 *   可以直接用校验和做确定性测试。
 * - 恢复不信任输入：版本、尺寸、长度、物质表全部校验，损坏的存档要在加载时报错，
 *   而不是等到运行时把地形搞成 NaN。
 *
 * ── 版本化（v2 起）─────────────────────────────
 * 存档里有两种「编号」：`MaterialId` 是存档内的局部编号，`key` 是跨版本稳定标识。
 * v2 起快照自带 `materialTable`（id → key），因此：
 * - 注册表 ID 调整后，`materialMapping: "by-key"` 可以把旧 id 重映射到新 id；
 * - 默认 `"verify"` 会严格要求两边编号一致，避免「静存档突然全是石头」这种灾难。
 */
import { Chunk } from "./chunk";
import { createGridLayout, type GridLayout } from "./coords";
import { WorldGrid } from "./grid";
import {
  microDurabilityOf,
  type MicroBlockAddress,
  type MicroLayoutOptions,
} from "./micro";
import {
  MATERIAL_TABLE_VERSION,
  MaterialRegistry,
  checkMaterialTable,
  createDefaultMaterialRegistry,
  createMaterialTable,
  type MaterialTable,
} from "./materials";
import { EMPTY_MATERIAL } from "./types";
import type { MaterialId } from "./types";

/** 数据格式版本。字段语义变化时递增，恢复时严格比对。v2 = 快照自带物质表。 */
export const WORLD_FORMAT_VERSION = 2;

// 校验和实现在 checksum.ts：grid.ts（逐出/恢复）也要用，放在这里会造成循环依赖
export { chunkChecksum, worldChecksum } from "./checksum";
import { checksumSeed, mixChunkIntoChecksum, mixMicroBlockIntoChecksum, worldChecksum } from "./checksum";
import type { EvictedChunkInfo } from "./residency";

/**
 * 单区块序列化结果。
 * material / damage 是「拷贝」而不是视图：快照必须与后续的世界修改脱钩，
 * 否则调用方继续炸地形会把已经交出去的存档一起改掉。
 */
export interface SerializedChunk {
  readonly formatVersion: number;
  readonly layer: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly size: number;
  readonly revision: number;
  readonly material: Uint16Array;
  readonly damage: Uint16Array;
}

/** 快照里保存的布局：恢复时必须完全一致，否则单元会错位。 */
export interface SerializedWorldLayout {
  readonly chunkSize: number;
  readonly cellSize: number;
  readonly layerCount: number;
}

/**
 * 一个微块的序列化结果（World Micro 0.2）。
 * 平面是拷贝，不是视图；恢复时按块重建权威微单元数据。
 */
export interface SerializedMicroBlock {
  readonly mx: number;
  readonly mz: number;
  readonly revision: number;
  readonly material: Uint16Array;
  readonly damage: Uint16Array;
}

/** 微单元层快照。布局必须与恢复目标一致，否则坐标会整体错位。 */
export interface SerializedMicro {
  readonly microPerCell: number;
  readonly blockCells: number;
  readonly durabilityScale: number;
  /** 按 mx / mz 升序 */
  readonly blocks: readonly SerializedMicroBlock[];
}

export interface WorldSnapshot {
  readonly formatVersion: number;
  readonly layout: SerializedWorldLayout;
  /** id → key 映射（跨版本解释 material 数组的唯一依据） */
  readonly materialTable: MaterialTable;
  readonly worldRevision: number;
  /** 按 layer / chunkX / chunkZ 升序 */
  readonly chunks: readonly SerializedChunk[];
  /**
   * 微单元层（World Micro 0.2）。
   * 省略 = v2 旧快照（没有任何微块），可以正常加载；存在则必须与 layout 兼容。
   */
  readonly micro?: SerializedMicro;
  /** 全部区块（与微块）的 FNV-1a 校验和 */
  readonly checksum: number;
}

/** 恢复时如何对待存档里的物质编号。 */
export type MaterialMappingMode =
  /** 要求存档与目标注册表编号一致（默认，最安全） */
  | "verify"
  /** 按 key 把旧 id 重映射成目标注册表的 id（注册表调整后加载旧存档） */
  | "by-key";

export interface RestoreChunkOptions {
  /** id 重映射表；不提供表示编号一致，直接拷贝 */
  readonly materialRemap?: ReadonlyMap<MaterialId, MaterialId>;
}

export interface RestoreOptions {
  /** 恢复时使用的物质注册表；不给就用默认注册表。 */
  readonly materials?: MaterialRegistry;
  /** 恢复后的事件队列上限 */
  readonly maxQueuedEvents?: number;
  /** 默认 "verify" */
  readonly materialMapping?: MaterialMappingMode;
  /**
   * 恢复后是否重算并比对 checksum（默认 true）。
   * by-key 模式下物质 id 变了、校验和按 id 计算，必然不同，因此自动跳过。
   * 只有「故意加载损坏存档做 validateWorld」这类测试才应显式关掉。
   */
  readonly verifyChecksum?: boolean;
}


/**
 * 导出单个区块（深拷贝）。
 * 已逐出区块会按存储载荷 / 确定性生成器现取（不会改变它的驻留状态）；
 * 区块既不存在也无法重建时抛错：静默返回空区块会掩盖调用方的坐标 bug。
 */
export function serializeChunk(grid: WorldGrid, chunkX: number, chunkZ: number, layer = 0): SerializedChunk {
  const data = grid.readEvictedChunkData(chunkX, chunkZ, layer);
  if (!data) {
    throw new Error(`区块不存在：layer=${layer} x=${chunkX} z=${chunkZ}`);
  }
  return {
    formatVersion: WORLD_FORMAT_VERSION,
    layer,
    chunkX,
    chunkZ,
    size: data.size,
    revision: data.revision,
    material: data.material.slice(),
    damage: data.damage.slice(),
  };
}

/**
 * 恢复单个区块。
 * 会按需创建区块并把数据整块写进去；恢复后的区块保持 dirty，
 * 表现层需要重建它的网格。
 */
export function restoreChunk(grid: WorldGrid, data: SerializedChunk, options: RestoreChunkOptions = {}): Chunk {
  if (data.formatVersion !== WORLD_FORMAT_VERSION) {
    throw new Error(
      `区块数据版本不匹配：期望 ${WORLD_FORMAT_VERSION}，收到 ${String(data.formatVersion)}` +
        (data.formatVersion === 1 ? "（v1 没有物质表，需要外部提供 id→key 映射后再迁移到 v2）" : ""),
    );
  }
  if (data.size !== grid.layout.chunkSize) {
    throw new Error(`区块尺寸不匹配：世界是 ${grid.layout.chunkSize}，数据是 ${String(data.size)}`);
  }
  const expected = data.size * data.size;
  if (data.material.length !== expected || data.damage.length !== expected) {
    throw new Error(
      `区块数据长度异常：期望 ${expected}，收到 material=${data.material.length} damage=${data.damage.length}`,
    );
  }

  const chunk = grid.ensureChunk(data.chunkX, data.chunkZ, data.layer);
  const remap = options.materialRemap;
  if (remap) {
    for (let index = 0; index < data.material.length; index += 1) {
      const source = data.material[index];
      const target = remap.get(source);
      if (target === undefined) {
        throw new Error(
          `无法重映射物质 ID ${source}：快照物质表里没有这个编号（存档损坏或物质表缺失）`,
        );
      }
      chunk.material[index] = target;
    }
  } else {
    chunk.material.set(data.material);
  }
  chunk.damage.set(data.damage);
  // 事件与 dirty 已经由 ensureChunk 处理；revision 直接对齐存档值，
  // 这样「序列化 → 恢复 → 再序列化」才能得到完全一致的结果
  chunk.revision = data.revision;
  // 存档内容不是「种子生成的结果」，不能靠生成器重建；逐出时必须走存储
  chunk.modified = true;
  return chunk;
}

/** 快照导出选项。 */
export interface SnapshotOptions {
  /**
   * 已逐出区块的数据来源；默认走 grid 自己的 ChunkStore / ChunkGenerator。
   * 返回 undefined 表示拿不到数据——这时**会抛错**，绝不悄悄少写一个区块。
   */
  readonly resolveEvictedChunk?: (info: EvictedChunkInfo) => ChunkDataSlice | undefined;
}

/** 快照需要的区块数据切片（StoredChunkEntry / 重建结果都能满足）。 */
interface ChunkDataSlice {
  readonly size: number;
  readonly revision: number;
  readonly material: Uint16Array;
  readonly damage: Uint16Array;
}

/**
 * 导出整个世界的快照（自带物质表与校验和）。
 *
 * **已逐出的区块也会被写进快照**（数据从存储或生成器补齐）：
 * 否则「存档里少一半地形」，读档后玩家会掉进自己挖过的虚空里。
 * 拿不到数据时直接抛错，而不是生成一份看起来正常、实际缺块的存档。
 */
export function createWorldSnapshot(grid: WorldGrid, options: SnapshotOptions = {}): WorldSnapshot {
  const chunks: SerializedChunk[] = [];
  const push = (data: ChunkDataSlice & { layer: number; chunkX: number; chunkZ: number }): void => {
    chunks.push({
      formatVersion: WORLD_FORMAT_VERSION,
      layer: data.layer,
      chunkX: data.chunkX,
      chunkZ: data.chunkZ,
      size: data.size,
      revision: data.revision,
      material: data.material.slice(),
      damage: data.damage.slice(),
    });
  };
  grid.forEachChunk((chunk) => push(chunk));

  for (const info of grid.evictedChunks()) {
    let resolved = options.resolveEvictedChunk?.(info);
    if (!resolved) {
      try {
        resolved = grid.readEvictedChunkData(info.chunkX, info.chunkZ, info.layer);
      } catch (error) {
        // 把底层原因带出来（没配置存储 / 载荷缺失 / 校验和不符）：
        // 导出存档失败时必须一眼分清「存档层没接上」和「数据真的坏了」
        throw new Error(
          `区块已逐出但取不到数据：layer=${info.layer} x=${info.chunkX} z=${info.chunkZ}` +
            `（无法导出完整快照：${error instanceof Error ? error.message : String(error)}）`,
        );
      }
    }
    if (!resolved) {
      throw new Error(
        `区块已逐出但取不到数据：layer=${info.layer} x=${info.chunkX} z=${info.chunkZ}` +
          "（无法导出完整快照：请配置 ChunkStore，或先用 loadChunk 把它读回来）",
      );
    }
    // 坐标以索引为准：载荷里可能来自不同版本的存储实现，索引才是当前世界的真相
    push({ ...resolved, layer: info.layer, chunkX: info.chunkX, chunkZ: info.chunkZ });
  }

  // 常驻与逐出混在一起收集，必须重新排序，才能保持「同样的世界产出同样的字节序列」
  chunks.sort((a, b) => {
    if (a.layer !== b.layer) return a.layer - b.layer;
    if (a.chunkX !== b.chunkX) return a.chunkX - b.chunkX;
    return a.chunkZ - b.chunkZ;
  });
  const micro = serializeMicro(grid);

  // 校验和覆盖**全部**区块（常驻 + 逐出），混合方式与 worldChecksum 一致
  let hash = checksumSeed();
  for (const chunk of chunks) {
    hash = mixChunkIntoChecksum(hash, chunk);
  }
  // 微块在区块之后按 mx / mz 升序混合（与 checksum.ts 的 worldChecksum 保持一致）
  if (micro) {
    for (const block of micro.blocks) {
      hash = mixMicroBlockIntoChecksum(hash, block);
    }
  }

  return {
    formatVersion: WORLD_FORMAT_VERSION,
    layout: {
      chunkSize: grid.layout.chunkSize,
      cellSize: grid.layout.cellSize,
      layerCount: grid.layout.layerCount,
    },
    materialTable: createMaterialTable(grid.materials),
    worldRevision: grid.worldRevision,
    chunks,
    ...(micro ? { micro } : {}),
    checksum: hash >>> 0,
  };
}

/** 导出微单元层；没有任何细化块时返回 undefined（旧快照保持逐字节可比）。 */
export function serializeMicro(grid: WorldGrid): SerializedMicro | undefined {
  if (grid.micro.blockCount === 0) return undefined;
  const blocks: SerializedMicroBlock[] = [];
  grid.micro.forEachBlock((block) => {
    blocks.push({
      mx: block.mx,
      mz: block.mz,
      revision: block.revision,
      material: block.material.slice(),
      damage: block.damage.slice(),
    });
  });
  return {
    microPerCell: grid.micro.layout.microPerCell,
    blockCells: grid.micro.layout.blockCells,
    durabilityScale: grid.microDurabilityScale,
    blocks,
  };
}

/**
 * 从快照重建一个全新的世界。
 * 布局取自快照（而不是参数），避免「用错配置加载存档」这种灾难性错位。
 */
export function restoreWorldSnapshot(snapshot: WorldSnapshot, options: RestoreOptions = {}): WorldGrid {
  if (snapshot.formatVersion !== WORLD_FORMAT_VERSION) {
    throw new Error(
      `快照版本不匹配：期望 ${WORLD_FORMAT_VERSION}，收到 ${String(snapshot.formatVersion)}` +
        (snapshot.formatVersion === 1 ? "（v1 快照没有物质表，需先迁移到 v2）" : ""),
    );
  }
  if (!snapshot.materialTable || snapshot.materialTable.version !== MATERIAL_TABLE_VERSION) {
    throw new Error(`快照物质表缺失或版本不支持：${String(snapshot.materialTable?.version)}`);
  }

  const layout: GridLayout = createGridLayout({
    chunkSize: snapshot.layout.chunkSize,
    cellSize: snapshot.layout.cellSize,
    layerCount: snapshot.layout.layerCount,
  });
  const materials = options.materials ?? createDefaultMaterialRegistry();
  const mode: MaterialMappingMode = options.materialMapping ?? "verify";

  const check = checkMaterialTable(snapshot.materialTable, materials);
  if (check.missingKeys.length > 0) {
    throw new Error(
      `目标注册表缺少存档用到的物质 key：${check.missingKeys.join(", ")}（无法重映射，请先补齐注册表）`,
    );
  }
  if (mode === "verify" && check.conflicts.length > 0) {
    const first = check.conflicts[0]!;
    throw new Error(
      `物质 ID 冲突：id ${first.id} 在存档里是 "${first.sourceKey}"，目标注册表里是 "${first.targetKey}"。` +
        `请使用 materialMapping: "by-key" 按 key 重映射。`,
    );
  }
  if (mode === "verify" && !check.identity) {
    // 编号变了但没冲突（目标是全新编号）：直接加载会把地形解释成错的物质
    throw new Error(
      `存档物质编号与目标注册表不一致（例如某个 key 在新注册表里换了 ID）。` +
        `请使用 materialMapping: "by-key" 按 key 重映射后再加载。`,
    );
  }

  const microData = snapshot.micro;
  const microOptions: MicroLayoutOptions | undefined = microData
    ? {
        microPerCell: microData.microPerCell,
        blockCells: microData.blockCells,
        durabilityScale: microData.durabilityScale,
      }
    : undefined;
  const grid = new WorldGrid({
    chunkSize: layout.chunkSize,
    cellSize: layout.cellSize,
    layerCount: layout.layerCount,
    materials,
    maxQueuedEvents: options.maxQueuedEvents,
    worldRevision: snapshot.worldRevision,
    micro: microOptions,
  });
  if (microData) validateSerializedMicro(microData, grid);

  const remap = mode === "by-key" ? check.remap : undefined;
  for (const chunk of snapshot.chunks) {
    restoreChunk(grid, chunk, remap ? { materialRemap: remap } : {});
  }
  if (microData) restoreMicro(grid, microData, remap);
  // 校验必须在 reconcileMicroSummaries **之前**：破坏会让粗格摘要与微单元在三个落点上不一致
  // （粗格 2 → 微单元 1 → 摘要 3）；如果先 reconcile 再比校验和，
  // 合法存档会因为这几点的取整差异被误判为损坏、直接读不回来。
  if (options.verifyChecksum !== false && mode !== "by-key") {
    const actual = worldChecksum(grid);
    if (actual !== snapshot.checksum) {
      throw new Error(
        `快照校验和不匹配：期望 ${String(snapshot.checksum)}，重算 ${String(actual)}（存档损坏或被篡改）`,
      );
    }
  }

  if (microData) {
    // 微单元是权威：用它们重算粗格摘要，修复「段间不一致」的存档
    grid.reconcileMicroSummaries();
  }
  return grid;
}

/**
 * 校验微单元快照：布局必须一致，平面长度必须正确，材质必须已注册，
 * 伤害必须落在「0 .. 微单元耐久-1」且空气微单元不得带伤害。
 * 恢复阶段不信任任何输入：坏数据要在这里报错，而不是留下一个错位的世界。
 */
export function validateSerializedMicro(
  data: SerializedMicro,
  grid: WorldGrid,
  materialRemap?: ReadonlyMap<MaterialId, MaterialId>,
): void {
  const layout = grid.micro.layout;
  if (data.microPerCell !== layout.microPerCell || data.blockCells !== layout.blockCells) {
    throw new Error(
      `微单元布局不匹配：快照 ${data.microPerCell}×${data.blockCells}，世界 ${layout.microPerCell}×${layout.blockCells}`,
    );
  }
  if (!Number.isFinite(data.durabilityScale) || data.durabilityScale <= 0) {
    throw new Error(`微单元耐久比例非法：${String(data.durabilityScale)}`);
  }
  const expected = layout.blockDim * layout.blockDim;
  const seen = new Set<string>();
  for (const block of data.blocks) {
    const key = `${block.mx},${block.mz}`;
    if (seen.has(key)) {
      throw new Error(`微块坐标重复：(${block.mx}, ${block.mz})`);
    }
    seen.add(key);
    if (!Number.isInteger(block.mx) || !Number.isInteger(block.mz)) {
      throw new Error(`微块坐标必须是整数：(${String(block.mx)}, ${String(block.mz)})`);
    }
    if (block.material.length !== expected || block.damage.length !== expected) {
      throw new Error(
        `微块平面长度异常（${block.mx},${block.mz}）：期望 ${expected}，收到 ${block.material.length}/${block.damage.length}`,
      );
    }
    if (!Number.isInteger(block.revision) || block.revision < 0) {
      throw new Error(`微块 revision 非法（${block.mx},${block.mz}）：${String(block.revision)}`);
    }
    for (let index = 0; index < expected; index += 1) {
      let material = block.material[index];
      if (material !== EMPTY_MATERIAL && materialRemap) {
        const mapped = materialRemap.get(material);
        if (mapped === undefined) {
          throw new Error(`无法重映射微单元物质 ID ${material}（${block.mx},${block.mz}）：快照物质表里没有这个编号`);
        }
        material = mapped;
      }
      if (!grid.materials.has(material)) {
        throw new Error(`微单元引用未注册的物质 ID：${String(material)}（${block.mx},${block.mz}）`);
      }
      const definition = grid.materials.get(material);
      const durability = definition ? microDurabilityOf(definition.durability, data.durabilityScale) : 0;
      if (material === EMPTY_MATERIAL) {
        if (block.damage[index] !== 0) {
          throw new Error(`空气微单元带有累积伤害（${block.mx},${block.mz}）`);
        }
      } else if (block.damage[index] >= Math.max(1, durability)) {
        throw new Error(
          `微单元伤害超过耐久（${block.mx},${block.mz}）：${block.damage[index]} >= ${durability}`,
        );
      }
    }
  }
}

/** 把微单元快照写回世界（by-key 模式下同样做 id 重映射）。 */
export function restoreMicro(
  grid: WorldGrid,
  data: SerializedMicro,
  materialRemap?: ReadonlyMap<MaterialId, MaterialId>,
): void {
  for (const block of data.blocks) {
    const material = block.material.slice();
    if (materialRemap) {
      for (let index = 0; index < material.length; index += 1) {
        // 与 validateSerializedMicro 保持一致：空气不参与重映射，
        // 否则将来「空材质 id ≠ 0」的注册表会在加载时被误拒。
        if (material[index] === EMPTY_MATERIAL) continue;
        const target = materialRemap.get(material[index]);
        if (target === undefined) {
          throw new Error(`无法重映射微单元物质 ID ${material[index]}：快照物质表里没有这个编号`);
        }
        material[index] = target;
      }
    }
    grid.micro.restoreBlock(block.mx, block.mz, material, block.damage.slice(), block.revision);
    const layout = grid.micro.layout;
    const { chunkSize } = grid.layout;
    const startCellX = block.mx * layout.blockCells;
    const startCellZ = block.mz * layout.blockCells;
    // 块覆盖到的每个区块都必须存在：只要求「至少一个」会让跨区块块
    // 留下一半微单元一半空气的「两套说法」，而且文档承诺的是全部可落位。
    let expectedChunks = 0;
    let presentChunks = 0;
    for (let chunkZ = Math.floor(startCellZ / chunkSize);
      chunkZ <= Math.floor((startCellZ + layout.blockCells - 1) / chunkSize);
      chunkZ += 1) {
      for (let chunkX = Math.floor(startCellX / chunkSize);
        chunkX <= Math.floor((startCellX + layout.blockCells - 1) / chunkSize);
        chunkX += 1) {
        expectedChunks += 1;
        const chunk = grid.getChunk(chunkX, chunkZ);
        if (chunk) {
          chunk.dirty = true;
          presentChunks += 1;
        }
      }
    }
    if (presentChunks !== expectedChunks) {
      throw new Error(
        `微块没有对应区块：(${block.mx}, ${block.mz})；存档缺少区块数据（${presentChunks}/${expectedChunks}）`,
      );
    }
  }
}

/** 微块地址列表（渲染层恢复后可直接用于重建）。 */
export function microBlockAddresses(grid: WorldGrid): MicroBlockAddress[] {
  const addresses: MicroBlockAddress[] = [];
  grid.micro.forEachBlock((block) => addresses.push({ mx: block.mx, mz: block.mz }));
  return addresses;
}

/** 校验问题条目。 */
export interface WorldValidationIssue {
  readonly layer: number;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly cellX: number;
  readonly cellZ: number;
  readonly code:
    | "array-length"
    | "unknown-material"
    | "damage-on-empty"
    | "damage-exceeds-durability"
    | "solid-without-durability"
    | "unsolid-with-durability";
  readonly message: string;
}

export interface WorldValidationReport {
  readonly valid: boolean;
  readonly chunksChecked: number;
  readonly cellsChecked: number;
  readonly issues: readonly WorldValidationIssue[];
}

/**
 * 全量数据校验：这是「大量连续爆炸之后数据仍然有效」的可执行断言。
 * 检查的是不变量，例如「空气格的累积伤害必须为 0」「伤害必须小于耐久（否则应该已经被摧毁）」。
 */
export function validateWorld(grid: WorldGrid, materials: MaterialRegistry = grid.materials): WorldValidationReport {
  const issues: WorldValidationIssue[] = [];
  let chunksChecked = 0;
  let cellsChecked = 0;

  grid.forEachChunk((chunk) => {
    chunksChecked += 1;
    const expected = chunk.size * chunk.size;
    if (chunk.material.length !== expected || chunk.damage.length !== expected) {
      issues.push({
        layer: chunk.layer,
        chunkX: chunk.chunkX,
        chunkZ: chunk.chunkZ,
        cellX: -1,
        cellZ: -1,
        code: "array-length",
        message: `数组长度异常：期望 ${expected}`,
      });
      return;
    }
    for (let localZ = 0; localZ < chunk.size; localZ += 1) {
      for (let localX = 0; localX < chunk.size; localX += 1) {
        cellsChecked += 1;
        const index = chunk.index(localX, localZ);
        const material: MaterialId = chunk.material[index];
        const damage = chunk.damage[index];
        const definition = materials.get(material);
        if (!definition) {
          issues.push({
            layer: chunk.layer,
            chunkX: chunk.chunkX,
            chunkZ: chunk.chunkZ,
            cellX: localX,
            cellZ: localZ,
            code: "unknown-material",
            message: `未注册的物质 ID：${String(material)}`,
          });
          continue;
        }
        if (material === EMPTY_MATERIAL) {
          if (damage !== 0) {
            issues.push({
              layer: chunk.layer,
              chunkX: chunk.chunkX,
              chunkZ: chunk.chunkZ,
              cellX: localX,
              cellZ: localZ,
              code: "damage-on-empty",
              message: `空气单元带有累积伤害：${damage}`,
            });
          }
          continue;
        }
        if (!definition.solid && definition.durability !== 0) {
          issues.push({
            layer: chunk.layer,
            chunkX: chunk.chunkX,
            chunkZ: chunk.chunkZ,
            cellX: localX,
            cellZ: localZ,
            code: "unsolid-with-durability",
            message: `非固体物质 ${definition.key} 拥有耐久 ${definition.durability}`,
          });
        }
        if (definition.solid && definition.durability < 1) {
          issues.push({
            layer: chunk.layer,
            chunkX: chunk.chunkX,
            chunkZ: chunk.chunkZ,
            cellX: localX,
            cellZ: localZ,
            code: "solid-without-durability",
            message: `固体物质 ${definition.key} 耐度为 0`,
          });
        }
        // 关键不变量：伤害 >= 耐久时该格必须已经被摧毁，否则就是破坏逻辑漏了分支
        if (damage >= definition.durability) {
          issues.push({
            layer: chunk.layer,
            chunkX: chunk.chunkX,
            chunkZ: chunk.chunkZ,
            cellX: localX,
            cellZ: localZ,
            code: "damage-exceeds-durability",
            message: `${definition.key} 累积伤害 ${damage} >= 耐久 ${definition.durability}`,
          });
        }
      }
    }
  });

  return { valid: issues.length === 0, chunksChecked, cellsChecked, issues };
}
