import { VertexBuffer, type Color3, type Mesh, type StandardMaterial, type TransformNode, type Vector3 } from "../../render/runtime";
import type { Part } from "./foundry";
import type { Regalia } from "./regalia";

type Pose = { position: Vector3; rotation: Vector3 };
const pose = (node: TransformNode): Pose => ({ position:node.position.clone(), rotation:node.rotation.clone() });

/** 终幕由同一帧的绝对进度采样。保留最后一击时的前拳和转身角度。 */
export interface LastStance {
  body: TransformNode;
  fists: readonly Part[];
  legs: readonly Part[];
  metal: StandardMaterial;
  contact: Mesh;
  crown: Regalia;
}

function smooth(t:number, start:number, end:number) {
  const u=Math.min(1, Math.max(0,(t-start)/(end-start)));
  return u*u*(3-2*u);
}

function bend(out:Vector3, from:Vector3, weight:number, x:number,y:number,z:number) {
  out.set(from.x+(x-from.x)*weight,from.y+(y-from.y)*weight,from.z+(z-from.z)*weight);
}

/** 只在终幕解算。取趾甲、指节真实最低点，避免包围盒棱角把拳头悬在地上。
 * 父节点全程保持未缩放的刚体，因此可用旋转的转置把竖直位移还原到关节空间。
 */
function ground(mesh:Mesh, parent:TransformNode, contact:number) {
  const v=mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const m=mesh.computeWorldMatrix(true).m;
  let floor=Infinity;
  for (let i=0;i<v.length;i+=3) {
    const y=m[1]*v[i]+m[5]*v[i+1]+m[9]*v[i+2]+m[13];
    if (y<floor) floor=y;
  }
  const lift=(.043-floor)*(floor<.043 ? 1 : contact);
  if (!Number.isFinite(lift) || Math.abs(lift)<1e-6) return;
  const axis=parent.getWorldMatrix().m;
  mesh.position.addInPlaceFromFloats(lift*axis[1],lift*axis[5],lift*axis[9]);
}

export class Collapse {
  private readonly torso:Pose;
  private readonly arms:Pose[];
  private readonly knees:Pose[];
  private readonly glow:Color3;
  private readonly opening:number;
  private readonly brace:number;
  private time=-1;

  constructor(private readonly rig:LastStance) {
    this.torso=pose(rig.body);
    this.arms=rig.fists.map(part=>pose(part.mesh));
    this.knees=rig.legs.map(part=>pose(part.mesh));
    this.glow=rig.metal.emissiveColor.clone();
    this.opening=rig.crown.extension;
    this.brace=rig.crown.guard;
  }

  sample(t:number) {
    if (this.time===t) return;
    this.time=t;
    const {body,fists,legs,metal,crown,contact}=this.rig;
    const root=body.parent as TransformNode;
    const recoil=smooth(t,0,.115)*(1-smooth(t,.115,.34));
    const slump=smooth(t,.17,.517);
    // 先失衡，随后重心加速下落；两拳落地后有更短的机械回弹。
    const fall=slump*slump;
    const rest=smooth(t,.54,.74);
    const after=Math.max(0,t-.5);
    const bounce=after>0?Math.max(0,Math.sin(after*38))*Math.exp(-after*12):0;
    const dissolve=smooth(t,.68,.925);
    // 保持根轴原位，用未缩放的关节求解，避免退场时掌心或脚底跳动。
    root.scaling.setAll(1);
    const p=this.torso.position,r=this.torso.rotation;
    body.position.set(p.x*(1-slump)-.093*slump,
      p.y+.124*recoil+(.852-p.y)*fall+.091*bounce-.041*rest,
      p.z+.178*recoil-.264*slump-.091*rest);
    body.rotation.set(r.x*(1-slump)+.233*recoil-.38*slump-.232*rest+.095*bounce,
      r.y*(1-slump)+.083*slump, r.z*(1-slump)-.126*recoil+.132*slump-.068*rest);
    const close=smooth(t,.23,.67);
    crown.set(this.opening*(1-close),this.brace*(1-close)-.78*close,-1);

    for(let i=0;i<2;i++) {
      const s=i?1:-1;
      const leg=legs[i].mesh;
      const kneel=smooth(t,.17+i*.048,.463+i*.035);
      const boot=this.knees[i];
      bend(leg.position,boot.position,kneel,s*.571,.04,i ? -.18 : .167);
      bend(leg.rotation,boot.rotation,kneel,i ? -.23 : -.73,-s*.206,-s*.105);
      leg.scaling.set(1,1-kneel*(i ? .43 : .53),1);
      // 退场的统一缩放放在最后，接触求解只在刚体阶段运行。
      ground(leg,root,kneel);

      const arm=fists[i].mesh;
      const hit=smooth(t,.12+i*.039,.482+i*.04);
      bend(arm.position,this.arms[i].position,hit,s*(1.005-.083*rest),.44,-.087);
      bend(arm.rotation,this.arms[i].rotation,hit,.521+.265*rest+s*.184,s*.08,s*(.167+.088*bounce));
      arm.rotation.z+=s*.278*recoil;
      ground(arm,body,hit);
    }

    const fade=1-.74*smooth(t,.22,.69)-.24*dissolve;
    const flare=Math.sin(Math.min(1,t/.18)*Math.PI);
    metal.emissiveColor.set(this.glow.r*fade+.39*flare,this.glow.g*fade+.19*flare,this.glow.b*fade+.083*flare);
    contact.scaling.set(1+.12*slump,1,1+.21*slump);
    const scale = 1 - dissolve;
    contact.position.set(0,.055/Math.max(scale,.1),-.12*slump);
    root.scaling.setAll(scale);
  }
}
