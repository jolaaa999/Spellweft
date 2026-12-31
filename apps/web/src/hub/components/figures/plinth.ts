import { Color3, Constants, Mesh, MeshBuilder, ShaderMaterial, type Scene } from "../../../render/runtime";
import type { V } from "../../../game/visual/folio/sculpt";

// Local-space carving keeps the grooves on the turning brass dial at any resolution.
const dialVert = `
precision highp float;
attribute vec3 position,normal;
uniform mat4 worldViewProjection;
varying vec3 p,n;
void main(){
  p=position; n=normal;
  gl_Position=worldViewProjection*vec4(position,1.);
}`;

const dialFrag = `
precision highp float;
varying vec3 p,n;
uniform vec3 dye;
uniform float pulse;
float band(float r,float centre,float width){
  float aa=max(.003,fwidth(r)*.63);
  return 1.-smoothstep(width,width+aa,abs(r-centre));
}
void main(){
  vec2 q=p.xz;
  float r=length(q);
  float a=atan(q.y,q.x+.00001);
  vec3 bronze=vec3(.52,.31,.135), gold=vec3(1.,.835,.476);
  float gleam=.53+.23*sin(3.*a+.43)+.16*cos(a*9.-1.);
  vec3 metal=mix(bronze,gold,gleam);
  vec3 patina=mix(vec3(.047,.103,.156),vec3(.126,.245,.269),.48+.32*cos(a*4.));
  float worn=.012*sin(83.*r+5.*sin(11.*a))+.011*cos(64.*q.x+53.*q.y);
  vec3 colour=patina+dye*(.13+.1*pulse)+worn;
  if(n.y>.6){
    float rose=pow(abs(cos(4.*a)),12.);
    float petal=.4+.37*rose;
    float stepMark=step(.929,cos(a*48.))*band(r,.902,.03);
    float compass=band(r,petal,.006)+.52*step(r,petal);
    float ring=band(r,.794,.009)+band(r,.854,.005)+band(r,.961,.009);
    colour=mix(colour,metal,clamp((compass*.74+ring+stepMark),0.,1.));
    colour+=dye*band(r,.828,.011)*(.62+.35*pulse);
    colour+=vec3(.09,.07,.02)*step(.985,r);
    // Contact darkening pools around the feet. The outer rim stays illuminated.
    colour*=.21+.79*smoothstep(.08,.86,length(q*vec2(.94,1.31)));
  } else {
    float y=p.y+.5;
    float strip=band(y,.86,.062)+band(y,.14,.04);
    float flutes=.76+.18*cos(32.*a);
    colour=mix(colour*.56,metal,clamp(strip+.21,0.,1.))*flutes;
  }
  gl_FragColor=vec4(colour,1.);
}`;

const starVert = `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec2 q;
void main(){
  q=position.xy;
  gl_Position=worldViewProjection*vec4(position,1.);
}`;
const starFrag = `
precision highp float;
varying vec2 q;
uniform vec3 dye;
uniform float pulse,clock;
void main(){
  float r=length(q),a=atan(q.y,q.x+.00001);
  float core=1.-smoothstep(0.,.21,r);
  float flare=pow(abs(cos(2.*a+.45*sin(clock*1.9))),21.);
  float tail=pow(max(0.,1.-r),2.);
  float sparks=flare*tail+.48*core;
  vec3 hue=mix(dye,vec3(1.,.96,.8),core*.86);
  float intensity=(.35*tail+sparks)*(.55+pulse);
  gl_FragColor=vec4(hue,intensity);
}`;

export function makePlinth(scene: Scene) {
  const disc = MeshBuilder.CreateCylinder("figure.engraving", { diameter: 2, height: 1, tessellation: 80 }, scene);
  const dial = new ShaderMaterial("figure.brass", scene, { vertexSource: dialVert, fragmentSource: dialFrag },
    { attributes: ["position", "normal"], uniforms: ["worldViewProjection", "dye", "pulse"] });
  disc.isPickable = false;
  disc.material = dial;

  const light = MeshBuilder.CreatePlane("figure.spark", { size: 2 }, scene);
  const flare = new ShaderMaterial("figure.sparkle", scene, { vertexSource: starVert, fragmentSource: starFrag },
    { attributes: ["position"], uniforms: ["worldViewProjection", "dye", "pulse", "clock"], needAlphaBlending: true });
  flare.backFaceCulling = false;
  flare.disableDepthWrite = true;
  flare.alphaMode = Constants.ALPHA_ADD;
  light.isPickable = false;
  light.material = flare;
  light.billboardMode = Mesh.BILLBOARDMODE_ALL;
  let error = false;
  dial.onError = flare.onError = () => { error = true; };
  return {
    get failed() { return error; },
    configure(radius: number, tint: string) {
      disc.scaling.set(radius, radius * .128, radius);
      disc.position.y = -.064 * radius - .007;
      const colour = Color3.FromHexString(tint);
      dial.setColor3("dye", colour);
      flare.setColor3("dye", colour);
    },
    draw(turn: number, origin: V | undefined, size: number, pulse: number, time: number) {
      disc.rotation.y = turn;
      dial.setFloat("pulse", pulse);
      light.isVisible = !!origin;
      if (!origin) return;
      light.position.set(origin[0], origin[1], origin[2]);
      light.scaling.setAll(size * (.18 + .24 * pulse));
      flare.setFloat("pulse", pulse);
      flare.setFloat("clock", time);
    },
  };
}
