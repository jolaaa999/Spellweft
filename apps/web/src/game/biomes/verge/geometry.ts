import type { Tuft } from "./layout";

const LEAVES=4;
export const POINTS=5+LEAVES*5;
export const INDICES=12+LEAVES*9;
export const FLOATS=9;

// 暗色接地面带一个柔和中心。每片叶由两段折起，端部尖细，倾斜后仍有宽窄变化。
export function makeIndices(capacity:number):Uint16Array {
  const data=new Uint16Array(capacity*INDICES);
  for(let i=0;i<capacity;i++) {
    const base=i*POINTS;
    let k=i*INDICES;
    for(let j=0;j<4;j++) {
      data.set([base,base+j+1,base+(j+1)%4+1],k);
      k+=3;
    }
    for(let j=0;j<LEAVES;j++) {
      const v=base+5+j*5;
      data.set([v,v+2,v+1, v+1,v+2,v+3, v+2,v+4,v+3],k);
      k+=9;
    }
  }
  return data;
}

/** color.a 负值标记贴地暗面，非负值给出叶片上相对高度。 */
export function paintTufts(data:Float32Array, roots:readonly Tuft[]):void {
  let k=0;
  function point(root:Tuft, x:number, y:number, z:number, color:number, shade:number, weight:number) {
    data[k++]=root.x+x;
    data[k++]=y+.056;
    data[k++]=root.z+z;
    data[k++]=root.x;
    data[k++]=root.z;
    const tint=shade*root.tint/255;
    data[k++]=(color>>16)*tint;
    data[k++]=((color>>8)&255)*tint;
    data[k++]=(color&255)*tint;
    data[k++]=weight;
  }

  for (const root of roots) {
    const {kind,height:h,bias,facing}=root;
    const dark=0x081d27;
    const shade=h*.76;
    point(root,.083*h,0,-.052*h,dark,1,-.46);
    point(root,-shade,0,0,dark,1,-.001);
    point(root,0,0,shade*.57,dark,1,-.001);
    point(root,shade*1.18,0,-shade*.14,dark,1,-.001);
    point(root,0,0,-shade*.88,dark,1,-.001);
    for(let i=0;i<LEAVES;i++) {
      const angle=facing+i*2.4+.32*Math.sin(i*6.89+bias*7);
      const dx=Math.cos(angle),dz=Math.sin(angle);
      const height=h*(1-.116*i-.067*dx);
      const width=h*(.09+.055*bias)*kind.breadth;
      const across=height*(.27+.17*i+.12*bias);
      const nx=-dz*width,nz=dx*width;
      const middle=.41*across;
      const sun=.91+.09*dz-.082*dx;
      const color=bias>.88 && i===0 ? 0xf6cd86 : kind.sun;
      point(root,dx*.027+nx*.44,0,dz*.027+nz*.44,kind.shade,sun,0);
      point(root,dx*.027-nx*.44,0,dz*.027-nz*.44,kind.shade,sun*.89,0);
      point(root,dx*middle+nx,height*.59,dz*middle+nz,kind.blade,sun*1.06,.54);
      point(root,dx*middle-nx,height*.49,dz*middle-nz,kind.blade,sun*.73,.48);
      point(root,dx*across+nx*.51,height,dz*across+nz*.51,color,sun,1);
    }
  }
}

export function paintBends(data:Float32Array,roots:readonly Tuft[]) {
  let k=0;
  for (const root of roots) {
    for (let j=0;j<POINTS;j++) {
      data[k++]=root.bendX;
      data[k++]=root.bendZ;
    }
  }
}
