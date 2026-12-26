import { foundations } from "./spellGlyphs/foundations.ts";
import { elements } from "./spellGlyphs/elements.ts";
import { carriers } from "./spellGlyphs/carriers.ts";
import { tools } from "./spellGlyphs/tools.ts";
import { infusions } from "./spellGlyphs/infusions.ts";

// 阴影、内层、明面、反光、背景辉光。金色雷光以冷紫背光衬托，和火系区分。
const paints = {
  fire:    ["#68153d", "#d7331c", "#ff9d11", "#fff272", "#ff4924"],
  ice:     ["#1c2065", "#2256d9", "#40cdf8", "#c8ffff", "#467aff"],
  storm:   ["#7b284b", "#e87913", "#ffd12d", "#fff998", "#9c59ff"],
  leaf:    ["#143843", "#08845e", "#86da34", "#ebff89", "#29cc9c"],
  astral:  ["#2c155f", "#6e29cb", "#cf69ff", "#ffe2ff", "#8756ff"],
  brass:   ["#5e264a", "#ae4d33", "#ffa041", "#fff3a6", "#c568ff"],
  briar:   ["#263d39", "#98442f", "#e94655", "#ecffa3", "#14b677"],
  rose:    ["#511743", "#bb1752", "#ff6063", "#ffe7a3", "#ff446c"],
  mana:    ["#142a68", "#1363ae", "#22dcd7", "#c8fff1", "#5476ff"],
  pearl:   ["#311865", "#7048c4", "#62b9ff", "#f0fdff", "#b15cff"],
  river:   ["#103374", "#087fc1", "#2eecf2", "#d0ffff", "#299fff"],
  steam:   ["#442171", "#9055ca", "#ff883b", "#cfffff", "#57d4ef"],
  pitch:   ["#23113d", "#5b205e", "#e54c86", "#ffdc84", "#b152a4"],
  emberOil: ["#4a1048", "#bf1846", "#ff731b", "#fff277", "#f84475"],
  viper:   ["#183440", "#319755", "#b2ef28", "#f1ffc0", "#61e12d"],
  berry:   ["#201942", "#7040a4", "#a3eb5d", "#fbffb9", "#b936e8"],
  toxinFire: ["#501e26", "#e04317", "#c0ed29", "#fffc8f", "#ef4329"],
  amber:   ["#672927", "#b24e14", "#fbb020", "#fff9ac", "#f27a18"],
  coldAmber: ["#243574", "#207cd3", "#6ddcff", "#ffdf7e", "#f29c25"],
  nectar:  ["#3d3032", "#849833", "#ffa728", "#efff83", "#9dd924"],
} as const;

type Trail = "slash" | "orbit" | "nova" | "tide" | "hit" | "clock" | "break" | "array" | "tool" | "splash";

/** 100 单位画布。主体剪影、亮芯、刻线及可选暗面由每张卡独立绘制。 */
export type Drawing = readonly [
  paint: keyof typeof paints, trail: Trail, body: string, core: string, lines: string, shade?: string,
];

const drawings: Record<string, Drawing> = { ...foundations, ...elements, ...carriers, ...tools, ...infusions };
const urls = new Map<string, string>();

const trails: Record<Trail, string> = {
  splash: "M5 62Q9 55 17 55Q-4 68 51 68Q99 68 86 54Q111 74 51 74Q10 74 5 62ZM7 36Q25 42 25 53Q13 55 7 36ZM87 46Q82 31 96 25Q98 37 87 46ZM72 77Q90 73 95 87Q76 85 72 77Z",
  slash: "M5 80Q31 40 83 14Q45 43 5 80ZM21 92Q58 56 90 40Q46 72 21 92Z",
  orbit: "M9 64C-5 32 87 13 94 42C71 23 3 47 9 64ZM94 47C97 76 27 93 7 69C33 82 83 67 94 47Z",
  nova: "M5 18L37 40L30 8L52 36L84 8L67 42L96 33L75 59L91 81L57 71L42 95L33 68L5 77L25 48Z",
  tide: "M4 70Q26 25 74 16Q40 28 4 70ZM10 87C62 50 70 80 96 19C80 87 47 61 10 87Z",
  // 命中、定时、消散分别用撞击星、刻度环和断裂的冠冕托住载体。
  hit: "M50 4L59 31L85 15L69 41L96 50L69 59L85 85L59 69L50 96L41 69L15 85L31 59L4 50L31 41L15 15L41 31Z",
  clock: "M50 4A46 46 0 1 1 49.9 4ZM50 9A41 41 0 1 0 50.1 9ZM50 1L56 15H44ZM50 99L44 85H56ZM1 50L15 44V56ZM99 50L85 56V44Z",
  break: "M8 49L14 21L38 8L21 29ZM53 6L82 15L94 41L76 23ZM9 61L24 77L43 95L17 85ZM57 94L76 76L93 56L86 84Z",
  array: "M4 65Q50 4 96 65Q50 18 4 65ZM10 78Q50 32 90 78Q50 44 10 78Z",
  tool: "M9 42L13 19L38 8L21 24ZM92 55L86 82L61 92L79 76ZM14 62L36 85L20 79ZM63 13L81 19L87 37Z",
};

function glint(x: number, y: number, radius: number) {
  return '<path transform="translate(' + x + " " + y + ') scale(' + radius / 10 +
    ')" d="M0-10Q1-1 7 0Q1 1 0 10Q-1 1-7 0Q-1-1 0-10Z" fill="#fffde6"/>';
}

function render([paint, trail, body, core, lines, shade]: Drawing): string {
  const [deep, low, mid, light, glow] = paints[paint];
  const relay = trail === "hit" || trail === "clock" || trail === "break";
  const trim = relay || trail === "array" ? "#ffd277" : light;
  const sweep = trail === "tide" || trail === "slash";
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 100 100">',
    '<defs>',
    '<radialGradient id="a"><stop stop-color="' + mid + '" stop-opacity=".95"/><stop offset=".58" stop-color="' + glow + '" stop-opacity=".62"/><stop offset="1" stop-color="' + glow + '" stop-opacity="0"/></radialGradient>',
    '<linearGradient id="b" x1="0" y1="1" x2=".68" y2="0"><stop stop-color="' + deep + '"/><stop offset=".22" stop-color="' + low + '"/><stop offset=".51" stop-color="' + mid + '"/><stop offset=".71" stop-color="' + low + '"/><stop offset="1" stop-color="' + light + '"/></linearGradient>',
    '<linearGradient id="c" x1=".15" y1="0" x2=".86" y2="1"><stop stop-color="#fff"/><stop offset=".36" stop-color="' + light + '"/><stop offset=".65" stop-color="#fff"/><stop offset="1" stop-color="' + mid + '"/></linearGradient>',
    '</defs>',
    '<ellipse cx="50" cy="50" rx="50" ry="48" fill="url(#a)"/>',
    '<g transform="translate(3 3) scale(.94)" stroke-linejoin="round" stroke-linecap="round" fill-rule="evenodd">',
    '<path d="' + trails[trail] + '" fill="' + (relay ? "#ffcf65" : mid) + '" opacity="' + (trail === "nova" ? ".34" : ".67") + '"/>',
    '<path d="' + body + '" fill="' + deep + '" stroke="#130d31" stroke-width="6.5" opacity=".9"/>',
    '<path id="body" d="' + body + '" fill="url(#b)" stroke="' + trim + '" stroke-width="2.2"/>',
    shade ? '<path d="' + shade + '" fill="' + deep + '" opacity=".69"/>' : "",
    '<path d="' + core + '" fill="url(#c)" stroke="' + light + '" stroke-width="1.4"/>',
    '<path d="' + lines + '" fill="none" stroke="' + deep + '" stroke-width="4.3" opacity=".64"/>',
    '<path d="' + lines + '" fill="none" stroke="' + (relay ? "#ffdf86" : "#fffce2") + '" stroke-width="2.2"/>',
    glint(sweep ? 22 : 16, sweep ? 39 : 28, 6.5), glint(sweep ? 69 : 83, sweep ? 78 : 72, 4.5),
    '<circle cx="27" cy="19" r="1.5" fill="' + trim + '"/><circle cx="89" cy="61" r="1.4" fill="' + trim + '"/>',
    '</g></svg>',
  ].join("");
}

/** 只接受本地术谱键。未知法术由调用方处理。 */
export function spellGlyph(id: string): string | undefined {
  if (!Object.hasOwn(drawings, id)) return undefined;
  const cached = urls.get(id);
  if (cached) return cached;
  const url = "data:image/svg+xml," + encodeURIComponent(render(drawings[id]));
  urls.set(id, url);
  return url;
}
