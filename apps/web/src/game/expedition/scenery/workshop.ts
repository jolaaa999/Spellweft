import { Mesh, VertexData, type StandardMaterial } from "../../../render/runtime";
import type { ForestBatch, Point } from "../../forestGrowth";
import { Relief, TAU } from "../../landmarks/metalwork";

export type XZ = readonly [x:number, z:number];
type Band = readonly [radius:number, colour:number, alpha?:number];
const floorY = .063;
export const shadow = 0x101122;
export const brass = 0xa6673e;
export const gold = 0xf7cb76;
export const edge = 0xfff2be;

/** 铺地、镶嵌与柔影同批。按画家顺序写入，铺在泥路上，低于脚印和预警。 */
export class Batch implements ForestBatch {
  readonly indices:number[] = [];
  readonly uvs:number[] = []; // 兼容群系 Form 的顶点接口，上传时只用位置与颜色。
  private readonly xyz:number[] = [];
  private readonly colours:number[] = [];

  vertex(x:number, y:number, z:number, hex:number, tone:number, alpha = 1):number {
    const i = this.xyz.length / 3;
    this.xyz.push(x,y,z);
    const t = tone / 255;
    this.colours.push((hex >> 16) * t, ((hex >> 8) & 255) * t, (hex & 255) * t, alpha);
    return i;
  }

  at(x = 0, y = 0, z = 0, side = 1):Relief {
    return new Relief(this,[x,y,z],side);
  }

  /** 从内到外的同心切面。首段半径可为 0，空心圈内缘不封口。 */
  bezel(x:number, z:number, bands:readonly Band[], depth = 1, n = 16, y = floorY):void {
    let prev = 0, solid = false;
    for (let j = 0; j < bands.length; j++) {
      const [r,hex,alpha] = bands[j];
      if (!r) {
        prev = this.vertex(x,y,z,hex,1,alpha);
        solid = true;
        continue;
      }
      const first = this.xyz.length / 3;
      for (let i = 0; i < n; i++) {
        const a = TAU * i / n;
        this.vertex(x + Math.sin(a)*r,y,z + Math.cos(a)*r*depth,hex,
          .94 + .124*Math.cos(a + .77) + .033*Math.sin(7*a),alpha);
        if (j) {
          const k = (i+1)%n;
          if (solid) this.indices.push(prev,first+i,first+k);
          else this.indices.push(prev+i,first+i,first+k,first+k,prev+k,prev+i);
        }
      }
      prev = first;
      solid = false;
    }
  }

  pool(x:number, z:number, rx:number, rz:number, strength:number, tint = shadow):void {
    this.bezel(x,z,[[0,tint,strength],[rx*.54,tint,strength*.61],[rx,tint,0]],rz/rx,12);
  }

  /** 以中脊和独立亮边模拟磨过的金属或崩口石片，顶点按外轮廓排列。 */
  tile(points:readonly XZ[], rim:number, centre:number, alpha = 1):void {
    let x = 0, z = 0;
    for (const [u,v] of points) { x += u; z += v; }
    x /= points.length;
    z /= points.length;
    const k = this.vertex(x,floorY,z,centre,1,alpha);
    for (let i = 0; i < points.length; i++) {
      const [u,v] = points[i];
      const t = .86 + .22*(x-u+v-z)/(Math.hypot(u-x,v-z) || 1);
      this.vertex(u,floorY,v,rim,t,alpha);
      this.indices.push(k,k+1+i,k+1+(i+1)%points.length);
    }
  }

  stroke([x,z]:XZ, [u,v]:XZ, width:number, rim:number, centre:number):void {
    const w = width*.5 / (Math.hypot(u-x,v-z) || 1), dx = (z-v)*w, dz = (u-x)*w;
    this.tile([[x-dx,z-dz],[u-dx,v-dz],[u+dx,v+dz],[x+dx,z+dz]],rim,centre);
  }

  /** 小小的四芒反光，纵深沿两种固定镜头的中间角度。 */
  glint(x:number, y:number, z:number, r:number, tint:number):void {
    const centre = this.vertex(x,y,z,tint,1,.64);
    for (let i = 0; i < 10; i++) {
      const a = i*TAU/10;
      const h = Math.cos(a)*1.34*r;
      this.vertex(x + Math.sin(a)*1.72*r,y+h,z+.84*h,tint,1,0);
      this.indices.push(centre,centre+1+i,centre+1+(i+1)%10);
    }
    const p = this.vertex(x,y,z,edge,1);
    for (let i = 0; i < 8; i++) {
      const a = i*TAU/8, k = i%2 ? .24 : 1;
      const dy = Math.cos(a)*k*r;
      this.vertex(x + Math.sin(a)*k*r*.73,y+dy,z+dy*.84,tint,1,i%2 ? .98 : .2);
      this.indices.push(p,p+1+i,p+1+(i+1)%8);
    }
  }

  bake(name:string, material:StandardMaterial, alphaIndex?:number):Mesh {
    const data = new VertexData();
    data.positions = this.xyz;
    data.colors = this.colours;
    data.indices = this.indices;
    const mesh = new Mesh(name,material.getScene());
    data.applyToMesh(mesh);
    mesh.isPickable = false;
    mesh.material = material;
    mesh.hasVertexAlpha = alphaIndex !== undefined;
    mesh.alphaIndex = alphaIndex ?? .25;
    return mesh;
  }
}

/** 一件立体物只有一个合批，箱盖单独绕铰链动，左右门柱分别让位。 */
export type Joint = "fixed" | "lid" | "compass";
export class Workshop {
  readonly floor = new Batch();
  readonly shine = new Batch();
  readonly motes = new Batch();
  readonly solids:{ batch:Batch; origin:Point; width:number; joint:Joint }[] = [];

  readonly details = this.piece(0,0,0);

  piece(x:number, z:number, width:number, joint:Joint = "fixed", y = 0):Batch {
    const batch = new Batch();
    this.solids.push({ batch,origin:[x,y,z],width,joint });
    return batch;
  }
}
