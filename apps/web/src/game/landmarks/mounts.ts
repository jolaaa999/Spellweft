import { Mesh, VertexBuffer, VertexData, type StandardMaterial } from "../../render/runtime";
import type { RuntimeLocation, WorldRuntime } from "@spellweft/world-runtime";
import { crownAt, RIDGE_HEIGHT } from "../ridgeModel";
import { Relief, type Condition, type Sink } from "./metalwork";
import { clutch, coffer, vein } from "./treasures";
import { antler, astrolabe, compass, pennant } from "./waystones";

interface Design {
  carve: (b: Relief, state: Condition) => void;
  /** 从锚点向侧后方选位，镜头固定在 -Z。两侧永不跨过角色身前。 */
  slots: [number, number][];
  pair?: boolean;
}

export type Mount = [x: number, y: number, z: number, width: number];

const DESIGNS: Record<RuntimeLocation["kind"], Design> = {
  spawn: { carve: compass, slots: [[3, 0]], pair: true },
  extraction: { carve: pennant, slots: [[2, 0]], pair: true },
  boss_lair: { carve: antler, slots: [[3, 2]], pair: true },
  arcane_ruin: { carve: astrolabe, slots: [[2, 0], [2, 2], [2, 1]] },
  hidden_vault: { carve: coffer, slots: [[2, 1], [2, 0]] },
  ore_vein: { carve: vein, slots: [[2, 0], [2, 1]] },
  elite_nest: { carve: clutch, slots: [[2, 1], [2, 0], [2, 2]] },
};

/** 单次区块更新只查询候选格。微块一旦被挖缺就不能当整块基座。 */
function seat(world: WorldRuntime, location: RuntimeLocation, dx: number, dz: number): Mount | null {
  const x = location.anchor.x + dx, z = location.anchor.z + dz;
  const { minX, minZ, maxX, maxZ } = location.bounds;
  if (x < minX || x > maxX || z < minZ || z > maxZ) return null;
  const grid = world.grid;
  const cell = grid.getCellAtCell(x, z);
  if (cell.status === "unloaded") return null;
  if (!cell.solid) {
    if (location.kind === "spawn" || location.kind === "extraction") return [dx, .064, dz, 1];
    // 双角向外伸，内侧只到 .62。其余底座最宽半径 .72，贴墙时借空侧 .26 格，
    // 夹在两墙间则把整件收在单格里。与角色视线仍相距至少 2 - .26 - .72 格。
    const left = grid.getCellAtCell(x - 1, z).status !== "empty";
    const right = grid.getCellAtCell(x + 1, z).status !== "empty";
    const shift = (Number(left) - Number(right)) * .26;
    return [dx + shift, .064, dz, left && right ? .6 : 1];
  }
  if (location.kind === "spawn" || location.kind === "extraction") return null;
  const block = grid.micro.blockForCell(x, z);
  if (block) {
    const { blockCells, microPerCell } = grid.micro.layout;
    const count = grid.micro.cellSummary(block, x - block.mx * blockCells, z - block.mz * blockCells).solidCount;
    if (count < microPerCell ** 2) return null;
  }
  const p = location.anchorWorld;
  // 取岩顶共用对角线的中点。底座石足埋入岩顶一小段，避免坡面上悬空。
  const a = crownAt(p.x + dx - .5, p.z + dz - .5, RIDGE_HEIGHT, location.biomeId === "forest");
  const b = crownAt(p.x + dx + .5, p.z + dz + .5, RIDGE_HEIGHT, location.biomeId === "forest");
  return [(a[0] + b[0]) / 2 - p.x, (a[1] + b[1]) / 2 - .068, (a[2] + b[2]) / 2 - p.z, 1];
}

export function mounts(world: WorldRuntime, location: RuntimeLocation): Mount[] {
  const design = DESIGNS[location.kind];
  const first = location.seed % 2 ? 1 : -1;
  const seats: Mount[] = [];
  // 矿簇、卵壳与月弧优先选择完整岩台，避免被南侧一格的墙挡住。
  const onRock = location.kind !== "hidden_vault";
  let fallback: Mount | null = null;
  for (const [x, z] of design.slots) {
    for (const sign of [first, -first]) {
      const point = seat(world, location, x * sign, z);
      if (!point) continue;
      if (design.pair) seats.push(point);
      else if ((point[1] > .1) === onRock) return [point];
      else fallback ??= point;
    }
  }
  return fallback ? [fallback] : seats;
}

/** 与石印合批的接触阴影。只取本象限中心的不透明像素，实心台座下方不画。 */
export function groundContacts(seal: Mesh, kind: RuntimeLocation["kind"], seats: Mount[]): void {
  const radius = kind === "extraction" ? .562 : kind === "hidden_vault" ? 1.14 : .93;
  if (kind === "spawn") return;
  const ground = seats.filter(([, y]) => y < .1);
  if (!ground.length && seal.getTotalVertices() === 4) return;
  const copy = (key: string, count: number) => Array.from(seal.getVerticesData(key)!.slice(0, count));
  const positions = copy(VertexBuffer.PositionKind, 12), normals = copy(VertexBuffer.NormalKind, 12);
  const uvs = copy(VertexBuffer.UVKind, 8);
  const colors = new Array<number>(16).fill(1);
  const indices = Array.from(seal.getIndices()!.slice(0, 6));
  const shadow = (x: number, z: number, alpha: number) => {
    positions.push(x, .001, z);
    normals.push(0, 1, 0);
    colors.push(.055, .074, .11, alpha);
    uvs.push((uvs[0] + uvs[2]) / 2, (uvs[1] + uvs[5]) / 2);
  };
  for (const [x, , z, width] of ground) {
    const center = positions.length / 3;
    shadow(x, z, .93);
    for (let i = 0; i < 10; i++) {
      const a = i * Math.PI / 5;
      shadow(x + (Math.cos(a) - .12) * radius * width, z + Math.sin(a) * radius * .71, 0);
      indices.push(center, center + 1 + i, center + 1 + ((i + 1) % 10));
    }
  }
  const data = new VertexData();
  data.positions = positions;
  data.normals = normals;
  data.colors = colors;
  data.uvs = uvs;
  data.indices = indices;
  data.applyToMesh(seal);
  seal.hasVertexAlpha = ground.length > 0;
}

export function buildRelief(location: RuntimeLocation, seats: Mount[], state: Condition, material: StandardMaterial): Mesh {
  const positions: number[] = [], colors: number[] = [];
  const batch: Sink = {
    indices: [],
    vertex(x, y, z, hex, tone) {
      const i = positions.length / 3;
      positions.push(x, y, z);
      const value = tone * (state === "spent" ? .64 : 1) / 255;
      colors.push((hex >> 16) * value, ((hex >> 8) & 255) * value, (hex & 255) * value, 1);
      return i;
    },
  };
  for (const [x, y, z, width] of seats) {
    DESIGNS[location.kind].carve(new Relief(batch, [x, y, z], Math.sign(x) * width), state);
  }
  const data = new VertexData();
  data.positions = positions;
  data.colors = colors;
  data.indices = batch.indices;
  const relief = new Mesh("loc.relief." + location.locationId, material.getScene());
  data.applyToMesh(relief);
  relief.position.set(location.anchorWorld.x, 0, location.anchorWorld.z);
  relief.material = material;
  relief.isPickable = false;
  // 让位期间由不透明转为混合绘制，顺序仍在石印之后。
  relief.alphaIndex = 1;
  relief.freezeWorldMatrix();
  return relief;
}

/** 近处行人从装饰后穿过时淡出。直接从相对位置求值，换镜头和传送都没有滞后。 */
export function reliefVisibility(seats: Mount[], x: number, z: number): number {
  let visible = 1;
  for (const seat of seats) {
    const dx = Math.abs(x - seat[0]), dz = z - seat[2];
    if (dx >= 1.52 || dz <= -.76 || dz >= 4.1) continue;
    visible = Math.min(visible, Math.max(.18, (dx - .9) / .62, (-dz - .3) / .46, (dz - 3.4) / .7));
  }
  return visible;
}
