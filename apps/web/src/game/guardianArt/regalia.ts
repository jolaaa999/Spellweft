import { BoundingInfo, Vector3, VertexBuffer } from "../../render/runtime";
import type { ExpeditionBiome } from "../expedition/types";
import { eliteInfo } from "../expedition/elites";
import { basalt, brass, edge, gilt, type Foundry, type Part, type Point } from "./foundry";

/** 三个铰链分别对应第一、二、三站。基座与冠叶使用同一金属材质。 */
export interface Vane {
  x: number; y: number; side: number;
  stones: number; blade: number; enamel: number; end: number;
}

/** 冠叶按铰链局部坐标锻造。前后两层棱镜包住铜质脊，侧面露出蓝绿锈带。 */
export function forgeVane(m: Foundry, x: number, y: number, stones: number): Vane {
  const blade = m.count;
  const side = Math.sign(x);
  const p = (u: number, h: number, d: number): Point => [x + u, y + h, .41 + d];
  const rim = [p(0,0,0),p(-.205,.35,0),p(-.243,.52,0),
    p(-.136,.57,0),p(0,1.04,0),p(.136,.57,0),p(.243,.52,0),p(.205,.35,0)];
  for (const face of [-1,1]) {
    m.relief(gilt, p(0,.492,.177*face), rim, face === -1 ? .99 : .8);
    // 两道向外挑起的倒钩。后掠弧面从侧面也能读出开合。
    for (const a of [-1,1]) {
      const lip = [p(.138*a,.21,.02),p(.203*a,.46,.035),
        p(.349*a,.655,.142),p(.291*a,.36,.088)];
      m.relief(face === a ? brass : edge, p(.238*a,.389,.058+.073*face), lip);
    }
  }
  const enamel = m.count;
  for (const face of [-1,1]) {
    const k = (u:number,h:number,d:number) => p(u,h,d*face);
    m.relief(basalt, k(0,.512,.203), [
      k(0,.232,.1),k(-.137,.475,.114),k(0,.866,.074),k(.137,.475,.114),
    ],1);
  }
  return { x, y, side, stones, blade, enamel, end:m.count };
}

type Shoulder = { start:number; end:number; side:number };
export interface Hinges { crown:Vane[]; plates:Shoulder[] }

/** 与图鉴使用同一域色。保留切面的明度，不把晶体染成纯色块。 */
function illuminate(out:Float32Array, paint:Float32Array, from:number, end:number, tone:number, power:number) {
  const r = tone >> 16, g = tone >> 8 & 255, b = tone & 255;
  for (let i=from*4; i<end*4; i+=4) {
    const light = .28+.75*Math.max(paint[i],paint[i+1],paint[i+2]);
    const white = Math.max(0, light-.85)*1.2 + Math.max(0, power-1)*.24;
    const l = light * power / 255;
    out[i] = Math.min(1,white + l*r);
    out[i+1] = Math.min(1,white + l*g);
    out[i+2] = Math.min(1,white + l*b);
  }
}

const pigments = new Map<ExpeditionBiome,number>();
function pigment(biome: ExpeditionBiome | undefined, phase:number):number {
  if (!biome) return phase <= 1 ? 0x56e8ff : phase === 2 ? 0xff8350 : 0xffd766;
  let value = pigments.get(biome);
  if (value === undefined) {
    value=Number.parseInt(eliteInfo(biome).color.slice(1),16);
    pigments.set(biome,value);
  }
  return value;
}

/** 只在开合或换色时上传。位置由初始铰链一次求得，重复渲染和读档不积累偏差。 */
export class Regalia {
  private readonly rest:Float32Array;
  private readonly xyz:Float32Array;
  private readonly colours:Float32Array;
  private readonly inks=[-1,-1,-1];
  private lightKey=-1;
  private opening=-1;
  private drawIn=-1;
  private strike=-1;

  constructor(private readonly armour:Part,private readonly hinges:Hinges) {
    const mesh = armour.mesh;
    this.rest=new Float32Array(mesh.getVerticesData(VertexBuffer.PositionKind)!);
    this.xyz=this.rest.slice();
    this.colours=armour.palette(false).slice();
    mesh.setVerticesData(VertexBuffer.PositionKind,this.xyz,true,3);
    mesh.setBoundingInfo(new BoundingInfo(new Vector3(-2.4,-.65,-1.2),new Vector3(2.4,3.4,1.8)));
  }

  get extension() { return Math.max(0,this.opening); }
  get guard() { return this.drawIn; }

  colour(route:readonly ExpeditionBiome[]|undefined,phase:number,source:ExpeditionBiome|undefined,broken:boolean) {
    const active=source ? route?.indexOf(source) ?? -1 : -1;
    const key=phase*16+(active+1)*2+Number(broken);
    let dirty=this.lightKey!==key;
    for(let i=0;i<this.hinges.crown.length;i++){
      const ink=pigment(route?.[i],phase);
      if (ink!==this.inks[i]) dirty=true;
      this.inks[i]=ink;
    }
    if (!dirty) return;
    this.lightKey=key;
    const paint=this.armour.palette(phase>=2);
    this.colours.set(paint);
    for(let i=0;i<this.hinges.crown.length;i++) {
      const v=this.hinges.crown[i];
      const gain=broken ? .38 : active===i ? 1.62 : active!==-1 ? .65 : phase===3 ? 1.2 : 1;
      illuminate(this.colours,paint,v.stones,v.blade,this.inks[i],gain);
      illuminate(this.colours,paint,v.enamel,v.end,this.inks[i],gain*1.12);
    }
    this.armour.mesh.updateVerticesData(VertexBuffer.ColorKind,this.colours,false);
  }

  /** 开合量 0 到 2。先展开双翼，再升起中央星冠。护盾破裂时两侧下坠。 */
  set(open:number,brace:number,source:number):void {
    if (open===this.opening && brace===this.drawIn && source===this.strike) return;
    this.opening=open;
    this.drawIn=brace;
    this.strike=source;
    const wide=Math.min(1,open), tall=Math.max(0,open-1);
    const from=this.rest, out=this.xyz;
    for(let k=0;k<this.hinges.crown.length;k++) {
      const v=this.hinges.crown[k];
      const focus=k===source?1:0;
      const length=v.side ? .17+.76*wide+.22*tall : .22+.128*wide+.84*tall;
      const extent=(length+.18*focus)*(1-.38*Math.max(0,-brace));
      const width=.62+.24*wide+.19*tall;
      const angle=v.side*(.65+.36*wide-.20*tall);
      const c=Math.cos(angle),s=Math.sin(angle);
      // 后仰的中央冠和略向前垂的两翼，在倾斜视角仍有明确负形。
      const lean=v.side ? -.22-.30*wide+.09*v.side : .17+.61*tall;
      const f=Math.sin(lean), g=Math.cos(lean);
      for(let i=v.blade*3;i<v.end*3;i+=3) {
        const u=(from[i]-v.x)*width, h=(from[i+1]-v.y)*extent, d=(from[i+2]-.41)*width;
        const rise=h*g-d*f;
        out[i]=v.x+u*c+rise*s;
        out[i+1]=v.y-u*s+rise*c;
        out[i+2]=.41+h*f+d*g;
      }
    }
    for(const plate of this.hinges.plates) {
      for(let i=plate.start*3;i<plate.end*3;i+=3) {
        out[i]=from[i]+plate.side*(.058*open-.084*brace);
        out[i+1]=from[i+1]+.066*open+.116*brace;
        out[i+2]=from[i+2]-.108*Math.max(0,brace);
      }
    }
    this.armour.mesh.updateVerticesData(VertexBuffer.PositionKind,out,false);
  }
}
