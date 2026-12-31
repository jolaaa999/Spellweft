import { Color3, StandardMaterial, type Mesh, type Scene } from "../../../render/runtime";
import { createTelegraphInk } from "../../battleArt/telegraphInk";
import type { BattleInk } from "../../battleArt/ink";
import { usePaintedLight } from "../../visual/unlit";
import { paveSite } from "../../passage/paving";
import { lightReceiver } from "../../visual/folio/lanterns";
import type { ExpeditionView, SiteView } from "../types";
import { cache, chestZ } from "./cache";
import { gate } from "./gate";
import { verge } from "./herbarium";
import { hunt } from "./hunt";
import { trial } from "./trial";
import { BlastWarning } from "./warning";
import { Workshop, type Joint } from "./workshop";

interface Solid {
  mesh:Mesh;
  width:number;
  joint:Joint;
}

interface Exhibit {
  key:string;
  seen:number;
  floor:Mesh;
  shine?:Mesh;
  motes?:Mesh;
  pieces:Solid[];
  warning?:BlastWarning;
  angle:number;
}

const clamp = (n:number) => Math.max(0,Math.min(1,n));
const ease = (n:number) => n*n*(3-2*n);

function painted(scene:Scene, transparent:boolean):StandardMaterial {
  const mat = new StandardMaterial(transparent ? "mat.expedition.inlay" : "mat.expedition.body",scene);
  usePaintedLight(mat);
  mat.emissiveColor = Color3.White();
  mat.specularColor = Color3.Black();
  mat.backFaceCulling = false;
  mat.disableDepthWrite = transparent;
  if (transparent) mat.alpha = .999;
  else lightReceiver(mat);
  mat.freeze();
  return mat;
}

// 只有离散外观变化才重建。倒数、驻足、相机移动和装饰呼吸都不更换网格。
function appearance(site:SiteView, frame:ExpeditionView, rich:boolean):string {
  let key = [site.kind,site.biome,site.rank,site.x,site.z,site.destination,site.status,!!site.hazard,rich].join("/");
  if (site.kind === "gate" && !site.destination) key += "/"+frame.seals+"/"+frame.required;
  if (site.pads) for (const p of site.pads) {
    key += "/"+p.order+"/"+p.x+"/"+p.z+"/"+p.radius+"/"+p.state;
  }
  return key;
}

function compose(site:SiteView, frame:ExpeditionView, rich:boolean):Workshop {
  const w = new Workshop();
  paveSite(w.floor, site, rich);
  switch (site.kind) {
    case "hunt": hunt(w,site,rich); break;
    case "cache": cache(w,site,rich); break;
    case "gate": gate(w,site,frame,rich); break;
    case "trial": trial(w,site,rich); break;
  }

  // 远景枝叶取当地材质。中继门的小景里还会长出目的地的植物或矿晶。
  const sprigs = w.details;
  const seed = Math.round(site.x*47+site.z*71);
  const x = site.kind === "cache" ? 1.196 : site.kind === "gate" ? 1.057 : 1.232;
  const z = site.kind === "trial" ? .501 : site.kind === "cache" ? .723 : 1.09;
  verge(w.floor,sprigs,site.destination ?? site.biome,x,z,seed,rich);
  if (rich || site.destination) verge(w.floor,sprigs,site.biome,-x,z-.188,seed+31,rich);
  return w;
}

function release(exhibit:Exhibit):void {
  exhibit.floor.dispose();
  exhibit.shine?.dispose();
  exhibit.motes?.dispose();
  for (const p of exhibit.pieces) p.mesh.dispose();
  exhibit.warning?.dispose();
}

function hinge(site:SiteView):number {
  return site.status === "cleared" ? 1.865 : site.hazard ? 1.066 : site.status === "active" ? .367 : 0;
}

/** 固定镜头在 -Z。脚底进入物件背后时只让开该物件，不影响其余门柱、踏盘和预警。 */
function clearance(p:Solid, site:SiteView, frame:ExpeditionView):number {
  if (!p.width || p.joint === "compass") return 1;
  const dx = Math.abs(frame.player.x-p.mesh.position.x)-p.width;
  const dz = frame.player.z-(site.kind === "cache" ? site.z+chestZ : p.mesh.position.z);
  const t = clamp(Math.max(dx/.56,(-dz-.19)/.47,(dz-1.86)/1.36));
  return .025+.975*ease(t);
}

/** 渲染纯读 ExpeditionView，不注册时钟或拾取事件。异常大步不补演，冷读直接落在正确状态。 */
export class ExpeditionScenery {
  private readonly active = new Map<string,Exhibit>();
  private readonly paint:StandardMaterial;
  private readonly wash:StandardMaterial;
  private readonly reduced = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  private warningInk?:BattleInk;
  private serial = 0;
  private disposed = false;

  constructor(private readonly scene:Scene) {
    this.paint = painted(scene,false);
    this.wash = painted(scene,true);
  }

  private create(site:SiteView, frame:ExpeditionView, key:string, rich:boolean, angle:number):Exhibit {
    const w = compose(site,frame,rich);
    const name = "expedition."+site.kind+"."+site.id;
    const floor = w.floor.bake(name+".floor",this.wash,.08);
    floor.position.set(site.x,0,site.z);
    floor.freezeWorldMatrix();
    const shine = w.shine.indices.length ? w.shine.bake(name+".light",this.wash,.39) : undefined;
    if (shine) {
      shine.position.set(site.x,0,site.z);
      shine.freezeWorldMatrix();
    }
    const motes = w.motes.indices.length ? w.motes.bake(name+".motes",this.wash,.42) : undefined;
    const pieces = w.solids.map(({batch,origin:[x,y,z],width,joint},i) => {
      const mesh = joint === "compass" ? batch.bake(name+".needle",this.wash,.17) :
        batch.bake(name+"."+joint+i,this.paint);
      mesh.position.set(site.x+x,y,site.z+z);
      if (joint === "fixed") mesh.freezeWorldMatrix();
      return {mesh,width,joint};
    });
    let warning:BlastWarning|undefined;
    if (site.hazard) {
      if (!this.warningInk) {
        this.warningInk = createTelegraphInk(this.scene);
        this.warningInk.material.name = "mat.expedition.warning";
      }
      warning = new BlastWarning(this.scene,name,this.warningInk,this.wash,rich && !this.reduced);
    }
    return {key,seen:this.serial,floor,shine,motes,pieces,warning,angle};
  }

  update(frame:ExpeditionView, dt:number, quality:number):void {
    if (this.disposed) return;
    const rich = quality > .4;
    const animate = !this.reduced && rich;
    this.serial++;
    for (const site of frame.sites) {
      let obj = this.active.get(site.id);
      const distance = Math.hypot(frame.player.x-site.x,frame.player.z-site.z);
      // 先渐隐后卸载，给边界折返留出滞后区，避免同一地点连续创建和销毁。
      if (distance > (obj ? 31 : 27)) continue;
      const key = appearance(site,frame,rich);
      const angle = hinge(site);
      if (!obj || obj.key !== key) {
        const initial = obj?.angle ?? angle;
        if (obj) release(obj);
        obj = this.create(site,frame,key,rich,initial);
        this.active.set(site.id,obj);
      }
      obj.seen = this.serial;
      const visibility = ease(clamp((27-distance)/5));
      const fighting = site.status === "active" && (site.kind === "hunt" || site.kind === "gate");
      obj.floor.visibility = visibility*(fighting ? .55 : site.status === "cleared" ? .73 : 1);
      const t = animate ? frame.time+site.x*.7+site.z*.3 : 0;
      const fadePortal=site.kind==="gate" && site.status==="ready"
        ? .13+.87*ease(clamp(Math.max((Math.abs(frame.player.x-site.x)-.88)/.83,
            (site.z-frame.player.z+.27)/.86,(frame.player.z-site.z-2.74)/1.15))) : 1;
      if (obj.shine) obj.shine.visibility = (.8+.18*Math.sin(3.6*t))*visibility*fadePortal;
      if (obj.motes) {
        const drift = site.kind === "gate" ? .062 : .042;
        obj.motes.position.set(site.x+.023*Math.sin(1.97*t),drift*(1+Math.sin(2.64*t)),site.z);
        obj.motes.visibility = visibility*fadePortal*(.82+.18*Math.cos(4.16*t));
      }
      if (site.kind === "cache") {
        if (!animate || dt > .23) obj.angle = angle;
        else if (dt > 0) obj.angle += (angle-obj.angle)*(1-Math.exp(-11*dt));
      }
      for (const p of obj.pieces) {
        if (p.joint === "lid") p.mesh.rotation.x = obj.angle;
        if (p.joint === "compass") p.mesh.rotation.y = Math.PI*2*clamp(site.progress ?? 0);
        // 战斗中的低矮残台不写深度，后画的威胁边界和脚底印记可以跨过它。
        p.mesh.visibility = visibility*clearance(p,site,frame)*(fighting ? .69 : 1);
      }
      if (site.hazard) obj.warning?.update(site.hazard);
    }
    for (const [id,obj] of this.active) {
      if (obj.seen !== this.serial) {
        release(obj);
        this.active.delete(id);
      }
    }
  }

  reset():void {
    for (const obj of this.active.values()) release(obj);
    this.active.clear();
    this.serial = 0;
  }

  dispose():void {
    if (this.disposed) return;
    this.disposed = true;
    this.reset();
    this.paint.dispose();
    this.wash.dispose();
    this.warningInk?.dispose();
  }
}
