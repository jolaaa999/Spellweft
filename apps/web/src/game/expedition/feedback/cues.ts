import { Shape, type InkBatch } from "../../../vfx/weave/InkBatch";

export type TrailSignal = "cache"|"reward"|"trial"|"seal"|"gate"|"arrive"|"boss"|"mistake";
export interface Cue { kind:TrailSignal; x:number; z:number; born:number; shoulder?:number }
export const duration:Record<TrailSignal,number> = {
  cache:.343, reward:.475, trial:.371, seal:.619, gate:.421, arrive:.518, boss:.571, mistake:.292,
};
const TAU = 2*Math.PI;
const amber = 0xffbf54, bone = 0xffedaf, mint = 0x63ebb8, iris = 0xcd8eff;

function cog(b:InkBatch, x:number, z:number, t:number, rich:boolean):void {
  // 卡舌先弹开，碎金随后从弓盖两边抛出。
  const f = 1-t;
  b.stamp(Shape.Clasp,x,.65+t*.28,z+.037,.41+.514*t,.229,t*.059,amber,.73*f);
  for (const s of [-1,1]) {
    const u = x+s*(.619+.47*t), h = .56+.31*Math.sin(Math.PI*t);
    b.line(u,.49,z+.15,u+s*.088,h+.173,z+.12,.052,.009,amber,.61*f,bone,.27*f);
    if (rich) b.stamp(Shape.Star,u,h+.18,z+.11,.147,.179,s*t,bone,.75*f);
  }
}

function reward(b:InkBatch, x:number, z:number, t:number, rich:boolean):void {
  const n = rich ? 7 : 4;
  for (let i = 0; i < n; i++) {
    const a = i*TAU/n+.27;
    const phase = Math.max(0,t-.047*(i%3));
    const f = 1-phase, r = .35+.39*Math.sin(phase*Math.PI);
    const u = x+Math.cos(a)*r, v = z+Math.sin(a)*r;
    const y = .27+phase*(1.19+.17*Math.sin(i));
    const tint = i%3 ? amber : 0x90dfff;
    b.stamp(Shape.Crystal,u,y,v,.095*f+.038,.15,Math.sin(phase*7+i)*.43,tint,.83*(1-t*t));
    if (rich) b.line(u,y-.238,v,u,y,v,.003,.042,tint,.06*f,bone,.51*f);
  }
}

function seal(b:InkBatch, mark:Cue, t:number, rich:boolean, player:{x:number;z:number}):void {
  const {x,z} = mark;
  // 三枚猎齿先合扣，再捧起中央印石，始终在角色两侧留空。
  const f = 1-t, r = .174+.616*f*f, y = .642+t*.574;
  for (let i = 0; i < 3; i++) {
    const a = TAU*i/3+.447*f;
    const cx = Math.cos(a), cy = Math.sin(a);
    b.stamp(Shape.Crescent,x+r*cx,y+r*.63*cy,z-.373,.244,.157,a+1.571,i === 1 ? bone : amber,.72*(1-t*t));
  }
  b.stamp(Shape.Crystal,x,y,z-.401,.162,.258,t*.26,mint,.81*(1-t*t));
  if (rich) {
    b.stamp(Shape.Star,x-.065,y+.099,z-.419,.236,.365,t*.42,bone,.59*Math.sin(Math.PI*t));
    for (const s of [-1,1]) b.stamp(Shape.Petal,x+s*(.59+.34*t),y-.269,z,.263,.079,s*(.45+t),amber,.58*f);
  }
  // 远处击败时，猎印在猎物处合拢，另一枚小印在玩家肩旁接住，避免拉出穿屏射线。
  const k = (t-.18)/.82;
  // 在首帧选定肩侧。玩家穿过猎物的水平坐标时不翻边。
  mark.shoulder ??= Math.hypot(player.x-x,player.z-z) > 1.67 ? (player.x < x ? 1 : -1) : 0;
  if (k > 0 && mark.shoulder) {
    const s = mark.shoulder;
    const px = player.x+s*(.577+.341*(1-k)**2), py = 1.013+.474*k, pz = player.z-.069;
    const a = Math.sin(Math.PI*k);
    b.stamp(Shape.Clasp,px,py,pz,.299,.173,0,amber,.87*a);
    b.stamp(Shape.Crystal,px,py,pz,.118,.183,.142*f,mint,.79*a);
    if (rich) b.stamp(Shape.Star,px-.048,py+.072,pz,.156,.22,t,bone,.61*a);
  }
}

function steps(b:InkBatch, x:number, z:number, t:number, rich:boolean):void {
  // 三折刻线从铜盘外侧合拢，留出中间的数字。
  for (let i = 0; i < 3; i++) {
    const a = TAU*i/3+.36*t;
    const dx = Math.sin(a), dz = Math.cos(a), r = 1.27-.563*t;
    for (const s of [-1,1]) {
      b.line(x+r*dx+s*.209*dz,.121,z+r*dz-s*.209*dx,x+(r-.208)*dx,.13,z+(r-.208)*dz,
        .017,.063,mint,.32*(1-t),bone,.7*(1-t));
    }
    if (rich) b.stamp(Shape.Star,x+r*dx,.193+t*.184,z+r*dz,.142,.213,t,mint,.76*(1-t));
  }
}

function passage(b:InkBatch, x:number, z:number, t:number, tone:number, arrive:boolean, rich:boolean):void {
  // 进入时两道短流卷向门心，落地时沿新地貌的色光朝外展开。
  const k = arrive ? t : 1-t;
  const n = rich ? 7 : 4;
  for (const side of [-1,1]) {
    for (let i = 0; i < n; i++) {
      const p = i/n, q = (i+1)/n;
      const a = k*2.21-p*1.72, c = k*2.21-q*1.72;
      const r = .38+.654*k, h = .232+.627*(1-k);
      const u = x+side*r*Math.cos(c), v = z+side*r*Math.sin(c);
      const a1 = (.63-.39*p)*(1-t);
      b.line(x+side*r*Math.cos(a),h+.304*p*p,z+side*r*Math.sin(a),u,h+.304*q*q,v,
        .067*(1-p),.067*(1-q),tone,a1,tone,a1);
      if (!i) b.stamp(Shape.Star,u,h,v,.177,.238,t,tone,.75*(1-t));
    }
  }
}

function coronation(b:InkBatch,x:number,z:number,t:number,rich:boolean):void {
  // 祭坛仅画三道向上抽离的印痕，守卫实体处另有登场反馈。
  for (let i = -1; i <= 1; i++) {
    const u = x+i*(.641+.48*t), v = z-1.297+.208*i*i;
    const h = .282+(1.128-.36*i*i)*t;
    const f = 1-t*t;
    b.line(u,.113,v,u,h,v,.013,.086,iris,.119*f,amber,.629*f);
    b.stamp(Shape.Crystal,u,h,v,.131,.226,i*t*.48,iris,.76*f);
    if (rich) b.stamp(Shape.Clasp,u,h,v,.244,.147,0,amber,.69*f);
  }
}

function fracture(b:InkBatch,x:number,z:number,t:number,rich:boolean):void {
  for (const s of [-1,1]) for (const q of [-1,1]) {
    const a = .069+t*.35, c = a+.32*(1-t*t);
    b.line(x+s*a,.148,z+q*a,x+s*c,.119,z+q*c,.093,.018,0xffaf68,.67*(1-t),0xf36a42,.5*(1-t));
    if (rich) b.stamp(Shape.Crystal,x+s*c,.212+t*.292,z+q*c,.081,.107,q*4*t,0xd9613e,.66*(1-t));
  }
}

export function cue(b:InkBatch, mark:Cue, t:number, tone:number, rich:boolean, player:{x:number;z:number}):void {
  const {x,z,kind} = mark;
  switch (kind) {
    case "cache": cog(b,x,z,t,rich); break;
    case "reward": reward(b,x,z,t,rich); break;
    case "trial": steps(b,x,z,t,rich); break;
    case "seal": seal(b,mark,t,rich,player); break;
    case "gate": passage(b,x,z,t,0x68c9fc,false,rich); break;
    case "arrive": passage(b,x,z,t,tone,true,rich); break;
    case "boss": coronation(b,x,z,t,rich); break;
    case "mistake": fracture(b,x,z,t,rich); break;
  }
}
