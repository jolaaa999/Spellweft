import type { WorldRuntime } from "@spellweft/world-runtime";
import { zonesFor } from "../../expedition/reservations";
import { woodlandRoute, type Trail } from "../../forest/route";
import { markerClearance, type MarkerClearance } from "../../forestLantern";
import { hash2, valueNoise } from "../../noise";
import { canopyLight } from "../../ridgeModel";
import { ecotoneAt } from "../ecotone";

const STRIDE = 3;
const RING = 4;
const SIDE = RING * 2 + 1;
const STALKS = 3;
const GROUPS = 2;
export const VERGE_LIMIT = SIDE * SIDE * GROUPS * STALKS;
export const VERGE_RADIUS = 10;
const TAU = Math.PI * 2;

interface Species {
  shade: number;
  blade: number;
  sun: number;
  scatter: number;
  scale: number;
  breadth: number;
}

const species: Record<string, Species> = {
  forest:   { shade:0x184435, blade:0x75a244, sun:0xc6de70, scatter:1,    scale:1,    breadth:1 },
  ruins:    { shade:0x343c3f, blade:0x7e954c, sun:0xe0c67c, scatter:.54,  scale:.78,  breadth:.81 },
  frontier: { shade:0x3a472e, blade:0x999e50, sun:0xf2cf75, scatter:.78,  scale:.84,  breadth:.71 },
  fungal:   { shade:0x123447, blade:0x348074, sun:0x8fcfb0, scatter:.59,  scale:.7,   breadth:1.24 },
  ice:      { shade:0x2e526a, blade:0x78a5b3, sun:0xc7eced, scatter:.24,  scale:.72,  breadth:.62 },
};

/** 只有根的坐标参与采样和受力。草尖随风摆动，位置不能反过来决定下一帧的风或颜色。 */
export interface Tuft {
  x: number;
  z: number;
  kind: Species;
  height: number;
  facing: number;
  tint: number;
  bias: number;
  bendX: number;
  bendZ: number;
  vx: number;
  vz: number;
}

function clear(world: WorldRuntime, x: number, z: number, path: Trail, reserved?: MarkerClearance): boolean {
  const ground = world.terrain;
  if (ground.solidityAt(x,z)!=="empty" || reserved?.(x,z) || path(x,z) > .12) return false;
  for (const d of [-.28,.28]) {
    if (ground.solidityAt(x+d,z)!=="empty" || ground.solidityAt(x,z+d)!=="empty" ||
        reserved?.(x+d,z) || reserved?.(x,z+d)) return false;
  }
  return true;
}

/** 每个取样区至多两丛，每丛沿采光边缘散出不等高的三撮。边界按相邻地貌占比抽样。 */
function seedPatch(world: WorldRuntime, ix: number, iz: number, rich: boolean, path: Trail,
    reserved?: MarkerClearance): Tuft[] {
  const roots: Tuft[] = [];
  const seed = world.world.seed & 65535;
  for (let i=0; i<(rich ? GROUPS : 1); i++) {
    const salt = seed + i*251;
    const x = (ix+hash2(ix,iz,salt+19))*STRIDE;
    const z = (iz+hash2(ix,iz,salt+23))*STRIDE;
    if (world.terrain.solidityAt(x,z)!=="empty") continue;
    const patch = valueNoise(x*.18+z*.06,z*.25,(seed%251)+3937);
    if (patch < .22) continue;
    let pick = hash2(ix,iz,salt+47);
    let grass: Species | undefined;
    for (const { id, weight } of ecotoneAt(world,world.world.regions,x,z)) {
      pick -= weight;
      if (pick<=0) { grass=species[id]; break; }
    }
    if (!grass || hash2(ix,iz,salt+37) > grass.scatter*(.31+.98*patch)) continue;

    const sun = canopyLight(x,z);
    const heading = TAU*hash2(ix,iz,salt+73);
    const amplitude = (.24+.16*hash2(ix,iz,salt+61)+.066*patch)*grass.scale;
    for (let j=0; j<STALKS; j++) {
      const n = salt+j*31;
      const a = heading + (j===2 ? 2.43 : 0) + .72*hash2(ix,iz,n+79);
      const d = j===0 ? 0 : .24+.54*hash2(ix,iz,n+103);
      const rx = x+d*Math.cos(a), rz = z+d*Math.sin(a);
      if (!clear(world,rx,rz,path,reserved)) continue;
      roots.push({
        x:rx, z:rz, kind:grass, height:amplitude*(j===0 ? 1 : .51+.39*hash2(ix,iz,n+113)),
        facing:a, tint:.69+.18*sun+.16*hash2(ix,iz,n+97), bias:hash2(ix,iz,n+107),
        bendX:0, bendZ:0, vx:0, vz:0,
      });
    }
  }
  return roots;
}

interface Patch {
  x: number;
  z: number;
  roots: Tuft[];
  revisions: number[];
}
const slot = (i: number) => (i%SIDE+SIDE)%SIDE;

/** 只读已有区块。正常行走复用格内草簇与弹性状态，新种植发生在渐隐圈外。 */
export class VergeLayout {
  readonly roots: Tuft[] = [];
  private readonly slots: (Patch|undefined)[] = new Array(SIDE*SIDE);
  private world?: WorldRuntime;
  private zones?: ReturnType<typeof zonesFor>;
  private rich=false;
  private cx=0;
  private cz=0;
  private checkIn=0;
  private reserved?: MarkerClearance;

  update(world:WorldRuntime, x:number, z:number, rich:boolean, dt:number):boolean {
    const zones=zonesFor(world);
    const reset = world!==this.world || this.zones!==zones || rich!==this.rich;
    // 滞回吸收在格边的小幅走位。最外一排在移动到视野内之前已经种好。
    const move = Math.abs(x-(this.cx+.5)*STRIDE)>1.85 || Math.abs(z-(this.cz+.5)*STRIDE)>1.85;
    if (!reset && !move && (this.checkIn-=dt)>0) return false;
    this.checkIn=.25;
    if (reset || move) {
      this.cx=Math.floor(x/STRIDE);
      this.cz=Math.floor(z/STRIDE);
      const c=world.worldToCell((this.cx-RING)*STRIDE-1,(this.cz-RING)*STRIDE-1);
      this.reserved=markerClearance(world,"forest",c.cellX,c.cellZ,SIDE*STRIDE+2);
      this.world=world;
      this.zones=zones;
      this.rich=rich;
    }
    const path=woodlandRoute(world);
    let changed=false;
    const n=world.world.chunkSizeTiles;
    const ox=.5-world.cellToWorldX(0),oz=.5-world.cellToWorldZ(0);
    for(let j=this.cz-RING;j<=this.cz+RING;j++) for(let i=this.cx-RING;i<=this.cx+RING;i++) {
      const index=slot(i)+SIDE*slot(j), old=this.slots[index];
      const revisions=old?.revisions??[];
      let dirty=reset || !old || i!==old.x || j!==old.z;
      const tx=i*STRIDE+ox,tz=j*STRIDE+oz;
      // 采样点最大离锚点 .78，另留 .28 的落脚净空。
      let k=0;
      for(let b=Math.floor((tz-1.1)/n);b<=Math.floor((tz+STRIDE+1.1)/n);b++) {
        for(let a=Math.floor((tx-1.1)/n);a<=Math.floor((tx+STRIDE+1.1)/n);a++) {
          const rev=world.grid.getChunk(a,b)?.revision??-1;
          if(revisions[k]!==rev){revisions[k]=rev;dirty=true;}
          k++;
        }
      }
      if (!dirty) continue;
      const roots=seedPatch(world,i,j,rich,path,this.reserved);
      if (!reset && old && old.x===i && old.z===j) {
        // 同区墙体破损时保留其他落脚点的受力状态。每格最多检查 6×6 对根。
        for (let t=0;t<roots.length;t++) {
          const current=roots[t];
          const saved=old.roots.find(p=>p.x===current.x && p.z===current.z);
          if (saved) roots[t]=saved;
        }
      }
      this.slots[index]={x:i,z:j,roots,revisions};
      changed=true;
    }
    if (changed) {
      this.roots.length=0;
      for(const patch of this.slots) if (patch) this.roots.push(...patch.roots);
    }
    return changed;
  }

  clear(): void {
    this.roots.length=0;
    this.slots.fill(undefined);
    this.world=undefined;
    this.reserved=undefined;
    this.zones=undefined;
    this.checkIn=0;
  }
}
