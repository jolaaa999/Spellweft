import { Form, TAU, bronze, gold, type Paint, type P } from "../../landmarks/realmForm";
import { hash2 } from "../../noise";
import type { ExpeditionBiome } from "../types";
import type { Batch } from "./workshop";

type Palette = { stone:Paint; bud:Paint; light:number };
export const colours:Record<ExpeditionBiome, Palette> = {
  forest:{stone:[0x1a2533,0x506664,0xa0a679,"stone"],bud:[0x083a40,0x398e61,0xc1db60,"leaf"],light:0x82f6ac},
  mine:  {stone:[0x20182b,0x64515c,0xa28476,"stone"],bud:[0x592c48,0xc75729,0xffcf68,"crystal"],light:0xffad54},
  fungal:{stone:[0x162039,0x405a78,0x748daa,"stone"],bud:[0x2f2053,0xa84ba1,0xffaecb,"leaf"],light:0xff87c7},
  ice:   {stone:[0x183050,0x507da0,0x9acabf,"ice"],bud:[0x284575,0x65c5f3,0xdffbff,"ice"],light:0x95eeff},
  ruins: {stone:[0x341e36,0x896350,0xc7b994,"stone"],bud:[0x123850,0x217f78,0x6ed9b2,"leaf"],light:0xffe088},
  abyss: {stone:[0x121227,0x4e3762,0x8b699f,"stone"],bud:[0x241c3b,0x893ec2,0xea93fa,"crystal"],light:0xd89bff},
};
const snow:Paint = [0x687cad,0xadcfeb,0xffffff,"ice"];
const petal:Paint = [0xa55b25,0xfcb543,0xffef9b,"leaf"];
const pearl:Paint = [0x377076,0x92e3d6,0xfff7cf,"crystal"];

// 模板只含群系局部形状和烘焙遮光，不持有 Scene、网格、材质或游戏状态。
const flora = new Map<ExpeditionBiome, Form>();

function sprig(biome:ExpeditionBiome):Form {
  const m = new Form(0);
  const {stone,bud} = colours[biome];
  m.spin([0,0,0],[[0,.22,stone],[.115,.24,stone],[.22,.145,stone,.04]],6,.18,.75);
  m.spin([-.24,0,-.06],[[0,.12,stone],[.085,.11,stone],[.11,.08,stone]],5,.18,.76);

  if (biome === "fungal") {
    for (let i = 0; i < 3; i++) {
      const x = [-.105,.172,-.216][i], z = [.058,-.09,-.122][i], h = .53-.128*i, r = .38*h;
      m.sweep([[x*.8,0,z],[x*.61,h*.48,z],[x,h,z]],[r*.38,r*.21,r*.34],pearl,5);
      m.spin([x,h,z],[[-r*.26,r*.33,pearl],[0,r,pearl],[r*.25,r*.94,bud],[r*.77,r*.38,bud,r*.21]],8,.07);
      for (const s of [-1,1]) {
        m.spin([x+r*s*.32,h+r*.55,z-r*.4],[[0,r*.17,pearl],[r*.145,r*.1,pearl]],4);
      }
    }
  } else if (biome === "ice" || biome === "mine") {
    for (let i = 0; i < 5; i++) {
      const a = i*TAU/5, h = i === 1 ? .66 : .24+.21*m.noise(i);
      const tip:P = [.325*Math.cos(a),h,.245*Math.sin(a)];
      m.shard([0,.035,0],tip,i === 1 ? .141 : .083,bud);
      if (biome === "mine") m.shard([0,.06,0],[tip[0]*1.08,h*.53,tip[2]*1.06],.052,gold,4);
    }
    if (biome === "ice") m.spin([.052,0,-.084],[[.065,.246,snow],[.171,.17,snow]],7,.12,.66);
  } else if (biome === "abyss") {
    for (const s of [-1,1]) {
      const h = s < 0 ? .59 : .38;
      m.sweep([[0,.071,0],[s*.172,h*.45,0],[s*.25,h*.86,.012],[s*.177,h,.024],[s*.115,h*.84,.06]],
        [.087,.064,.047,.032,.012],bud,6);
      m.shard([s*.12,h*.71,.05],[s*.13,h*.9,.07],.044,pearl,4);
    }
    m.shard([0,.105,-.152],[.068,.385,-.254],.079,bud);
  } else {
    if (biome === "ruins") {
      m.block([0,.09,.025],.163,.34,.117,stone,.91,.045);
      m.block([0,.281,.023],.178,.056,.128,bronze,.94);
      m.shard([0,.208,-.113],[0,.402,-.112],.053,gold,4);
    }
    // 成对折叶有独立的向光脊与阴面，断碑下只长短藤。
    for (let i = 0; i < 7; i++) {
      const a = i*2.399, u = Math.cos(a), v = Math.sin(a), r = .24+.16*m.noise(i);
      const h = biome === "ruins" ? .165 : .31+.23*m.noise(23+i);
      const root:P = [0,.053,0], mid:P = [u*r*.58,h*.85,v*r*.58], tip:P = [u*r,h*.76,v*r];
      for (const s of [-1,1]) {
        const e:P = [mid[0]+v*.072*s,mid[1]-.084,mid[2]-u*.072*s];
        m.panel(bud,[root,e,mid],[.31,.82,1.09],[v*s,.76,-u*s]);
        m.panel(bud,[mid,e,tip],[1.09,.82,1.22],[v*s,.88,-u*s]);
      }
    }
    if (biome === "forest") {
      m.strut([0,.075,0],[.084,.456,-.06],.021,.009,bud);
      for (let i = 0; i < 5; i++) {
        m.shard([.084,.427,-.06],[.084+.109*Math.cos(i*TAU/5),.509,-.06+.089*Math.sin(i*TAU/5)],.039,petal,4);
      }
    }
  }
  return m;
}

export function verge(floor:Batch, solid:Batch, biome:ExpeditionBiome,
  x:number, z:number, seed:number, rich:boolean):void {
  const palette = colours[biome];
  const template = flora.get(biome) ?? sprig(biome);
  flora.set(biome,template);
  const a = TAU*hash2(seed,17,5931);
  const scale = .81+.22*hash2(seed,29,5941);
  template.emit(solid,[x,.024,z],a,scale);
  floor.pool(x+.044,z-.054,.59,.345,.64);
  for (let i = 0; i < (rich ? 7 : 3); i++) {
    const angle = a+i*2.39;
    const cx = x+Math.cos(angle)*(.38+.31*hash2(i,seed,5945));
    const cz = z+Math.sin(angle)*(.31+.21*hash2(i,seed,5947));
    const r = .047+.091*hash2(i,seed,5949);
    floor.tile([[cx-r,cz],[cx-.53*r,cz+r*.7],[cx+r*.94,cz+r*.28],[cx+r*.42,cz-r*.54]],
      palette.stone[0],i%3 ? palette.stone[2] : palette.bud[2],.89);
  }
}
