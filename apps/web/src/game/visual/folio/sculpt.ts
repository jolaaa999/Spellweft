import type { EnemyAttackKind } from "@spellweft/combat-core";

// 一次性建模数据。所有位置在绑定姿势下表达，动画时只更新关节矩阵。
export type V = readonly [number,number,number];
export type Ring = readonly [y:number, rx:number, rz?:number, cx?:number, cz?:number, colour?:number];
export type Knot = readonly [x:number,y:number,z:number,radius:number];
export type Paint = number | ((u:number,v:number)=>number); // RGB 0xRRGGBB 日光固有色，u,v 为局部 0..1
export interface Finish {
 seg?:number; rows?:number; rotation?:V; pivot?:V; sharp?:number; metal?:number; glow?:number; // 后三项0..1
}
export interface Tool {
 joint(pivot:V,parent?:number):number; // 仅新建关节，不切换
 mark(name:string,position:V):void;
 use(id:number):this; // 后续表面绑定该关节，默认 0
 oval(c:V,radii:V,couleur:Paint,options?:Finish):void; // 可旋转椭球，默认 10x6
 lathe(levels:readonly Ring[],colour:Paint,options?:Finish):void; // 从低到高自动封顶封底，绕 Y，默认 12 段
 stem(line:readonly Knot[],colour:Paint,options?:Finish):void; // 沿折线走的封口变径圆管，默认 8 段
 surface(cols:number,rows:number,point:(u:number,v:number)=>V,colour:Paint,options?:Finish):void; // 双面开放规则面片，细分数，光照按可见侧
}
export interface Motion {
 time:number; dt:number; stride:number; move:number; // 秒、帧增量、步幅相位弧度、速度权重0..1
 cast:number; special:number; hurt:number; dash:number; attack:number; windup:number; fall:number; victory:number;
 // 上述全为 0..1 强度，0 无，1 最大。cast 普通出手，special Q，attack 敌方攻击，windup 蓄力完成度，fall 死亡进度
 attackKind?:EnemyAttackKind | null; phase?:number; // 敌人蓄力与出手按已锁定招式、个体阶段摆姿
 // 表现层的地面加减速、急转、落地、受击回弹与狩猎精英阶段动作。独立图鉴没有这些瞬态。
 driveX?:number; driveZ?:number; plant?:number; turn?:number; landing?:number;
 follow?:number; recoil?:number; rebound?:number; gather?:number; unfurl?:number;
 // 可选的角速度响应与前臂伸展。静态图鉴可直接指定 cast / special 姿态。
 prepare?:number; extension?:number; flourish?:number; stroke?:number;
 clothTwist?:number; clothPitch?:number; reducedMotion?:boolean;
 steer:number; // 走向相对上身朝向的夹角，弧度，-π..π
}
export interface Pose {
 set(id:number, rotation:V, offset?:V, scale?:V):void; // 每帧从绑定姿态重置，按父节点编号顺序调用。禁止改世界坐标
}
export type Animate=(p:Pose,m:Motion)=>void;

export const MAX_BONES = 24;

const TAU = Math.PI * 2;
const origin: V = [0, 0, 0];
const limit = (n: number) => Math.max(0, Math.min(1, n));
const normalize = ([x,y,z]: V): V => {
  const l = Math.hypot(x, y, z) || 1;
  return [x/l, y/l, z/l];
};
const subtract = (a: V, b: V): V => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const cross = (a: V,b: V): V => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];

// 绑定姿态和逐帧关节使用相同的顺序，先 X、再 Y、最后 Z。
export function basis([x,y,z]: V, [sx,sy,sz]: V, m: Float32Array, i: number): void {
  const a=Math.cos(x), b=Math.sin(x), c=Math.cos(y), d=Math.sin(y), e=Math.cos(z), f=Math.sin(z);
  m[i]=c*e*sx; m[i+1]=c*f*sx; m[i+2]=-d*sx;
  m[i+4]=(b*d*e-a*f)*sy; m[i+5]=(b*d*f+a*e)*sy; m[i+6]=b*c*sy;
  m[i+8]=(a*d*e+b*f)*sz; m[i+9]=(a*d*f-b*e)*sz; m[i+10]=a*c*sz;
}
const unit: V = [1, 1, 1];
type Joint = { pivot: V; parent:number };
export type Pin = { id:number; at:V };
type Normal = {x:number;y:number;z:number};
function pointKey(p: V) {
  return Math.round(p[0]*1e5)+","+Math.round(p[1]*1e5)+","+Math.round(p[2]*1e5);
}

export class Sculpt implements Tool {
  readonly joints: Joint[] = [{ pivot: origin, parent:-1 }];
  readonly pins = new Map<string,Pin>();
  readonly xyz: number[] = [];
  readonly normal: number[] = [];
  readonly paint: number[] = [];
  readonly weights: number[] = [];
  readonly indices: number[] = [];
  private selected = 0;

  joint(pivot: V, parent=0): number {
    if (!this.joints[parent] || this.joints.length >= MAX_BONES) throw Error("角色关节顺序或数量不合法");
    return this.joints.push({ pivot, parent }) - 1;
  }

  use(id:number): this {
    if (!this.joints[id]) throw Error("角色关节不存在 " + id);
    this.selected=id;
    return this;
  }

  mark(name: string, position: V) { this.pins.set(name,{id:this.selected,at:position}); }

  surface(cols:number, rows:number, point:(u:number,v:number)=>V, colour: Paint, opt: Finish={}): void {
    const m = new Float32Array(12);
    if (opt.rotation) basis(opt.rotation,unit,m,0);
    const [cx,cy,cz] = opt.pivot ?? origin;
    const offset = this.xyz.length/3, centers: V[] = [], average: Normal[]=[];
    const shape = new Map<string,Normal>();
    const countX=Math.max(1,Math.round(cols)), countY=Math.max(1,Math.round(rows));
    for(let j=0;j<=countY;j++) for(let i=0;i<=countX;i++){
      const u=i/countX, v=j/countY, p=point(u,v);
      const x=p[0]-cx,y=p[1]-cy,z=p[2]-cz;
      const w:V = opt.rotation ? [cx+m[0]*x+m[4]*y+m[8]*z,cy+m[1]*x+m[5]*y+m[9]*z,cz+m[2]*x+m[6]*y+m[10]*z] : p;
      if(!Number.isFinite(w[0]+w[1]+w[2]))throw Error("角色曲面含无效坐标");
      this.xyz.push(w[0],w[1],w[2]);
      centers.push(w);
      const shade = typeof colour==="number"?colour:colour(u,v);
      this.paint.push(((shade>>>16)&255)/255,((shade>>>8)&255)/255,(shade&255)/255,limit(opt.glow??0));
      this.weights.push(this.selected,limit(opt.sharp??.22),limit(opt.metal??0));
      const key=pointKey(w);
      const normal=shape.get(key)??{x:0,y:0,z:0};
      shape.set(key,normal);
      average.push(normal);
    }
    // 仅焊接当前曲面上的法线。缝线与极点没有黑线，金属滚边能保留折痕。
    const triangle=(a:number,b:number,c:number)=>{
      const f=cross(subtract(centers[b],centers[a]),subtract(centers[c],centers[a]));
      const area=Math.hypot(f[0],f[1],f[2]);
      if(area<1e-10)return;
      const d=1/Math.sqrt(area);
      for(const k of [a,b,c]){
        average[k].x+=f[0]*d; average[k].y+=f[1]*d; average[k].z+=f[2]*d;
        this.indices.push(k+offset);
      }
    };
    for(let j=0;j<countY;j++)for(let i=0;i<countX;i++){
      const a=j*(countX+1)+i, b=a+countX+1;
      triangle(a,a+1,b); triangle(a+1,b+1,b);
    }
    for(const n of average){
      const len=Math.hypot(n.x,n.y,n.z);
      if(len<1e-9)this.normal.push(0,1,0);
      else this.normal.push(n.x/len,n.y/len,n.z/len);
    }
  }

  oval(center:V, radii:V, colour:Paint, opt:Finish={}):void{
    this.surface(opt.seg??10,opt.rows??6,(u,v)=>{
      const angle=u*TAU, y=(v-.5)*Math.PI, k=Math.cos(y);
      return [center[0]+radii[0]*Math.sin(angle)*k,center[1]+radii[1]*Math.sin(y),
        center[2]+radii[2]*Math.cos(angle)*k];
    },colour,{...opt,pivot:opt.pivot??center});
  }

  lathe(levels:readonly Ring[],colour:Paint,opt:Finish={}):void{
    if(levels.length<2)return;
    const segments=opt.seg??12;
    const n=levels.length-1;
    const rim=(i:number,u:number,k:number):V=>{
      const [y,rx,rz=rx,x=0,z=0]=levels[i];
      return [x+Math.sin(u*TAU)*rx*k,y,z+Math.cos(u*TAU)*rz*k];
    };
    const shade=(u:number,v:number)=>levels[Math.round(v*n)][5]??(typeof colour==='number'?colour:colour(u,v));
    this.surface(segments,n,(u,v)=>rim(Math.round(v*n),u,1),shade,opt);
    for(const i of [0,n]){
      const ring=levels[i];
      if(Math.abs(ring[1]*(ring[2]??ring[1]))<1e-8)continue;
      this.surface(segments,1,(u,v)=>rim(i,u,v),(u)=>shade(u,i/n),opt);
    }
  }

  stem(line:readonly Knot[],colour:Paint,opt:Finish={}):void{
    if(line.length<2)return;
    const n=line.length-1, segments=opt.seg??8;
    const pts:V[]=line.map(q=>[q[0],q[1],q[2]]);
    const closed=Math.hypot(...subtract(pts[0],pts[n]))<1e-6&&n>2;
    const axes:V[]=[],sides:V[]=[];
    for(let i=0;i<=n;i++){
      const from=pts[i>0?i-1:closed?n-1:0],to=pts[i<n?i+1:closed?1:n];
      let axis=normalize(subtract(to,from));
      if(Math.hypot(...axis)<.01)axis=[0,1,0];
      let side:V= i?axes[i-1]:Math.abs(axis[2])<.9?[0,0,1]:[1,0,0];
      let other=normalize(cross(axis,side));
      if(Math.hypot(...other)<.01)other=normalize(cross(axis,Math.abs(axis[0])<.9?[1,0,0]:[0,0,1]));
      side=normalize(cross(other,axis));
      axes.push(closed&&i===n?axes[0]:side);
      sides.push(closed&&i===n?sides[0]:other);
    }
    const form=(i:number,u:number,k:number):V=>{
      const a=Math.sin(u*TAU)*line[i][3]*k,b=Math.cos(u*TAU)*line[i][3]*k;
      const [x,y,z]=pts[i],c=axes[i],s=sides[i];
      return [x+c[0]*a+s[0]*b,y+c[1]*a+s[1]*b,z+c[2]*a+s[2]*b];
    };
    this.surface(segments,n,(u,v)=>form(Math.round(v*n),u,1),colour,opt);
    if(!closed)for(const i of [0,n])if(Math.abs(line[i][3])>1e-5){
      this.surface(segments,1,(u,v)=>form(i,u,v),u=>typeof colour==="number"?colour:colour(u,i/n),opt);
    }
  }
}

export class Articulation implements Pose {
  readonly data = new Float32Array(MAX_BONES*16);
  private readonly parents: readonly Joint[];
  private readonly marks: ReadonlyMap<string,Pin>;
  constructor(joints:readonly Joint[], pins:ReadonlyMap<string,Pin>){
    this.parents=joints;
    this.marks=pins;
    this.begin();
  }
  get size(){ return this.parents.length; }
  begin(){
    for(let j=0;j<this.parents.length;j++){
      const i=16*j,a=this.data;
      a[i]=a[i+5]=a[i+10]=a[i+15]=1;
      a[i+1]=a[i+2]=a[i+4]=a[i+6]=a[i+8]=a[i+9]=a[i+12]=a[i+13]=a[i+14]=0;
    }
  }
  set(id:number,rotation:V,offset:V=origin,scale:V=unit):void{
    const dst=this.data,k=this.parents[id],i=id*16;
    const [x,y,z]=k.pivot;
    basis(rotation,scale,dst,i);
    dst[i+12]=x+offset[0]-dst[i]*x-dst[i+4]*y-dst[i+8]*z;
    dst[i+13]=y+offset[1]-dst[i+1]*x-dst[i+5]*y-dst[i+9]*z;
    dst[i+14]=z+offset[2]-dst[i+2]*x-dst[i+6]*y-dst[i+10]*z;
  }
  // 骨架按绑定顺序合成，未指定姿态的子关节也会正确继承父级运动。
  finish():void{
    const dst=this.data;
    for(let j=1;j<this.parents.length;j++){
      const p=this.parents[j].parent*16;
      for(let k=0;k<4;k++){
        const i=16*j+4*k, a=dst[i],b=dst[i+1],c=dst[i+2],d=dst[i+3];
        dst[i]=a*dst[p]+b*dst[p+4]+c*dst[p+8]+d*dst[p+12];
        dst[i+1]=a*dst[p+1]+b*dst[p+5]+c*dst[p+9]+d*dst[p+13];
        dst[i+2]=a*dst[p+2]+b*dst[p+6]+c*dst[p+10]+d*dst[p+14];
      }
    }
  }
  readMark(name:string): V|undefined {
    const mark=this.marks.get(name);
    if(!mark)return;
    const d=this.data,i=mark.id*16,[x,y,z]=mark.at;
    return [x*d[i]+y*d[i+4]+z*d[i+8]+d[i+12],x*d[i+1]+y*d[i+5]+z*d[i+9]+d[i+13],
      x*d[i+2]+y*d[i+6]+z*d[i+10]+d[i+14]];
  }
}
