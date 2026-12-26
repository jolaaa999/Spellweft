/**
 * 首版内置场景模板。
 *
 * 全部只使用 ctx.profile 的内容（地形/资源/敌人/事件），因此天然遵守区域隔离。
 * 模板不会把主通路格改成实体（放置阶段已经保证了矩形内没有通路格，这里是二次约束）。
 */

import type { SceneTemplate } from "./sceneTemplate.ts";
import { pickCorridorTerrain, pickTerrainOfKind } from "./sceneTemplate.ts";

/** 隐蔽小资源袋：最容易嵌入，用来验证模板机制本身 */
const pocketTemplate: SceneTemplate = {
  id: "scene.pocket",
  displayName: "隐蔽资源袋",
  kind: "pocket",
  width: 4,
  height: 4,
  requiredOpenRatio: 0.45,
  paint(context) {
    const wall = pickTerrainOfKind(context.profile, "solid", context.rng);
    const floor = pickTerrainOfKind(context.profile, "open", context.rng) ?? pickCorridorTerrain(context.profile);
    const writes = [];
    for (let dz = 0; dz < context.height; dz += 1) {
      for (let dx = 0; dx < context.width; dx += 1) {
        const x = context.x0 + dx;
        const z = context.z0 + dz;
        const isEdge = dx === 0 || dz === 0 || dx === context.width - 1 || dz === context.height - 1;
        // 只在"边缘且当前是实体"的位置补墙，保留原有裂缝作为天然出入口
        if (isEdge && wall && context.kindAt(x, z) === "solid") {
          writes.push({ x, z, terrainId: wall.id });
        } else if (!isEdge) {
          writes.push({ x, z, terrainId: floor.id });
        }
      }
    }
    const center = { x: context.x0 + 1, z: context.z0 + 1 };
    const resource = context.rng.weighted(context.profile.resourcePool, (entry) => entry.weight);
    return {
      writes,
      spawns: [
        {
          kind: "resource",
          id: resource.id,
          x: center.x,
          z: center.z,
          amount: context.rng.int(resource.amount[0], resource.amount[1]),
        },
      ],
    };
  },
};

/** 普通遗迹：柱列 + 断墙，保持可达 */
const ruinTemplate: SceneTemplate = {
  id: "scene.ruin",
  displayName: "残破遗迹",
  kind: "ruin",
  width: 7,
  height: 7,
  requiredOpenRatio: 0.55,
  paint(context) {
    const wall = pickTerrainOfKind(context.profile, "solid", context.rng);
    const floor = pickTerrainOfKind(context.profile, "open", context.rng) ?? pickCorridorTerrain(context.profile);
    const writes = [];
    const midX = context.x0 + Math.floor(context.width / 2);
    const midZ = context.z0 + Math.floor(context.height / 2);
    for (let dz = 0; dz < context.height; dz += 1) {
      for (let dx = 0; dx < context.width; dx += 1) {
        const x = context.x0 + dx;
        const z = context.z0 + dz;
        const onPillar = dx % 3 === 1 && dz % 3 === 1;
        const onAxis = x === midX || z === midZ;
        if (onPillar && wall && context.rng.chance(0.75)) {
          writes.push({ x, z, terrainId: wall.id });
        } else if (onAxis) {
          writes.push({ x, z, terrainId: floor.id });
        }
      }
    }
    const enemy = context.rng.weighted(context.profile.enemyPool, (entry) => entry.weight);
    const resource = context.rng.weighted(context.profile.resourcePool, (entry) => entry.weight);
    return {
      writes,
      spawns: [
        { kind: "enemy", id: enemy.id, x: midX, z: midZ, danger: enemy.danger },
        {
          kind: "resource",
          id: resource.id,
          x: midX + 1,
          z: midZ,
          amount: context.rng.int(resource.amount[0], resource.amount[1]),
        },
      ],
    };
  },
};

/** 资源矿脉：中心一小片高密度资源格 + 若干产出点 */
const veinTemplate: SceneTemplate = {
  id: "scene.vein",
  displayName: "资源矿脉",
  kind: "vein",
  width: 6,
  height: 6,
  requiredOpenRatio: 0.3,
  paint(context) {
    const ore = pickTerrainOfKind(context.profile, "solid", context.rng);
    const writes = [];
    const coreX = context.x0 + 2;
    const coreZ = context.z0 + 2;
    for (let dz = 0; dz < 3; dz += 1) {
      for (let dx = 0; dx < 3; dx += 1) {
        // 菱形核心：视觉上像一条嵌在岩层里的脉
        if (dx === 0 && dz === 0) continue;
        if (dx === 2 && dz === 2) continue;
        if (ore) writes.push({ x: coreX + dx, z: coreZ + dz, terrainId: ore.id });
      }
    }
    const spawns = [];
    const spawnCount = context.rng.int(2, 3);
    for (let i = 0; i < spawnCount; i += 1) {
      const resource = context.rng.weighted(context.profile.resourcePool, (entry) => entry.weight);
      spawns.push({
        kind: "resource" as const,
        id: resource.id,
        x: context.x0 + context.rng.int(0, context.width - 1),
        z: context.z0 + context.rng.int(0, context.height - 1),
        amount: context.rng.int(resource.amount[0], resource.amount[1]),
      });
    }
    return { writes, spawns };
  },
};

/** 隐藏宝库：房间 + 单入口 + 高价值产出 */
const vaultTemplate: SceneTemplate = {
  id: "scene.vault",
  displayName: "隐蔽宝库",
  kind: "vault",
  width: 7,
  height: 5,
  requiredOpenRatio: 0.4,
  paint(context) {
    const wall = pickTerrainOfKind(context.profile, "solid", context.rng);
    const floor = pickTerrainOfKind(context.profile, "open", context.rng) ?? pickCorridorTerrain(context.profile);
    const writes = [];
    for (let dz = 0; dz < context.height; dz += 1) {
      for (let dx = 0; dx < context.width; dx += 1) {
        const x = context.x0 + dx;
        const z = context.z0 + dz;
        const isEdge = dx === 0 || dz === 0 || dx === context.width - 1 || dz === context.height - 1;
        if (isEdge) {
          // 只封外圈，且固定留出一个入口，保证宝库永远可进
          const isDoor = dz === context.height - 1 && dx === Math.floor(context.width / 2);
          if (!isDoor && wall) writes.push({ x, z, terrainId: wall.id });
          else writes.push({ x, z, terrainId: floor.id });
        } else {
          writes.push({ x, z, terrainId: floor.id });
        }
      }
    }
    const spawns = [];
    for (let i = 0; i < 3; i += 1) {
      const resource = context.rng.weighted(context.profile.resourcePool, (entry) => entry.weight);
      spawns.push({
        kind: "resource" as const,
        id: resource.id,
        x: context.x0 + 2 + (i % 3),
        z: context.z0 + 1 + (i % 2),
        amount: context.rng.int(resource.amount[0], resource.amount[1]) + 1,
      });
    }
    return { writes, spawns };
  },
};

/** 特殊危险区：中心危险地形 + 精英怪 + 可能触发事件 */
const hazardTemplate: SceneTemplate = {
  id: "scene.hazard",
  displayName: "危险畸变区",
  kind: "hazard",
  width: 6,
  height: 6,
  requiredOpenRatio: 0.35,
  paint(context) {
    const hazard = pickTerrainOfKind(context.profile, "hazard", context.rng);
    const writes = [];
    if (hazard) {
      for (let dz = 0; dz < 4; dz += 1) {
        for (let dx = 0; dx < 4; dx += 1) {
          writes.push({ x: context.x0 + 1 + dx, z: context.z0 + 1 + dz, terrainId: hazard.id });
        }
      }
    }
    const spawns = [];
    for (let i = 0; i < 2; i += 1) {
      const enemy = context.rng.weighted(context.profile.enemyPool, (entry) => entry.weight);
      spawns.push({
        kind: "enemy" as const,
        id: enemy.id,
        x: context.x0 + context.rng.int(1, context.width - 2),
        z: context.z0 + context.rng.int(1, context.height - 2),
        danger: enemy.danger + 0.1,
      });
    }
    if (context.profile.eventPool.length > 0 && context.rng.chance(0.5)) {
      const event = context.rng.weighted(context.profile.eventPool, (entry) => entry.weight);
      spawns.push({
        kind: "event" as const,
        id: event.id,
        x: context.x0 + Math.floor(context.width / 2),
        z: context.z0 + Math.floor(context.height / 2),
        danger: event.danger,
      });
    }
    return { writes, spawns };
  },
};

// ---------------------------------------------------------------------------
// WorldGen-0.2：特殊地点（POI）专用模板
//
// 与上面 5 个"随机场景"模板的区别（刻意为之）：
// 1. **只写地形，不产出生成点**。地点的敌人/资源/事件统一写在 SpecialLocation.content 里，
//    否则 Integration 会拿到两份来源、数量也会翻倍。
// 2. 只使用 ctx.profile 的地形条目，跨生态混用依然不可能。
// 3. 尺寸都 <= 11x11：v0.2 的地点必须完整落在单个 chunk 内。
// ---------------------------------------------------------------------------

/** 出生区圣所：环形围墙 + 开阔地面 + 四个角柱，安全、无敌人 */
const sanctuaryTemplate: SceneTemplate = {
  id: "scene.sanctuary",
  displayName: "旅者圣所",
  kind: "sanctuary",
  width: 9,
  height: 9,
  requiredOpenRatio: 0.3,
  paint(context) {
    const wall = pickTerrainOfKind(context.profile, "solid", context.rng);
    const floor = pickTerrainOfKind(context.profile, "open", context.rng) ?? pickCorridorTerrain(context.profile);
    const writes = [];
    for (let dz = 0; dz < context.height; dz += 1) {
      for (let dx = 0; dx < context.width; dx += 1) {
        const x = context.x0 + dx;
        const z = context.z0 + dz;
        const onRing = dx === 0 || dz === 0 || dx === context.width - 1 || dz === context.height - 1;
        const onPillar = (dx === 2 || dx === 6) && (dz === 2 || dz === 6);
        // 外环只在"本来就是实体"的地方补墙：保留天然缺口，玩家能绕进来
        if (onRing && wall && context.kindAt(x, z) === "solid") {
          writes.push({ x, z, terrainId: wall.id });
        } else if (onPillar && wall) {
          writes.push({ x, z, terrainId: wall.id });
        } else if (!onRing) {
          writes.push({ x, z, terrainId: floor.id });
        }
      }
    }
    return { writes, spawns: [] };
  },
};

/** Boss 巢穴：封闭外墙 + 中央斗技场 + 四角危险地面 */
const lairTemplate: SceneTemplate = {
  id: "scene.lair",
  displayName: "深渊王座",
  kind: "lair",
  width: 11,
  height: 11,
  requiredOpenRatio: 0.3,
  paint(context) {
    const wall = pickTerrainOfKind(context.profile, "solid", context.rng);
    const floor = pickTerrainOfKind(context.profile, "open", context.rng) ?? pickCorridorTerrain(context.profile);
    const hazard = pickTerrainOfKind(context.profile, "hazard", context.rng);
    const writes = [];
    const midX = Math.floor(context.width / 2);
    const midZ = Math.floor(context.height / 2);
    for (let dz = 0; dz < context.height; dz += 1) {
      for (let dx = 0; dx < context.width; dx += 1) {
        const x = context.x0 + dx;
        const z = context.z0 + dz;
        const onRing = dx === 0 || dz === 0 || dx === context.width - 1 || dz === context.height - 1;
        const corner = (dx <= 1 || dx >= context.width - 2) && (dz <= 1 || dz >= context.height - 2);
        const pillar = (dx === 3 || dx === 7) && (dz === 3 || dz === 7);
        if (onRing && wall) {
          writes.push({ x, z, terrainId: wall.id });
        } else if (corner && hazard) {
          writes.push({ x, z, terrainId: hazard.id });
        } else if (pillar && wall) {
          writes.push({ x, z, terrainId: wall.id });
        } else {
          writes.push({ x, z, terrainId: floor.id });
        }
      }
    }
    // 中央留一格"王座"：用实体地形表达 Boss 站位
    if (wall) writes.push({ x: context.x0 + midX, z: context.z0 + midZ - 3, terrainId: wall.id });
    return { writes, spawns: [] };
  },
};

/** 魔法遗迹大厅：柱列 + 中央符文台，保持大量可通行空间 */
const ruinHallTemplate: SceneTemplate = {
  id: "scene.ruin_hall",
  displayName: "魔法遗迹",
  kind: "ruin",
  width: 9,
  height: 9,
  requiredOpenRatio: 0.35,
  paint(context) {
    const wall = pickTerrainOfKind(context.profile, "solid", context.rng);
    const floor = pickTerrainOfKind(context.profile, "open", context.rng) ?? pickCorridorTerrain(context.profile);
    const writes = [];
    const midX = context.x0 + Math.floor(context.width / 2);
    const midZ = context.z0 + Math.floor(context.height / 2);
    for (let dz = 0; dz < context.height; dz += 1) {
      for (let dx = 0; dx < context.width; dx += 1) {
        const x = context.x0 + dx;
        const z = context.z0 + dz;
        // 2/4/6 行列交点立柱子，形成"柱厅"；柱子按概率残缺，避免过于规整
        const onPillar = (dx === 2 || dx === 4 || dx === 6) && (dz === 2 || dz === 4 || dz === 6);
        const onAxis = x === midX || z === midZ;
        if (onPillar && wall && context.rng.chance(0.7)) {
          writes.push({ x, z, terrainId: wall.id });
        } else if (onAxis) {
          writes.push({ x, z, terrainId: floor.id });
        }
      }
    }
    return { writes, spawns: [] };
  },
};

/** 隐藏宝库：厚墙密室 + 中心台座（入口由生成器在 access.entry 处打通） */
const vaultChamberTemplate: SceneTemplate = {
  id: "scene.vault_chamber",
  displayName: "封印宝库",
  kind: "vault",
  width: 9,
  height: 7,
  requiredOpenRatio: 0.15,
  paint(context) {
    const wall = pickTerrainOfKind(context.profile, "solid", context.rng);
    const floor = pickTerrainOfKind(context.profile, "open", context.rng) ?? pickCorridorTerrain(context.profile);
    const writes = [];
    for (let dz = 0; dz < context.height; dz += 1) {
      for (let dx = 0; dx < context.width; dx += 1) {
        const x = context.x0 + dx;
        const z = context.z0 + dz;
        const onRing = dx === 0 || dz === 0 || dx === context.width - 1 || dz === context.height - 1;
        if (onRing && wall) {
          writes.push({ x, z, terrainId: wall.id });
        } else {
          writes.push({ x, z, terrainId: floor.id });
        }
      }
    }
    // 台座：中心一竖条实体，宝箱/掉落点由 Integration 按 anchor 摆放
    if (wall) {
      writes.push({ x: context.x0 + Math.floor(context.width / 2), z: context.z0 + Math.floor(context.height / 2), terrainId: wall.id });
    }
    return { writes, spawns: [] };
  },
};

/** 区域矿脉：菱形矿体嵌在岩层里，留出可站的边缘 */
const oreBodyTemplate: SceneTemplate = {
  id: "scene.ore_body",
  displayName: "专属矿脉",
  kind: "vein",
  width: 8,
  height: 8,
  requiredOpenRatio: 0.2,
  paint(context) {
    const ore = pickTerrainOfKind(context.profile, "solid", context.rng);
    const writes = [];
    const coreX = context.x0 + 2;
    const coreZ = context.z0 + 2;
    for (let dz = 0; dz < 4; dz += 1) {
      for (let dx = 0; dx < 4; dx += 1) {
        // 菱形（曼哈顿距离）矿体：比矩形更像自然矿脉
        if (Math.abs(dx - 1.5) + Math.abs(dz - 1.5) > 2) continue;
        if (ore) writes.push({ x: coreX + dx, z: coreZ + dz, terrainId: ore.id });
      }
    }
    return { writes, spawns: [] };
  },
};

/** 精英巢穴：不规则窝 + 危险地面，四周留可通行环 */
const nestTemplate: SceneTemplate = {
  id: "scene.nest",
  displayName: "精英巢穴",
  kind: "nest",
  width: 8,
  height: 8,
  requiredOpenRatio: 0.3,
  paint(context) {
    const wall = pickTerrainOfKind(context.profile, "solid", context.rng);
    const hazard = pickTerrainOfKind(context.profile, "hazard", context.rng);
    const writes = [];
    for (let dz = 0; dz < context.height; dz += 1) {
      for (let dx = 0; dx < context.width; dx += 1) {
        const x = context.x0 + dx;
        const z = context.z0 + dz;
        const dist = Math.hypot(dx - 3.5, dz - 3.5);
        const onRing = dx === 0 || dz === 0 || dx === context.width - 1 || dz === context.height - 1;
        if (onRing && wall && context.rng.chance(0.6)) {
          writes.push({ x, z, terrainId: wall.id });
        } else if (dist <= 1.2 && hazard) {
          writes.push({ x, z, terrainId: hazard.id });
        } else if (dist <= 2.2 && wall && context.rng.chance(0.35)) {
          writes.push({ x, z, terrainId: wall.id });
        }
      }
    }
    return { writes, spawns: [] };
  },
};

/** 撤离信标：开阔空地上四个标记柱，无敌人、无危险地面 */
const beaconTemplate: SceneTemplate = {
  id: "scene.beacon",
  displayName: "撤离信标",
  kind: "beacon",
  width: 6,
  height: 6,
  requiredOpenRatio: 0.5,
  paint(context) {
    const wall = pickTerrainOfKind(context.profile, "solid", context.rng);
    const floor = pickTerrainOfKind(context.profile, "open", context.rng) ?? pickCorridorTerrain(context.profile);
    const writes = [];
    for (let dz = 0; dz < context.height; dz += 1) {
      for (let dx = 0; dx < context.width; dx += 1) {
        const x = context.x0 + dx;
        const z = context.z0 + dz;
        const onCornerPillar = (dx === 1 || dx === 4) && (dz === 1 || dz === 4);
        if (onCornerPillar && wall) {
          writes.push({ x, z, terrainId: wall.id });
        } else {
          writes.push({ x, z, terrainId: floor.id });
        }
      }
    }
    return { writes, spawns: [] };
  },
};

export const SCENE_TEMPLATES: Record<string, SceneTemplate> = {
  [pocketTemplate.id]: pocketTemplate,
  [ruinTemplate.id]: ruinTemplate,
  [veinTemplate.id]: veinTemplate,
  [vaultTemplate.id]: vaultTemplate,
  [hazardTemplate.id]: hazardTemplate,
  // WorldGen-0.2：特殊地点专用
  [sanctuaryTemplate.id]: sanctuaryTemplate,
  [lairTemplate.id]: lairTemplate,
  [ruinHallTemplate.id]: ruinHallTemplate,
  [vaultChamberTemplate.id]: vaultChamberTemplate,
  [oreBodyTemplate.id]: oreBodyTemplate,
  [nestTemplate.id]: nestTemplate,
  [beaconTemplate.id]: beaconTemplate,
};

export function getSceneTemplate(id: string): SceneTemplate {
  const template = SCENE_TEMPLATES[id];
  if (!template) throw new RangeError("未注册的场景模板：" + id);
  return template;
}

export function listSceneTemplates(): SceneTemplate[] {
  return Object.values(SCENE_TEMPLATES);
}
