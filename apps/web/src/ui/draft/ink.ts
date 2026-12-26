import type { HudOfferView } from "../hud";

export type Gift = NonNullable<HudOfferView["trait"]>;

export const resonanceNames = ["未开启", "初鸣", "和鸣", "盛放"] as const;

// Each field has its own hue ramp. Brass and paper are shared with the HUD.
export const dyes = {
  fire: ["#200e21", "#6a1e30", "#d34320", "#ffad3d", "#fff4bc"],
  ice: ["#06162c", "#0f4369", "#1887c7", "#73eafa", "#e7ffff"],
  lightning: ["#1a1027", "#482051", "#9343b6", "#ffc343", "#fff7cb"],
  arcane: ["#100e2f", "#38265f", "#7440c1", "#e5a1fb", "#fff1fd"],
  poison: ["#061e24", "#0e4b40", "#318c52", "#b4e85f", "#fffbc9"],
} as const;

// Single-cut stamps for the mechanical effect, centred on (0,0).
const stamps: Record<string, string> = {
  dash: "M-18 -12H4L-4 -3H-14M-17 4H-5L-10 11H-15M5 -17L18 -6L0 17L4 3L-2 4Z",
  counter: "M-13 8C-26 -8 1 -21 12 -4L17 5M5 3L17 5L18 -7M-14 19L-10 10L-4 6L-10 3L-14 -5L-17 3L-22 6L-17 10Z",
  ward: "M0 -19Q6 -13 17 -12Q18 10 0 20Q-18 10 -17 -12Q-6 -13 0 -19ZM0 -9L6 0L0 10L-6 0Z",
  echo: "M-11 -16Q5 0 -11 16M-3 -19Q17 0 -3 19M8 -17Q27 0 8 17M-13 -5L-8 0L-13 5L-18 0Z",
  prism: "M0 -18L17 13H-17ZM-22 1H-4L2 -3L21 -11M-4 1L20 1M-4 1L21 12",
  rebound: "M-19 -17V17M19 -17V17M-11 14L-3 -5L9 4L14 -13M7 -10L14 -13L16 -5",
  flare: "M0 -20L6 -7L16 -12L11 1L20 7L5 9L0 19L-6 9L-17 13L-11 1L-20 -7L-5 -7ZM1 -6L4 1L-2 6L-5 0Z",
  vortex: "M-16 -12Q0 -23 14 -10C27 7 5 22 -7 10C-17 -3 2 -12 5 -1C7 3 3 6 0 4M-17 -5Q-25 19 5 20",
  dew: "M0 -20C-1 -11 -15 -4 -14 5A14 14 0 0 0 14 5C15 -4 1 -11 0 -20ZM-7 4Q-8 10 -2 12",
  bloom: "M0 18V3Q-9 -9 0 -19Q9 -9 0 3ZM0 15Q-17 13 -18 -5Q-4 -2 0 15ZM0 15Q17 13 18 -5Q4 -2 0 15Z",
  arc: "M-18 0A18 18 0 0 1 18 0M3 -13L-11 5H-1L-6 18L11 -3H1ZM-18 6L-15 10M18 6L15 10",
  harvest: "M-11 18Q3 3 9 -17M2 -1Q-8 -5 -5 -16Q3 -11 2 -1ZM-6 10Q-16 6 -17 -5Q-7 -2 -6 10ZM4 -2Q18 -3 18 -12Q8 -13 4 -2ZM-5 10Q9 12 15 3Q3 0 -5 10Z",
  twin: "M-18 -7L-9 -16L0 -7L-9 2ZM0 7L9 -2L18 7L9 16ZM-14 5Q-12 17 0 18M14 -5Q12 -17 0 -18",
  nova: "M0 -20L4 -5L16 -14L6 -2L20 0L6 4L13 15L3 6L0 20L-4 6L-15 14L-6 3L-20 0L-6 -4L-14 -15L-3 -6Z",
  wake: "M-20 -5Q-13 -17 -2 -6Q9 5 20 -8M-20 4Q-13 -8 -2 3Q9 14 20 1M-20 13Q-13 1 -2 12Q9 23 20 10",
  split: "M0 19V2L-14 -13M0 2L14 -13M-15 -5V-14H-6M15 -5V-14H6",
  frost: "M0 -19V19M-17 -10L17 10M-17 10L17 -10M-6 -14L0 -8L6 -14M-6 14L0 8L6 14M-16 3L-8 5L-10 13M16 -3L8 -5L10 -13",
  burst: "M-12 -12L-5 -5M12 -12L5 -5M12 12L5 5M-12 12L-5 5M0 -21L4 -13L0 -8L-4 -13ZM0 21L4 13L0 8L-4 13ZM-21 0L-13 -4L-8 0L-13 4ZM21 0L13 -4L8 0L13 4Z",
  link: "M-5 -4L4 -13A9 9 0 0 1 17 0L8 9M5 4L-4 13A9 9 0 0 1 -17 0L-8 -9M-7 7L7 -7",
  return: "M-16 -2A17 17 0 1 0 -6 -16M-16 -13V-2L-5 -6M0 -6L5 0L0 6L-5 0Z",
  pierce: "M-17 17L13 -13M-5 -7L17 -17L7 5L5 -5ZM-17 4L-12 7M-4 17L-7 12",
  spiral: "M-17 16C-36 -22 20 -30 17 -3C16 14 -5 15 -8 3C-11 -7 4 -9 4 -2M0 19L7 15L14 19",
  storm: "M-15 8Q-25 0 -15 -7Q-11 -20 1 -14Q11 -19 14 -7Q24 -4 17 5M2 -7L-9 8H-1L-5 20L10 2H2Z",
  seed: "M0 19V1M0 6C-17 6 -17 -12 -17 -12Q0 -13 0 6ZM1 -2Q3 -18 18 -18Q16 -4 1 -2ZM-12 18Q-5 11 0 13Q7 11 12 18",
  well: "M-18 -9Q0 -24 18 -9Q0 6 -18 -9ZM-18 -9L-13 10Q0 23 13 10L18 -9M-6 4L0 10L6 4",
};

const fallback: Record<Gift["family"], string> = {
  hero: "ward", wand: "prism", potion: "dew", talent: "bloom", skill: "nova", evolution: "split",
};

// 同时匹配家族与图案。小图章只留翼靴、三翎、星网、蜜漏和六棱的主轮廓。
const critical: Partial<Record<Gift["family"], { motif: string; stamp: string }>> = {
  hero: { motif: "focus", stamp: "M-6 -7L-1 -16L9 -12L5 1L17 8L16 14H-10L-7 3M-7 3Q-17 2 -21 -11L-4 -7L-1 -1L-13 -4M11 -3L15 -8L19 -3L15 2Z" },
  wand: { motif: "gilt", stamp: "M0 17V-5L-5 -11L0 -21L5 -11L0 -5M0 10L-12 3L-19 -9L-8 -5L0 10L8 -5L19 -9L12 3Z" },
  talent: { motif: "lattice", stamp: "M0 -18L19 -3L0 13L-19 -3ZM-9 -10L10 5M9 -10L-10 5M-17 7L0 20L17 7" },
  potion: { motif: "luck", stamp: "M-13 -17H13M-13 17H13M-10 -16Q-10 -5 0 0Q10 -5 10 -16M-10 16Q-10 5 0 0Q10 5 10 16M-5 12L0 8L5 12" },
  skill: { motif: "sigil", stamp: "M-20 0L-7 -4L-10 -18L0 -8L10 -18L7 -4L20 0L7 4L10 18L0 8L-10 18L-7 4ZM0 -3L3 0L0 3L-3 0Z" },
};

export function criticalStamp(gift: Gift): string | undefined {
  const face = critical[gift.family];
  return face && face.motif === gift.motif ? face.stamp : undefined;
}

export function effectStamp(gift: Gift): string {
  const mark = criticalStamp(gift);
  if (mark) return mark;
  return Object.hasOwn(stamps, gift.motif) ? stamps[gift.motif] : stamps[fallback[gift.family]];
}

const tau = 2 * Math.PI;
const short = (a: number) => Math.round(10 * a) / 10;
const pair = (x: number, y: number) => short(x) + " " + short(y);

/** Print the fine lines once per offer, with the large silhouette left clear. */
export function engrave(id: string, gift: Gift) {
  let seed = 31;
  for (const c of id + gift.motif) seed = (Math.imul(31, seed) + c.charCodeAt(0)) >>> 0;
  function next() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const cx = gift.family === "wand" ? 342 : 288;
  const cy = gift.family === "skill" || gift.family === "wand" ? 85 : 121;
  const polar = (angle: number, radius: number) => pair(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle));
  let rays = "", flecks = "", sparkles = "", compass = "", wind = "";
  for (let k = 0; k < 88; k++) {
    const a = (k + next() * 0.4) * tau / 88;
    rays += "M" + polar(a, 72 + next() * 68) + "L" + polar(a + 0.018, 214 + next() * 154);
    compass += "M" + polar(a, 108) + "L" + polar(a, k % 11 === 0 ? 131 : k % 2 === 0 ? 118 : 112);
    const x = 576 * next(), y = 256 * next(), r = 0.5 + next() ** 3 * 3;
    flecks += "M" + pair(x - r, y) + "l" + pair(r, -r * 1.33) + "l" + pair(r, r * 1.33) + "l" + pair(-r, r) + "Z";
    if (k % 5 === 0 && Math.abs(x - cx) > 94) {
      const s = 3.7 + 7.8 * next();
      sparkles += "M" + pair(x, y - s) + "Q" + pair(x, y) + " " + pair(x + s, y)
        + "Q" + pair(x, y) + " " + pair(x, y + s) + "Q" + pair(x, y) + " " + pair(x - s, y)
        + "Q" + pair(x, y) + " " + pair(x, y - s);
    }
  }
  for (let i = 0; i < 19; i++) {
    const left = 219 + 4.8 * i, bend = 151 + i * 4.1;
    wind += "M" + pair(-22, left) + "C" + pair(117, 81 + 7 * i) + " " + pair(155, 285 - i) + " " + pair(288, bend)
      + "S" + pair(471, 159 - 7 * i) + " " + pair(598, 48 + i * 4.3);
  }
  return { id, family: gift.family, motif: gift.motif, cx, cy, rays, compass, wind, flecks, sparkles };
}
