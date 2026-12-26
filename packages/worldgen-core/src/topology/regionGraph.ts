/**
 * 区域拓扑生成（要求 1）。
 *
 * 输出的是**纯逻辑图**：节点 = 区域，边 = 通路，不含任何坐标。
 * 空间布局由 layout 阶段负责，这样"拓扑随机"和"坐标摆放"可以分别测试。
 */

import type { BiomeId, RegionEdge, RegionEdgeKind, RegionGraph, RegionNode } from "../types.ts";
import type { WorldgenConfig } from "../config.ts";
import { clamp01, createRng, hashString, mix32 } from "../rng.ts";
import { REGION_BIOME_IDS, getProfile } from "../biome/profiles.ts";

/** 起始区域的候选生态：必须是"能活着走出去"的温和区域 */
const START_BIOMES: BiomeId[] = ["forest", "ruins"];
/** Boss 固定生态：深渊是世界的终点 */
const BOSS_BIOME: BiomeId = "abyss";

/**
 * 生成区域连接图。
 *
 * 保证：
 * - 有唯一的起始区域与唯一的 Boss 区域，且二者连通（生成主干路径时天然保证）。
 * - 其余区域通过分支接入，因此所有节点都可达。
 * - 允许环路（loop）与密道（secret），环路加入后会校验 Boss 深度不被缩短，保护难度曲线。
 */
export function generateRegionGraph(seed: number, config: WorldgenConfig): RegionGraph {
  const rng = createRng(mix32(seed, hashString("topology.v2")));
  const biomeRng = rng.fork("biome-roster");

  const startBiome = biomeRng.pick(START_BIOMES);
  const pool = biomeRng.shuffle(REGION_BIOME_IDS.filter((id) => id !== startBiome && id !== BOSS_BIOME));
  const extraCount = rng.int(config.extraRegionCount.min, config.extraRegionCount.max);

  const nodes: RegionNode[] = [];
  const pushNode = (biomeId: BiomeId, role: RegionNode["role"]): RegionNode => {
    const node: RegionNode = {
      id: "region-" + nodes.length,
      biomeId,
      role,
      depth: 0,
      dangerLevel: 0,
      label: getProfile(biomeId).displayName + " " + String(nodes.length + 1),
    };
    nodes.push(node);
    return node;
  };

  // 1) 起始区域
  const startNode = pushNode(startBiome, "start");

  // 2) 主干路径：start -> ... -> boss，长度可配
  const maxMiddle = Math.max(1, pool.length);
  const pathLength = Math.min(
    rng.int(config.mainPathLength.min, config.mainPathLength.max),
    maxMiddle + 2,
  );
  const middleBiomes = pool.slice(0, Math.max(1, pathLength - 2));
  const trunkNodes: RegionNode[] = [startNode];
  for (const biomeId of middleBiomes) trunkNodes.push(pushNode(biomeId, "normal"));
  const bossNode = pushNode(BOSS_BIOME, "boss");
  trunkNodes.push(bossNode);

  // 3) 分支区域：剩下的生态各一个 + extraCount 个重复生态
  const branchBiomes: BiomeId[] = pool.slice(middleBiomes.length);
  for (let i = 0; i < extraCount; i += 1) {
    // 重复生态让"同一种区域出现多次且每次布局不同"成为常态；深渊不重复，Boss 只有一个
    branchBiomes.push(rng.pick(REGION_BIOME_IDS.filter((id) => id !== BOSS_BIOME)));
  }
  const branchNodes: RegionNode[] = [];
  for (const biomeId of branchBiomes) branchNodes.push(pushNode(biomeId, "normal"));

  // 4) 隐藏区域：从分支区域里挑，走密道才能进
  const hiddenCandidates = rng.shuffle(branchNodes);
  const hiddenCount = Math.min(config.hiddenRegionCount, hiddenCandidates.length);
  const hiddenIds = new Set<string>();
  for (let i = 0; i < hiddenCount; i += 1) {
    const node = hiddenCandidates[i]!;
    node.role = "hidden";
    hiddenIds.add(node.id);
  }

  const edges: RegionEdge[] = [];
  const edgeKey = (a: string, b: string) => (a < b ? a + "|" + b : b + "|" + a);
  const connectedPairs = new Set<string>();
  const addEdge = (from: string, to: string, kind: RegionEdgeKind): boolean => {
    if (from === to) return false;
    const key = edgeKey(from, to);
    if (connectedPairs.has(key)) return false;
    connectedPairs.add(key);
    edges.push({ id: "edge-" + edges.length, from, to, kind });
    return true;
  };

  // 5) 主干边
  for (let i = 0; i < trunkNodes.length - 1; i += 1) {
    addEdge(trunkNodes[i]!.id, trunkNodes[i + 1]!.id, "trunk");
  }

  // 6) 分支边 + 密道边
  const degree = new Map<string, number>();
  const bumpDegree = (id: string) => degree.set(id, (degree.get(id) ?? 0) + 1);
  for (const edge of edges) {
    bumpDegree(edge.from);
    bumpDegree(edge.to);
  }
  const attachRng = rng.fork("attach");
  // 只能挂到「已经接入主连通块」的节点上。
  // 早期版本从全部节点里挑父节点，会挑到还没接入的分支节点，
  // 结果两个未接入节点互相连成孤岛，整张图的连通性就断了。
  const connected = new Set<string>(trunkNodes.map((node) => node.id));
  for (const node of branchNodes) {
    // 优先挂到度数小的节点上，避免所有分支都挤在起始区域
    // 隐藏区域不允许被其他分支挂靠：它必须保持"只有一条密道"的语义
    const candidates = nodes.filter((other) => connected.has(other.id) && !hiddenIds.has(other.id));
    const parent = attachRng.weighted(candidates, (other) => 1 / (1 + (degree.get(other.id) ?? 0)));
    const added = addEdge(parent.id, node.id, hiddenIds.has(node.id) ? "secret" : "branch");
    if (!added) {
      throw new Error("分支区域 " + node.id + " 接入失败（父区域 " + parent.id + "）");
    }
    connected.add(node.id);
    bumpDegree(parent.id);
    bumpDegree(node.id);
  }

  // 7) 环路 / 额外密道：加之前先算 Boss 深度，若会缩短就不加（保护难度曲线）
  const baselineBossDepth = bfsDepths(nodes.map((n) => n.id), edges, startNode.id).get(bossNode.id) ?? 0;
  const loopRng = rng.fork("loops");
  const loopTarget = loopRng.int(config.loopCount.min, config.loopCount.max);
  let loops = 0;
  for (let attempt = 0; attempt < loopTarget * 6 && loops < loopTarget; attempt += 1) {
    const a = loopRng.pick(nodes);
    const b = loopRng.pick(nodes);
    if (a.id === b.id) continue;
    if (hiddenIds.has(a.id) || hiddenIds.has(b.id)) continue;
    if (connectedPairs.has(edgeKey(a.id, b.id))) continue;
    if (!addEdge(a.id, b.id, "loop")) continue;
    const bossDepth = bfsDepths(nodes.map((n) => n.id), edges, startNode.id).get(bossNode.id) ?? 0;
    if (bossDepth < baselineBossDepth) {
      // 会抄近路直达 Boss，撤销
      edges.pop();
      connectedPairs.delete(edgeKey(a.id, b.id));
      continue;
    }
    loops += 1;
  }

  // 8) 深度与危险度
  const depths = bfsDepths(nodes.map((n) => n.id), edges, startNode.id);
  let maxDepth = 1;
  for (const node of nodes) {
    node.depth = depths.get(node.id) ?? 0;
    maxDepth = Math.max(maxDepth, node.depth);
  }
  for (const node of nodes) {
    const factor = node.depth / maxDepth;
    const baseDanger = getProfile(node.biomeId).generationRules.baseDanger;
    node.dangerLevel =
      node.role === "boss"
        ? 1
        : Math.round(clamp01(0.1 + factor * 0.65 + baseDanger * 0.2) * 1000) / 1000;
  }

  const graph: RegionGraph = { nodes, edges, startId: startNode.id, bossId: bossNode.id };
  const report = validateRegionGraph(graph);
  if (!report.ok) {
    throw new Error("区域图生成失败：" + report.errors.join("；"));
  }
  return graph;
}

/** 从起点做 BFS，返回每个节点的最短步数 */
export function bfsDepths(nodeIds: string[], edges: RegionEdge[], startId: string): Map<string, number> {
  const adjacency = new Map<string, string[]>();
  for (const id of nodeIds) adjacency.set(id, []);
  for (const edge of edges) {
    adjacency.get(edge.from)?.push(edge.to);
    adjacency.get(edge.to)?.push(edge.from);
  }
  const depths = new Map<string, number>();
  if (!adjacency.has(startId)) return depths;
  depths.set(startId, 0);
  const queue: string[] = [startId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const depth = depths.get(current)!;
    for (const next of adjacency.get(current) ?? []) {
      if (depths.has(next)) continue;
      depths.set(next, depth + 1);
      queue.push(next);
    }
  }
  return depths;
}

/** 邻接表（每次调用重建，图本身保持纯数据，便于序列化） */
export function buildAdjacency(graph: RegionGraph): Map<string, { regionId: string; edgeId: string; kind: RegionEdgeKind }[]> {
  const adjacency = new Map<string, { regionId: string; edgeId: string; kind: RegionEdgeKind }[]>();
  for (const node of graph.nodes) adjacency.set(node.id, []);
  for (const edge of graph.edges) {
    adjacency.get(edge.from)?.push({ regionId: edge.to, edgeId: edge.id, kind: edge.kind });
    adjacency.get(edge.to)?.push({ regionId: edge.from, edgeId: edge.id, kind: edge.kind });
  }
  return adjacency;
}

export interface GraphValidationReport {
  ok: boolean;
  errors: string[];
}

/** 结构校验：节点/边引用合法、全图连通、Boss 可达、角色唯一 */
export function validateRegionGraph(graph: RegionGraph): GraphValidationReport {
  const errors: string[] = [];
  const ids = new Set(graph.nodes.map((node) => node.id));
  if (ids.size !== graph.nodes.length) errors.push("存在重复的区域 id");
  if (!ids.has(graph.startId)) errors.push("startId 不在节点集合中");
  if (!ids.has(graph.bossId)) errors.push("bossId 不在节点集合中");
  for (const edge of graph.edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) errors.push("边 " + edge.id + " 引用了不存在的区域");
    if (edge.from === edge.to) errors.push("边 " + edge.id + " 是自环");
  }
  const starts = graph.nodes.filter((node) => node.role === "start");
  const bosses = graph.nodes.filter((node) => node.role === "boss");
  if (starts.length !== 1) errors.push("起始区域必须唯一，当前 " + starts.length + " 个");
  if (bosses.length !== 1) errors.push("Boss 区域必须唯一，当前 " + bosses.length + " 个");
  const depths = bfsDepths(graph.nodes.map((node) => node.id), graph.edges, graph.startId);
  const unreachable = graph.nodes.filter((node) => !depths.has(node.id)).map((node) => node.id);
  if (unreachable.length > 0) errors.push("存在不可达区域：" + unreachable.join(","));
  if (!depths.has(graph.bossId)) errors.push("起始区域到 Boss 区域不可达");
  const biomeIds = new Set(graph.nodes.filter((n) => n.role !== "boss").map((n) => n.biomeId));
  for (const biomeId of REGION_BIOME_IDS) {
    if (biomeId === BOSS_BIOME) continue;
    if (!biomeIds.has(biomeId)) errors.push("缺少生态 " + biomeId + " 的区域");
  }
  return { ok: errors.length === 0, errors };
}
