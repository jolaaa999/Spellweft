/**
 * 世界生成物质 → world-core 物质注册表的映射。
 *
 * 契约（来自 world-core 的 INTEGRATION_NOTES）：
 * - **跨模块只用字符串 key**，绝不假定两边数字 ID 天然相同；
 * - 这里的 key 直接使用 worldgen 的 materialId（形如 "mine.shale"），
 *   它本身已经是稳定标识，再另造一套名字只会多一层翻译；
 * - ID 由注册顺序决定，而注册顺序 = 默认物质（稳定）+ worldgen key 排序，
 *   因此同一版本的世界永远得到同一套 ID，存档里的 materialTable 也能对齐。
 */
import {
  EMPTY_MATERIAL,
  MaterialRegistry,
  createDefaultMaterialRegistry,
  DEFAULT_MATERIAL_KEYS,
  defineMaterial,
  type MaterialId,
  type MaterialKey,
} from "@spellweft/world-core";
import { BIOME_PROFILES, type GeneratedWorld, type MaterialEntry, type TerrainEntry, type TileKind } from "@spellweft/worldgen-core";

/**
 * 硬度 → 耐久点。
 *
 * worldgen 的 hardness 只有 1..5 五个档位，直接当耐久会让「一击打穿整个世界」；
 * 乘 60 后落在 60..300，正好与 world-core 的默认物质（泥土 80 / 木头 160 / 岩石 300）同量纲。
 */
export const DURABILITY_PER_HARDNESS = 60;

/** 硬度 → 破坏抗性：硬度 5 的物质即使被正面命中也要多打几下 */
export function resistanceForHardness(hardness: number): number {
  if (hardness >= 5) return 0.35;
  if (hardness >= 4) return 0.25;
  if (hardness >= 3) return 0.15;
  return 0;
}

/** 一个世界用到的物质映射结果 */
export interface WorldMaterials {
  readonly registry: MaterialRegistry;
  /** worldgen 的 materialId（字符串）→ world-core 的 ID */
  idOf(materialId: string): MaterialId;
  /** world-core 的 ID → worldgen 的 materialId（调试/日志用） */
  keyOf(id: MaterialId): MaterialKey | undefined;
  /** 渲染用颜色（来自 worldgen 的地形条目颜色） */
  colorOf(id: MaterialId): string | undefined;
  /** 非固体物质（open / liquid / hazard）的 ID 集合：渲染与调试要用 */
  isSolid(id: MaterialId): boolean;
}

/** 世界生成里所有地形条目（去重后按 materialId 归并） */
function collectTerrainEntries(profiles: typeof BIOME_PROFILES): TerrainEntry[] {
  const seen = new Map<string, TerrainEntry>();
  for (const profile of Object.values(profiles)) {
    for (const entry of profile.terrainPool) {
      if (!seen.has(entry.materialId)) seen.set(entry.materialId, entry);
    }
  }
  return [...seen.values()].sort((a, b) => (a.materialId < b.materialId ? -1 : a.materialId > b.materialId ? 1 : 0));
}

/** 所有生态的物质条目（按 id 排序，保证注册顺序确定） */
function collectMaterials(profiles: typeof BIOME_PROFILES): MaterialEntry[] {
  const seen = new Map<string, MaterialEntry>();
  for (const profile of Object.values(profiles)) {
    for (const entry of profile.materialPool) {
      if (!seen.has(entry.id)) seen.set(entry.id, entry);
    }
  }
  return [...seen.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** 一种物质在任何地形条目里出现过的 kind；决定它是否是固体 */
function solidityOf(materialId: string, terrains: readonly TerrainEntry[]): boolean {
  let sawSolid = false;
  for (const terrain of terrains) {
    if (terrain.materialId !== materialId) continue;
    if (terrain.kind === "solid") sawSolid = true;
  }
  return sawSolid;
}

/** 危险/液体地形：可通行但不可破坏？——本轮没做地形伤害，但它们不能挡路。 */
function kindOf(materialId: string, terrains: readonly TerrainEntry[]): TileKind {
  for (const terrain of terrains) {
    if (terrain.materialId === materialId) return terrain.kind;
  }
  return "open";
}

/**
 * 依据世界生成配置构建物质注册表。
 *
 * 传 world 而不是直接读全局 BIOME_PROFILES，是为了将来支持「世界自带物质配置」，
 * 也让函数的输入显式可见（测试可以传一个假 world）。
 */
export function createWorldMaterials(world: GeneratedWorld): WorldMaterials {
  const base = createDefaultMaterialRegistry();
  // 默认物质（空气/岩石/泥土/木头）先行：它们已经在 world-core 的测试与文档里定死了编号
  const list = [...base.definitions()];
  const terrains = collectTerrainEntries(BIOME_PROFILES);
  const materials = collectMaterials(BIOME_PROFILES);
  const colors = new Map<MaterialKey, string>();
  for (const terrain of terrains) {
    if (!colors.has(terrain.materialId)) colors.set(terrain.materialId, terrain.color);
  }

  let nextId = Math.max(...base.ids()) + 1;
  const solidByKey = new Map<MaterialKey, boolean>();
  for (const material of materials) {
    if (base.idOf(material.id) !== undefined) continue;
    const solid = solidityOf(material.id, terrains);
    solidByKey.set(material.id, solid);
    list.push(
      defineMaterial({
        id: nextId,
        key: material.id,
        name: material.name,
        solid,
        durability: solid ? Math.max(1, Math.round(material.hardness * DURABILITY_PER_HARDNESS)) : 0,
        resistance: solid ? resistanceForHardness(material.hardness) : 0,
        tags: [kindOf(material.id, terrains), "worldgen:" + world.seedInput],
      }),
    );
    nextId += 1;
  }

  const registry = new MaterialRegistry(list);
  const colorById = new Map<MaterialId, string>();
  for (const [key, color] of colors) {
    const id = registry.idOf(key);
    if (id !== undefined) colorById.set(id, color);
  }

  return {
    registry,
    idOf(materialId: string): MaterialId {
      const id = registry.idOf(materialId);
      if (id === undefined) {
        // 未知物质降级成岩石：崩掉一个存档/一块地形不值得，渲染出来至少能看出「这里有东西」
        return registry.idOf("rock") ?? EMPTY_MATERIAL;
      }
      return id;
    },
    keyOf(id: MaterialId): MaterialKey | undefined {
      return registry.keyOf(id);
    },
    colorOf(id: MaterialId): string | undefined {
      return colorById.get(id);
    },
    isSolid(id: MaterialId): boolean {
      return registry.isSolid(id);
    },
  };
}

/** 默认物质 key 常量再导出：集成层不要自己写 "empty" 字面量 */
export { DEFAULT_MATERIAL_KEYS };
