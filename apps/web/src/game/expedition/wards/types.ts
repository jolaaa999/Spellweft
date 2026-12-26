import type { ExpeditionBiome } from "../types";
export type GuardKind = "roots"|"carapace"|"spores"|"ice"|"bell"|"tide";
export type GuardPhase = "windup"|"active"|"broken"|"healed"|"faded";
export interface GuardReadout {
  enemyId:number;
  /** 本次防御的来源。守卫依照收集到的猎印改变能力。 */
  biome: ExpeditionBiome;
  kind:GuardKind;
  phase:GuardPhase;
  name:string;
  hint:string;
  /** 以实际耐久与秒数显示。 */
  shield:number;
  maxShield:number;
  remaining:number;
  duration:number;
  healed:number;
  boosted:boolean;
}
export type GuardPoint={x:number;z:number};
export interface GuardCue extends GuardReadout {
  boss:boolean;
  center:GuardPoint;
  radius:number;
  /** roots、spores、bell 的站入点，tide 的撤离范围。无锚点时为空。 */
  anchor:GuardPoint|null;
  anchorRadius:number;
  /** 甲壳正面方向为 (sin(yaw),cos(yaw))，夹角两侧各 halfAngle 弧度。 */
  yaw:number;
  halfAngle:number;
  /** 干扰圈完成度，0–1。 */
  interference:number;
}
export interface WardFrame {
  time:number;
  player:GuardPoint;
  cues:readonly GuardCue[];
}
