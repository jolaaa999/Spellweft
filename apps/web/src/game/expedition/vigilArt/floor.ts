import { Buffer, Mesh, type Scene } from "../../../render/runtime";
import { BattleInk } from "../../battleArt/ink";
import { MAX_VIGIL_OMENS, type Omen, type VigilFrame } from "../vigil/types";
import { fragmentSource, vertexSource } from "./runes";

// 三拍最密时六个攻击区域。共用固定索引和一块交错顶点缓存。
const SLOTS = 1 + MAX_VIGIL_OMENS;
const realms = { forest:0, mine:1, ice:2, fungal:3, ruins:4, abyss:5 } as const;
const STRIDE = 9;
const HEIGHT = .148;
const enum Glyph { Altar, Disc, Ring, Bar }

export class VigilFloor {
  private readonly mesh: Mesh;
  private readonly ink: BattleInk;
  private readonly buffer: Buffer;
  private readonly data = new Float32Array(SLOTS * 4 * STRIDE);
  private readonly shapes = new Float64Array(SLOTS * 7).fill(NaN);
  private count = 0;
  private realm = -1;

  constructor(scene: Scene) {
    const mesh = this.mesh = new Mesh("scenery.vigil.floor", scene);
    mesh.isVisible = false;
    mesh.isPickable = false;
    mesh.doNotSyncBoundingInfo = mesh.alwaysSelectAsActiveMesh = true;
    // 敌人直击与暴击的提示分别是 3.25、3.5。让出最后一层给敌方招式。
    mesh.alphaIndex = 3.12;
    this.ink = new BattleInk(scene, "mat.vigil.floor", vertexSource, fragmentSource,
      ["worldViewProjection", "realm"], ["position", "uv", "dimensions"]);
    mesh.material = this.ink.material;
    const buffer = this.buffer = new Buffer(scene.getEngine(), this.data, true, STRIDE);
    mesh.setVerticesBuffer(buffer.createVertexBuffer("position", 0, 3));
    mesh.setVerticesBuffer(buffer.createVertexBuffer("uv", 3, 2));
    mesh.setVerticesBuffer(buffer.createVertexBuffer("dimensions", 5, 4));
    const indices = new Uint16Array(SLOTS * 6);
    for (let i = 0; i < SLOTS; i++) {
      const v = i * 4;
      indices.set([v, v+1, v+2, v+1, v+3, v+2], i * 6);
    }
    mesh.setIndices(indices);
    mesh.subMeshes[0].setBoundingInfo(mesh.getBoundingInfo());
  }

  /** 先比对双精度的输入。即使规则层每步重新投影对象，静止的边界也不需要再上传。 */
  private quad(slot: number, kind: Glyph, x: number, z: number, w: number, h: number, hole = 0, yaw = 0) {
    const offset = slot * 7, a = this.shapes;
    if (a[offset] === kind && a[offset+1] === x && a[offset+2] === z &&
        a[offset+3] === w && a[offset+4] === h && a[offset+5] === hole && a[offset+6] === yaw) return false;
    a[offset] = kind;
    a[offset+1] = x;
    a[offset+2] = z;
    a[offset+3] = w;
    a[offset+4] = h;
    a[offset+5] = hole;
    a[offset+6] = yaw;
    const vertices = this.data, c = Math.cos(yaw), s = Math.sin(yaw);
    for (let i = 0; i < 4; i++) {
      const j = (slot * 4 + i) * STRIDE;
      const u = i & 1 ? w : -w, v = i & 2 ? h : -h;
      vertices[j] = x + u*c - v*s;
      vertices[j+1] = HEIGHT;
      vertices[j+2] = z + u*s + v*c;
      vertices[j+3] = u;
      vertices[j+4] = v;
      vertices[j+5] = w;
      vertices[j+6] = h;
      vertices[j+7] = hole;
      vertices[j+8] = kind;
    }
    return true;
  }

  private hazard(slot: number, omen: Omen) {
    switch (omen.kind) {
      case "disc":
        return this.quad(slot, Glyph.Disc, omen.x, omen.z, omen.radius, omen.radius);
      case "ring":
        return this.quad(slot, Glyph.Ring, omen.x, omen.z, omen.outer, omen.outer, omen.inner);
      case "bar":
        return this.quad(slot, Glyph.Bar, omen.x, omen.z, omen.length / 2, omen.width / 2, 0, omen.yaw);
    }
  }

  draw(frame: VigilFrame, charge: number, opacity: number, reduced: boolean) {
    const { x, z, radius, omens, warning, inside, flash } = frame;
    const count = 1 + omens.length;
    if (this.realm !== realms[frame.biome]) {
      this.realm = realms[frame.biome];
      this.ink.material.setFloat("realm", this.realm);
    }
    let changed = this.quad(0, Glyph.Altar, x, z, radius, radius);
    for (let i = 0; i < omens.length; i++) {
      if (this.hazard(i+1, omens[i])) changed = true;
    }
    this.ink.set(this.mesh, charge, warning, reduced ? 0 : flash, inside ? opacity : -opacity);
    if (!changed && count === this.count) return;
    this.mesh.isVisible = true;
    this.mesh.subMeshes[0].indexCount = count * 6;
    // 警示退场时仅缩短索引范围，后续复现同一形状也不会引用旧槽位。
    const gpu = this.buffer.getBuffer();
    if (gpu && (changed || count > this.count)) {
      this.mesh.getEngine().updateDynamicVertexBuffer(gpu, this.data, 0, count * 4 * STRIDE * 4);
    }
    this.count = count;
  }

  reset() {
    this.mesh.subMeshes[0].indexCount = this.count = 0;
    this.mesh.isVisible = false;
  }

  dispose() {
    this.mesh.dispose();
    this.buffer.dispose();
    this.ink.dispose();
  }
}
