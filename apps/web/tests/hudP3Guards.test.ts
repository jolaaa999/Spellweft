import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * HUD P3 守卫（ISSUE-20261105-083）。
 *
 * 为什么不做组件挂载：web 测试环境没有浏览器布局能力，真实像素只能由
 * `.tmp-hud/p3/probe.mjs`（CDP 三档实测）量测。
 *
 * 但纯「源码文本断言」守不住本轮修复：复审实测删掉 Hud.vue 里整块右列布局 CSS 后，
 * 旧的 `toContain("flex-direction: column;")` 依然全绿（复审 R1）。所以这里改成两层
 * 结构 / 声明级守卫：
 *   1. 模板按标签树真实解析，校验 `.hud-region-info` 与 `.panel-right` 是
 *      `.hud-right-col` 的**直接子元素**（不是后代）——R3；
 *   2. `<style>` 解析成「选择器 -> 声明表」后按声明名/值比对，抹平空格、换行、
 *      属性顺序与注释差异，同时保留「声明被删就变红」的灵敏度——R1。
 * 这两层分别对「删整块布局 CSS」「拆掉包裹层」两种退化生效。
 */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SFC = readFileSync(path.join(HERE, "..", "src", "ui", "Hud.vue"), "utf8");

/* ---------------- 模板结构解析 ---------------- */

type TplNode = { tag: string; classes: string[]; children: TplNode[] };

const VOID_TAGS = new Set(["br", "hr", "img", "input", "meta", "link", "source"]);

/**
 * 极简 SFC 模板解析：按标签栈还原父子关系。
 * 只需处理本文件用到的 div/span/template/button，因此不引第三方解析器；
 * 扫描 attribute 时跳过引号内的 `>`（属性里可能有比较表达式）。
 */
function parseTemplate(html: string): TplNode {
  const root: TplNode = { tag: "#root", classes: [], children: [] };
  const stack: TplNode[] = [root];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) break;
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    let j = lt + 1;
    let quote = "";
    for (; j < html.length; j += 1) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = "";
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === ">") break;
    }
    const raw = html.slice(lt + 1, j);
    i = j + 1;
    if (raw.startsWith("/")) {
      const name = raw.slice(1).trim().split(/\s+/)[0].toLowerCase();
      for (let k = stack.length - 1; k > 0; k -= 1) {
        if (stack[k].tag === name) {
          stack.length = k;
          break;
        }
      }
      continue;
    }
    const selfClosing = raw.trimEnd().endsWith("/");
    const body = selfClosing ? raw.trimEnd().slice(0, -1) : raw;
    const tag = (body.match(/^[A-Za-z][\w:-]*/) ?? [""])[0].toLowerCase();
    if (!tag) continue;
    const attrText = body.slice(tag.length);
    const classMatch = /\sclass\s*=\s*"([^"]*)"/.exec(attrText);
    const node: TplNode = {
      tag,
      classes: classMatch ? classMatch[1].trim().split(/\s+/).filter(Boolean) : [],
      children: [],
    };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing && !VOID_TAGS.has(tag)) stack.push(node);
  }
  return root;
}

function findAll(node: TplNode, pred: (n: TplNode) => boolean): TplNode[] {
  const out: TplNode[] = [];
  const walk = (n: TplNode): void => {
    for (const child of n.children) {
      if (pred(child)) out.push(child);
      walk(child);
    }
  };
  walk(node);
  return out;
}

/** 只解析模板：先剥掉 script/style，避免 TS 泛型与 CSS 里的符号干扰标签扫描。 */
function templateTree(): TplNode {
  const stripped = SFC.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "");
  const tree = parseTemplate(stripped);
  const tpl = tree.children.find((n) => n.tag === "template");
  expect(tpl, "Hud.vue 应有顶层 <template> 块").toBeTruthy();
  return tpl as TplNode;
}

/* ---------------- CSS 声明解析 ---------------- */

type Decls = Map<string, string>;

/** 选择器归一化：抹平 `>` 两侧空格、连续空白与大小写差异。 */
function normSelector(selector: string): string {
  return selector.replace(/\s+/g, " ").replace(/\s*>\s*/g, ">").trim().toLowerCase();
}

function styleSource(): string {
  const blocks = [...SFC.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
  expect(blocks.length, "Hud.vue 应有 <style> 块").toBeGreaterThan(0);
  return blocks.join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
}

function parseCss(css: string): Array<{ selector: string; decls: Decls }> {
  const rules: Array<{ selector: string; decls: Decls }> = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectorText = m[1].trim();
    if (selectorText.startsWith("@")) continue;
    const decls: Decls = new Map();
    for (const part of m[2].split(";")) {
      const idx = part.indexOf(":");
      if (idx <= 0) continue;
      const prop = part.slice(0, idx).trim().toLowerCase();
      const value = part.slice(idx + 1).trim().replace(/\s+/g, " ").toLowerCase();
      if (prop && value) decls.set(prop, value);
    }
    for (const one of selectorText.split(",")) {
      const key = normSelector(one);
      if (key) rules.push({ selector: key, decls });
    }
  }
  return rules;
}

const CSS_RULES = parseCss(styleSource());

/** 按文档顺序合并同名选择器的声明，近似 CSS 层叠（同权重后写覆盖先写）。 */
function declsFor(selector: string): Decls {
  const merged: Decls = new Map();
  const want = normSelector(selector);
  for (const rule of CSS_RULES) {
    if (rule.selector !== want) continue;
    for (const [prop, value] of rule.decls) merged.set(prop, value);
  }
  return merged;
}

function expectDecl(selector: string, prop: string, expected: string, why: string): void {
  const actual = declsFor(selector).get(prop);
  expect(actual, `${selector} 缺少 ${prop} 声明（${why}）`).toBe(expected);
}

function pxValue(raw: string | undefined): number {
  const m = raw ? /^(-?\d+(?:\.\d+)?)(px)?$/.exec(raw.trim()) : null;
  expect(m, `尺寸声明需写成 px 数值（无单位的 0 视作 0px），实际为 "${raw}"`).not.toBeNull();
  const num = Number((m as RegExpExecArray)[1]);
  const unit = (m as RegExpExecArray)[2];
  expect(unit === "px" || num === 0, `尺寸必须带 px 单位（0 可省略），实际为 "${raw}"`).toBe(true);
  return num;
}

/** 解析 flex 简写里的 grow/shrink（缺省值按 CSS 规范取 1）。 */
function flexFactor(value: string): { grow: number; shrink: number } {
  const nums = value
    .split(" ")
    .filter((t) => /^\d+(?:\.\d+)?$/.test(t))
    .map(Number);
  return { grow: nums.length > 0 ? nums[0] : 1, shrink: nums.length > 1 ? nums[1] : 1 };
}

describe("HUD P3 守卫（ISSUE-20261105-083）", () => {
  it("地图打开时 onTrackKey 不处理 T（避免与地图交互冲突）", () => {
    const start = SFC.indexOf("function onTrackKey");
    expect(start).toBeGreaterThan(-1);
    const end = SFC.indexOf("onMounted(", start);
    const body = SFC.slice(start, end);
    expect(body).toContain("if (hud.map.open) return;");
    // 守卫必须排在取消动作之前，否则加了也不生效
    expect(body.indexOf("if (hud.map.open) return;")).toBeLessThan(body.indexOf("cancelTrack();"));
  });

  it("取消按钮命中区高度不低于 24px", () => {
    const raw = declsFor(".objective-cancel").get("min-height");
    // 原断言只检查「有没有 padding」，padding 怎么写都通过，等于死断言；
    // 这里只锁真正的需求：命中区高度下限（10px 字号 + 3px 内边距只有 23.5px）。
    expect(raw, ".objective-cancel 必须显式声明 min-height").toBeTruthy();
    expect(pxValue(raw)).toBeGreaterThanOrEqual(24);
  });

  it("右列容器结构：区域信息与统计面板是 .hud-right-col 的直接子元素（R3）", () => {
    const tpl = templateTree();
    const cols = findAll(tpl, (n) => n.classes.includes("hud-right-col"));
    expect(cols.length, "模板里应恰好有一个 .hud-right-col 容器").toBe(1);
    const col = cols[0];
    // 必须是一级子元素：只断言「后代存在」时，拆掉包裹层（两块面板各自 fixed）仍然全绿
    const directChildren = col.children;
    const regionIdx = directChildren.findIndex((c) => c.classes.includes("hud-region-info"));
    const panelIdx = directChildren.findIndex((c) => c.classes.includes("panel-right"));
    expect(regionIdx, ".hud-region-info 必须是 .hud-right-col 的直接子元素，而不是后代").toBeGreaterThanOrEqual(0);
    expect(panelIdx, ".panel-right 必须是 .hud-right-col 的直接子元素，而不是后代").toBeGreaterThanOrEqual(0);
    // 顺序沿用原来的上下关系：区域信息在上、统计面板在下
    expect(regionIdx).toBeLessThan(panelIdx);
    // 两块面板全局只能各出现一次，防止「列里留一份、外面又挂一份」的假修复
    expect(findAll(tpl, (n) => n.classes.includes("hud-region-info")).length).toBe(1);
    expect(findAll(tpl, (n) => n.classes.includes("panel-right")).length).toBe(1);
  });

  it("右列容器声明：纵向 flex 列，两块子面板回到普通流（R1）", () => {
    const col = declsFor(".hud-right-col");
    expectDecl(".hud-right-col", "display", "flex", "右列必须靠 flex 排版，不能各写死 top");
    expectDecl(".hud-right-col", "flex-direction", "column", "必须纵向排列，否则两块面板并排");
    expectDecl(".hud-right-col", "position", "fixed", "右列仍是固定定位容器");
    // 无 G 提示时：列顶 46 + 区域信息最小高 86 = 统计面板顶边 132（旧版式）
    expect(pxValue(col.get("top")), "右列顶边必须仍是 46px").toBe(46);
    // 子面板必须复位为 static：任一漏写就会退回固定 top 重叠
    expectDecl(".hud-right-col > .hud-region-info", "position", "static", "子面板必须回到普通流");
    expectDecl(".hud-right-col > .hud-region-info", "top", "auto", "子面板不能保留写死的 top");
    expectDecl(".hud-right-col > .panel-right", "position", "static", "子面板必须回到普通流");
  });

  it("右列高度语义：区域信息不收缩、统计面板可收缩但保留最小可用高度（R1 + R2）", () => {
    const region = declsFor(".hud-right-col > .hud-region-info");
    const panel = declsFor(".hud-right-col > .panel-right");
    const regionFlex = flexFactor(region.get("flex") ?? "");
    expect(regionFlex.shrink, "区域信息是固定高度块，不能参与收缩").toBe(0);
    // 86px 是「列顶 46 + 86 = 统计面板顶边 132」的尺寸预算，也是区域信息的最小占位
    expect(pxValue(region.get("min-height")), "区域信息最小高度必须保留 86px 预算").toBe(86);
    // 统计面板承接全部收缩：max-height 交给列高决定，不再用 calc 写死
    expectDecl(".hud-right-col > .panel-right", "max-height", "none", "高度上限由列容器决定");
    const panelFlex = flexFactor(panel.get("flex") ?? "");
    expect(panelFlex.grow, "统计面板不主动占满剩余空间").toBe(0);
    expect(panelFlex.shrink, "统计面板必须能收缩，否则列内容超出时直接溢出").toBeGreaterThan(0);
    // 复审 P2：下限不能写死成 120px。视口高 600–689px 时列内可用高度不足 120px，
    // 写死的下限会把统计面板顶出列底、压住右下 .hud-objectives（.hud-right-col 没有 overflow 兜底）。
    // 因此断言「自夹取」形式：min-height: min(120px, 列内可用高度)，
    // 且可用高度必须从 100vh 起算并逐项扣掉列底部预算——矮窗口才会自动收缩，高窗口仍取 120px。
    const panelMinHeight = (panel.get("min-height") ?? "").replace(/\s+/g, " ").trim();
    const selfClamp = /^min\(120px, calc\((.+)\)\)$/.exec(panelMinHeight);
    expect(
      selfClamp,
      `统计面板最小高度必须写成自夹取 min(120px, calc(...))，不能是固定值；实际为 "${panelMinHeight}"`,
    ).not.toBeNull();
    const budget = (selfClamp as RegExpExecArray)[1];
    expect(budget.split(" ")[0], "可用高度必须从 100vh 起算，否则矮窗口不会收缩").toBe("100vh");
    // 常量与 Hud.vue 里列容器/小地图/任务面板/区域信息同一套（列 top 46 / 间距 12 / 任务面板 189 / 底边 24 / 区域信息 86）
    for (const term of ["46px", "var(--hud-map-size, 224px)", "12px", "189px", "24px", "86px"]) {
      expect(budget, `预算缺少扣除项 ${term}（必须与 .hud-right-col 同口径）`).toContain(`- ${term}`);
    }
    // 按声明自身复算各视口下的下限：高窗口仍是 120px（三档几何零变化），矮窗口收缩到可用高度
    const clampAt = (vh: number, map: number): number => {
      let avail = vh - map;
      for (const m of budget.matchAll(/- (\d+(?:\.\d+)?)px/g)) avail -= Number(m[1]);
      return Math.min(120, avail);
    };
    // ≤800px 高时 --hud-map-size 降为 212px（Hud.vue 的 @media 规则），否则 224px
    const mapFor = (vh: number): number => (vh <= 800 ? 212 : 224);
    expect(clampAt(941, mapFor(941)), "1672×941 仍是 120px 下限").toBe(120);
    expect(clampAt(900, mapFor(900)), "1440×900 仍是 120px 下限").toBe(120);
    expect(clampAt(768, mapFor(768)), "1366×768 仍是 120px 下限").toBe(120);
    expect(clampAt(689, mapFor(689)), "689px 恰好贴合，仍是 120px 下限").toBe(120);
    expect(clampAt(600, mapFor(600)), "600px 时下限必须收缩到可用高度").toBeLessThan(120);
    expect(clampAt(600, mapFor(600)), "600px 时可用高度应为 31px").toBe(31);
    // 收缩后列内内容恰好落到列底，不再越界压住任务面板（<569px 属既有退化，不在本修复范围）
    for (const vh of [569, 600, 640, 689, 720, 768, 900, 941]) {
      const map = mapFor(vh);
      const content = 46 + 86 + Math.max(0, clampAt(vh, map)) + map + 12 + 189 + 24;
      expect(content, `${vh}px 高时列内内容 ${content}px 不得超出视口`).toBeLessThanOrEqual(vh);
    }
  });
});
