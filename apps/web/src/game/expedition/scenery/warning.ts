import { MeshBuilder, type Mesh, type Scene, type StandardMaterial } from "../../../render/runtime";
import type { BattleInk } from "../../battleArt/ink";
import { annulus, Mark } from "../../battleArt/telegraphInk";
import type { SiteView } from "../types";
import { Batch } from "./workshop";

type Blast = NonNullable<SiteView["hazard"]>;

/** 机关复用战斗预警的深色衬边和计时刻度。红圈自第一帧固定，只有内侧回波收缩。 */
export class BlastWarning {
  private readonly disc:Mesh;
  private readonly rim:Mesh;
  private readonly echo?:Mesh;

  constructor(scene:Scene, name:string, private readonly ink:BattleInk, wash:StandardMaterial, animated:boolean) {
    this.disc = MeshBuilder.CreateDisc(name+".blast", {radius:.5,tessellation:80},scene);
    this.disc.rotation.x = Math.PI/2;
    this.rim = annulus(scene,80);
    this.rim.name = name+".boundary";
    this.disc.alphaIndex = 1.3;
    this.rim.alphaIndex = 3.18;
    for (const m of [this.disc,this.rim]) {
      m.isPickable = false;
      m.material = ink.material;
    }
    if (animated) {
      const b = new Batch();
      b.bezel(0,0,[[.884,0xc5123f,0],[.969,0xff734f,.66],[1,0xffe19b,0]],1,48,0);
      this.echo = b.bake(name+".echo",wash,1.35);
    }
  }

  update(blast:Blast):void {
    const {x,z,radius:r,remaining,duration} = blast;
    const t = duration > 0 ? Math.min(1,Math.max(0,1-remaining/duration)) : 1;
    this.disc.position.set(x,.078,z);
    this.rim.position.set(x,.09,z);
    this.disc.scaling.set(2*r,2*r,1);
    this.rim.scaling.set(2*r,1,2*r);
    this.ink.set(this.disc,t,r,Mark.RangedSite,0);
    this.ink.set(this.rim,t,r,Mark.RangedRim,0);
    if (this.echo) {
      const size = r*(.84-.71*t);
      this.echo.position.set(x,.084,z);
      this.echo.scaling.set(size,1,size);
    }
  }

  dispose():void {
    this.disc.dispose();
    this.rim.dispose();
    this.echo?.dispose();
  }
}
