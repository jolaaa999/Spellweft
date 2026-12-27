import { terrainFootprint, type CombatState } from "@spellweft/combat-core";
import type { ExpeditionBiome as Biome, ExpeditionPoint as Point } from "../types";
import type { VigilSite } from "./state";
import { MAX_VIGIL_OMENS, type Omen } from "./types";

const PI = Math.PI;
const disc = (x: number, z: number, radius: number): Omen => ({ kind: "disc", x, z, radius });
const ring = (x: number, z: number, inner: number, outer: number): Omen => ({ kind: "ring", x, z, inner, outer });
const bar = (z: number, length: number, width: number, yaw = 0): Omen => ({
  kind: "bar", x: 0, z, length, width, yaw,
});

interface Pattern {
  name: string;
  hint: string;
  opening: Omen[];
  second: Omen[];
  third: Omen[];
}

/** +x 是锁定时从猎场中心朝向玩家的方向。所有危险边界都收在阵内。
 * 三拍逐渐封住前一拍的退路，保留能绕行或近身穿行的间隙。
 */
export const PATTERNS: Record<Biome, Pattern> = {
  forest: {
    name: "棘冠开花", hint: "绕到花背",
    opening: [disc(1.2, 0, 1.74), disc(3.02, 0, 1.48), disc(1.29, 2.25, 1.42)],
    second: [disc(1.29, -2.25, 1.42)],
    third: [disc(-1.46, 2.52, 1.31), disc(-1.46, -2.52, 1.31)],
  },
  mine: {
    name: "矿锤凿脉", hint: "切向裂缝夹角",
    opening: [bar(0, 8.52, 1.42), disc(3.29, 0, 1.21)],
    second: [bar(0, 8.52, 1.32, PI / 3)],
    third: [bar(0, 8.52, 1.32, -PI / 3)],
  },
  fungal: {
    name: "孢链分株", hint: "穿过孢点间隙",
    opening: [disc(.19, 0, 1.17), disc(1.98, 0, 1.15), disc(3.6, 0, .9)],
    second: [disc(-1.77, 1.72, 1.32), disc(-3.08, .44, 1.04)],
    third: [disc(.48, -2.61, 1.36)],
  },
  ice: {
    name: "霜河夹道", hint: "横移进雪道",
    opening: [bar(0, 8.68, 1.58), disc(3.85, 0, .65), bar(2.52, 6.2, 1.16)],
    second: [bar(-2.52, 6.2, 1.16)],
    third: [bar(0, 7.6, .96, PI / 2)],
  },
  ruins: {
    name: "暮钟三叩", hint: "避开钟摆与同心环",
    opening: [ring(0, 0, 3.34, 4.5), bar(0, 7.2, 1.46)],
    second: [ring(0, 0, 1.51, 2.18)],
    third: [bar(0, 7.2, 1.13, PI / 2)],
  },
  abyss: {
    name: "蚀月暗流", hint: "退向无潮一侧",
    opening: [ring(1.29, 0, 1.15, 3.21), bar(0, 5.12, .91)],
    second: [ring(-1.52, .87, 1.25, 2.12)],
    third: [ring(-1.52, -.87, 1.25, 2.12)],
  },
};

/** 前摇只留下朝向与缩阵标志。扇轴锁定后，转身、冲刺和读档均不移动落点。 */
export interface Bearing { yaw: number; sheltered: boolean }

export function project(site: VigilSite, beat: number, aim: Bearing): Omen[] {
  const shape = PATTERNS[site.biome];
  const c = Math.cos(aim.yaw), s = Math.sin(aim.yaw), scale = aim.sheltered ? .42 : 1;
  const parts = [...shape.opening];
  if (beat >= 1) parts.push(...shape.second);
  if (beat >= 2) parts.push(...shape.third);
  if (parts.length > MAX_VIGIL_OMENS) throw Error("守印预警超过绘制上限");
  return parts.map((part): Omen => {
    const u = part.x * scale - (aim.sheltered ? 2.36 : 0), v = part.z * scale;
    const x = site.x + u * c - v * s, z = site.z + u * s + v * c;
    switch (part.kind) {
      case "disc": return disc(x, z, part.radius * scale);
      case "ring": return ring(x, z, part.inner * scale, part.outer * scale);
      case "bar": return { kind: "bar", x, z, yaw: part.yaw + aim.yaw,
        length: part.length * scale, width: part.width * scale };
    }
  });
}

/** 伤害与守印都按脚底中心。只有规划退路时才额外留出余量。 */
export function contains(part: Omen, p: Point, clearance = 0): boolean {
  const x = p.x - part.x, z = p.z - part.z;
  const epsilon = 1e-9 + clearance;
  if (part.kind === "bar") {
    const c = Math.cos(part.yaw), s = Math.sin(part.yaw);
    return Math.abs(x * c + z * s) <= part.length / 2 + epsilon &&
      Math.abs(z * c - x * s) <= part.width / 2 + epsilon;
  }
  const d = Math.hypot(x, z);
  return part.kind === "disc" ? d <= part.radius + epsilon :
    d >= part.inner - epsilon && d <= part.outer + epsilon;
}

/** 只在预警首步查地形。半径略大于脚底，覆盖连续两次采样间的扫掠。
 * 最远 4 米，基础步速下无须冲刺。窄处无解则把整阵收向玩家对面。
 */
function canWalkOut(state: CombatState, danger: Omen[], yaw: number): boolean {
  const foot = state.player.position;
  const step = .16, cover = Math.hypot(terrainFootprint(state.player.radius), step / 2);
  const limit = state.arenaHalfSize - cover;
  for (let i = 0; i < 16; i++) {
    const angle = yaw + (i + 4) * PI / 8;
    const dx = Math.cos(angle) * step, dz = Math.sin(angle) * step;
    const p = { x: foot.x, z: foot.z };
    for (let j = 0; j <= 25; j++) {
      if (Math.abs(p.x) > limit || Math.abs(p.z) > limit) break;
      const cell = state.terrain?.queryCircle(p.x, p.z, cover);
      if (cell?.blocked || cell?.touchesUnloaded) break;
      if (!danger.some(part => contains(part, p, .22))) return true;
      p.x += dx;
      p.z += dz;
    }
  }
  return false;
}

export function lockAim(site: VigilSite, beat: number, state: CombatState): Bearing {
  const p = state.player.position;
  const dx = p.x - site.x, dz = p.z - site.z;
  const yaw = dx || dz ? Math.atan2(dz, dx) : (beat + site.rank - 1) * PI / 5;
  const aim = { yaw, sheltered: false };
  aim.sheltered = !canWalkOut(state, project(site, beat, aim), yaw);
  return aim;
}
