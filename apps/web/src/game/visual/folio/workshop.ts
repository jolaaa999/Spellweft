import {
  BoundingInfo, Mesh, ShaderMaterial, Vector3, VertexBuffer, type AbstractMesh, type Scene,
} from "../../../render/runtime";
import { Articulation, MAX_BONES, Sculpt, type Animate, type Motion, type V } from "./sculpt";
import { actorLightingGLSL, Lanterns, lightUniformNames } from "./lanterns";
import { craftHero } from "./heroes";
import { craftCreature } from "./creatures";

const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec4 color;
attribute vec3 hinge;
uniform mat4 world,viewProjection;
uniform mat4 hinges[${MAX_BONES}];
uniform vec2 folioDrape;
uniform vec4 folioAction;
varying vec3 point,axis,body;
varying vec4 paint;
varying vec2 finishCoat;
void main(){
  mat4 pose=hinges[int(hinge.x+.5)];
  // 同一张布的肩口、褶线、刺绣与下摆共用一套权重。怪物没有披风关节。
  if(hinge.x==folioDrape.x) {
    float reach=1.-smoothstep(.46,.89,position.y);
    mat4 tail=hinges[int(folioDrape.y+.5)];
    pose+=(tail-pose)*reach;
  }
  mat4 model=world*pose;
  vec3 x=model[0].xyz,y=model[1].xyz,z=model[2].xyz;
  // 非等比的眨眼、软体挤压和蓄势动作仍需使用逆转置法线。
  axis=normalize(normal.x*cross(y,z)+normal.y*cross(z,x)+normal.z*cross(x,y));
  point=(model*vec4(position,1.)).xyz;
  body=position;
  paint=color;
  finishCoat=hinge.yz;
  gl_Position=viewProjection*vec4(point,1.);
  if(gl_Position.w>1.2)gl_Position.z-=.199*folioAction.w/max(1.,gl_Position.w-folioAction.w);
}`;

// 向阳面偏杏金，背面保留青蓝反光。几何法线和大块明暗决定体积，金属与布料的高光宽度不同。
const fragmentSource = `
precision highp float;
varying vec3 point,axis,body;
varying vec4 paint;
varying vec2 finishCoat;
uniform vec3 folioEye;
uniform vec4 folioAir,folioAction,folioEdge;
${actorLightingGLSL}
void main(){
  vec3 eye=normalize(folioEye-point);
  vec3 plane=normalize(cross(dFdx(point),dFdy(point))+vec3(.000000001));
  vec3 n=normalize(axis+.000001);
  if(dot(n,eye)<0.)n=-n;
  if(dot(plane,eye)<0.)plane=-plane;
  n=normalize(mix(n,plane,finishCoat.x));
  float metal=finishCoat.y;
  vec3 sun=normalize(vec3(-.5,1.,.45));
  vec3 fill=normalize(vec3(-.43,.78,-.69));
  float top=n.y*.5+.5;
  float diff=dot(sun,n), sky=dot(n,fill);
  float day=folioAir.a;
  float lit=smoothstep(-.105,.24,diff);
  float light=.384*lit+.276*smoothstep(.24,.81,diff)+.116*smoothstep(.74,.91,diff)+.224*top;
  float rim=pow(1.-clamp(dot(eye,n),0.,1.),2.1);
  float back=pow(max(0.,dot(n,normalize(vec3(.62,.44,.64)))),2.);
  float gleam=pow(max(0.,dot(n,normalize(sun+eye))),mix(28.,67.,metal));
  float edge=pow(max(0.,dot(n,normalize(vec3(.3,.92,-.45)))),10.);
  float foot=smoothstep(-.01,.51,body.y);
  float value=dot(paint.rgb, vec3(.264,.64,.096));
  vec3 albedo=mix(paint.rgb,vec3(value),.14-.07*metal);
  // 宽色面以明暗分组，最暗的部分也接收脚边的反色。
  float bounce=(1.-smoothstep(-.32,.67,n.y))*(1.-.58*foot);
  float turn=dot(n,vec3(.63,-.41,.52));
  // 笔触锁在绑定姿势上，小于一个屏幕像素时淡出。
  float stroke=dot(body,vec3(.8,.49,.39));
  float brush=sin(96.*stroke+turn*1.75)*sin(42.*body.x+39.*body.z);
  brush*=1.-smoothstep(.012,.032,fwidth(stroke));
  vec3 warmth=vec3(1.065,.985,.839);
  vec3 air=folioAir.rgb;
  vec3 ambient=vec3(.278,.255,.314)+.235*air+.114*vec3(.95,1.02,1.11)*max(0.,sky);
  vec3 base=albedo*(ambient+warmth*light*(.133+.402*day));
  base+=vec3(.026,.028,.044)*(1.-light)+.019*albedo*brush;
  base+=air*bounce*(.028+.055*albedo);
  base+=vec3(1.,.89,.62)*day*(gleam*(.045+.32*metal)+edge*metal*(.06+.125*lit));
  base+=mix(air,vec3(.95,.97,.86),.51)*(back*.088+(.019+.15*back)*rim);
  base*=.79+.21*foot;
  base*=1.-.19*smoothstep(.48,.94,rim)*(1.-metal*.5);
  base=mix(base,albedo+.035,paint.a*.68);
  base+=albedo*paint.a*.115;
  vec3 lightColour=folioLight(point,n);
  base+=lightColour*(.184+.414*albedo+.128*metal+.059*rim);
  vec3 high=max(base-.72,vec3(0.));
  base=min(base,vec3(.72))+high/(1.+2.52*high);
  base=mix(base,vec3(1.,.8,.61),folioAction.x*.57);
  base+=vec3(.22,.17,.31)*folioAction.y*(.26+rim);
  // 倒下后沿自身表面由脚向上消散。颜色与切面在任意相机下保持同一位置。
  float melt=folioAction.z;
  if(melt>0.){
    float h=body.y*folioEdge.a;
    float ink=.048*sin(body.x*14.+body.z*7.+h*4.)+.029*cos(11.*body.z-6.*h);
    float cut=h+ink-(melt*1.26-.14);
    if(cut<0.)discard;
    float arc=1.-smoothstep(.006,.106,cut);
    vec3 ember=mix(folioEdge.rgb,vec3(1.,.963,.76),.19+arc*.66);
    base=mix(base,ember,clamp(.33*melt+arc,0.,1.));
  }else if(melt<0.){
    float flareLine=1.-smoothstep(.057,.36,abs(body.y*folioEdge.a+melt-.05));
    base+=vec3(.45,.63,.46)*(-melt)*(.32*rim+.58*flareLine);
  }
  gl_FragColor=vec4(clamp(base,0.,1.),1.);
}`;

export interface Puppet {
  mesh:Mesh; rig:Articulation; paint:Animate; light:Float32Array;
  hurt:number; dash:number; vanish:number; clearance:number; triangles:number;
  edge: V; inverseHeight: number;
  drape: readonly [number,number];
}

interface Master {
  shape: Mesh;
  inverseHeight: number;
  joints:Sculpt["joints"];
  marks:Sculpt["pins"];
  drape: readonly [number,number];
  paint:Animate;
  pool:Puppet[];
}

/** 每种造型只做一次几何上传。每个出镜角色一批，不按肢体拆分提交。 */
export class Workshop {
  private readonly shader: ShaderMaterial;
  private readonly masters = new Map<string, Master>();
  private readonly live = new Map<AbstractMesh,Puppet>();
  private readonly source:Lanterns;
  private eyes=0;
  private broken=false;
  constructor(private readonly scene:Scene){
    this.source=Lanterns.for(scene);
    const shader=this.shader=new ShaderMaterial("folio.lacquer",scene,{vertexSource,fragmentSource},{
      attributes:["position","normal","color","hinge"],
      uniforms:["world","viewProjection","hinges","folioDrape","folioAction","folioAir","folioEye","folioEdge",...lightUniformNames],
      samplers:[],
    },false);
    shader.backFaceCulling=false;
    shader.onError=(_,message)=>{ this.broken=true;console.warn("[folio] 人物着色器未能初始化",message); };
    shader.onBindObservable.add(mesh=>{
      if(!mesh)return;
      const actor=this.live.get(mesh);
      if(!actor)return;
      const fx=shader.getEffect(),eye=this.scene.activeCamera?.position;
      if(!fx||!eye)return;
      const z=actor.light;
      fx.setMatrices("hinges",actor.rig.data);
      fx.setFloat2("folioDrape",actor.drape[0],actor.drape[1]);
      fx.setFloat4("folioAir",z[0],z[1],z[2],z[3]);
      fx.setFloat4("folioAction",actor.hurt,actor.dash,actor.vanish,actor.clearance);
      fx.setVector3("folioEye",eye);
      fx.setFloat4("folioEdge", actor.edge[0],actor.edge[1],actor.edge[2],actor.inverseHeight);
      this.source.bind(fx);
      this.eyes++;
    });
  }
  get ready(){return !this.broken;}
  get draws(){return this.eyes;}
  get shapes(){return this.masters.size;}
  private make(id:string):Master{
    const tool=new Sculpt();
    const hero=id.startsWith("character.");
    const painter=hero?craftHero(tool,id):craftCreature(tool,id);
    const drape: readonly [number,number] = hero
      ? [tool.pins.get("clasp")!.id, tool.pins.get("hem")!.id] : [-1,0];
    const mesh=new Mesh("folio.master."+id,this.scene);
    mesh.isPickable=false;
    mesh.isVisible=false;
    mesh.setVerticesData(VertexBuffer.PositionKind,new Float32Array(tool.xyz),false,3);
    mesh.setVerticesData(VertexBuffer.NormalKind,new Float32Array(tool.normal),false,3);
    mesh.setVerticesData(VertexBuffer.ColorKind,new Float32Array(tool.paint),false,4);
    mesh.setVerticesData("hinge",new Float32Array(tool.weights),false,3);
    mesh.setIndices(tool.indices);
    mesh.hasVertexAlpha=false;
    mesh.material=this.shader;
    let tallest=.3;
    for (let y=1;y<tool.xyz.length;y+=3) tallest=Math.max(tallest,tool.xyz[y]);
    const master={shape:mesh,drape,inverseHeight:1/tallest,joints:tool.joints,marks:tool.pins,paint:painter,pool:[]};
    this.masters.set(id,master);
    return master;
  }
  join(id:string,tag:string):Puppet{
    const m=this.masters.get(id)??this.make(id);
    let actor=m.pool.pop();
    if(!actor){
      const mesh=m.shape.clone(tag);
      mesh.isPickable=false;
      mesh.material=this.shader;
      mesh.hasVertexAlpha=false;
      mesh.setBoundingInfo(new BoundingInfo(new Vector3(-2.3,-.65,-2.3),new Vector3(2.3,3.6,2.3)));
      actor={mesh,drape:m.drape,rig:new Articulation(m.joints,m.marks),paint:m.paint,light:new Float32Array([1,1,1,.95]),
        hurt:0,dash:0,vanish:0,clearance:0,triangles:mesh.getTotalIndices()/3,
        inverseHeight:m.inverseHeight,edge:[1,.71,.21]};
    }
    this.live.set(actor.mesh,actor);
    actor.mesh.name=tag;
    actor.mesh.setEnabled(true);
    actor.mesh.isVisible=true;
    actor.mesh.scaling.setAll(1);
    actor.mesh.rotation.setAll(0);
    actor.hurt=actor.dash=actor.vanish=actor.clearance=0;
    actor.edge=[1,.71,.21];
    return actor;
  }
  move(actor:Puppet,motion:Motion):void {
    actor.rig.begin();
    actor.paint(actor.rig,motion);
    actor.rig.finish();
    actor.hurt=motion.hurt;
    actor.dash=motion.dash;
  }
  pin(actor:Puppet,name:string):V|undefined{
    const q=actor.rig.readMark(name);
    if(!q)return;
    const {position:p,rotation:r,scaling:k}=actor.mesh;
    const c=Math.cos(r.y),s=Math.sin(r.y);
    return [p.x+q[0]*c*k.x+q[2]*s*k.z,p.y+q[1]*k.y,p.z+q[2]*c*k.z-q[0]*s*k.x];
  }
  release(id:string,actor:Puppet){
    if(!this.live.delete(actor.mesh))return;
    actor.mesh.isVisible=false;
    actor.mesh.setEnabled(false);
    const pool=this.masters.get(id)?.pool;
    if(pool&&pool.length<16)pool.push(actor);
    else actor.mesh.dispose();
  }
  dispose(){
    for(const actor of this.live.values())actor.mesh.dispose();
    this.live.clear();
    for(const m of this.masters.values()){
      for(const a of m.pool)a.mesh.dispose();
      m.shape.dispose();
    }
    this.masters.clear();
    this.shader.dispose();
  }
}
