import type { HudMapPoi } from "../hud";

/**
 * 只处理本次展示的已知地点副本，在按距离排序前编号。
 * 玩家在两处遗迹间移动时，两张地图、提示和追踪始终指向同一编号。
 */
export function distinguishSites(pois: HudMapPoi[]): void {
  const groups = new Map<string, HudMapPoi[]>();
  for (const poi of pois) {
    if (!poi.known) continue;
    const key = poi.regionId + "/" + poi.label;
    const group = groups.get(key);
    if (group) group.push(poi);
    else groups.set(key, [poi]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    group.forEach((poi, i) => {
      const mark = "①②③④⑤⑥⑦⑧⑨⑩"[i] ?? "(" + (i + 1) + ")";
      const [site, ...area] = poi.label.split(" · ");
      poi.label = [site + " " + mark, ...area].join(" · ");
    });
  }
}

/** 与真实地点绑定，只用已知名称。未发现目标保留原本的概括文案。 */
export function objectiveWords(title: string, knownName?: string): { title: string; action?: string } {
  const action = title.match(/^(采集|调查|开启|清剿|击败)/)?.[0];
  if (!knownName || !action) return { title };
  if (action === "击败") return { title: [title, ...knownName.split(" · ").slice(1)].join(" · "), action };
  return { title: action + knownName, action };
}
