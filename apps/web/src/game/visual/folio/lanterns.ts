import { MaterialPluginBase, type Effect, type Scene, type StandardMaterial, type UniformBuffer } from "../../../render/runtime";
import type { CombatEvent, CombatState } from "@spellweft/combat-core";
import type { V } from "./sculpt";

const SLOTS = 6;
const scenes = new WeakMap<Scene,Lanterns>();
const names = Array.from({length:SLOTS}, (_,i) => ["folioSource"+i,"folioTint"+i] as const);
const sourceText = names.map(([p,c]) => "uniform vec4 "+p+", "+c+";").join("\n");
const falloff = `
float folioWeight(float distance2,float inverseRange2) {
  float s=max(0.,1.-distance2*inverseRange2);
  return s*s*(.45+.55*s);
}
`;

export const lightingGLSL = falloff+`
vec3 folioRay(vec3 point,vec4 origin,vec4 tint) {
  vec3 ray=origin.xyz-point;
  return tint.rgb*folioWeight(dot(ray,ray),origin.w);
}
vec3 folioLight(vec3 point) {
  vec3 field=vec3(0.);
${names.map(([p,c]) => "  field += folioRay(point,"+p+","+c+");").join("\n")}
  return field/(vec3(1.)+field*.53);
}
`;

// 角色需要分别照亮迎向火球的脸颊与背光的袖子。沿用地表的灯位与衰减，
// 以一小片发光面近似贴身光源，避免杖头穿过高光中心时闪烁。
export const actorLightingGLSL = sourceText+falloff+`
vec3 folioRay(vec3 point,vec3 n,vec4 origin,vec4 tint) {
  if(dot(tint.rgb,vec3(1.))<=0.)return vec3(0.);
  vec3 ray=origin.xyz-point;
  float d2=dot(ray,ray);
  float wrap=min(1.,.56+.54*dot(n,ray)*inversesqrt(.035+d2));
  return tint.rgb*folioWeight(d2,origin.w)*(.17+1.23*wrap*wrap);
}
vec3 folioLight(vec3 point,vec3 n) {
  vec3 field=vec3(0.);
${names.map(([p,c]) => "  field += folioRay(point,n,"+p+","+c+");").join("\n")}
  return field/(vec3(1.)+field*.64);
}
`;
export const lightUniformNames = names.flat();

const pigment: Readonly<Record<string,V>> = {
  fire:[1,.32,.065], ice:[.16,.65,1], lightning:[1,.74,.24],
  arcane:[.61,.28,1], poison:[.46,.97,.2], mend:[.33,1,.61],
  blaze:[1,.34,.054], crystal:[1,.56,.26], fume:[.75,.27,1], steam:[.62,.88,1],
  rime:[.15,.62,.98], current:[.14,.85,1],
};
export function auraColour(element:string | null | undefined):V {
  return pigment[element??""] ?? pigment.arcane;
}
interface Glow {
  x:number; y:number; z:number; colour:V;
  radius:number; strength:number; rank:number;
}
interface Ember extends Glow { age:number; life:number; shown:boolean }

function glow():Glow {
  return {x:0,y:0,z:0,colour:pigment.arcane,radius:1,strength:0,rank:-1};
}

/** 同一场景的地表、人物、岩壁共用固定个数的光源。无纹理、无额外全屏绘制。 */
export class Lanterns {
  private readonly sources=Array.from({length:SLOTS},glow);
  private readonly pool: Ember[] = Array.from({length:28},()=>({...glow(),age:1,life:0,shown:false}));
  private tip: Glow = glow();
  private cursor = 0;
  private count = 0;
  private limit = SLOTS;
  private gain = 1;
  private centerX = 0;
  private centerZ = 0;
  private constructor(scene:Scene) {
    scenes.set(scene,this);
    scene.onDisposeObservable.addOnce(()=>scenes.delete(scene));
  }
  static for(scene: Scene):Lanterns { return scenes.get(scene) ?? new Lanterns(scene); }

  get active():number { return this.count; }
  get points() { return this.sources.slice(0,this.count).map(s=>({...s,strength:s.strength*this.gain})); }

  /** 在筛选与排序后统一调光，减少亮度不改变灯位和画质预算。中低档保留命中时的暖边。 */
  setSpellLight(level:number):void {
    const t=Number.isFinite(level) ? Math.max(0,Math.min(1,level)) : 1;
    this.gain=t*(1+.4*(1-t));
  }

  trackTip(at:V | undefined, element:string, pulse:number) {
    if (!at) {this.tip.strength=0; return;}
    this.tip.x=at[0]; this.tip.y=at[1]; this.tip.z=at[2]; this.tip.colour=auraColour(element);
    this.tip.strength=.11+Math.min(.83,pulse*.92);
    this.tip.radius=1.38+pulse*1.9;
  }

  handle(events:readonly CombatEvent[]) {
    for (const event of events) {
      let c:V, r:number, duration:number, force:number;
      switch (event.type) {
        case "explosion":
          c=auraColour(event.element);r=1.66+Math.min(4,event.radius*1.06);duration=.39;force=.88;break;
        case "projectile-hit":
          if(event.source!=="direct"&&event.source!=="chain")continue;
          c=auraColour(event.element);r=event.source==="chain"?1.75:2.25;duration=.215;force=.44;break;
        case "terrain-hit":
          if(event.blockedByUnloaded)continue;
          c=[1,.63,.31];r=1.5;duration=.17;force=.26;break;
        case "weave-beam":
          c=auraColour(event.element);r=2.1;duration=.235;force=.47;break;
        case "surface-reaction":
          c=auraColour(event.kind);r=2.32;duration=.39;force=.38;break;
        case "element-reaction":
          c=auraColour(event.element);r=Math.min(4.8,2.2+event.radius);duration=.32;force=.66;break;
        case "trigger-activated":
          c=pigment.arcane;r=2.31;duration=.23;force=.48;break;
        default:continue;
      }
      const p=event.position;
      if(!Number.isFinite(p.x+p.y+p.z))continue;
      const b=this.pool[this.cursor++%this.pool.length];
      b.x=p.x;b.y=Math.max(.5,p.y);b.z=p.z;b.colour=c;b.radius=r;b.strength=force;b.age=0;b.life=duration;b.shown=false;
    }
  }

  /** 按距离与强度定额，局部重叠的闪光合并，不能用六盏叠光盖白敌人。 */
  private submit(x:number,y:number,z:number,colour:V,radius:number,strength:number) {
    if(strength<.012 || !Number.isFinite(x+y+z+radius+strength))return;
    const dx=x-this.centerX,dz=z-this.centerZ;
    const rank=strength/(1+.009*(dx*dx+dz*dz));
    let target=-1,weak=rank;
    for(let i=0;i<this.count;i++){
      const a=this.sources[i];
      if((a.x-x)**2+(a.z-z)**2<.55) {
        if(rank<=a.rank)return;
        target=i;break;
      }
      if(this.count===this.limit&&a.rank<weak){weak=a.rank;target=i;}
    }
    if(target<0){
      if(this.count===this.limit)return;
      target=this.count++;
    }
    const b=this.sources[target];
    b.x=x;b.y=y;b.z=z;b.colour=colour;b.radius=radius;b.strength=strength;b.rank=rank;
  }

  update(state:CombatState,dt:number,quality=1) {
    this.count=0;
    this.limit=quality>.8?SLOTS:quality>.4?4:2;
    this.centerX=state.player.position.x;this.centerZ=state.player.position.z;
    const head=this.tip;
    if (head.strength>0)this.submit(head.x,head.y,head.z,head.colour,head.radius,head.strength);
    for(const shot of state.projectiles) {
      if(!shot.alive||shot.owner!=="player")continue;
      const p=shot.position;
      this.submit(p.x,Math.max(.46,p.y),p.z,auraColour(shot.element),Math.min(1.94,1.03+shot.radius*1.6),.23);
    }
    for(const field of state.fields) {
      const p=field.position;
      this.submit(p.x,.45,p.z,auraColour(field.kind==="mend"?"mend":field.element),.35+Math.min(3.5,field.radius),.19);
    }
    const elapsed=Math.max(0,Math.min(.075,dt));
    for(const b of this.pool) {
      if(b.age>=b.life)continue;
      // 新灯保留第一帧峰值，同一时刻重复绘制应得到完全相同的颜色。
      if(b.shown)b.age+=elapsed;
      b.shown=true;
      if(b.age>=b.life)continue;
      const t=b.age/b.life;
      this.submit(b.x,b.y,b.z,b.colour,b.radius*(.84+.25*t),b.strength*(1-t)*(1-t));
    }
  }
  bind(effect:Effect | UniformBuffer) {
    for(let i=0;i<SLOTS;i++){
      const a=this.sources[i],c=a.colour,s=i<this.count?a.strength*this.gain:0;
      const [p,t]=names[i];
      if('updateFloat4' in effect){
        effect.updateFloat4(p,a.x,a.y,a.z,1/(a.radius*a.radius));
        effect.updateFloat4(t,c[0]*s,c[1]*s,c[2]*s,0);
      }else{
        effect.setFloat4(p,a.x,a.y,a.z,1/(a.radius*a.radius));
        effect.setFloat4(t,c[0]*s,c[1]*s,c[2]*s,0);
      }
    }
  }
  clear() {
    for(const e of this.pool)e.life=0;
    this.count=this.cursor=this.tip.strength=0;
  }
}

class LightReceiver extends MaterialPluginBase {
  constructor(material:StandardMaterial,private readonly source:Lanterns){
    super(material,"FolioLight",470,{ SPELLWEFT_FOLIO_LIGHT:true },true,true);
  }
  override getUniforms(){
    return { ubo:lightUniformNames.map(name=>({name,type:"vec4",size:4})),fragment:sourceText };
  }
  override bindForSubMesh(ubo:UniformBuffer):void {this.source.bind(ubo);}
  override getCustomCode(stage:string){
    if(stage!=="fragment")return null;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS:lightingGLSL,
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR:`
        vec3 spellLight=folioLight(vPositionW);
        color.rgb+=spellLight*(vec3(.38)+.72*color.rgb)*(vec3(1.)-.42*color.rgb);
      `,
    };
  }
}
const ready=new WeakSet<StandardMaterial>();
export function lightReceiver(material:StandardMaterial):void {
  if(ready.has(material))return;
  ready.add(material);
  new LightReceiver(material,Lanterns.for(material.getScene()));
}
