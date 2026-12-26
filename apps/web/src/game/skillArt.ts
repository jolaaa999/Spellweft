/** 六个圆章保留原稿比例。用各自的实际圆心，横向不是等分格。 */
const medallions: Record<string, readonly [number, number]> = {
  "skill.ember.spark": [269, 255], "skill.frost.shard": [767, 255], "skill.storm.fork": [1263, 255],
  "skill.ember.nova": [269, 760], "skill.frost.ring": [767, 760], "skill.storm.eye": [1263, 760],
};

export function skillIconStyle(id: string) {
  const xy = Object.hasOwn(medallions, id) ? medallions[id] : null;
  const diameter = 446;
  return {
    backgroundImage: xy ? 'url("/assets/art/library/icons/weaver-arts.png")' : "none",
    backgroundSize: 153600 / diameter + "% " + 102400 / diameter + "%",
    backgroundPosition: xy
      ? ((xy[0] - diameter / 2) * 100 / (1536 - diameter)) + "% " +
        ((xy[1] - diameter / 2) * 100 / (1024 - diameter)) + "%"
      : "center",
    backgroundRepeat: "no-repeat",
    borderRadius: "50%",
  };
}
