/** CSS 像素中的遮挡区。渲染循环只读最近一次布局结果，不逐帧测量 DOM。 */
export interface HeaderZone { left: number; top: number; right: number; bottom: number }

export function belowHeader(zones: readonly HeaderZone[], x: number, y: number, half: number, rise: number): number {
  // 右侧目标与下移的窄屏计时栏可能相交。按上沿有序遍历，移动后不穿过后一层。
  for (const zone of zones) {
    if (x + half <= zone.left || x - half >= zone.right) continue;
    if (y + rise > zone.top && y - rise < zone.bottom) y = zone.bottom + rise;
  }
  return y;
}

/** 浮字与换行后的顶栏共用同一个安全框，尺寸使用 CSS 像素。 */
export function labelRadius(incoming: boolean, count: number, damage: number): number {
  const digits = String(Math.round(damage)).length;
  return (incoming ? 71 : 26) + (count > 1 ? 12 : 0) + 7 * Math.max(3, digits);
}

type Label = { x:number; y:number; damage:number; count:number; incoming:boolean };

/**
 * 同一帧内，保存提示或首领预警可能在投影完成后才插入。
 * 仅在顶部布局变更时按新边界修正已提交的位置。下一帧恢复由相机投影选位。
 */
export function reflowLabels<T extends Label>(labels:T[], zones:readonly HeaderZone[], width:number, height:number):T[] {
  const row = width < 720 || height < 490 ? 36 : 43;
  const bottom = height - Math.min(height * .22,105);
  let result: T[] | undefined;
  for (let i=0;i<labels.length;i++) {
    const item=labels[i], half=labelRadius(item.incoming,item.count,item.damage);
    let y = belowHeader(zones,item.x,item.y,half,row/2);
    if (y === item.y) {
      result?.push(item);
      continue;
    }
    result ??= labels.slice(0,i);
    // 最多三条。只移动被遮挡的那条，保留其他数字原有的轨迹。
    for (let step=0;step<labels.length;step++) {
      const prev=y;
      for (let j=0;j<labels.length;j++) {
        const other=j<i ? result[j] : labels[j];
        if (i===j || !other || Math.abs(y-other.y)>=row) continue;
        if (Math.abs(item.x-other.x)<half+labelRadius(other.incoming,other.count,other.damage))
          y=belowHeader(zones,item.x,other.y+row,half,row/2);
      }
      if(y===prev)break;
    }
    if (y<=bottom && (item.incoming || y-item.y<=row*2.25)) result.push({...item,y});
  }
  return result ?? labels;
}
