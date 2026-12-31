import type { Tuft } from "./layout";

/** 处理的是这两次模拟采样间实际走过的线段，不用朝向推算位移。
 * 根部不变，只计算每撮叶尖的侧向偏转。受压快、松开慢，回程略有过冲。
 */
export function partGrass(roots: readonly Tuft[], ax:number, az:number, bx:number, bz:number,
    dash:boolean, dt:number, still:boolean):boolean {
  if (!still && !(dt>0)) return false;
  const dx=bx-ax,dz=bz-az;
  const d2=dx*dx+dz*dz;
  const travel=Math.sqrt(d2);
  const steps=Math.ceil(Math.min(.09,dt)*90);
  const h=steps ? Math.min(.09,dt)/steps : 0;
  const sweep=travel>.0001 ? (dash ? .69 : .45)/travel : 0;
  const radius=dash ? 1.32 : .82;
  const reach=radius*radius;
  let changed=false;
  for (const root of roots) {
    if (still) {
      if (root.bendX || root.bendZ || root.vx || root.vz) {
        root.bendX=root.bendZ=root.vx=root.vz=0;
        changed=true;
      }
      continue;
    }
    const rx=root.x-ax,rz=root.z-az;
    const u=d2>.000001 ? Math.max(0,Math.min(1,(dx*rx+dz*rz)/d2)) : 1;
    const x=rx-u*dx, z=rz-u*dz;
    const q=x*x+z*z;
    const contact=q<reach;
    if (!contact && !root.bendX && !root.bendZ && !root.vx && !root.vz) continue;
    const falloff=contact ? (1-q/reach)**2 : 0;
    const away=(dash ? .97 : .81) / Math.sqrt(q+.011);
    const towardsX=falloff*(x*away+dx*sweep);
    const towardsZ=falloff*(z*away+dz*sweep);
    // 站稳后无需逐帧上传整批相同的顶点弯折值。
    if (contact && Math.abs(towardsX-root.bendX)+Math.abs(towardsZ-root.bendZ)+
        .06*(Math.abs(root.vx)+Math.abs(root.vz))<.0001) continue;
    const spring = contact ? 1170 : 236;
    const drag = contact ? 49 : 16;
    const decay = 1/(1+h*(drag+h*spring));
    for(let i=0;i<steps;i++){
      root.vx=(root.vx+(towardsX-root.bendX)*h*spring)*decay;
      root.vz=(root.vz+(towardsZ-root.bendZ)*h*spring)*decay;
      root.bendX+=h*root.vx;
      root.bendZ+=h*root.vz;
    }
    if(!contact && Math.abs(root.bendX)+Math.abs(root.bendZ)+.06*(Math.abs(root.vx)+Math.abs(root.vz))<.002) {
      root.bendX=root.bendZ=root.vx=root.vz=0;
    }
    changed=true;
  }
  return changed;
}
