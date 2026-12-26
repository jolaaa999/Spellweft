/** 双人构图只平移现有镜头，保留水平方向、俯角和瞄准投影。
 * 用视锥上下沿反算地面上的可用区间，先留玩家走位，再纳入守卫的头和脚。 */
interface Axis { value:number; velocity:number }
const clamp=(v:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,v));
const smooth=(u:number)=>u*u*(3-2*u);
function approach(axis:Axis,target:number,dt:number) {
  const k=6.9, t=Math.min(.1,dt);
  const delta=axis.value-target;
  const impulse=axis.velocity+k*delta;
  const fall=Math.exp(-k*t);
  axis.value=target+(delta+t*impulse)*fall;
  axis.velocity=(axis.velocity-k*impulse*t)*fall;
  if (Math.abs(axis.velocity)<.0001 && Math.abs(axis.value-target)<.0001) {
    axis.value=target;
    axis.velocity=0;
  }
}
export class DuelFrame {
  readonly x: Axis={value:0,velocity:0};
  readonly z: Axis={value:0,velocity:0};
  readonly scale: Axis={value:1,velocity:0};

  set(x:number,z:number,scale:number,dt:number,snap:boolean) {
    if (snap) {
      this.x.value=x; this.z.value=z; this.scale.value=scale;
      this.x.velocity=this.z.velocity=this.scale.velocity=0;
    } else if (dt>0) {
      approach(this.x,x,dt);
      approach(this.z,z,dt);
      approach(this.scale,scale,dt);
    }
  }

  update(dx:number,dz:number,focusY:number,offset:{y:number;z:number},fov:number,aspect:number,dt:number,snap:boolean) {
    const distance=Math.hypot(dx,dz);
    const reveal=smooth(clamp((distance-3)/7,0,1)) * smooth(clamp((27-distance)/8,0,1));
    if (!reveal) { this.set(0,0,1,dt,snap);return; }
    const depth=Math.hypot(offset.y,offset.z);
    const c=-offset.z/depth, s=offset.y/depth;
    const tan=Math.tan(fov*.5);
    const wide=tan*Math.max(.6,aspect);
    let x=0,z=0;
    // 在某个距离下，人物上沿与地面同时落入各自的安全区间。
    function fits(scale:number) {
      const plane=scale*depth;
      const top=(h:number,margin:number)=>(h*c-margin*tan*(plane-h*s))/(s-margin*tan*c);
      const bottom=(margin:number)=>(margin*tan*(plane+focusY*s)-focusY*c)/(s+margin*tan*c);
      const pMin=top(2.32-focusY,.54), pMax=bottom(.45);
      const bMin=dz+top(3.55-focusY,.63), bMax=dz+bottom(.695);
      const low=Math.max(pMin,bMin), high=Math.min(pMax,bMax);
      z=clamp(clamp(dz*(dz<0 ? .43 : .31),low,high),pMin,pMax);
      const near=Math.max(0,wide*.39*(plane-z*c-(2.32-focusY)*s));
      const far=Math.max(0,wide*.81*(plane+(dz-z)*c-(3.55-focusY)*s)-1.7);
      x=clamp(clamp(dx*.28,dx-far,dx+far),-near,near);
      return low<=high && Math.abs(dx)<=near+far;
    }
    let scale=1;
    if (!fits(1)) {
      let low=1,high=1.31;
      for (let i=0;i<6;i++) {
        const mid=.5*(low+high);
        if (fits(mid)) high=mid;
        else low=mid;
      }
      scale=high;
      fits(scale);
    }
    this.set(x*reveal,z*reveal,1+(scale-1)*reveal,dt,snap);
  }
}
