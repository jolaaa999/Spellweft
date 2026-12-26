import { checksumPayload, stableStringify } from "../integrity";
import { parseWorldChunkId, worldChunkId } from "../chunks/ids";
import type { ChunkContext, ChunkInfo, ChunkedSnapshotProvider } from "../chunks/provider";

/**
 * 模拟的大型随机可破坏世界（**测试用**，不是 World Core）。
 *
 * 用它来验证分片存档的体积与一致性，原因：
 * 真实的 World Core 还没实现 SnapshotProvider，而「几万个区块、只改了几十个」这个场景
 * 又必须现在就能测。这里用一个确定性 PRNG 生成地形，语义上等价于：
 * - 未修改区块 → 用种子重新生成，必然与保存时一致；
 * - 已修改区块 → 数据只存在于运行时，丢了就永久丢失，必须落盘。
 *
 * 明确声明：本模块不代表 World Core 的真实快照接入。
 */

export interface SimulatedChunkData {
  chunkId: string;
  version: number;
  /** 区块被玩家修改的次数；用于确认恢复的是「那一份」而不是重新生成的 */
  edits: number;
  heightmap: number[];
  material: number[];
  props: Array<{ kind: string; tile: number; hp: number }>;
}

export interface SimulatedWorldOptions {
  seed?: number;
  /** 以原点为中心的区块半径：radius = 2 → 5×5 = 25 个区块 */
  radius?: number;
  /** 每边 tile 数（区块数据量 = chunkSize²） */
  chunkSize?: number;
}

/** mulberry32：小巧的确定性 PRNG，保证同一种子在任何环境生成同样的世界 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 字符串 → 32 位种子，用于让每个区块的生成互相独立又可复现 */
function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export class SimulatedWorld {
  readonly seed: number;
  readonly radius: number;
  readonly chunkSize: number;
  readonly chunkVersion = 1;
  #tick = 0;
  /** 只保存「已修改」的区块：未修改的靠种子重新生成 */
  readonly #modified = new Map<string, SimulatedChunkData>();

  constructor(options: SimulatedWorldOptions = {}) {
    this.seed = options.seed ?? 20261028;
    this.radius = options.radius ?? 2;
    this.chunkSize = options.chunkSize ?? 32;
  }

  get tick(): number {
    return this.#tick;
  }

  advance(ticks = 1): void {
    this.#tick += ticks;
  }

  /** 世界的全部区块 id（坐标顺序固定，保证枚举稳定） */
  listChunkIds(): string[] {
    const ids: string[] = [];
    for (let y = -this.radius; y <= this.radius; y += 1) {
      for (let x = -this.radius; x <= this.radius; x += 1) {
        ids.push(worldChunkId(x, y));
      }
    }
    return ids;
  }

  get chunkCount(): number {
    return (this.radius * 2 + 1) ** 2;
  }

  get modifiedChunkIds(): string[] {
    return Array.from(this.#modified.keys()).sort();
  }

  isModified(chunkId: string): boolean {
    return this.#modified.has(chunkId);
  }

  /** 按种子确定性生成一个区块（未修改状态） */
  generate(chunkId: string): SimulatedChunkData {
    const position = parseWorldChunkId(chunkId);
    if (!position) throw new Error("非法的世界区块 id：" + chunkId);
    const random = mulberry32(this.seed ^ hashString(chunkId));
    const tiles = this.chunkSize * this.chunkSize;
    const heightmap: number[] = new Array(tiles);
    const material: number[] = new Array(tiles);
    for (let index = 0; index < tiles; index += 1) {
      // 用坐标做平滑基底 + 噪声：相邻区块能接上，且数据有重复性（贴近真实地形）
      const localX = index % this.chunkSize;
      const localY = Math.floor(index / this.chunkSize);
      const worldX = position.x * this.chunkSize + localX;
      const worldY = position.y * this.chunkSize + localY;
      const base = Math.floor(
        32 + 24 * Math.sin(worldX / 9) + 18 * Math.cos(worldY / 7) + random() * 6,
      );
      heightmap[index] = Math.max(0, Math.min(255, base));
      material[index] = random() < 0.12 ? 1 + Math.floor(random() * 6) : 0;
    }
    return { chunkId, version: this.chunkVersion, edits: 0, heightmap, material, props: [] };
  }

  /** 取当前内容：已修改的用存档副本，未修改的现生成 */
  get(chunkId: string): SimulatedChunkData {
    const modified = this.#modified.get(chunkId);
    return modified ? structuredClone(modified) : this.generate(chunkId);
  }

  /**
   * 模拟玩家改动：挖掉一片 tile 并掉落几个实体。
   * 这是「必须落盘」的那部分状态 —— 靠种子是重建不出来的。
   */
  edit(chunkId: string, options: { tiles?: number; propKinds?: string[] } = {}): SimulatedChunkData {
    const base = this.#modified.get(chunkId) ?? this.generate(chunkId);
    const tiles = Math.min(options.tiles ?? 24, base.heightmap.length);
    const random = mulberry32(this.seed ^ hashString(chunkId) ^ (base.edits + 1));
    for (let count = 0; count < tiles; count += 1) {
      const index = Math.floor(random() * base.heightmap.length);
      base.heightmap[index] = Math.max(0, (base.heightmap[index] ?? 0) - 1 - Math.floor(random() * 3));
      base.material[index] = 0;
    }
    const kinds = options.propKinds ?? ["rubble", "ore", "chest"];
    for (let count = 0; count < Math.max(1, Math.floor(tiles / 4)); count += 1) {
      base.props.push({
        kind: kinds[count % kinds.length] as string,
        tile: Math.floor(random() * base.heightmap.length),
        hp: 1 + Math.floor(random() * 12),
      });
    }
    base.edits += 1;
    this.#modified.set(chunkId, base);
    return structuredClone(base);
  }

  /** 采集：已修改区块整块落盘（含未改动部分，这是最保守也最真实的实现） */
  captureChunkForSave(chunkId: string): SimulatedChunkData {
    const modified = this.#modified.get(chunkId);
    if (!modified) throw new Error("区块 " + chunkId + " 未被修改，不应进入快照");
    return structuredClone(modified);
  }

  /** 恢复：把已修改区块写回运行时 */
  restoreChunkFromSave(chunkId: string, data: unknown): void {
    if (!data || typeof data !== "object") throw new Error("区块 " + chunkId + " 的数据不是对象");
    const chunk = data as SimulatedChunkData;
    if (chunk.chunkId !== chunkId) throw new Error("区块 id 不匹配：" + String(chunk.chunkId) + " ≠ " + chunkId);
    if (chunk.version !== this.chunkVersion) {
      throw new Error("区块 " + chunkId + " 数据版本不匹配：" + String(chunk.version));
    }
    if (!Array.isArray(chunk.heightmap) || chunk.heightmap.length !== this.chunkSize * this.chunkSize) {
      throw new Error("区块 " + chunkId + " 的 heightmap 长度非法");
    }
    this.#modified.set(chunkId, {
      chunkId,
      version: chunk.version,
      edits: chunk.edits,
      heightmap: [...chunk.heightmap],
      material: [...chunk.material],
      props: chunk.props.map((prop) => ({ ...prop })),
    });
  }

  /** 未修改区块：丢弃任何运行时副本，回到「种子生成的原始状态」 */
  regenerateChunk(chunkId: string): void {
    this.#modified.delete(chunkId);
  }

  reset(): void {
    this.#modified.clear();
    this.#tick = 0;
  }

  /**
   * 状态摘要：只依赖区块内容，与遍历顺序无关。
   *
   * 故意把「未修改区块」也算进来：
   * 如果恢复时把某块忘记重新生成、或者用错了种子，摘要就会不同，
   * 这样才真正验证了「恢复后模拟状态一致」，而不只是「分片校验和对得上」。
   */
  digest(): string {
    const parts = this.listChunkIds().map((chunkId) => {
      const chunk = this.get(chunkId);
      return (
        chunkId +
        "|v" +
        String(chunk.version) +
        "|e" +
        String(chunk.edits) +
        "|" +
        checksumPayload(stableStringify(chunk))
      );
    });
    return checksumPayload(parts.join(";"));
  }
}

/**
 * 把模拟世界包装成分片 provider。
 * 真实 World Core 接入时要实现同一组接口（见 src/chunks/provider.ts）。
 */
export function createSimulatedChunkProvider(
  world: SimulatedWorld,
  options: { id?: string; version?: number } = {},
): ChunkedSnapshotProvider<SimulatedChunkData> {
  return {
    id: options.id ?? "world.chunks",
    version: options.version ?? 1,
    enumerateChunks(context: ChunkContext): ChunkInfo[] {
      void context;
      return world.listChunkIds().map((chunkId) => ({
        chunkId,
        kind: world.isModified(chunkId) ? "modified" : "pristine",
        chunkVersion: world.chunkVersion,
      }));
    },
    captureChunk(chunkId: string, context: ChunkContext): SimulatedChunkData {
      void context;
      return world.captureChunkForSave(chunkId);
    },
    restoreChunk(chunkId: string, data: SimulatedChunkData, context: ChunkContext): void {
      void context;
      world.restoreChunkFromSave(chunkId, data);
    },
    regenerateChunk(chunk: ChunkInfo, context: ChunkContext): void {
      void context;
      world.regenerateChunk(chunk.chunkId);
    },
    digest(context: ChunkContext): string {
      void context;
      return world.digest();
    },
  };
}

/** 构造一个「大世界」预设：默认 25×25=625 个区块、每块 64×64 tile */
export function createLargeSimulatedWorld(options: SimulatedWorldOptions = {}): SimulatedWorld {
  return new SimulatedWorld({ radius: 12, chunkSize: 64, ...options });
}
