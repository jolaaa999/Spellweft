import { Constants, Mesh, ShaderMaterial, VertexBuffer, type Scene } from "../render/runtime";

export interface ShadowTarget {
  x:number; z:number;
  /** 地面占位直径、投影深度和本地高度，均为世界单位。 */
  size:number; strength?:number; rise?:number;
  /** 两个鞋底在当前显示姿态的真实位置，抬起的一脚降低遮蔽。 */
  soleL?: readonly [number, number, number];
  soleR?: readonly [number, number, number];
}

function contact(sole: ShadowTarget["soleL"]) {
  if (!sole) return 0;
  const lift = Math.max(0, Math.min(1, (sole[1] - .06) / .14));
  return Math.fround((1 - lift) ** 2);
}

const CAPACITY = 80;
const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec4 color;
attribute vec4 soles;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec2 point;
varying vec4 tone,boots;
void main(){
  point=uv; tone=color; boots=soles;
  gl_Position=worldViewProjection*vec4(position,1.);
  // 与角色保持同一接地点，避开铺地、脚印和遗迹上的薄层几何。
  if(gl_Position.w>1.2)gl_Position.z-=.047/max(1.,gl_Position.w-.24);
}
`;
const fragmentSource=`
precision highp float;
varying vec2 point;
varying vec4 tone,boots;
float form(vec2 p,vec2 axes){
  vec2 d=p/axes;
  float q=max(0.,1.-dot(d,d));
  return q*q;
}
void main(){
  // 鞋底触地、半影和投向主光反向的长影。袖口展开时不改变脚下重量。
  float k=tone.r;
  vec2 down=vec2(.743294,-.668965);
  vec2 uv=vec2(dot(point,down),dot(point,vec2(-down.y,down.x)));
  float supported=max(tone.g,tone.b);
  float touching=max(form(point-boots.xy,vec2(.136,.15))*tone.g,
                     form(point-boots.zw,vec2(.136,.15))*tone.b);
  float core=form(point,vec2(.32,.29));
  float foot=form(point,vec2(.58,.5));
  float cloth=form(uv-vec2(.18*k,0.),vec2(.415+.134*k,.363));
  // 较高的部位投影更柔软。深影只跟随接地的一脚，不把整条阴影硬钉在身下。
  float canopy=form(uv-vec2(.457*k,0.),vec2(.328+.096*k,.393+.059*k));
  float penumbra=form(uv-vec2(.434*k,0.),vec2(.458+.118*k,.505));
  float ground=.41*touching+(.34-.22*supported)*core+.245*foot;
  float projected=.265*cloth+.194*canopy+.193*penumbra;
  float alpha=(ground+projected*(1.-.39*ground))*tone.a;
  if(alpha<.004)discard;
  gl_FragColor=vec4(mix(vec3(.071,.082,.154),vec3(.022,.039,.056),ground),min(.82,alpha));
}
`;

/** 一个共用批次，阴影尺寸与强度来自当前可见对象。只压暗地表，不改战斗判定。 */
export class ContactShadows {
  private readonly material:ShaderMaterial;
  private readonly source:Mesh;
  private readonly positions=new Float32Array(CAPACITY*12);
  private readonly colors=new Float32Array(CAPACITY*16);
  private readonly support=new Float32Array(CAPACITY*16);
  private visible=0;
  constructor(scene:Scene){
    const material=this.material=new ShaderMaterial("mat.contactShadow",scene,{vertexSource,fragmentSource},{
      attributes:["position","color","uv","soles"], uniforms:["worldViewProjection"], samplers:[],needAlphaBlending:true,
    });
    material.backFaceCulling=false;
    material.alphaMode=Constants.ALPHA_COMBINE;
    material.disableDepthWrite=true;
    const uvs=new Float32Array(CAPACITY*8), indices=new Uint16Array(CAPACITY*6);
    for(let i=0;i<CAPACITY;i++){
      const k=i*4;
      uvs.set([-.6,-1.03,-.6,.57,1.14,.57,1.14,-1.03],i*8);
      indices.set([k,k+1,k+2,k,k+2,k+3],i*6);
      for(let j=k;j<k+4;j++)this.positions[j*3+1]=.086;
    }
    this.source=new Mesh("shadow.source",scene);
    this.source.setVerticesData(VertexBuffer.PositionKind,this.positions,true);
    this.source.setVerticesData(VertexBuffer.ColorKind,this.colors,true);
    this.source.setVerticesData(VertexBuffer.UVKind,uvs);
    this.source.setVerticesData("soles",this.support,true,4);
    this.source.setIndices(indices);
    this.source.subMeshes[0].setBoundingInfo(this.source.getBoundingInfo());
    this.source.material=material;
    this.source.hasVertexAlpha=true;
    this.source.isPickable=false;
    this.source.alphaIndex=1;
    this.source.alwaysSelectAsActiveMesh=true;
    this.source.setEnabled(false);
  }
  update(targets: readonly ShadowTarget[]){
    const n=Math.min(CAPACITY,targets.length);
    if(n!==this.visible){
      this.visible=n;
      this.source.setEnabled(n>0);
      this.source.subMeshes[0].indexCount=n*6;
    }
    if(!n)return;
    let moved=false,changed=false,stepped=false;
    for(let i=0;i<n;i++){
      const {x,z,size,rise=size,strength=.84,soleL,soleR}=targets[i],j=i*12,a=this.positions,t=i*16;
      const left=Math.fround(x-size*.6),right=Math.fround(x+size*1.14);
      const near=Math.fround(z-size*1.03),far=Math.fround(z+size*.57);
      if(a[j]!==left||a[j+6]!==right||a[j+2]!==near||a[j+5]!==far){
        a[j]=a[j+3]=left;
        a[j+6]=a[j+9]=right;
        a[j+2]=a[j+11]=near;
        a[j+5]=a[j+8]=far;
        moved=true;
      }
      const diameter=Math.max(.1,size);
      const k=Math.fround(Math.min(1.45,rise/diameter)),q=Math.fround(Math.max(0,Math.min(1,strength)));
      const ll=contact(soleL),rr=contact(soleR);
      const lx=soleL?Math.fround((soleL[0]-x)/diameter):0,lz=soleL?Math.fround((soleL[2]-z)/diameter):0;
      const rx=soleR?Math.fround((soleR[0]-x)/diameter):0,rz=soleR?Math.fround((soleR[2]-z)/diameter):0;
      const pins=this.support;
      if(pins[t]!==lx||pins[t+1]!==lz||pins[t+2]!==rx||pins[t+3]!==rz){
        for(let h=t;h<t+16;h+=4){
          pins[h]=lx;pins[h+1]=lz;pins[h+2]=rx;pins[h+3]=rz;
        }
        stepped=true;
      }
      if(this.colors[t]===k&&this.colors[t+1]===ll&&this.colors[t+2]===rr&&this.colors[t+3]===q)continue;
      changed=true;
      for(let h=t;h<t+16;h+=4){
        this.colors[h]=k;this.colors[h+1]=ll;this.colors[h+2]=rr;this.colors[h+3]=q;
      }
    }
    if(moved)this.source.updateVerticesData(VertexBuffer.PositionKind,this.positions);
    if(changed)this.source.updateVerticesData(VertexBuffer.ColorKind,this.colors);
    if(stepped)this.source.updateVerticesData("soles",this.support);
  }
  dispose(){this.source.dispose();this.material.dispose();}
}
