/**
 * 地图预览 CLI（不依赖 Babylon.js，也不依赖浏览器）。
 *
 * 用法（Windows PowerShell）：
 *   pnpm --filter @spellweft/worldgen-core preview -- --seed spellweft --mode world
 *   pnpm --filter @spellweft/worldgen-core preview -- --seed spellweft --mode graph
 *   pnpm --filter @spellweft/worldgen-core preview -- --seed spellweft --mode chunk --cx 3 --cz 2
 *   pnpm --filter @spellweft/worldgen-core preview -- --seed spellweft --mode tiles --step 4
 *   pnpm --filter @spellweft/worldgen-core preview -- --seed spellweft --mode png --out world.png
 *   pnpm --filter @spellweft/worldgen-core preview -- --seed spellweft --mode locations
 *
 * 也可以直接：
 *   node --experimental-strip-types scripts/preview.ts --seed spellweft --mode world
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { COMPACT_WORLDGEN_CONFIG, DEFAULT_WORLDGEN_CONFIG, generateWorld } from "../src/index.ts";
import {
  WORLD_ASCII_LEGEND,
  renderChunkAscii,
  renderLocationList,
  renderRegionList,
  renderTileAscii,
  renderWorldAscii,
  renderWorldPng,
} from "../src/preview/index.ts";

interface CliOptions {
  seed: string;
  mode: "world" | "graph" | "chunk" | "tiles" | "png" | "locations";
  cx: number;
  cz: number;
  step: number;
  pixels: number;
  compact: boolean;
  out: string;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    seed: "spellweft",
    mode: "world",
    cx: 0,
    cz: 0,
    step: 4,
    pixels: 2,
    compact: false,
    out: "world-preview.png",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const next = argv[i + 1];
    switch (arg) {
      case "--seed":
        if (next) { options.seed = next; i += 1; }
        break;
      case "--mode":
        if (next && ["world", "graph", "chunk", "tiles", "png", "locations"].includes(next)) {
          options.mode = next as CliOptions["mode"];
          i += 1;
        }
        break;
      case "--cx":
        if (next) { options.cx = Number.parseInt(next, 10); i += 1; }
        break;
      case "--cz":
        if (next) { options.cz = Number.parseInt(next, 10); i += 1; }
        break;
      case "--step":
        if (next) { options.step = Math.max(1, Number.parseInt(next, 10)); i += 1; }
        break;
      case "--pixels":
        if (next) { options.pixels = Math.max(1, Number.parseInt(next, 10)); i += 1; }
        break;
      case "--out":
        if (next) { options.out = next; i += 1; }
        break;
      case "--compact":
        options.compact = true;
        break;
      case "--help":
        console.log("参数：--seed <str> --mode world|graph|chunk|tiles|png|locations --cx <n> --cz <n> --step <n> --pixels <n> --compact --out <file>");
        process.exit(0);
        break;
      default:
        break;
    }
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
const config = options.compact ? COMPACT_WORLDGEN_CONFIG : DEFAULT_WORLDGEN_CONFIG;
const world = generateWorld(options.seed, { config });

switch (options.mode) {
  case "graph": {
    console.log(renderRegionList(world));
    break;
  }
  case "chunk": {
    console.log(renderChunkAscii(world, options.cx, options.cz));
    break;
  }
  case "tiles": {
    console.log(renderTileAscii(world, options.step));
    break;
  }
  case "locations": {
    console.log(renderLocationList(world));
    break;
  }
  case "png": {
    const result = renderWorldPng(world, { pixelsPerTile: options.pixels });
    const target = resolve(options.out);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, result.png);
    console.log(
      "已写出 " + target + " (" + result.width + "x" + result.height + ", 降采样步长 " + result.step + ")",
    );
    break;
  }
  case "world":
  default: {
    console.log(renderRegionList(world));
    console.log("");
    console.log(renderWorldAscii(world));
    console.log("");
    console.log("图例：" + WORLD_ASCII_LEGEND);
    break;
  }
}
