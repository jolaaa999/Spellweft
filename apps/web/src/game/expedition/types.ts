/** 远征表现投影。只保存站点与小型机制记录，视图按当前状态实时生成。 */
export type ExpeditionBiome = "forest" | "mine" | "fungal" | "ice" | "ruins" | "abyss";
export type ExpeditionKind = "hunt" | "cache" | "trial" | "gate";
export type SiteStatus = "locked" | "ready" | "active" | "cleared";
export interface ExpeditionPoint { x:number; z:number }
export interface ExpeditionSite extends ExpeditionPoint {
  id:string;
  kind:ExpeditionKind;
  biome:ExpeditionBiome;
  rank:1|2|3;
  name:string;
  /** 仅中继门存在。终战门没有 destination。 */
  destination?:ExpeditionBiome;
}
export interface TrialPad extends ExpeditionPoint {
  radius:number;
  /** 从 1 开始的建议踏入次序。 */
  order:number;
  state:"idle"|"next"|"lit"|"wrong";
}
export interface MechanismView {
  status:SiteStatus;
  /** 靠近交互提示，含必要按键。 */
  prompt:string;
  /** 非空时，即使离开中心点也可看到本阶段引导。 */
  hint?:string;
  pads?:readonly TrialPad[];
  /** 圆形机关，按脚底中心判定。单位为米与秒。 */
  hazard?:ExpeditionPoint & { radius:number; remaining:number; duration:number };
  /** 0 到 1。 */
  progress?:number;
}
export interface SiteView extends ExpeditionSite, MechanismView {}
export interface ExpeditionView {
  time:number;
  player:ExpeditionPoint;
  /** 当前活动区域中的站点。视图自行按距离裁剪。 */
  sites:readonly SiteView[];
  /** 已得猎印与终战所需数量。 */
  seals:number;
  required:number;
}
