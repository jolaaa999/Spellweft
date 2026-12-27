import type { Color3, DirectionalLight, HemisphericLight, Scene } from "@babylonjs/core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { ecotoneAt } from "../biomes/ecotone";
import { isRealm, SKIES, type Sky } from "./skies";

type Point = Readonly<{ x: number; z: number }>;
type LightSet = Pick<Sky, "sky" | "sun" | "fog" | "density" | "earth">;
const neutral: LightSet = {
  sky:[.66,.78,.98],earth:[.3,.26,.2],sun:[1,.94,.8],fog:[.05,.085,.11],density:.0125,
};

function apply(out: Color3, key: "sky" | "earth" | "sun" | "fog",
    sources: readonly { atmosphere: LightSet; weight: number }[], portion: number) {
  let r = 0, g = 0, b = 0;
  for (const { atmosphere, weight } of sources) {
    const light = atmosphere[key];
    r += weight * light[0]; g += weight * light[1]; b += weight * light[2];
  }
  out.set(out.r + (r - out.r) * portion, out.g + (g - out.g) * portion, out.b + (b - out.b) * portion);
}

/** 与地形和演员在同一位置取邻区权重，不因一次脚踏区界就把整幅画换色。 */
export class RealmClimate {
  private x = NaN;
  private z = NaN;
  private sources: { atmosphere: LightSet; weight: number }[] = [];
  private targetFog = neutral.density;
  private left = 0;

  constructor(private scene: Scene, private sky: HemisphericLight, private key: DirectionalLight) {}

  reset() {
    this.x = this.z = NaN;
    this.sources.length = 0;
  }

  update(world: WorldRuntime, p: Point, seconds: number) {
    const fresh = Number.isNaN(this.x);
    if (!fresh && (!(seconds > 0) || !Number.isFinite(seconds))) return;
    const squared = (this.x-p.x)**2 + (this.z-p.z)**2;
    const immediate = fresh || squared > 100;
    if (fresh || squared > .16) {
      this.x = p.x; this.z = p.z;
      const blend = ecotoneAt(world, world.world.regions, p.x, p.z);
      const samples = blend.map(({id,weight}) => ({atmosphere:isRealm(id) ? SKIES[id] : neutral,weight}));
      if (!samples.length) samples.push({atmosphere:neutral,weight:1});
      if (immediate || samples.length !== this.sources.length || samples.some((q, i) =>
          q.atmosphere !== this.sources[i]?.atmosphere || Math.abs(q.weight-this.sources[i].weight) > .001)) {
        this.sources = samples;
        this.targetFog = samples.reduce((n, q) => n+q.atmosphere.density*q.weight, 0);
        this.left = immediate ? 0 : .83;
      }
    }
    if (!immediate && this.left <= 0) return;
    const step = immediate ? 0 : Math.min(.1,seconds);
    this.left = Math.max(0,this.left-step);
    const k = this.left === 0 ? 1 : 1-Math.exp(-step*7);
    apply(this.sky.diffuse,"sky",this.sources,k);
    apply(this.sky.groundColor,"earth",this.sources,k);
    apply(this.key.diffuse,"sun",this.sources,k);
    apply(this.scene.fogColor,"fog",this.sources,k);
    this.scene.fogDensity += (this.targetFog-this.scene.fogDensity)*k;
  }
}
