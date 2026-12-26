/**
 * 特殊场景模板接口（要求 5）。
 *
 * 首版只追求"能可靠嵌入随机地形"，不追求内容精致：
 * - 模板自己声明尺寸与最小开放空间要求；
 * - 放置逻辑负责选点、避开主通路、避免互相重叠；
 * - 模板只能写自己的矩形范围，只能取用所属区域 Profile 的内容（隔离要求不破）。
 *
 * 扩展接口：跨 chunk 的大型场景（如多段遗迹）留给后续版本，见 README「后续扩展」。
 */

import type { BiomeProfile, SceneKind, TerrainEntry, TileKind, Vec2 } from "../types.ts";
import type { Rng } from "../rng.ts";

/** 场景内的一格写入（局部坐标，相对 chunk 原点） */
export interface SceneWrite {
  x: number;
  z: number;
  terrainId: string;
}

/** 场景产出的生成点（局部坐标） */
export interface SceneSpawnWrite {
  kind: "enemy" | "resource" | "event";
  id: string;
  x: number;
  z: number;
  amount?: number;
  danger?: number;
}

export interface ScenePaintResult {
  writes: SceneWrite[];
  spawns: SceneSpawnWrite[];
}

export interface ScenePaintContext {
  /** 场景左上角在 chunk 内的局部坐标 */
  x0: number;
  z0: number;
  width: number;
  height: number;
  profile: BiomeProfile;
  rng: Rng;
  worldSeed: number;
  /** 读取当前地形类型，模板可据此"顺应"已有地形 */
  kindAt(x: number, z: number): TileKind;
  /** chunk 原点的世界坐标，用于把局部坐标换算成世界坐标（模板一般不需要直接用） */
  worldOrigin: Vec2;
}

export interface SceneTemplate {
  id: string;
  displayName: string;
  kind: SceneKind;
  width: number;
  height: number;
  /** 该模板需要的最小"可通行比例"，放置逻辑用它挑位置 */
  requiredOpenRatio: number;
  paint(context: ScenePaintContext): ScenePaintResult;
}

/** 在某个地形类型里按权重挑一条（供模板挑选自己的材质，保证不越池） */
export function pickTerrainOfKind(profile: BiomeProfile, kind: TileKind, rng: Rng): TerrainEntry | null {
  const pool = profile.terrainPool.filter((entry) => entry.kind === kind);
  if (pool.length === 0) return null;
  return rng.weighted(pool, (entry) => entry.weight);
}

/** 挑一条"主通路"地形（场景入口/走廊使用，仍是本区域内容） */
export function pickCorridorTerrain(profile: BiomeProfile): TerrainEntry {
  return (
    profile.terrainPool.find((entry) => entry.id === profile.generationRules.corridorTerrainId) ??
    profile.terrainPool[0]!
  );
}
