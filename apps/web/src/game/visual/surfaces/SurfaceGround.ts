import { Buffer, Constants, Mesh, ShaderMaterial, type Scene } from "../../../render/runtime";
import { MAX_SURFACE_CELLS, SURFACE_SIZE, surfaceCenter, type SurfaceCell, type SurfaceKind } from "@spellweft/combat-core";

// 每个格心给相邻四片网格提供浓度。着色器在相连的格心间插值，水岸线不会露出棋盘格。
const INDEX: Readonly<Record<SurfaceKind, number>> = {
  water: 0, oil: 1, venom: 2, resin: 3, current: 4, rime: 5, steam: 6, blaze: 7, fume: 8, crystal: 9,
};
const CAPACITY = MAX_SURFACE_CELLS * 4;
const STRIDE = 10;
const HEIGHT = 0.069;

const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec3 uv;
attribute vec4 color;
uniform mat4 worldViewProjection;
varying vec3 screen;
varying vec4 weights;
varying vec2 at;
void main(void) {
  gl_Position=worldViewProjection*vec4(position,1.);
  screen=uv;
  weights=color;
  at=position.xz;
}`;

const fragmentSource = `
precision highp float;
uniform float seconds;
varying vec3 screen;
varying vec4 weights;
varying vec2 at;
float hash(vec2 p) {
  vec3 q=fract(p.xyx*vec3(.1031,.11369,.13787));
  q+=dot(q,q.yzx+19.19);
  return fract((q.x+q.y)*q.z);
}
float grain(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),
             mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
}
float ridge(float d,float w) { return 1.-smoothstep(0.,w,abs(d)); }
void main(void) {
  float t=seconds, k=screen.z;
  vec2 p=screen.xy;
  // 浓度降低时先退透明度，最后再收岸线。整片同时到期也不会因为权重
  // 一起经过亮边阈值而突然闪白。与原来一样在真实格心之间双线性插值。
  vec4 blend=vec4(1.-p.x,p.x,1.-p.x,p.x)*vec4(1.-p.y,1.-p.y,p.y,p.y);
  vec4 basin=max(weights,min(vec4(.90),weights*7.5));
  float m=dot(basin,blend);
  if (m<.094) discard;
  float life=smoothstep(.047,1.,dot(weights,blend)/m);
  float chill=(k>4.5 && k<5.5 || k>8.5)?1.:0.;
  float drift=1.-chill*.95;
  float n=grain(at*2.7+vec2(.24,-.42)*t*drift);
  float f=grain(at*8.3+vec2(.76,.54)*t*drift);
  float b=m+(n-.5)*.156+(f-.5)*.056;
  float alpha=smoothstep(.207,.356,b)*life;
  if (alpha<.004) discard;
  // 低处压出深色水线，紧靠内侧接一圈元素色的亮面和断续的次级反光。
  float lip=ridge(b-.348,.108);
  float shore=ridge(b-.475,.119);
  float foam=ridge(b-.647,.058)*smoothstep(.27,.84,n+.17*f);
  float wave=sin(at.y*15.+at.x*3.+n*5.+sin(at.x*8.+f)+t*2.7);
  float ripple=smoothstep(.78,1.,wave)*smoothstep(.33,.81,n+.19*f);
  vec3 base, light;
  float glow=0., spec=0.;
  if(k<.5) {
    // 水面保留大块深蓝，窄小的双波峰在流动方向上偶尔相接。
    base=vec3(.012,.253,.61); light=vec3(.13,.892,1.);
    glow=.08+.23*n+.39*ripple+.12*ridge(wave-.27,.22);
    spec=.69*ripple;
  } else if(k<1.5) {
    // 油膜以深紫衬托彩色干涉带。反射随膜厚移动，底色不跟着漂白。
    base=vec3(.029,.015,.106); light=vec3(.77,.483,1.);
    vec3 film=.48+.5*cos(6.28*(vec3(.05,.56,.27)+n*.7+f*.12+at.x*.15+t*.11));
    base+=film*(.19+.19*ridge(n+.17*f-.64,.138));
    glow=.09*n+.18*ripple;
    spec=.23*ripple;
  } else if(k<2.5) {
    // 叶绿色毒液里气泡各有自己的半径与相位，泡下半面保持深色。
    base=vec3(.027,.31,.088); light=vec3(.73,1.,.055);
    vec2 cells=at*2.38+vec2(n,f)*.142;
    float seed=hash(floor(cells));
    vec2 h=fract(cells)-.5;
    float film=ridge(length(h)-.184-.13*seed-.061*sin(4.6*t+seed*6.283),.088);
    glow=.13+.33*n+.09*f+.43*film;
    spec=.46*film*smoothstep(-.07,.18,h.y-.5*h.x);
  } else if(k<3.5) {
    base=vec3(.529,.161,.013); light=vec3(1.,.775,.147);
    float thread=ridge(n+.095*wave-.526,.086);
    glow=.137+.32*n+.28*thread+.14*ripple;
    spec=.39*thread*ridge(f-.57,.32);
  } else if(k<4.5) {
    base=vec3(.08,.096,.758); light=vec3(.136,.99,1.);
    float bend=abs(fract(at.x*1.87+t*.71)-.5);
    float wire=fract(at.y*1.76+.61*at.x+.56*bend+.32*n+.14*f)-.5;
    float arc=ridge(wire,.092);
    glow=.093+.23*n+.49*arc+.21*ridge(wire,.25);
    spec=.78*arc;
  } else if(k<5.5 || k>8.5) {
    base=k<5.5 ? vec3(.14,.48,.824) : vec3(.56,.163,.482);
    light=k<5.5 ? vec3(.707,.968,1.) : vec3(1.,.786,.341);
    vec2 warp=vec2(grain(at*1.74),grain(at*1.95+vec2(9.,12.)));
    vec2 g=vec2(at.x*2.35+at.y*1.37,at.y*2.65)+warp*.98;
    vec2 a=fract(g);
    float split=abs(a.x+a.y-1.);
    float seam=min(min(a.x,a.y),min(1.-a.x,1.-a.y));
    float panel=hash(floor(g)+step(1.,a.x+a.y)*5.3);
    float prism=smoothstep(.91,1.,sin(at.x*3.+at.y*2.+panel*2.+t*2.8));
    float vein=ridge(min(split,seam),.079);
    glow=.089+.43*panel+.397*vein+.061*f+.19*prism;
    spec=.51*vein+.32*prism;
  } else if(k<6.5) {
    // 蒸汽中心透出地面，卷曲的水雾边缘和上方升腾的粒子互相错开。
    base=vec3(.19,.464,.592); light=vec3(.891,.987,1.);
    float mist=n+.22*f+.087*wave;
    glow=.166+.45*n+.28*ridge(mist-.636,.138);
    spec=.34*ridge(mist-.54,.068);
    alpha*=.72+.235*shore;
  } else {
    base=k<7.5 ? vec3(.682,.126,.014) : vec3(.37,.041,.487);
    light=k<7.5 ? vec3(1.,.677,.063) : vec3(.97,.286,1.);
    float plume=grain(at*vec2(3.1,2.5)+vec2(.43,-2.4)*t);
    float crest=ridge(plume+.21*f-.679,.117);
    glow=.047+.36*n+.113*f+.283*plume+.27*crest;
    spec=.38*crest*smoothstep(.23,.84,n);
    if (k>7.5) light=mix(light,vec3(.735,1.,.237),.9*smoothstep(.59,.864,plume));
  }
  vec3 shade=mix(base,light,clamp(glow+.74*shore+.23*foam,0.,1.));
  shade=mix(shade,vec3(1.),min(.76,spec+.32*shore+.15*foam))*(1.-.61*lip);
  alpha*=min(.954,.657+.145*n+.173*shore+.142*lip+.064*spec);
  gl_FragColor=vec4(shade*alpha,alpha);
}`;

export class SurfaceGround {
  private readonly mesh: Mesh;
  private readonly material: ShaderMaterial;
  private readonly buffer: Buffer;
  private readonly data = new Float32Array(CAPACITY * 4 * STRIDE);
  private readonly patches = new Map<string, number>();

  constructor(scene: Scene) {
    const mesh = this.mesh = new Mesh("vfx.surface.basin", scene);
    mesh.isVisible = false;
    mesh.isPickable = false;
    mesh.doNotSyncBoundingInfo = mesh.alwaysSelectAsActiveMesh = true;
    mesh.alphaIndex = 1;
    const material = this.material = new ShaderMaterial(mesh.name, scene, { vertexSource, fragmentSource }, {
      attributes: ["position", "uv", "color"], uniforms: ["worldViewProjection", "seconds"], needAlphaBlending: true,
    });
    material.disableDepthWrite = true;
    material.backFaceCulling = false;
    material.alphaMode = Constants.ALPHA_PREMULTIPLIED_PORTERDUFF;
    mesh.material = material;
    const buffer = this.buffer = new Buffer(scene.getEngine(), this.data, true, STRIDE);
    mesh.setVerticesBuffer(buffer.createVertexBuffer("position", 0, 3));
    mesh.setVerticesBuffer(buffer.createVertexBuffer("uv", 3, 3));
    mesh.setVerticesBuffer(buffer.createVertexBuffer("color", 6, 4));
    const indices = new Uint16Array(CAPACITY * 6);
    for (let i = 0; i < CAPACITY; i++) {
      const n = i * 4;
      indices.set([n, n + 1, n + 2, n + 1, n + 3, n + 2], i * 6);
    }
    mesh.setIndices(indices);
    mesh.subMeshes[0].setBoundingInfo(mesh.getBoundingInfo());
  }

  private patch(x: number, z: number, k: number): number {
    const key = x + "," + z + "," + k;
    const old = this.patches.get(key);
    if (old !== undefined) return old;
    const start = this.patches.size * 4 * STRIDE;
    this.patches.set(key, start);
    const a = this.data;
    for (let i = 0; i < 4; i++) {
      const j = start + i * STRIDE, u = i & 1, v = i >> 1;
      a[j] = surfaceCenter(x) + u * SURFACE_SIZE;
      a[j + 1] = HEIGHT;
      a[j + 2] = surfaceCenter(z) + v * SURFACE_SIZE;
      a[j + 3] = u;
      a[j + 4] = v;
      a[j + 5] = k;
      a.fill(0, j + 6, j + STRIDE);
    }
    return start;
  }

  draw(source: Iterable<Readonly<SurfaceCell>>, time: number) {
    this.patches.clear();
    for (const cell of source) {
      const opacity = Math.min(1, Math.max(0, (cell.expiresAt - time) * 3.75));
      const amount = (0.87 + Math.min(4, cell.volume) * 0.035) * opacity;
      for (let i = 0; i < 4; i++) {
        const off = this.patch(cell.x - (i & 1), cell.z - (i >> 1), INDEX[cell.kind]);
        for (let j = 0; j < 4; j++) this.data[off + j * STRIDE + 6 + i] = amount;
      }
    }
    const count = this.patches.size;
    this.mesh.isVisible = count > 0;
    this.mesh.subMeshes[0].indexCount = count * 6;
    if (!count) return;
    this.material.setFloat("seconds", time);
    const gpu = this.buffer.getBuffer();
    if (gpu) this.mesh.getEngine().updateDynamicVertexBuffer(gpu, this.data, 0, count * 4 * STRIDE * 4);
  }

  dispose() {
    this.patches.clear();
    this.mesh.dispose();
    this.buffer.dispose();
    this.material.dispose();
  }
}
