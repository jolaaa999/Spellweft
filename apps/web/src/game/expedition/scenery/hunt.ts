import { TAU } from "../../landmarks/metalwork";
import type { ExpeditionBiome, SiteView } from "../types";
import { colours } from "./herbarium";
import { brass, edge, gold, shadow, type Batch, type Workshop, type XZ } from "./workshop";

/** 图鉴里的踪迹直接落在猎场前沿。保留泥地与断口，正中留出站位。 */
function tracks(f:Batch, biome:ExpeditionBiome, tint:number):void {
  if (biome === "mine" || biome === "abyss") {
    let prev:XZ = [0,-.56];
    for (let i = 0; i <= 25; i++) {
      const t = i/25, a = t*(biome === "mine" ? 2.12 : .79)*TAU;
      const p:XZ = biome === "mine" ? [t*.81*Math.cos(a),-.54+.79*t*Math.sin(a)] :
        [t*1.86-.93,-.84+.38*Math.cos(a)];
      if (i) f.stroke(prev,p,.078,shadow,biome === "mine" ? brass : 0x765194);
      if (i%4 === 1) f.bezel(...p,[[0,edge],[.048,tint],[.088,brass],[.107,shadow]],1,7);
      prev = p;
    }
    return;
  }
  for (const s of [-1,1]) {
    const x = .37*s, z = -.68+.12*s;
    f.pool(x,z,.59,.62,.56);
    if (biome === "forest") {
      for (const q of [-1,1]) {
        f.tile([[x+q*.041,z-.19],[x+q*.162,z-.253],[x+q*.235,z-.07],[x+q*.085,z+.263]],
          0x8d633c,shadow);
      }
      f.tile([[x,z+.08],[x+.071,z+.307],[x+.234,z+.387],[x+.148,z+.17]],0x509955,tint);
    } else if (biome === "ice") {
      for (let i = -1; i <= 1; i++) {
        f.tile([[x-.057,z-.17],[x+.06,z-.21],[x+i*.264,z+.41-.13*Math.abs(i)]],shadow,tint);
      }
    } else if (biome === "fungal") {
      for (let i = 0; i < 10; i++) {
        const cx = s*(.118+.064*i), cz = z+.189*Math.sin(i*.75);
        f.bezel(cx,cz,[[0,edge],[i%3 ? .046 : .076,tint],[.103,brass,0]],.79,5);
      }
    } else {
      for (let i = 0; i < 3; i++) {
        const k = x+s*(i-1)*.254;
        f.tile([[k-.115,z],[k,z+.236],[k+.104,z+.058],[k,z-.213]],brass,shadow);
      }
    }
  }
}

function trophy(body:Batch, biome:ExpeditionBiome, tint:number):void {
  const b = body.at();
  if (biome === "ruins") {
    // 崩落的石钟架，短边可透视到空腔和悬垂的钟舌。
    for (const s of [-1,1]) {
      body.at(.55*s).lathe([[.24,.215,shadow],[.41,.175,brass],[.96,.126,0xa99776],
        [1.01,.177,brass],[1.14,.184,gold],[s < 0 ? 1.48 : 1.21,.147,0x99765a]],.86,5);
    }
    b.taper([[-.76,1.24,0,.117],[-.36,1.25,0,.128],[.62,1.16,0,.094],[.78,1.11,0,0]],0x462943,0xcaac76);
    b.lathe([[.548,.346,shadow],[.578,.391,gold],[.647,.366,brass],[.681,.312,edge],
      [.946,.219,0x835336],[1.054,.149,gold],[1.151,.06,brass]],.88,12);
    b.jewel(0,.479,-.031,.129,.168,brass,tint);
    b.taper([[.04,.98,-.201,.017],[-.084,.862,-.245,.027],[.036,.798,-.274,.017],[-.071,.58,-.354,0]],shadow,shadow);
    return;
  }
  if (biome === "ice") {
    // 斜插冰羽开出两排羽枝，顶尖和羽根厚度不同。
    b.taper([[-.29,.205,0,.088],[.179,1.22,0,.051],[.441,1.89,.028,0]],0x3e68a0,edge);
    for (let i = 0; i < 7; i++) {
      const x = -.234+.078*i, y = .352+.177*i;
      for (const s of [-1,1]) {
        const r = Math.sin((i+1)*Math.PI/8)*.273;
        b.taper([[x,y,-.012,.058],[x+.106+r*s,y+.177-r*.39*s,0,.093],
          [x+.163+r*1.22*s,y+.419-.086*s,.018,0]],s < 0 ? 0x4d81b5 : 0x336694,tint);
      }
    }
    return;
  }
  for (const s of [-1,1]) {
    const arm = body.at(0,0,0,s);
    if (biome === "forest") {
      arm.taper([[.061,.224,0,.162],[.375,.545,0,.112],[.504,.899,0,.081],[.472,1.267,.051,.039],[.626,1.55,.063,0]],
        0x45263a,0xda9e50);
      arm.taper([[.391,.693,0,.084],[.751,.894,-.011,.058],[.833,1.251,.018,0]],brass,edge);
      arm.taper([[.497,.963,0,.061],[.223,1.217,0,.048],[.065,1.22,0,0]],brass,gold);
      arm.jewel(.733,1.135,.022,.081,.113,0x2a713a,tint,.053);
    } else if (biome === "mine") {
      arm.taper([[.184,.216,0,.202],[.547,.491,0,.118],[.68,.838,0,.183],[.463,1.145,.016,0]],0x52273c,brass);
      arm.taper([[.629,.719,-.094,.117],[.43,.568,-.103,0]],brass,gold);
      arm.jewel(.67,.83,-.151,.083,.092,brass,tint);
    } else if (biome === "fungal") {
      arm.taper([[.139,.33,0,.063],[.576,.576,.016,.206],[.713,1.02,0,.162],
        [.661,1.306,.059,.092],[.41,1.508,.048,0]],0x592c78,tint);
      arm.taper([[.047,.901,-.06,.05],[.316,1.322,0,.029],[.346,1.473,0,0]],brass,gold);
      arm.jewel(.548,.804,-.187,.099,.14,0xd77383,edge);
    } else {
      arm.taper([[.042,.506,0,.174],[.327,.9,0,.214],[.671,1.062,.11,.193],
        [.894,.832,.205,.083],[.977,.482,.163,0]],0x321c52,tint);
      arm.jewel(.641,1.061,-.099,.072,.098,0x7142b3,edge);
    }
  }
  if (biome === "mine") {
    for (let i = 0; i < 5; i++) {
      const h = .369+.205*i, r = .357-.056*i;
      b.lathe([[h,r*.83,shadow],[h+.07,r,gold],[h+.137,r,brass],[h+.245,r*.63,tint]],.9,7);
    }
  } else {
    b.jewel(0,.814,0,.31,.489,brass,gold);
    b.jewel(0,.828,-.112,.224,.344,0x354058,tint);
    b.jewel(0,.873,-.228,.091,.184,0xf4b847,edge);
  }
}

export function hunt(w:Workshop,site:SiteView,rich:boolean):void {
  const { stone, light } = colours[site.biome];
  const raised = site.status === "ready" || site.status === "locked";
  const tint = site.status === "ready" ? light : site.status === "active" ? 0xff9155 : 0x84766a;
  const rz = 1.04;
  w.floor.pool(.103,rz-.175,1.292,.732,.89);
  for (const s of [-1,1]) {
    const f = w.floor;
    f.tile([[s*.81,1.116],[s*1.58,.363],[s*1.37,-.36],[s*1.211,.194]],stone[0],stone[2]);
    f.tile([[s*1.55,.614],[s*1.438,-.177],[s*1.048,-1.21],[s*1.348,-.098]],brass,gold);
    f.tile([[s*1.126,-.665],[s*.898,-1.356],[s*.439,-1.709],[s*.787,-1.298]],brass,tint);
  }
  tracks(w.floor,site.biome,tint);
  for (let i = 0; i < site.rank; i++) {
    const x = (i-(site.rank-1)*.5)*.364;
    w.floor.tile([[x-.15,.307],[x,.537],[x+.15,.307],[x,.095]],brass,tint);
  }
  const body = w.piece(0,rz,1.01);
  body.at().lathe([[.02,.81,shadow],[.127,.861,stone[1]],[.186,.799,stone[2]],
    [.218,.762,brass],[.246,.744,gold],[.253,0,shadow]],.57,9);
  if (!raised) return;
  trophy(body,site.biome,tint);
  if (site.status === "ready") {
    w.shine.pool(0,.295,1.012,.508,.32,tint);
    if (rich) for (let i = 0; i < 5; i++) {
      const a = i*TAU/5;
      w.motes.glint(Math.sin(a)*.73,.97+.43*Math.cos(a),rz-.266,.091,tint);
    }
  }
}
