import type { ForestBatch, Point } from "../forestGrowth";
import { hash2 } from "../noise";
import { Form } from "./realmForm";
import { bellTower, hoist, meridian, oreWagon } from "./realmMasonry";
import { fir, frostCurl, glowbells, maple, pennant, umbrella } from "./realmWild";
import { eclipse, ribCage } from "./realmDepths";

export type Builder = (model: Form) => void;
const models = new Map<string, readonly [Builder, Builder]>([
  ["ruins", [meridian, bellTower]],
  ["mine", [hoist, oreWagon]],
  ["fungal", [umbrella, glowbells]],
  ["ice", [frostCurl, fir]],
  ["abyss", [eclipse, ribCage]],
  ["frontier", [maple, pennant]],
]);

// 模板不引用场景、区块或材质。仅保存旋转前的局部几何，生命周期与只读场景配置相同。
const cache = new Map<Builder, [Form?, Form?]>();

/** at 是完整岩顶表面。默认面向 -Z，yaw 以弧度为单位。 */
export function dressRealm(
  batch: ForestBatch, at: Point, biome: string, variant: number, yaw: number, scale: number,
): void {
  const pair = models.get(biome);
  if (!pair || (variant !== 0 && variant !== 1) || !Number.isFinite(yaw) || !Number.isFinite(scale) || scale <= 0) return;
  placeForm(batch, at, pair[variant], yaw, scale);
}

/** 只接收模块级固定构造器。每种造型缓存至多两版，实例的镜像和受光再按世界落点计算。 */
export function placeForm(
  batch: ForestBatch, at: Point, build: Builder, yaw: number, scale: number,
  edition: 0 | 1 = hash2(Math.floor(at[0] * 4), Math.floor(at[2] * 4), 61411) < .5 ? 0 : 1,
): void {
  const pairCache: [Form?, Form?] = cache.get(build) ?? [];
  let model = pairCache[edition];
  if (!model) {
    model = new Form(edition);
    build(model);
    pairCache[edition] = model;
    cache.set(build, pairCache);
  }
  model.emit(batch, at, yaw, scale);
}
