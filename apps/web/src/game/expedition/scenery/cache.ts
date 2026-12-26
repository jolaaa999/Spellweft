import type { Point } from "../../forestGrowth";
import { TAU, type Relief } from "../../landmarks/metalwork";
import type { SiteView } from "../types";
import { colours } from "./herbarium";
import { brass, edge, gold, shadow, type Workshop } from "./workshop";

const half = .398, lip = .594, back = .899;
export const chestZ = back-half;

/** 左右各一枚锁轮。棘齿、内圈、销钉与斜伸的卡爪共享箱体批次。 */
function latch(b:Relief, light:number, spent:boolean):void {
  const pt = (i:number, r:number, d:number):Point => [
    .76+r*Math.sin(i*TAU/24),.366+r*Math.cos(i*TAU/24),d,
  ];
  for (let i = 0; i < 24; i++) {
    const r = i%3 === 0 ? .186 : .246;
    const u = (i+1)%3 === 0 ? .186 : .246;
    b.quad(pt(i,r,-.164),pt(i+1,u,-.164),pt(i+1,u,-.276),pt(i,r,-.276),shadow,brass);
    b.quad(pt(i,r,-.277),pt(i+1,u,-.277),pt(i+1,.147,-.282),pt(i,.147,-.282),gold,brass,i%2 ? .8 : 1);
    b.tri(pt(i,.148,-.282),pt(i+1,.148,-.282),[.76,.366,-.283],0x102134,0x6b5860);
  }
  b.jewel(.76,.366,-.3,.091,.11,brass,light);
  b.taper([[.85,.29,-.08,.069],[.99,.42,.019,.073],[1,.65,.033,.052],
    [spent ? 1.08 : .894,spent ? .73 : .79,.044,0]],0x372337,gold);
}

/** 弓盖、背板、铜箍和钥匙孔都以同一根后轴为局部原点。 */
function lid(b:Relief, tint:number, rich:boolean):void {
  const arc = (x:number, i:number, r = half):Point => [
    x,r*.87*Math.sin(i*Math.PI/10),-half-r*Math.cos(i*Math.PI/10),
  ];
  b.quad([-.7,0,0],[.7,0,0],[.7,0,-half*2],[-.7,0,-half*2],0x1c1527,0x643149);
  for (let i = 0; i < 10; i++) {
    const shine = .69+.33*Math.sin((i+.5)*Math.PI/10);
    b.quad(arc(-.7,i),arc(.7,i),arc(.7,i+1),arc(-.7,i+1),i%2 ? 0x442133 : 0x773129,0xd07842,shine);
    for (const s of [-1,1]) {
      b.tri(arc(s*.7,i),arc(s*.7,i+1),[s*.7,0,-half],0xb26438,0x492135);
      for (const [x,d] of [[.54,.145],[.076,.076]]) {
        b.quad(arc(s*x,i,.413),arc(s*(x+d),i,.413),arc(s*(x+d),i+1,.413),arc(s*x,i+1,.413),brass,gold,shine);
      }
      if (rich && i%3 === 1) b.jewel(...arc(s*.61,i,.414),.035,.035,brass,edge);
    }
  }
  for (const side of [-1,1]) {
    b.taper([[side*.06,.327,-.589,.056],[side*.248,.364,-.405,.072],[side*.456,.283,-.18,0]],brass,edge);
    b.quad([side*.665,-.008,-.78],[side*.578,-.008,-.78],[side*.578,-.008,-.024],[side*.665,-.008,-.024],gold,brass);
  }
  b.jewel(0,.347,-half,.164,.114,0x21596c,tint);
  b.jewel(0,-.015,-.806,.223,.249,brass,edge);
  b.jewel(0,-.006,-.883,.152,.168,0x573035,tint);
  b.jewel(0,.035,-.974,.048,.065,shadow,0x392036);
  b.tri([-.048,-.095,-.974],[.048,-.095,-.974],[0,.034,-.974],shadow);
}

export function cache(w:Workshop, site:SiteView, rich:boolean):void {
  const empty = site.status === "cleared";
  const glow = site.hazard ? 0xff5348 : empty ? 0x937568 : 0xffdc62;
  const palette = colours[site.biome];
  const box = w.piece(0,chestZ,1.01);
  const b = box.at();
  w.floor.pool(.105,.214,1.59,.98,.85);
  // 粗石架起箱脚，前面两排断齿暗示陷阱。未开时保留可通行的缺口。
  for (const side of [-1,1]) {
    const s = w.floor.at(0,0,0,side);
    for (let i = 0; i < 3; i++) {
      const x = .32+.297*i, z = -.42+.105*i;
      s.tri([x-.111,.063,z],[x+.122,.063,z],[x+.022,.063,z-.218],brass,empty ? shadow : glow);
    }
    w.floor.tile([[side*.12,-.154],[side*1.06,-.22],[side*1.28,.66],[side*.64,1.054],[side*.07,.88]],
      palette.stone[0],palette.stone[2]);
  }
  const corner = (i:number,y:number,k=1):Point => [(i===1||i===2 ? 1 : -1)*.7*k,y,(i<2 ? -1 : 1)*half*k];
  for (let i = 0; i < 4; i++) {
    const j = (i+1)%4;
    for (const [a,c,d,e] of [[.06,.148,shadow,brass],[.148,.207,brass,gold],[.207,.348,0x341a2a,0xa84529],
      [.348,.501,0x522331,0xb5532f],[.501,lip,0x703629,gold]]) {
      b.quad(corner(i,a),corner(j,a),corner(j,c),corner(i,c),d,e,i%2 ? .66 : 1);
    }
    b.quad(corner(i,lip),corner(j,lip),corner(j,lip,.8),corner(i,lip,.8),edge,brass);
    b.quad(corner(i,lip,.8),corner(j,lip,.8),corner(j,.18,.8),corner(i,.18,.8),0x782841,shadow);
  }
  b.quad(corner(0,.18,.8),corner(1,.18,.8),corner(2,.18,.8),corner(3,.18,.8),0x452035,shadow);
  for (const s of [-1,1]) {
    b.quad([s*.56,.134,-.41],[s*.683,.134,-.41],[s*.683,lip,-.41],[s*.56,lip,-.41],brass,gold);
    b.jewel(s*.622,.402,-.412,.034,.047,brass,edge);
    b.taper([[s*.109,.254,-.41,.028],[s*.35,.31,-.41,.035],[s*.48,.452,-.41,0]],brass,gold);
  }
  for (const s of [-1,1]) latch(box.at(0,0,0,s),glow,empty);
  if (!empty) {
    for (let i = 0; i < 9; i++) {
      const x = (i%3-1)*.297, z = (1-Math.floor(i/3))*.167;
      box.at(x,0,z).lathe([[.18,.174,brass],[.37+.032*(i%4),.148,glow],[.472,.081,edge],[.483,0,gold]],.79,7);
    }
    b.jewel(-.159,.466,-.096,.147,.112,0x145373,palette.light);
    w.shine.pool(0,-.26,1.46,.72,.49,glow);
    if (rich) for (let i = 0; i < 4; i++) {
      w.motes.glint(-.662+.45*i,.914+.19*(i%3),.109+.25*(i%2),.092,glow);
    }
  }
  lid(w.piece(0,back,.9,"lid",lip).at(),glow,rich);
}
