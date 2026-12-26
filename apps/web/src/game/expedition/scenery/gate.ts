import { TAU, type Relief } from "../../landmarks/metalwork";
import type { ExpeditionView, SiteView } from "../types";
import { colours } from "./herbarium";
import { brass, edge, gold, shadow, type Workshop } from "./workshop";

function wing(b:Relief, tint:number):void {
  b.taper([[0,.189,0,.255],[.155,.571,.054,.211],[.219,1.081,.143,.124],
    [.174,1.352,.197,.087],[-.039,1.805,.255,0]],0x382442,0x986195);
  for (let i = 0; i < 3; i++) {
    const h = .481+.207*i, reach = .48-.069*i;
    b.taper([[.053,h,0,.146],[reach*.66,h+.224,.12,.195],
      [reach,h+.535,.199,.123],[reach-.017,h+.829,.291,0]],0x382142,0xad81c6);
    b.taper([[.011,h,-.12,.053],[reach*.62,h+.18,-.069,.07],
      [reach,h+.521,.082,.052],[reach-.017,h+.829,.291,0]],brass,gold);
    b.jewel(reach*.722,h+.319,-.079,.051,.096,0x944f99,tint,.032);
  }
  // 倒悬长翎，中央始终留出通行缺口。
  b.taper([[.091,.873,.03,.203],[-.094,1.285,.153,.202],[-.336,1.613,.21,.091],
    [-.487,1.723,.243,0]],0x75414c,edge);
  b.jewel(-.164,1.369,.028,.107,.183,0x756182,tint,-.029);
  b.jewel(0,.764,-.16,.22,.463,brass,edge);
  b.jewel(0,.784,-.228,.149,.308,0x572758,tint);
}

function arch(b:Relief, tint:number):void {
  b.taper([[0,.213,0,.229],[.089,.686,.066,.175],[.067,1.107,.141,.125],
    [-.174,1.465,.171,.107],[-.427,1.627,.243,0]],0x1e2539,0x658999);
  b.taper([[0,.387,-.109,.104],[.105,.793,-.111,.059],[.082,1.159,.018,.062],
    [-.157,1.495,.101,.04],[-.427,1.627,.243,0]],brass,gold);
  b.taper([[.029,.682,0,.075],[.317,1.086,0,.164],[.297,1.438,.06,0]],0x325869,tint);
  b.taper([[-.236,1.485,.165,.021],[-.236,1.073,.165,.011]],brass,edge);
  b.jewel(-.236,.993,.165,.087,.138,0x437172,tint);
  b.jewel(.038,.638,-.189,.162,.294,brass,edge);
  b.jewel(.038,.638,-.256,.105,.191,0x1d4552,tint);
}

/** 用同一批透明顶点画立起的门洞。透光的心、镂空金沿、浮动猎印都有各自的深度。 */
function threshold(w:Workshop, relay:boolean, tint:number, seals:number, rich:boolean) {
  const {floor,shine,motes}=w;
  const r=relay ? .83 : 1.27,cy=relay?1.13:1.69,depth=.44;
  const pt=(a:number,d:number)=>{
    const h=Math.cos(a)*d*r;
    return [Math.sin(a)*d*r,cy+h,depth+.52*h] as const;
  };
  const band=(inner:number,outer:number,left:number,right:number,alpha:number,to:number,
    start=0,arc=TAU,n=rich?54:30,verticalOffset=0)=>{
    let prev=-1;
    for(let i=0;i<=n;i++){
      const a=start+arc*i/n,p=pt(a,inner),q=pt(a,outer);
      const k=shine.vertex(p[0],p[1]+verticalOffset,p[2],left,1,alpha);
      shine.vertex(q[0],q[1]+verticalOffset,q[2],right,1,to);
      if(i>0)shine.indices.push(prev,k,k+1,k+1,prev+1,prev);
      prev=k;
    }
  };
  floor.bezel(0,0,[[1.22*r,brass,.06],[1.33*r,0x19132f,.68],[1.36*r,gold,.96],
    [1.41*r,0x342436,.86],[1.48*r,tint,.48],[1.74*r,tint,0]],.92,40);
  shine.pool(0,.28,r*1.92,r*1.53,.46,tint);
  band(.001,.6,0x171639,0x1b2f52,.94,.76);
  band(.6,.91,0x1b2f52,tint,.76,.81);
  band(.91,.968,tint,edge,.82,.98);
  band(.968,1.015,edge,tint,.98,.97);
  band(1.015,1.33,tint,tint,.71,0);
  band(1.07,1.103,brass,gold,.85,.94);
  const divisions=relay?8:12;
  for(let i=0;i<divisions;i++){
    const a=TAU*i/divisions;
    band(.74,.756,tint,edge,.04,.88,a,.33,5,.008);
    band(1.13,i%3===0?1.25:1.2,edge,tint,.93,.3,a,.027,1,.009);
    if(!relay){
      band(.41,.426,0x9267de,edge,.13,.78,a,.362,4);
      band(.28,.71,0x7856c6,tint,.08,.57,a,.02,1);
    }
    if(rich) {
      const p=pt(a+.21,i%2 ? .84 : 1.24);
      motes.glint(p[0],p[1],p[2]-.047,.046+(i%3)*.028,i%2?edge:tint);
    }
  }
  const facet=(x:number,y:number,z:number,width:number,h:number,tone:number,inside:number)=>{
    const k=motes.vertex(x,y,z-.09,inside,1,1);
    for(const [dx,dy,light] of [[0,h,1.08],[width,0,.65],[0,-h,.83],[-width,0,1]]){
      motes.vertex(x+dx,y+dy,z+.48*dy,tone,light,1);
    }
    for(let i=0;i<4;i++)motes.indices.push(k,k+1+i,k+1+(i+1)%4);
  };
  facet(0,cy,depth-.105,r*.275,r*.486,brass,edge);
  facet(0,cy,depth-.165,r*.201,r*.38,tint,0x37284d);
  motes.glint(0,cy,depth-.293,r*.193,edge);
  if(!relay){
    // 三颗猎印从地面印槽升到拱顶，玩家贴近时也能看到开启条件。
    for(let i=0;i<3;i++){
      const [x,y,z]=pt((i-1)*.546,1.092);
      facet(x,y,z-.13,.162,.235,i<seals?gold:brass,i<seals?edge:shadow);
    }
  }
}

export function gate(w:Workshop, site:SiteView, frame:ExpeditionView, rich:boolean):void {
  const relay = site.destination !== undefined;
  const {stone} = colours[site.biome];
  const ready = site.status === "ready";
  const folded = site.status === "active" || site.status === "cleared";
  const signal = site.destination ? colours[site.destination].light : 0xe9a4ff;
  const tint = ready ? signal : 0x87819b;
  // 主体收进布局保证的左右格（各一米），背部落在北侧的两格。
  const x = relay ? .956 : 1, z = relay ? .325 : .368;
  const width = relay ? .84 : .774;
  const f = w.floor;
  f.pool(.093,.129,x+.814,1.56,.63);
  for (const s of [-1,1]) {
    f.tile([[s*.12,.549],[s*x,1.289],[s*(x+.38),.513],[s*.47,-.477]],stone[0],stone[2]);
    f.pool(s*x+.144,z-.243,.813,.734,.89);
    const b = w.piece(s*x,z,relay ? .412 : .449).at(0,0,0,s*width);
    b.lathe([[.02,.487,shadow],[.157,.548,stone[1]],[.191,.524,stone[2]],
      [.205,.484,brass],[.246,.482,gold],[.321,.401,stone[1]],[.328,0,shadow]],.819,8);
    if (!folded) {
      if (relay) arch(b,tint);
      else wing(b,tint);
    }
    if (ready) {
      w.shine.pool(s*x,z-.4,.629,.431,.43,signal);
      if (rich) w.motes.glint(s*(x+.029),.78,z-.378,.118,signal);
    }
  }

  if (relay) {
    // 中继门地面画向北消失的阶梯，目的地的色光从两根门簪垂落。
    for (let i = 0; i < 4; i++) {
      const r = .884-.096*i, dz = -1.11+.497*i;
      for (const s of [-1,1]) {
        f.tile([[0,dz],[s*r,dz-.23],[s*r*.88,dz+.024],[0,dz+.341]],stone[0],stone[1]);
        f.stroke([0,dz+.25],[s*r*.84,dz-.021],.074,brass,i === 3 ? gold : tint);
      }
    }
  } else {
    // 王冠地镶与守卫同用紫金。猎印宝石的槽数和已点亮数均取当前冒险。
    for (let i = 0; i < 8; i++) {
      const a = i*TAU/8, r = i%2 ? .821 : 1.127;
      f.tile([[0,0],[.454*Math.sin(a-.66),.454*Math.cos(a-.66)],
        [r*Math.sin(a),r*Math.cos(a)],[.454*Math.sin(a+.66),.454*Math.cos(a+.66)]],
        0x372341,i%2 ? brass : 0xa072ab);
      f.stroke([.382*Math.sin(a),.382*Math.cos(a)],[(r-.093)*Math.sin(a),(r-.093)*Math.cos(a)],.069,brass,tint);
    }
    f.bezel(0,0,[[0,tint],[.203,0x64467c],[.264,edge],[.314,brass],[.37,shadow]],1,8);
    for (let i = 0; i < frame.required; i++) {
      const u = (i-(frame.required-1)*.5)*Math.min(.646,2.64/frame.required), v = -1.354+.27*u*u;
      const got = i < frame.seals;
      f.bezel(u,v,[[0,got ? edge : shadow],[.142,got ? signal : 0x463354],[.166,shadow],
        [.201,got ? gold : 0x927366],[.255,shadow]],1,6);
      if (got && rich && !folded) w.motes.glint(u,.096,v,.105,gold);
    }
  }
  if(ready)threshold(w,relay,signal,frame.seals,rich);
  if (ready && rich) {
    for (let i = 0; i < 5; i++) {
      w.motes.glint(Math.sin(1.556*i)*.532,.222+.288*i,z+.16*Math.cos(i),i%2 ? .111 : .066,tint);
    }
  }
}
