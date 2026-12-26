import { describe, expect, it } from "vitest";
import { SPELLS } from "@spellweft/game-data";
import { spellGlyph } from "../src/game/spellGlyph";

const prefix = "data:image/svg+xml,";
const cards = Object.keys(SPELLS);

// SVG 渲染器遇到缺失坐标会静默截断。逐段检查本地使用的绝对路径指令及弧线标志位。
function checkPath(id: string, path: string) {
  const sizes: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, Q: 4, C: 6, A: 7, Z: 0 };
  if (!/^M[\d .,MLHVQCAZ-]+$/.test(path)) throw new Error(id + " 非法路径 " + path);
  for (const match of path.matchAll(/([A-Z])([^A-Z]*)/g)) {
    const [, command, args] = match;
    const coords = (args.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    if (coords.length !== sizes[command]) throw new Error(id + " 坐标数错误 " + match[0]);
    if (command === "A" && !coords.slice(3, 5).every(n => n === 0 || n === 1)) {
      throw new Error(id + " 非法弧线 " + match[0]);
    }
  }
}

describe("星织法术图标", () => {
  it("每一张卡均有独立主剪影", () => {
    const shapes = new Set<string>();
    expect(cards.length).toBeGreaterThanOrEqual(160);
    for (const id of cards) {
      const url = spellGlyph(id);
      expect(url?.startsWith(prefix), id).toBe(true);
      expect(spellGlyph(id)).toBe(url);
      const svg = decodeURIComponent(url!.slice(prefix.length));
      expect(svg).toContain('viewBox="0 0 100 100"');
      const path = svg.match(/<path id="body" d="([^"]+)"/)?.[1];
      expect(path, id).toMatch(/^M[\d .,MLHVQCASZ-]+Z$/);
      for (const [, d] of svg.matchAll(/ d="([^"]+)"/g)) checkPath(id, d);
      expect(shapes.has(path!), id).toBe(false);
      shapes.add(path!);
    }
    expect(shapes.size).toBe(cards.length);
  });

  it("解码完整，渐变均为内部引用，禁止脚本、文字、网络和外部图像", () => {
    const tags = new Set(["svg", "defs", "linearGradient", "radialGradient", "stop", "g", "path", "ellipse", "circle"]);
    for (const id of cards) {
      const url = spellGlyph(id)!;
      expect(url.slice(prefix.length), id).not.toMatch(/[<>#"\s]/);
      const svg = decodeURIComponent(url.slice(prefix.length));
      expect(svg, id).toMatch(/^<svg [^>]+>.*<\/svg>$/);
      expect(svg, id).not.toMatch(/(?:\son\w+\s*=|href|javascript|style=|<!|<\?|&|NaN|Infinity|undefined|url\((?!#))/i);
      for (const tag of svg.matchAll(/<\/?(\w+)/g)) {
        if (!tags.has(tag[1])) throw new Error(id + " 不允许的标签 " + tag[1]);
      }
      const ids = Array.from(svg.matchAll(/ id="([^"]+)"/g), match => match[1]);
      expect(new Set(ids).size, id).toBe(ids.length);
      for (const match of svg.matchAll(/url\(#([^)]+)\)/g)) {
        if (!ids.includes(match[1])) throw new Error(id + " 渐变引用错误 " + match[1]);
      }
      expect(svg).toContain("<linearGradient");
      expect(svg).toContain("<radialGradient");
    }
  });

  it("陌生输入不会取到原型属性或插入 SVG", () => {
    for (const id of ["", "spell.", "spell.unknown", "kiln_pin", "__proto__", "constructor", "spell.toString", "spell.__proto__", 'spell.kiln_pin"><script>']) {
      expect(spellGlyph(id)).toBeUndefined();
    }
  });
});
