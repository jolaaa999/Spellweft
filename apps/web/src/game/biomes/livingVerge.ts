import { Buffer, Constants, Mesh, ShaderMaterial, Vector4, type Scene } from "../../render/runtime";
import type { CombatState } from "@spellweft/combat-core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { Lanterns, lightUniformNames, lightingGLSL } from "../visual/folio/lanterns";
import { FLOATS, INDICES, makeIndices, paintBends, paintTufts, POINTS } from "./verge/geometry";
import { VergeLayout, VERGE_LIMIT, VERGE_RADIUS, type Tuft } from "./verge/layout";
import { partGrass } from "./verge/motion";

const vertexSource=`
precision highp float;
attribute vec3 position;
attribute vec2 uv;
attribute vec4 color;
attribute vec2 pressure;
uniform mat4 worldViewProjection;
uniform vec4 meadow;
varying vec4 leaf;
${lightUniformNames.map(name=>"uniform vec4 "+name+";").join("\n")}
${lightingGLSL}
void main() {
  // uv 为草根世界坐标，整个扇丛一起隐去。压低脚下的明度，留出鞋底接触影。
  vec2 local=uv-meadow.xy;
  float d2=dot(local,local);
  float fade=1.-smoothstep(meadow.z*.45,meadow.z,d2);
  vec3 point=position;
  if(color.a<0.){
    leaf=vec4(color.rgb,-color.a*fade);
  }else{
    float tip=color.a;
    float power=min(1.,length(pressure));
    float wind=0.;
    if(meadow.w>=0.){
      float gust=sin(meadow.w*1.62+.89*uv.x-.51*uv.y);
      wind=.132*gust+.064*sin(3.28*meadow.w+1.7*uv.x+2.36*uv.y);
    }
    float h=position.y-.056;
    vec2 sweep=pressure*(.56+.47*tip);
    // 压弯时收拢原扇角并降低叶尖，不能把叶片水平拉长。
    point.xz=mix(point.xz,uv,.51*power*tip)+h*(sweep+vec2(1.,.37)*wind*(1.-power));
    point.y-=h*.65*power*tip;
    vec3 light=folioLight(point);
    vec3 pigment=color.rgb*(1.-power*.23+.28*wind*tip);
    pigment+=min(light*.42,vec3(.34))*(.22+tip*.78);
    leaf=vec4(pigment,fade*(.74+.19*tip)*(.31+.69*smoothstep(.1,.94,d2)));
  }
  gl_Position=worldViewProjection*vec4(point,1.);
}`;
const fragmentSource=`
precision mediump float;
varying vec4 leaf;
void main(){
  if(leaf.a<.005)discard;
  gl_FragColor=leaf;
}`;

const MAX_POINTS=VERGE_LIMIT*POINTS;

/** 草尖、叶面和根部接触影合批。复用现有的场景光，位置和折弯分开上传。 */
class VergeBatch {
  private readonly positions=new Float32Array(MAX_POINTS*FLOATS);
  private readonly bends=new Float32Array(MAX_POINTS*2);
  private readonly mesh:Mesh;
  private readonly staticBuffer:Buffer;
  private readonly bendBuffer:Buffer;
  private readonly material:ShaderMaterial;
  private readonly meadow=new Vector4();

  constructor(scene:Scene) {
    const mesh=this.mesh=new Mesh("terrain.livingVerge",scene);
    mesh.isVisible=false;
    mesh.isPickable=false;
    mesh.doNotSyncBoundingInfo=mesh.alwaysSelectAsActiveMesh=true;
    // 在泥土层之后，地点、阴影、所有地表魔法与敌方预警之前。永不写深度。
    mesh.alphaIndex=-.5;
    const material=this.material=new ShaderMaterial("mat.livingVerge",scene,{vertexSource,fragmentSource},{
      attributes:["position","uv","color","pressure"],
      uniforms:["worldViewProjection","meadow",...lightUniformNames],
      needAlphaBlending:true,
    },false); // 着色器保存于材质本身，onBind 才能取到本批次的 Effect。
    material.alphaMode=Constants.ALPHA_COMBINE;
    material.backFaceCulling=false;
    material.disableDepthWrite=true;
    const lights=Lanterns.for(scene);
    material.onBindObservable.add(()=>{
      const effect=material.getEffect();
      if (effect) lights.bind(effect);
    });
    mesh.material=material;
    const geometry=this.staticBuffer=new Buffer(scene.getEngine(),this.positions,true,FLOATS);
    mesh.setVerticesBuffer(geometry.createVertexBuffer("position",0,3));
    mesh.setVerticesBuffer(geometry.createVertexBuffer("uv",3,2));
    mesh.setVerticesBuffer(geometry.createVertexBuffer("color",5,4));
    const bend=this.bendBuffer=new Buffer(scene.getEngine(),this.bends,true,2);
    mesh.setVerticesBuffer(bend.createVertexBuffer("pressure",0,2));
    mesh.setIndices(makeIndices(VERGE_LIMIT));
    mesh.subMeshes[0].setBoundingInfo(mesh.getBoundingInfo());
  }

  patch(roots:readonly Tuft[], changed:boolean, moved:boolean) {
    const n=roots.length;
    this.mesh.isVisible=n>0;
    this.mesh.subMeshes[0].indexCount=n*INDICES;
    if (!n) return;
    const engine=this.mesh.getEngine();
    if (changed) {
      paintTufts(this.positions,roots);
      const buffer=this.staticBuffer.getBuffer();
      if (buffer) engine.updateDynamicVertexBuffer(buffer,this.positions,0,n*POINTS*FLOATS*4);
    }
    if (changed || moved) {
      paintBends(this.bends,roots);
      const buffer=this.bendBuffer.getBuffer();
      if (buffer) engine.updateDynamicVertexBuffer(buffer,this.bends,0,n*POINTS*2*4);
    }
  }

  position(x:number,z:number,rich:boolean,time:number) {
    const radius=rich ? VERGE_RADIUS : VERGE_RADIUS*.78;
    this.material.setVector4("meadow",this.meadow.set(x,z,radius*radius,time));
  }

  dispose() {
    this.mesh.dispose();
    this.staticBuffer.dispose();
    this.bendBuffer.dispose();
    this.material.dispose();
  }
}

/** 只读近景。低档不建批次，过门不跨场扫草，暂停不推进风和回弹。 */
export class LivingVerge {
  private readonly layout=new VergeLayout();
  private batch?: VergeBatch;
  private world?: WorldRuntime;
  private lastX=0;
  private lastZ=0;
  private time=0;
  private disposed=false;

  constructor(private readonly scene:Scene, public reducedMotion:boolean) {}

  update(state:CombatState,world:WorldRuntime,dt:number,quality:number):void {
    if (this.disposed) return;
    const {x,z}=state.player.position;
    if (!(quality>=.5) || !Number.isFinite(x) || !Number.isFinite(z) ||
        state.run.phase==="victory" || state.run.phase==="gameover") {
      if (this.world) this.reset();
      return;
    }
    if (this.world!==world || (x-this.lastX)**2+(z-this.lastZ)**2>9) {
      this.reset();
      this.world=world;
      this.lastX=x;
      this.lastZ=z;
    }
    const step=state.run.phase==="playing" && Number.isFinite(dt) ? Math.max(0,Math.min(.09,dt)) : 0;
    const rich=quality>=.8;
    const changed=this.layout.update(world,x,z,rich,step);
    const roots=this.layout.roots;
    const moved=partGrass(roots,this.lastX,this.lastZ,x,z,state.player.dashTimer>0,step,this.reducedMotion);
    if (!this.reducedMotion) this.time+=step;
    this.lastX=x;
    this.lastZ=z;
    if (!roots.length && !this.batch) return;
    const batch=this.batch??=new VergeBatch(this.scene);
    batch.patch(roots,changed,moved);
    batch.position(x,z,rich,this.reducedMotion ? -1 : this.time);
  }

  reset():void {
    this.world=undefined;
    this.time=0;
    this.layout.clear();
    this.batch?.patch(this.layout.roots,true,false);
  }

  dispose():void {
    if (this.disposed) return;
    this.reset();
    this.disposed=true;
    this.batch?.dispose();
    this.batch=undefined;
  }
}
