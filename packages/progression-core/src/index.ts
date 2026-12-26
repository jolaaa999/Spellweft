/**
 * @spellweft/progression-core 对外 API。
 *
 * 七个规则模块 + 装配管线 + 事件契约 + 局内外状态容器 + 快照，
 * 全部是纯函数与纯数据：
 * 不依赖 Combat Core / Spell Core / 任何 3D 引擎，可以单独跑测试。
 */

export * from "./rng";
export * from "./effect";
export * from "./budget";
export * from "./events";
export * from "./resources";
export * from "./talent";
export * from "./character";
export * from "./library";
export * from "./relic";
export * from "./inventory";
export * from "./settlement";
export * from "./pipeline";
export * from "./run";
export * from "./snapshot";

export * from "./data/talents";
export * from "./data/characters";
export * from "./data/items";
export * from "./data/relics";
export * from "./data/sample-spells";
