import { SPELLS } from "@spellweft/game-data";
import { hash2 } from "./noise";

type Branch = "barrage" | "trigger" | "lens" | "projectile" | "forge";
const tones = {
  fire: ["#230b25","#741529","#ff4210","#ffac28","#fff5ac"],
  ice: ["#07142f","#113b72","#188cef","#71e3ff","#e6ffff"],
  lightning: ["#190e3d","#421f6b","#9556ea","#ffd159","#ffffde"],
  poison: ["#051d28","#0c4937","#3da652","#c1ff4c","#ffffdb"],
  arcane: ["#100832","#371761","#9646eb","#ee88ff","#fff6fc"],
  barrage: ["#11113a","#4c2051","#fc5a39","#ffbd47","#fffbcb"],
  trigger: ["#190c30","#67205c","#e42870","#f386b2","#fffed9"],
  lens: ["#07162f","#103856","#1683a1","#59fbd7","#f6ffe3"],
  forge: ["#170e23","#52302e","#d07530","#fbc566","#fff3b2"],
  mana: ["#080f28","#172d74","#326de4","#64d6ff","#f6fffd"],
  regen: ["#062424","#15615b","#13b27f","#6affcd","#fffcca"],
} as const;
type Point = [number,number];
const TAU = Math.PI * 2;
const round = (a: number) => Math.round(a*10)/10;
const pair = (p: Point) => round(p[0]) + " " + round(p[1]);
const star = (x: number, y: number, radius: number) => {
  const r = round(radius), h = round(radius*.17);
  return `M${round(x)} ${round(y-r)}q0 ${r} ${r} ${r}q-${r} 0 -${r} ${r}q0 -${r} -${r} -${r}q${r-h} -${h} ${r} -${r}z`;
};

/** 从同一份法术表取形态、发数及弹道属性。纯矢量插图只在奖励变更时生成。 */
export function inscription(id: string) {
  const spell = id.startsWith("upgrade.spell.") ? SPELLS[id.slice(8)] : undefined;
  let seed = 31;
  for (const ch of id) seed = (seed*37+ch.charCodeAt(0)) & 65535;
  const h = (i: number, j: number) => hash2(i, j, seed);
  const gate = spell?.kind === "trigger";
  const cast = spell?.kind === "multicast";
  const lens = spell?.kind === "modifier";
  const shot = spell?.kind === "projectile";
  const mode: Branch = gate ? "trigger" : cast ? "barrage" : lens ? "lens" : shot ? "projectile" : "forge";
  const hue = shot ? spell.element : mode === "forge" ?
    id.endsWith(".mana") ? "mana" : id.endsWith(".regen") ? "regen" : id.endsWith(".castDelay") ? "fire" : "forge" : mode;
  const ink = tones[hue as keyof typeof tones] ?? tones.arcane;
  const radius = shot ? spell.radius : 0;
  const ring = cast && spell.formation?.kind === "ring";
  const parallel = cast && spell.formation?.kind === "parallel";
  const count = cast ? spell.drawCount + 1 : gate ? spell.payloadDraws : 1;
  const motion = (shot || lens || gate) ? spell.weave?.motion : undefined;
  const originX = lens ? 301 : gate ? 250 : mode === "forge" || ring ? 288 : shot ? 372 : 194;
  const originY = 116;
  const radius0 = mode === "forge" ? 81 : gate ? 68 : lens ? 57 : Math.round(31+radius*26);
  let stars = "", glints = "", ticks = "", rays = "", dust = "", runes = "", glow = "";
  const trails: string[] = [];
  const facets: string[] = [];
  const ribbons: string[] = [];
  const at = (theta: number, r: number): Point => [originX+Math.cos(theta)*r,originY+Math.sin(theta)*r];

  for (let i=0; i<144; i++) {
    const x = h(i,1)*576, y = h(i,2)*256;
    const r = .68+h(i,4)**6*3.8;
    stars += `M${round(x-r)} ${round(y)}h${round(2*r)}l-${round(r)} ${round(1.65*r)}z`;
    if(i%8===0)glints+=star(x,y,2.8+h(i,9)*7.6);
  }
  for (let i=0; i<84; i++) {
    const a = i*TAU/84+seed*.08;
    const near = radius0+29;
    ticks += "M"+pair(at(a,near))+"L"+pair(at(a,near+(i%7 ? i%3?3:7:15)));
    if (!(i%7)) {
      runes += "M"+pair(at(a-.044,near+22))+"L"+pair(at(a,near+12))+"L"+pair(at(a+.044,near+22))+"Z";
    }
    if (i%3===0) rays += "M"+pair(at(a,20))+"L"+pair(at(a,110+h(i,25)*265));
    if (i%4===0) glow += "M"+pair(at(a,125))+"Q"+pair(at(a-.05,70))+" "+pair(at(a+.23,23));
  }
  // 弹路由起点到散射点逐段取样。雷电细分成折线，回旋轨道与波动使用连续参数。
  if (mode !== "forge") {
    const start: Point = [gate || cast ? originX : 6, originY];
    if (gate || cast && !ring) trails.push(`M0 178Q105 165 ${originX} ${originY}`);
    for(let i=0;i<count;i++){
      const branch = i-(count-1)/2;
      const tip: Point = ring ? at(TAU*i/count-.95,113) : [
        gate || cast ? 513-8*Math.abs(branch) : shot ? originX : 530,
        cast || gate ? originY + branch*(count<3 ? 106 : 194/(count-1)) : shot ? originY : 80];
      let path = "";
      for(let k=0;k<=30;k++){
        const t=k/30;
        const wave = Math.sin(Math.PI*t);
        const x=start[0]+t*(tip[0]-start[0]);
        const bend = ring || parallel ? 0 : cast || gate ? (branch ? -12*branch : 5) : -47+96*h(1,31);
        const drift = motion==="wave" || motion==="helix" ? 42*Math.sin(TAU*t*1.65) :
          hue==="lightning" ? 87*(h(k,57)-.5) : 0;
        const y=start[1]+t*(tip[1]-start[1])+(bend+drift)*wave+(parallel ? (1-t)*(tip[1]-originY):0);
        path+=(k?"L":"M")+pair([x,y]);
        if(k>1&&k<30&&k%2===0) {
          const u=x+h(k,i+201)*8, v=y+(h(k,i+211)-.5)*62*wave;
          dust+="M"+pair([u,v])+"l"+round(-2-h(k,i+190)*9)+" "+round(h(k,i+191)*7-3.5);
        }
      }
      trails.push(path);
      glints+=star(tip[0],tip[1],ring?17:cast||gate?21:27);
      if (cast||gate) {
        const theta=Math.atan2(tip[1]-start[1],tip[0]-start[0]);
        const end=(a:number,r:number):Point=>[tip[0]+Math.cos(a+theta)*r,tip[1]+Math.sin(a+theta)*r];
        facets.push("M"+pair(end(0,24))+"L"+pair(end(2.7,27))+"L"+pair(end(Math.PI,9))+"L"+pair(end(-2.7,27))+"Z");
      }
    }
  }

  if (shot) {
    const blades = hue === "ice" ? 6 : hue === "poison" ? 5 : 8;
    for(let k=0;k<blades;k++){
      const a=TAU*k/blades+(hue==="ice" ? .13 : h(0,41)*2);
      const reach = (hue==="ice"?95:72)+h(k,42)*24;
      if(hue==="ice" || hue==="lightning"){
        facets.push("M"+pair(at(a-.6,8))+"L"+pair(at(a-.16,58))+"L"+pair(at(a,reach))+"L"+pair(at(a+.12,47))+"L"+pair(at(a+.35,18))+"Z");
        glow+="M"+pair(at(a,17))+"L"+pair(at(a,reach));
      }else{
        const arc=(hue==="fire" ? .92 : .65)*(k%2?1:.74);
        ribbons.push("M"+pair(at(a,14))+"Q"+pair(at(a+arc*1.7,reach*.6))+" "+pair(at(a+arc,reach))+
          "Q"+pair(at(a+arc*1.3,reach*.4))+" "+pair(at(a+.54,8))+"Z");
      }
    }
    if (hue==="fire"||hue==="poison"){
      for(let k=0;k<7;k++){
        const d=(k-3)*28;
        ribbons.push(`M${originX} 116C278 ${122-d} 160 ${70+d} ${10+Math.round(h(k,64)*155)} ${127+d}Q${232+k*3} ${154-d} ${originX} 116Z`);
      }
    }
  }
  if(gate){
    const n=spell.hook==="on-timer" ? 12 : spell.hook==="on-hit" ? 4 : 6;
    for (let i=0;i<n;i++) {
      const a=i*TAU/n;
      facets.push("M"+pair(at(a-.15,50))+"L"+pair(at(a,69))+"L"+pair(at(a+.15,50))+"L"+pair(at(a,35))+"Z");
    }
    if (spell.hook==="on-timer")glow+="M250 69V116L281 136";
  }
  if(lens || mode==="forge"){
    const n = lens ? (spell.homing ? 3 : 5) : id.endsWith("capacity") ? 6 : 4;
    for(let i=0;i<n;i++){
      const a = i*TAU/n + h(91,3)*.75;
      const pos = (k:number,r:number) => pair(at(a+k,r));
      facets.push("M"+pos(-.25,50)+"L"+pos(0,87)+"L"+pos(.25,50)+"L"+pos(0,14)+"Z");
      glow+="M"+pos(0,12)+"L"+pos(0,91);
    }
  }

  return { ink, mode, originX, originY, radius0, stars, ticks, runes, rays, glow, glints, trails, facets, ribbons, dust,
    tilt: Math.round(h(57,38)*50-25), hinge: lens || gate, charge: mode==="forge" || gate };
}
