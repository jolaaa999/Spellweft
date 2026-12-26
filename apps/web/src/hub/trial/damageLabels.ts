import { criticalDamage } from "../../ui/battleHud/criticalDamage";
import type { CombatEvent } from "@spellweft/combat-core";

export function trialDamageText(line: Pick<FloatingText,"critical"|"damage">) {
  return line.critical ? criticalDamage(line.damage) : String(Math.max(1,Math.round(line.damage)));
}

type Hit = Extract<CombatEvent, { type: "projectile-hit" }>;
const COLOURS = { fire: "#ffc089", lightning: "#ffe99a", poison: "#bbee97", ice: "#98ecff", arcane: "#ebc1ff" };

export interface FloatingText { critical?: boolean; incoming?: boolean; damage: number; colour: string; x: number; y: number; key: number; age: number }

/** 持续伤害已经逐帧进了实伤计数。飘字只为直接命中、连锁和爆心留位置。 */
export function addDamageLabel(labels: FloatingText[], e: Hit, x: number, y: number) {
  if ((e.source === "field" && !e.critical) || e.damage <= 0) return;
  const key=e.critical ? -e.enemyId : e.enemyId;
  const old = labels.findIndex(label => label.key === key);
  const previous = old >= 0 ? labels.splice(old, 1)[0] : undefined;
  const cluster = previous && previous.age < 0.24;
  if (labels.length >= 8) {
    const plain=labels.findIndex(t=>!t.critical);
    const first=plain>=0?plain:labels.findIndex(t=>!t.incoming);
    if (!e.critical && plain<0) return;
    labels.splice(Math.max(0,first),1);
  }
  labels.push({
    key, ...(e.critical && {critical:true}), damage: (cluster ? previous.damage : 0) + e.damage,
    colour:e.critical ? "#ffe076" : COLOURS[e.element],
    age: cluster ? previous.age : 0, x: Math.max(4, Math.min(96, x)), y: Math.min(y, 92),
  });
}

/**
 * 将画布百分比投影为 CSS 像素。不同层级的伤害不可首尾相接。
 * 升起轨迹尽量贴近原始命中点，给顶部计数及底部状态条留出空间。
 */
export function placeDamageLabels(labels: readonly FloatingText[], width: number, height: number): FloatingText[] {
  const shown: FloatingText[] = [];
  if (!labels.length || width < 80 || height < 130) return shown;
  const minY = 53, maxY = height - 68;
  const gapY = 26;
  const halfWidth = (s:FloatingText) => Math.max(19, Math.ceil(String(Math.round(s.damage)).length * 7) + 5)+(s.critical?16:0);
  for (const line of labels) {
    const half = halfWidth(line);
    const maxX = width - half;
    const px = Math.max(half, Math.min(maxX, width * line.x / 100));
    const py = Math.max(minY, Math.min(maxY, height * line.y / 100 - line.age * 50 - 4));
    let best = Infinity, x = px, y = py;
    // 最多八个飘字，贴边时允许从另一侧继续排。
    for (const col of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
      const cx = px + col * Math.max(56, half * 2 + 4);
      if (cx < half || cx > maxX || (cx - px) ** 2 >= best) continue;
      for (const row of [0,-1,1,-2,2,-3,3,-4,4,-5,5,-6,6,-7,7]) {
        const cy = py + row * gapY;
        const distance = (cx - px) ** 2 + (cy - py) ** 2;
        if (cy < minY || cy > maxY || distance >= best) continue;
        if (shown.some(t => Math.abs(t.x - cx) < halfWidth(t) + half &&
            Math.abs(t.y - cy) < gapY - .01)) continue;
        best = distance;
        x = cx;
        y = cy;
        break;
      }
    }
    if (Number.isFinite(best)) shown.push({ ...line, x, y });
  }
  return shown;
}

/** 玩家与靶子的编号空间互不交叉。受暴击提示优先于普通伤害。 */
export function incomingLabel(labels:FloatingText[],damage:number,x:number,y:number) {
  if (!(damage>0)) return;
  const old=labels.findIndex(t=>t.incoming);
  if (old>=0) labels.splice(old,1);
  if (labels.length>=8) labels.pop();
  labels.unshift({key:0,age:0,critical:true,incoming:true,colour:"#ff9e87",damage,x,y});
}
