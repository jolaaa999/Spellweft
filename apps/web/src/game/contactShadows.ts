import { Constants, Mesh, ShaderMaterial, VertexBuffer, type Scene } from "@babylonjs/core";

export interface ShadowTarget {
  x:number; z:number;
  /** 地面占位直径、投影深度和本地高度，均为世界单位。 */
  size:number; strength?:number; rise?:number;
}

const CAPACITY = 80;
const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec4 color;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec2 point;
varying vec4 tone;
void main(){
  point=uv; tone=color;
  gl_Position=worldViewProjection*vec4(position,1.);
  // 与角色保持同一接地点，避开铺地、脚印和遗迹上的薄层几何。
  if(gl_Position.w>1.2)gl_Position.z-=.047/max(1.,gl_Position.w-.24);
}
`;
const fragmentSource=`
precision highp float;
varying vec2 point;
varying vec4 tone;
float form(vec2 p,vec2 axes){
  vec2 d=p/axes;
  float q=max(0.,1.-dot(d,d));
  return q*q;
}
void main(){
  // 鞋底触地、半影和投向主光反向的长影。袖口展开时不改变脚下重量。
  float k=tone.r;
  vec2 down=vec2(.795,-.606);
  vec2 uv=vec2(dot(point,down),dot(point,vec2(-down.y,down.x)));
  float core=form(point,vec2(.31,.25));
  float foot=form(point,vec2(.57,.43));
  float cloth=form(uv-vec2(.17*k,0.),vec2(.41+.134*k,.425));
  float silhouette=form(uv-vec2(.40*k,0.),vec2(.4+.16*k,.44));
  float alpha=(.39*core+.33*foot+.30*cloth+.315*silhouette)*tone.a;
  if(alpha<.004)discard;
  gl_FragColor=vec4(.035,.053,.101,min(.87,alpha));
}
`;

/** 一个共用批次，阴影尺寸与强度来自当前可见对象。只压暗地表，不改战斗判定。 */
export class ContactShadows {
  private readonly material:ShaderMaterial;
  private readonly source:Mesh;
  private readonly positions=new Float32Array(CAPACITY*12);
  private readonly colors=new Float32Array(CAPACITY*16);
  private visible=0;
  constructor(scene:Scene){
    const material=this.material=new ShaderMaterial("mat.contactShadow",scene,{vertexSource,fragmentSource},{
      attributes:["position","color","uv"], uniforms:["worldViewProjection"], samplers:[],needAlphaBlending:true,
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
    let changed=false;
    for(let i=0;i<n;i++){
      const {x,z,size,rise=size,strength=.84}=targets[i],j=i*12,a=this.positions,t=i*16;
      a[j]=a[j+3]=x-size*.6;
      a[j+6]=a[j+9]=x+size*1.14;
      a[j+2]=a[j+11]=z-size*1.03;
      a[j+5]=a[j+8]=z+size*.57;
      const k=Math.fround(Math.min(1.45,rise/Math.max(.1,size))),q=Math.fround(Math.max(0,Math.min(1,strength)));
      if(this.colors[t]===k&&this.colors[t+3]===q)continue;
      changed=true;
      for(let h=t;h<t+16;h+=4){this.colors[h]=k;this.colors[h+3]=q;}
    }
    this.source.updateVerticesData(VertexBuffer.PositionKind,this.positions);
    if(changed)this.source.updateVerticesData(VertexBuffer.ColorKind,this.colors);
  }
  dispose(){this.source.dispose();this.material.dispose();}
}
