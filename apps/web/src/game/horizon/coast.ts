import { Mesh, SubMesh, VertexData, type ShaderMaterial } from "../../render/runtime";
import { hash2 } from "../noise";

export const DIRECTIONS = [
  { name: "north", x: 0, z: 1 },
  { name: "east", x: 1, z: 0 },
  { name: "south", x: 0, z: -1 },
  { name: "west", x: -1, z: 0 },
] as const;

/** u 沿方形海岸顺时针递增，d 只向场外延伸。四条岸线分别合批。 */
export class Bank {
  private readonly positions: number[] = [];
  private readonly indices: number[] = [];
  private readonly colors: number[] = [];
  private readonly uvs: number[] = [];
  private readonly ranges: [number, number][] = [[0, 0]];
  private readonly normal: (typeof DIRECTIONS)[number];

  constructor(readonly side: number, readonly half: number) {
    this.normal = DIRECTIONS[side];
  }

  get next(): number {
    return this.positions.length / 3;
  }

  point(u: number, y: number, d: number, color: number, tone = 1, kind = 1, phase = 0): number {
    const index = this.next;
    const { x, z } = this.normal;
    const radial = this.half + Math.max(0, d);
    this.positions.push(x * radial + z * u, y, z * radial - x * u);
    this.colors.push((color >> 16) * tone / 255, ((color >> 8) & 255) * tone / 255, (color & 255) * tone / 255, 1);
    this.uvs.push(kind, phase);
    return index;
  }

  /** 雾海及崖壁均沿对角线共边。边界拐点由同一个深度算出两条轴坐标。 */
  onRing(t: number, y: number, d: number, color: number, tone = 1, kind = 1): void {
    this.point(t * (this.half + d), y, d, color, tone, kind);
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.indices.push(a, b, c, a, c, d);
  }

  stitch(a: number, b: number, count: number, closed = true): void {
    for (let k = 0; k < (closed ? count : count - 1); k++) {
      const j = (k + 1) % count;
      this.indices.push(a + k, b + k, a + j, a + j, b + k, b + j);
    }
  }

  cap(first: number, count: number): void {
    for (let i = 2; i < count; i++) this.indices.push(first, first + i - 1, first + i);
  }

  /** 每段独立包围盒，岸线处的镜头只提交附近几段。 */
  endPatch(): void {
    this.ranges.push([this.next, this.indices.length]);
  }

  mesh(material: ShaderMaterial): Mesh {
    // 雾面低于全部战斗地形。外半宽兼顾近镜几乎水平的最上方视线与超宽屏。
    const start = this.next;
    for (const depth of [0, 1536]) {
      this.onRing(-1, -7.5, depth, 0, 1, 0);
      this.onRing(1, -7.5, depth, 0, 1, 0);
    }
    this.stitch(start, start + 2, 2, false);
    this.endPatch();
    const mesh = new Mesh("border." + this.normal.name, material.getScene());
    const data = new VertexData();
    data.positions = new Float32Array(this.positions);
    data.colors = new Float32Array(this.colors);
    data.uvs = new Float32Array(this.uvs);
    data.indices = this.next <= 65535 ? new Uint16Array(this.indices) : new Uint32Array(this.indices);
    data.applyToMesh(mesh);
    mesh.releaseSubMeshes();
    for (let i = 1; i < this.ranges.length; i++) {
      const [a, b] = this.ranges[i - 1];
      const [end, limit] = this.ranges[i];
      SubMesh.AddToMesh(0, a, end - a, b, limit - b, mesh);
    }
    mesh.material = material;
    mesh.isPickable = false;
    mesh.hasVertexAlpha = false;
    mesh.cullingStrategy = Mesh.CULLINGSTRATEGY_STANDARD;
    mesh.freezeWorldMatrix();
    return mesh;
  }
}

/** 顺着断层崩落的石肋。上端的岩皮略高于周围，下面的棱柱没入崖壁。 */
function splinter(bank: Bank, u: number, depth: number, seed: number): void {
  const h = (salt: number) => hash2(seed, 761, salt);
  const width = .20 + .35 * h(762);
  const draw = (y: number, w: number, d: number, reach: number, pigment: number) => {
    const start = bank.next;
    const lean = y * (.16 * h(764) - .08);
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3 + .18;
      bank.point(u + lean + Math.cos(a) * w, y, d + Math.sin(a) * reach, pigment, .71 + .35 * h(778 + i));
    }
    return start;
  };
  const top = .094 + h(773) * .011;
  const toe = -1.28 - 2.6 * h(786);
  const first = draw(top, width * .75, depth * .62, depth * .31, 0x797469);
  bank.cap(first, 6);
  const rim = draw(.038, width, depth * .72, depth * .56, h(794) > .56 ? 0xbf965e : 0x6a9692);
  const knee = draw(-.28, width * .93, depth * .76, depth * .63, 0x364056);
  const foot = draw(toe * .72, width * .73, depth * .63, depth * .55, 0x1c293d);
  const end = draw(toe, width * .18, depth * .26, depth * .13, 0x19243c);
  bank.stitch(first, rim, 6);
  bank.stitch(rim, knee, 6);
  bank.stitch(knee, foot, 6);
  bank.stitch(foot, end, 6);
  bank.cap(end, 6);
}

/** 每条边首尾的剖面使用相同的周长序号与采样点，避免两个批次的断口露出背景。 */
export function coast(bank: Bank, from: number, to: number, steps: number): void {
  let previous = -1;
  for (let i = from; i <= to; i++) {
    const id = (bank.side * steps + i) % (4 * steps);
    const h = (salt: number) => hash2(id, 913, salt);
    const t = 2 * i / steps - 1;
    const roof = .17 + .30 * h(701);
    const cliff = roof + .125 + .13 * h(703);
    const warmth = h(707);
    const ledge = -1.1 - h(709) * 1.25;
    const level = .035 + .072 * h(713);
    const strength = .81 + .28 * h(719);
    const seam = h(733) < .21 ? .58 : 1;
    const start = bank.next;
    // 薄薄的断面与地面相接，最高只在外缘翘起 0.107。冷色下层逐渐隐入雾海。
    bank.onRing(t, -.10, 0, 0x151827);
    bank.onRing(t, .028, 0, 0x483c41, seam);
    bank.onRing(t, level, .055, warmth > .41 ? 0xb38458 : 0x918163, strength * seam);
    bank.onRing(t, level * .79, roof, warmth > .58 ? 0x756152 : 0x4b5657, strength * seam);
    bank.onRing(t, -.084, cliff, warmth > .46 ? 0xae8053 : 0x528084, strength * seam);
    bank.onRing(t, -.35, cliff + .04, 0x34354c, strength);
    bank.onRing(t, -.57, roof + .03, 0x242338, seam);
    bank.onRing(t, ledge + .10, cliff, 0x35445e, strength);
    bank.onRing(t, ledge, cliff + h(743) * .22, 0x56878c, strength * seam);
    bank.onRing(t, ledge - .16, cliff + .080, 0x192235, seam);
    bank.onRing(t, ledge - 1.1, roof + h(751) * .31, 0x172038, strength);
    bank.onRing(t, -5.08, .22 + h(761) * .27, 0x263956);
    bank.onRing(t, -7.8, .11, 0x233d58);
    if (previous >= 0) bank.stitch(previous, start, bank.next - start, false);
    previous = start;
    if (i < to && i >= 2 && i <= steps - 2 && h(769) < .16) {
      splinter(bank, t * (bank.half + .45), cliff + .10, id);
    }
  }
}
