import type { InkBatch } from "./InkBatch";
import type { SpellFlight } from "./SpellFlight";

type View = Pick<InkBatch, "upY" | "upZ">;
type Mark = SpellFlight;

const SIDE = 32;
const MASK = SIDE - 1;

/**
 * 只给飞弹装饰估算画面上的局部密度。格宽等于当前最大直径，重叠的两枚必在同格或邻格。
 * 对远处坐标取模可复用固定格表，碰巧同桶的远点仍由精确距离剔除。
 */
export class FlightDensity {
  private readonly cells = new Int32Array(SIDE*SIDE);
  private links = new Int32Array(0);
  private heights = new Float64Array(0);

  measure(view:View, shots:readonly Mark[]): void {
    const n=shots.length;
    if (n>this.links.length) {
      this.links = new Int32Array(Math.max(32,n*2));
      this.heights = new Float64Array(this.links.length);
    }
    let radius=0, left=Infinity, right=-Infinity, low=Infinity, high=-Infinity;
    for(let i=0;i<n;i++){
      const p=shots[i], y=this.heights[i]=p.y*view.upY + p.z*view.upZ;
      p.overlap=p.headCopies=0;
      radius=Math.max(radius,p.reach);
      left=Math.min(left,p.x); right=Math.max(right,p.x);
      low=Math.min(low,y); high=Math.max(high,y);
    }
    if (!radius) return;
    const width=2*radius;
    // 小批和几乎全在原点的扇射直接两两判断，避免格表维护成本。
    if(n<32 || (right-left<=2*width && high-low<=2*width)){
      for(let i=1;i<n;i++){
        const mark=shots[i], x=mark.x,y=this.heights[i],r=mark.reach;
        for(let j=0;j<i;j++) add(mark,shots[j],x,y-this.heights[j],r);
      }
      return;
    }
    this.cells.fill(-1);
    for(let i=0;i<n;i++){
      const mark=shots[i], x=mark.x, y=this.heights[i], r=mark.reach;
      const cx=Math.floor(x/width), cy=Math.floor(y/width);
      for(let oy=-1;oy<=1;oy++){
        const row=((cy+oy)&MASK)*SIDE;
        for(let ox=-1;ox<=1;ox++){
          for(let j=this.cells[row+((cx+ox)&MASK)];j!==-1;j=this.links[j])
            add(mark,shots[j],x,y-this.heights[j],r);
        }
      }
      const cell=(cy&MASK)*SIDE+(cx&MASK);
      this.links[i]=this.cells[cell];
      this.cells[cell]=i;
    }
  }
}

// 飞弹权重恒为 1。一次配对同时更新双方，保留原来的平滑衰减曲线。
function add(mark:Mark, other:Mark, x:number, dy:number, r:number):void {
  const dx=other.x-x, span=r+other.reach;
  if(Math.abs(dx)>=span)return;
  if(dx===0 && dy===0 && mark.sameHead(other)) mark.headCopies++;
  const t=1-(dx*dx+dy*dy)/(span*span);
  if(t<=0)return;
  const weight=t*t;
  mark.overlap+=weight;
  other.overlap+=weight;
}
