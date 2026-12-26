/**
 * 物质定义与注册表。
 *
 * 这一轮只建立「可扩展的数据定义」，不模拟流体、燃烧与化学反应：
 * 需要流动/燃烧时应当在注册表里补字段并新增系统，而不是在破坏逻辑里塞 if。
 *
 * ── Key / ID 契约（集成前必须遵守）─────────────────
 * - `key` 是**稳定标识**：世界生成、关卡配置、存档迁移、网络协议一律用 key。
 * - `id` 是**存档内的局部编号**：只用于 TypedArray 存储，随时可能因为版本调整而变。
 * - 存档必须自带 `MaterialTable`（id → key 的映射），恢复时才能把旧 id 重映射到新注册表。
 * - 判断两个世界的物质是否等价，要比 key，不要比 id。
 */
import { EMPTY_MATERIAL } from "./types";
import type { MaterialId, MaterialKey } from "./types";

/** Uint16 存储上限，决定单格累积伤害与耐久的硬上限。 */
export const MAX_DURABILITY = 65535;
/** 破坏抗性上限：留 5% 的通道，避免出现「永远打不动」的物质把玩家卡死。 */
export const MAX_RESISTANCE = 0.95;

/**
 * 基础物理属性。v1 只作为数据存在（供未来碎块/流体/音效使用），
 * 不参与本轮的任何计算——不要在文档里把它说成「已实现物理」。
 */
export interface MaterialPhysics {
  /** 密度（相对水 = 1），未来决定碎块惯性与浮沉 */
  readonly density: number;
  /** 摩擦系数 0..1 */
  readonly friction: number;
  /** 弹性系数 0..1（碎块反弹） */
  readonly restitution: number;
}

/** 一种物质的完整定义。所有字段都是纯数据，行为由世界系统读取后决定。 */
export interface MaterialDefinition {
  readonly id: MaterialId;
  /** 稳定的字符串键，用于世界生成与配置，绝不依赖 id 数值顺序 */
  readonly key: string;
  readonly name: string;
  /** 是否固体：决定碰撞与射线是否被阻挡 */
  readonly solid: boolean;
  /** 耐久：累积伤害达到该值即被摧毁（整数，1..MAX_DURABILITY） */
  readonly durability: number;
  /** 破坏抗性 0..MAX_RESISTANCE：削减入射伤害（0 = 全部吃满） */
  readonly resistance: number;
  readonly physics: MaterialPhysics;
  /** 只读标签，为未来系统预留（fluid / flammable / fluid-source 等），本阶段不解析 */
  readonly tags: readonly string[];
}

/** 物质定义的便捷构造器：只写关心的字段，其余给安全默认值。 */
export function defineMaterial(definition: {
  id: MaterialId;
  key: string;
  name: string;
  solid?: boolean;
  durability?: number;
  resistance?: number;
  physics?: Partial<MaterialPhysics>;
  tags?: readonly string[];
}): MaterialDefinition {
  const solid = definition.solid ?? true;
  return {
    id: definition.id,
    key: definition.key,
    name: definition.name,
    solid,
    // 非固体（空气/未来的气体）不可破坏，耐久固定 0
    durability: solid ? (definition.durability ?? 100) : 0,
    resistance: definition.resistance ?? 0,
    physics: {
      density: definition.physics?.density ?? 1,
      friction: definition.physics?.friction ?? 0.8,
      restitution: definition.physics?.restitution ?? 0.1,
    },
    tags: definition.tags ?? [],
  };
}

/**
 * 物质注册表：id ↔ 定义 的双向索引。
 * 世界数据里只存 id，所有语义都从这里查，保证「存档只有数字」也能复原。
 */
export class MaterialRegistry {
  private readonly byId = new Map<MaterialId, MaterialDefinition>();
  private readonly byKey = new Map<string, MaterialId>();

  constructor(definitions: readonly MaterialDefinition[]) {
    for (const definition of definitions) {
      this.validate(definition);
      if (this.byId.has(definition.id)) {
        throw new Error(`物质 ID 重复：${definition.id}`);
      }
      if (this.byKey.has(definition.key)) {
        throw new Error(`物质 key 重复：${definition.key}`);
      }
      this.byId.set(definition.id, definition);
      this.byKey.set(definition.key, definition.id);
    }
    // 空气必须存在且不是固体：世界数据里大量 0，缺了它所有查询都会炸
    const empty = this.byId.get(EMPTY_MATERIAL);
    if (!empty) {
      throw new Error("物质注册表必须包含 id 0 的空气定义");
    }
    if (empty.solid) {
      throw new Error("id 0 的物质必须是空气（solid = false）");
    }
  }

  private validate(definition: MaterialDefinition): void {
    if (!Number.isInteger(definition.id) || definition.id < 0 || definition.id > 0xffff) {
      throw new RangeError(`物质 ID 必须是 0..65535 的整数，收到 ${String(definition.id)}`);
    }
    if (definition.key.length === 0) {
      throw new Error("物质 key 不能为空");
    }
    if (definition.solid) {
      if (!Number.isInteger(definition.durability) || definition.durability < 1 || definition.durability > MAX_DURABILITY) {
        throw new RangeError(`固体物质 ${definition.key} 的耐久必须是 1..${MAX_DURABILITY} 的整数`);
      }
    } else if (definition.durability !== 0) {
      throw new RangeError(`非固体物质 ${definition.key} 的耐久必须为 0`);
    }
    if (!Number.isFinite(definition.resistance) || definition.resistance < 0 || definition.resistance > MAX_RESISTANCE) {
      throw new RangeError(`物质 ${definition.key} 的破坏抗性必须在 0..${MAX_RESISTANCE} 之间`);
    }
    const { density, friction, restitution } = definition.physics;
    if (!Number.isFinite(density) || density < 0) {
      throw new RangeError(`物质 ${definition.key} 的密度必须是非负有限数`);
    }
    if (!Number.isFinite(friction) || friction < 0 || friction > 1) {
      throw new RangeError(`物质 ${definition.key} 的摩擦必须在 0..1 之间`);
    }
    if (!Number.isFinite(restitution) || restitution < 0 || restitution > 1) {
      throw new RangeError(`物质 ${definition.key} 的弹性必须在 0..1 之间`);
    }
  }

  /** 按 id 查询；不存在返回 undefined（查询路径不该抛错）。 */
  get(id: MaterialId): MaterialDefinition | undefined {
    return this.byId.get(id);
  }

  /** 按 id 查询；数据损坏时抛错（写入/序列化路径用它尽早暴露问题）。 */
  require(id: MaterialId): MaterialDefinition {
    const definition = this.byId.get(id);
    if (!definition) {
      throw new Error(`未注册的物质 ID：${String(id)}`);
    }
    return definition;
  }

  has(id: MaterialId): boolean {
    return this.byId.has(id);
  }

  idOf(key: MaterialKey): MaterialId | undefined {
    return this.byKey.get(key);
  }

  /** id → key；未知 id 返回 undefined。这是「跨版本稳定标识」的唯一出口。 */
  keyOf(id: MaterialId): MaterialKey | undefined {
    return this.byId.get(id)?.key;
  }

  /** id → key；数据损坏时抛错（存档导出路径用它尽早暴露问题）。 */
  requireKey(id: MaterialId): MaterialKey {
    return this.require(id).key;
  }

  /** 全部 key，按 id 升序（确定性）。 */
  keys(): MaterialKey[] {
    return this.ids().map((id) => this.require(id).key);
  }

  isSolid(id: MaterialId): boolean {
    return this.byId.get(id)?.solid ?? false;
  }

  /** 未知物质按 0 耐久处理，避免损坏数据把查询变成 NaN */
  durabilityOf(id: MaterialId): number {
    return this.byId.get(id)?.durability ?? 0;
  }

  resistanceOf(id: MaterialId): number {
    return this.byId.get(id)?.resistance ?? 0;
  }

  get size(): number {
    return this.byId.size;
  }

  /** 全部 id，升序（确定性遍历用）。 */
  ids(): MaterialId[] {
    return [...this.byId.keys()].sort((a, b) => a - b);
  }

  /** 全部定义，按 id 升序。 */
  definitions(): MaterialDefinition[] {
    return this.ids().map((id) => this.require(id));
  }
}

/** 默认物质 ID 常量：世界生成与测试都从这里取，避免散落的魔法数字。 */
export const DEFAULT_MATERIAL_IDS = {
  empty: EMPTY_MATERIAL,
  rock: 1,
  dirt: 2,
  wood: 3,
} as const;

/**
 * 默认物质 Key 常量。
 * 世界生成 / 关卡配置 / 存档迁移**应当用这些 key**，而不是上面那组数字。
 */
export const DEFAULT_MATERIAL_KEYS = {
  empty: "empty",
  rock: "rock",
  dirt: "dirt",
  wood: "wood",
} as const;

/** 物质表格式版本。字段语义变化时递增。 */
export const MATERIAL_TABLE_VERSION = 1;

/** 物质表里的一条：只保存跨版本有意义的信息。 */
export interface MaterialTableEntry {
  readonly id: MaterialId;
  readonly key: MaterialKey;
}

/**
 * 物质表：存档头里的 id ↔ key 映射。
 * 有了它，存档才能在注册表 ID 调整之后仍然被正确解释（`"by-key"` 重映射）。
 */
export interface MaterialTable {
  readonly version: number;
  /** 按 id 升序 */
  readonly entries: readonly MaterialTableEntry[];
}

/** 从注册表导出物质表（用于写进存档）。 */
export function createMaterialTable(registry: MaterialRegistry): MaterialTable {
  return {
    version: MATERIAL_TABLE_VERSION,
    entries: registry.ids().map((id) => ({ id, key: registry.requireKey(id) })),
  };
}

/** 物质表 → id→key 的 Map（便于比较与查表）。 */
export function materialTableKeyMap(table: MaterialTable): Map<MaterialId, MaterialKey> {
  const map = new Map<MaterialId, MaterialKey>();
  for (const entry of table.entries) map.set(entry.id, entry.key);
  return map;
}

/** 物质表与目标注册表的对照结果。 */
export interface MaterialTableCheck {
  /** 是否完全一致（每个 entry 的 id 都指向同名 key，且目标表没有缺失的 key） */
  readonly compatible: boolean;
  /** 重映射是否是恒等映射（id 完全没变）。`"verify"` 模式要求它为 true。 */
  readonly identity: boolean;
  /** 存档 id → 目标注册表 id 的映射（compatible 时是恒等映射） */
  readonly remap: ReadonlyMap<MaterialId, MaterialId>;
  /** 目标注册表里缺失的 key */
  readonly missingKeys: readonly MaterialKey[];
  /** id 相同但 key 不同的条目（说明两边编号冲突） */
  readonly conflicts: readonly { readonly id: MaterialId; readonly sourceKey: MaterialKey; readonly targetKey: MaterialKey }[];
}

/**
 * 对照物质表与目标注册表，产出「重映射方案」。
 *
 * 这是版本化存档的核心：`conflicts` 为空且 `missingKeys` 为空时，
 * 旧存档的 material 数组可以直接用 `remap` 重写后加载。
 */
export function checkMaterialTable(table: MaterialTable, registry: MaterialRegistry): MaterialTableCheck {
  const remap = new Map<MaterialId, MaterialId>();
  const missingKeys: MaterialKey[] = [];
  const conflicts: { id: MaterialId; sourceKey: MaterialKey; targetKey: MaterialKey }[] = [];

  for (const entry of table.entries) {
    const targetId = registry.idOf(entry.key);
    if (targetId === undefined) {
      missingKeys.push(entry.key);
      continue;
    }
    remap.set(entry.id, targetId);
    const occupiedKey = registry.keyOf(entry.id);
    if (occupiedKey !== undefined && occupiedKey !== entry.key) {
      conflicts.push({ id: entry.id, sourceKey: entry.key, targetKey: occupiedKey });
    }
  }

  // 恒等性单独判断：即使没有 id 冲突，只要某个 key 换了编号，verify 模式也不能直接加载
  let identity = true;
  for (const [sourceId, targetId] of remap) {
    if (sourceId !== targetId) {
      identity = false;
      break;
    }
  }

  return {
    compatible: missingKeys.length === 0 && conflicts.length === 0,
    identity,
    remap,
    missingKeys,
    conflicts,
  };
}

/**
 * 第一版基础物质：空气 / 岩石 / 泥土 / 木头。
 *
 * 数值关系是刻意设计的：
 * - 岩石：耐久最高 + 抗性最高 → 爆炸只能啃掉表层，挖矿需要多次打击。
 * - 木头：中等耐久 + 中等抗性 → 一次大爆炸能拆掉一部分，适合做建筑。
 * - 泥土：耐久低 + 无抗性 → 一击即碎，适合快速挖通道。
 * 这些数值只保证「相对关系正确」，后续平衡由 game-data 负责覆盖。
 */
export function createDefaultMaterialRegistry(): MaterialRegistry {
  const { empty, rock, dirt, wood } = DEFAULT_MATERIAL_IDS;
  return new MaterialRegistry([
    defineMaterial({
      id: empty,
      key: "empty",
      name: "空气",
      solid: false,
      durability: 0,
      resistance: 0,
      physics: { density: 0.0012, friction: 0, restitution: 0 },
      tags: ["gas"],
    }),
    defineMaterial({
      id: rock,
      key: "rock",
      name: "岩石",
      solid: true,
      durability: 300,
      resistance: 0.5,
      physics: { density: 2.6, friction: 0.9, restitution: 0.05 },
      tags: ["stone"],
    }),
    defineMaterial({
      id: dirt,
      key: "dirt",
      name: "泥土",
      solid: true,
      durability: 80,
      resistance: 0,
      physics: { density: 1.6, friction: 0.8, restitution: 0.02 },
      tags: ["soil"],
    }),
    defineMaterial({
      id: wood,
      key: "wood",
      name: "木头",
      solid: true,
      durability: 160,
      resistance: 0.25,
      physics: { density: 0.7, friction: 0.6, restitution: 0.2 },
      tags: ["organic", "flammable"],
    }),
  ]);
}
