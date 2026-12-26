import type { ElementId } from "@spellweft/spell-core";
import type { Vec3 } from "@spellweft/combat-core";

export type LinkTier = 0 | 1 | 2 | 3;
export type LinkFigure = "petal" | "fork" | "wing" | "well" | "crown" | "spiral" | "veil" | "rain" | "finale";

export interface LinkHint {
  id: string;
  name: string;
  element: ElementId;
  /** 已有的组成与缺少的条件都由实际配装计算。 */
  recipe: string;
  description: string;
  /** 仅用于暂停时尚差一个条件的提示。 */
  missing?: string;
}

export interface ResonanceView {
  tier: LinkTier;
  /** 不含盛放及职业追击。 */
  basic: number;
  links: LinkHint[];
  next: LinkHint[];
  /** 本次盛放的实际进度，尚未开启时 goal 为 0。 */
  beat: number;
  goal: number;
  last?: { id: string; name: string; element: ElementId; age: number };
}

export interface LinkCue {
  kind: LinkFigure;
  element: ElementId;
  accent: ElementId;
  tier: LinkTier;
  at: Vec3;
  /** 单位为游戏米。角度 0 朝 +z，正角朝 +x。 */
  radius: number;
  yaw: number;
  seed: number;
}
export interface LinkFrame {
  tier: LinkTier;
  element: ElementId;
  accent: ElementId;
  at: Vec3;
  yaw: number;
  /** 0–1，盛放尚未开启时为 0。 */
  charge: number;
}
