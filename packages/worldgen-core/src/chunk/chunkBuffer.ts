/** Chunk 的可变缓冲区：地形用调色板索引存储，避免上千个对象拖慢预览与序列化。 */

import type { ChunkTileDef, TileKind, Vec2 } from "../types.ts";

export class ChunkBuffer {
  size: number;
  origin: Vec2;
  codes: Uint8Array;
  pathMask: Uint8Array;
  /** 1 = 该格被特殊场景覆盖（仅预览/调试用） */
  sceneMask: Uint8Array;
  palette: ChunkTileDef[];
  paletteIndex: Map<string, number>;

  constructor(size: number, origin: Vec2) {
    this.size = size;
    this.origin = origin;
    this.codes = new Uint8Array(size * size);
    this.pathMask = new Uint8Array(size * size);
    this.sceneMask = new Uint8Array(size * size);
    this.palette = [];
    this.paletteIndex = new Map();
  }

  isInside(x: number, z: number): boolean {
    return x >= 0 && z >= 0 && x < this.size && z < this.size;
  }

  index(x: number, z: number): number {
    return z * this.size + x;
  }

  codeFor(def: ChunkTileDef): number {
    const existing = this.paletteIndex.get(def.id);
    if (existing !== undefined) return existing;
    const code = this.palette.length;
    this.palette.push(def);
    this.paletteIndex.set(def.id, code);
    return code;
  }

  write(x: number, z: number, def: ChunkTileDef): void {
    if (!this.isInside(x, z)) return;
    this.codes[this.index(x, z)] = this.codeFor(def);
  }

  read(x: number, z: number): ChunkTileDef {
    if (!this.isInside(x, z)) throw new RangeError("ChunkBuffer 越界读取 (" + x + "," + z + ")");
    return this.palette[this.codes[this.index(x, z)]!]!;
  }

  kindAt(x: number, z: number): TileKind {
    if (!this.isInside(x, z)) return "solid";
    return this.palette[this.codes[this.index(x, z)]!]!.kind;
  }

  isPath(x: number, z: number): boolean {
    if (!this.isInside(x, z)) return false;
    return this.pathMask[this.index(x, z)] === 1;
  }

  setPath(x: number, z: number): void {
    if (!this.isInside(x, z)) return;
    this.pathMask[this.index(x, z)] = 1;
  }

  markScene(x: number, z: number): void {
    if (!this.isInside(x, z)) return;
    this.sceneMask[this.index(x, z)] = 1;
  }
}
