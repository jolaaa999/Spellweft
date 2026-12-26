import type { HudTerrainLayer } from "../hud";
import { hash2, valueNoise } from "../../game/noise";

// 岩面、阴影、空地、坡面、断口。小地图和放大图共用配色和地形符号。
const inks: Record<string, readonly [string, string, string, string, string]> = {
  forest:   ["#1d483f", "#102d32", "#75a273", "#b9c67b", "#6ca083"],
  ruins:    ["#634f42", "#312e32", "#c89964", "#f3d68d", "#e0a66d"],
  mine:     ["#4b4145", "#272630", "#ad7957", "#e0bf75", "#d29168"],
  fungal:   ["#493557", "#281f36", "#9571a1", "#ccb398", "#a689b5"],
  ice:      ["#254f64", "#132f46", "#7bb0be", "#cef7eb", "#85cdd3"],
  abyss:    ["#572c44", "#361b31", "#b9676d", "#e8a177", "#f28295"],
  frontier: ["#633f3d", "#352733", "#be8759", "#e7bf73", "#d28f69"],
};

const PX = 12;
const isRock = (c: string) => c === "#" || c === "%";
const open = (c: string) => c === "+" || c === ".";

/** 纹理和笔触由绝对落格决定。换纸、转向、整图放大均保持同一条岸线和相同的草斑。 */
export function paintTerrain(canvas: HTMLCanvasElement, layer: HudTerrainLayer, biome: string): void {
  const { rows, left, top } = layer;
  const n = rows.length;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx || !n) return;
  if (canvas.width !== n * PX) canvas.width = canvas.height = n * PX;
  ctx.setTransform(PX, 0, 0, PX, 0, 0);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const [stone, shadow, lawn, slope, scar] = inks[biome] ?? inks.forest;
  ctx.fillStyle = "#10202d";
  ctx.fillRect(0, 0, n, n);

  const land = new Path2D(), wall = new Path2D(), path = new Path2D(), rim = new Path2D();
  const fractures = new Path2D(), hatches = new Path2D(), unknown = new Path2D();
  const glints = new Path2D(), tufts = new Path2D(), peaks = new Path2D();
  const veil = new Path2D(), chalk = new Path2D();
  const addLine = (p: Path2D, x1: number, y1: number, x2: number, y2: number) => {
    p.moveTo(x1, y1);
    p.lineTo(x2, y2);
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const cell = rows[j][i];
    if (cell === "?") {
      if ((i + j) % 3 === 0) addLine(unknown, i + .05, j + .95, i + .95, j + .05);
      continue;
    }
    const x = left + i, z = top - 1 - j;
    const r = hash2(x, z, 5243);
    const shade = valueNoise(x * .23, z * .23, 5249);
    const u = i + .5, v = j + .5;
    if (isRock(cell)) {
      wall.rect(i, j, 1, 1);
      if (open(rows[j - 1]?.[i])) addLine(rim, i, j, i + 1, j);
      if (open(rows[j + 1]?.[i])) addLine(rim, i, j + 1, i + 1, j + 1);
      if (open(rows[j][i - 1])) addLine(rim, i, j, i, j + 1);
      if (open(rows[j][i + 1])) addLine(rim, i + 1, j, i + 1, j + 1);
      if (cell === "%") {
        // 残岩仍挡路，用锯齿表示已破损，不把洞中心当路。
        fractures.moveTo(u - .16, j + .06);
        fractures.lineTo(u + .14, v - .1);
        fractures.lineTo(u - .12, v + .09);
        fractures.lineTo(u + .21, j + .94);
      } else if (r < .14 && isRock(rows[j - 1]?.[i]) && isRock(rows[j + 1]?.[i])) {
        peaks.moveTo(i + .06, v + .44);
        peaks.lineTo(u - .04, v - .48);
        peaks.lineTo(i + .94, v + .44);
        if (biome === "forest") {
          addLine(peaks, u - .02, v - .21, u - .02, v + .54);
          addLine(peaks, u - .31, v + .1, u + .27, v + .1);
        }
      } else if (r > .6) {
        addLine(hatches, i + .14, j + .96, i + .77, j + .12);
        addLine(hatches, i + .52, j + .92, i + .92, j + .42);
      }
    } else {
      land.rect(i, j, 1, 1);
      if (cell === "+") {
        // 只连结真正相邻的可通行路面。曲笔宽度不会把斜对角的路连起来。
        addLine(path, u - .05, v, u + .05, v);
        if (rows[j][i + 1] === "+") addLine(path, u, v, i + 1.5, v);
        if (rows[j + 1]?.[i] === "+") addLine(path, u, v, u, j + 1.5);
        if (r > .6) addLine(glints, i + .24, v - .02, i + .6, v + .12);
      } else if (r > .91) {
        tufts.moveTo(u - .31, v - .16);
        tufts.lineTo(u, v + .21);
        tufts.lineTo(u + .16, v - .29);
        addLine(tufts, u, v + .21, u + .39, v);
      }
    }
    if (shade < .42) veil.rect(i, j, 1, 1);
    else if (shade > .63) chalk.rect(i, j, 1, 1);
  }

  const fill = (p: Path2D, color: string) => { ctx.fillStyle = color; ctx.fill(p); };
  const trace = (p: Path2D, color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(p);
  };
  trace(unknown, "#6c879124", .12);
  fill(land, lawn);
  fill(wall, stone);
  fill(veil, "#0b192213");
  fill(chalk, "#ead79612");
  trace(hatches, shadow + "9b", .09);
  trace(peaks, slope + "65", .1);
  trace(tufts, shadow + "65", .11);
  trace(path, "#d8aa66", .99);
  trace(path, "#f4d895", .61);
  trace(glints, "#fff6bcad", .12);
  trace(fractures, scar, .17);
  trace(rim, shadow + "9c", .49);
  trace(rim, slope, .116);
}
