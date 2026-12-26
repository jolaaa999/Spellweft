import { TAU } from "../../landmarks/metalwork";
import type { SiteView, TrialPad } from "../types";
import { colours } from "./herbarium";
import { brass, edge, gold, shadow, type Workshop, type XZ } from "./workshop";

const digits:readonly XZ[][] = [
  [[-.19,.146],[.024,.33],[.024,-.301]],
  [[-.207,.16],[-.166,.276],[.03,.33],[.184,.265],[.21,.115],[.14,.002],[-.215,-.292],[.222,-.292]],
  [[-.198,.267],[.043,.33],[.201,.243],[.174,.094],[.024,.003],[.211,-.09],[.186,-.243],[.028,-.324],[-.202,-.265]],
];

/** 独立盘位直接使用判定中心与半径，数字朝固定镜头。箭头、刻槽和叉号兼顾色觉差异。 */
function plate(w:Workshop,site:SiteView,pad:TrialPad,rich:boolean):void {
  const x = pad.x-site.x, z = pad.z-site.z, r = pad.radius;
  const f = w.floor;
  const next = pad.state === "next", wrong = pad.state === "wrong", lit = pad.state === "lit";
  const tint = next ? 0xffde65 : wrong ? 0xff443b : lit ? 0x72f5d0 : 0x95a5b4;
  const well = wrong ? 0x822331 : lit ? 0x206663 : next ? 0x925134 : 0x3d4158;
  const {stone} = colours[site.biome];
  const at = (u:number,v:number):XZ => [x+r*u,z+r*v];
  const radial = (a:number,k:number) => at(k*Math.sin(a),k*Math.cos(a));
  const d = Math.hypot(x,z) || 1, nx = x/d, nz = z/d;
  const start:XZ = [nx*.623,nz*.623], end:XZ = [x-r*nx,z-r*nz];
  f.stroke(start,end,.136,shadow,brass);
  f.stroke(start,end,.047,brass,tint);
  f.pool(x+.091,z-.081,r*1.401,r*1.31,.69);
  f.bezel(x,z,[[0,well],[.494*r,shadow],[.538*r,tint],[.58*r,brass],[.676*r,stone[0]],
    [.775*r,stone[2]],[.825*r,stone[1]],[.863*r,shadow],[.908*r,tint],[.965*r,tint],[r,shadow]],1,32);

  for (let i = 0; i < 8; i++) {
    const a = i*TAU/8;
    f.tile([radial(a,.54),radial(a-.11,.706),radial(a,.849),radial(a+.11,.706)],brass,i%2 ? stone[2] : tint);
    if (next && i%2 === 0) {
      f.tile([radial(a,.896),radial(a-.147,1.216),radial(a+.147,1.216)],brass,edge);
      if (rich) {
        const [u,v] = radial(a,1.129);
        w.motes.glint(u,.101,v,.114,tint);
      }
    }
  }
  // 一对低矮的铜销沿判定圆外侧落位，按下时沉入套筒。
  for (const s of [-1,1]) {
    const [cx,cz] = at(.733*s,.846);
    f.pool(cx+.032,cz-.065,.249,.218,.81);
    const pin = w.details.at(cx,0,cz);
    const h = lit ? .11 : next ? .323 : .189;
    pin.lathe([[.033,.173,shadow],[.098,.146,brass],[.115,.151,gold],[.121,.098,shadow],
      [h,.084,tint],[h+.039,.086,gold],[h+.052,0,tint]],.932,6);
    if (next) pin.jewel(0,h+.102,0,.074,.099,brass,edge);
  }
  const digit = digits[pad.order-1];
  if (digit) {
    for (let i = 1; i < digit.length; i++) {
      f.stroke(at(...digit[i-1]),at(...digit[i]),.105*r,next ? edge : tint,edge);
    }
    if (pad.order === 1) f.stroke(at(-.166,-.3),at(.174,-.3),.099*r,next ? edge : tint,edge);
  }
  if (wrong) {
    for (const s of [-1,1]) f.stroke(at(s*.491,-.464),at(-s*.491,.464),.118*r,0xb51739,tint);
  } else if (lit) {
    f.stroke(at(-.24,-.624),at(-.031,-.784),.094*r,0x37b7aa,edge);
    f.stroke(at(-.031,-.784),at(.228,-.531),.094*r,0x37b7aa,edge);
  }
  if (next) {
    w.shine.bezel(x,z,[[.56*r,tint,0],[.946*r,tint,.71],[1.272*r,tint,0]],1,32);
  }
}

export function trial(w:Workshop,site:SiteView,rich:boolean):void {
  const f = w.floor;
  for (const pad of site.pads ?? []) plate(w,site,pad,rich);
  const complete = site.status === "cleared";
  const tint = complete ? 0x72f5d0 : colours[site.biome].light;
  f.pool(.072,-.063,1.065,.924,.86);
  f.bezel(0,0,[[0,0x39617b],[.453,shadow],[.493,brass],[.545,gold],[.636,0x533141],[.713,brass],[.756,shadow]],1,16);
  for (let i = 0; i < 16; i++) {
    const a = i*TAU/16, x = Math.sin(a), z = Math.cos(a);
    f.stroke([x*.514,z*.514],[x*.67,z*.67],i%4 ? .026 : .067,brass,i%4 ? gold : edge);
  }
  // 旋针呈现已完成的整段路线比例，折返、需要驻足的半步均由视图给定。
  const needle = w.piece(0,0,.55,"compass");
  needle.tile([[0,-.236],[.107,.013],[0,.462],[-.107,.013]],gold,tint);
  needle.bezel(0,0,[[0,edge],[.066,tint],[.109,brass],[.151,gold]],1,8);
  needle.at().lathe([[.064,.113,brass],[.124,.104,gold],[.154,.077,tint],[.17,0,edge]],1,8);
  if (site.status === "ready") w.shine.pool(0,0,.989,.937,.39,tint);
}
