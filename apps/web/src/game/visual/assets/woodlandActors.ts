import type { AnimClipDef, AnimViewClip, AnimViewName, CharacterAnimManifest } from "./characterAnimAssets";
import sheets from "./woodlandFrames.json";

export type WoodlandSheet = keyof typeof sheets;
const PLAYER_PAGES = {
  wizard: "action",
  frostbell: "frostbellAction",
  stormcaller: "stormcallerAction",
} as const satisfies Record<string, WoodlandSheet>;
export type PlayerSheet = keyof typeof PLAYER_PAGES;
/** 敌人的实际显示高度。动画、四向回退、图鉴都由同一张表决定使用哪种轮廓。 */
export const ENEMY_HEIGHTS = {
  skeleton: 2, slime: 1.05, mage: 1.75,
  chaser: 1.1, hexer: 1.52, brute: 2.15, queen: 2.1,
} as const satisfies Partial<Record<WoodlandSheet, number>>;
export type EnemySheet = keyof typeof ENEMY_HEIGHTS;
type Actor = PlayerSheet | EnemySheet;

const ENEMY_SHEETS: Readonly<Record<string, EnemySheet>> = {
  "enemy.slime": "slime",
  "enemy.archer": "skeleton",
  "enemy.mage": "mage",
  "enemy.chaser": "chaser",
  "enemy.hexer": "hexer",
  "enemy.crystal_brute": "brute",
  "enemy.fungal_queen": "queen",
  // 仅用于旧动作页和静态后备。正式绘本与图鉴各自有六套独立造型。
  "enemy.elite_forest": "chaser",
  "enemy.elite_mine": "brute",
  "enemy.elite_fungal": "queen",
  "enemy.elite_ice": "skeleton",
  "enemy.elite_ruins": "mage",
  "enemy.elite_abyss": "hexer",
};

export function enemySheet(id: string): EnemySheet | undefined {
  const base = id.endsWith(".elite") ? id.slice(0, -6) : id;
  return Object.hasOwn(ENEMY_SHEETS, base) ? ENEMY_SHEETS[base] : undefined;
}

/** 一张实际正面画稿在方形图鉴中的等比取景。裁掉帧外空白，不能借用隔壁姿势。 */
export function enemyPortraitStyle(id: string): Record<string, string> {
  const base = import.meta.env.BASE_URL ?? "/";
  if (id === "enemy.guardian") {
    return {
      backgroundImage: 'url("' + base + 'assets/art/library/characters/guardian-portrait.png")',
      backgroundSize: "contain", backgroundPosition: "center bottom", backgroundRepeat: "no-repeat",
    };
  }
  const name = enemySheet(id);
  if (!name) return {};
  const page = sheets[name];
  const [x, y, w, h] = page.frames[0];
  const side = Math.max(w, h) / .93;
  const left = x + w / 2 - side / 2, top = y + h - side * .965;
  return {
    backgroundImage: 'url("' + base + 'assets/art/characters/anim/' + page.file + '")',
    backgroundSize: (100 * page.width / side) + "% " + (100 * page.height / side) + "%",
    backgroundPosition: (100 * left / (page.width - side)) + "% " + (100 * top / (page.height - side)) + "%",
    backgroundRepeat: "no-repeat",
    clipPath: `inset(${(y - top) * 100 / side}% ${(x - left) * 100 / side}% 3.5%)`,
  };
}

/** 两种浮空敌人的尾焰或裙尖离地，受击和死亡落回接触面。 */
export function hoverLift(sheet: WoodlandSheet | undefined, time: number, cell: number): number {
  if (cell >= 14) return 0;
  if (sheet === "hexer") return .13 + .06 * Math.sin(time * 3.8);
  if (sheet === "queen") return .11 + .08 * Math.sin(time * 2.6);
  return 0;
}

/** 游戏内只接受已登记的主角，不把档案传入的 ID 拼入资源路径。 */
export function playerSheet(characterId: string): PlayerSheet {
  if (characterId === "character.frostbell") return "frostbell";
  if (characterId === "character.stormcaller") return "stormcaller";
  return "wizard";
}

export function actionSheet(name?: WoodlandSheet): WoodlandSheet | undefined {
  return name && name in PLAYER_PAGES ? PLAYER_PAGES[name as PlayerSheet] : undefined;
}

const VIEWS: AnimViewName[] = ["front", "side", "back"];

/** 动作序列引用整幅独立原画。0–15 为各自的基础页，16–31 为玩家专用动作页。 */
function clip(frameMs: number, loop: boolean, draw: (facing: number, base: number) => number[]): AnimClipDef {
  const views: Record<string, AnimViewClip> = {};
  VIEWS.forEach((name, i) => {
    const cells = draw(i, i*4);
    views[name] = { row: 0, frames: cells.length, cells };
  });
  return { frameMs, loop, views };
}

function actorClips(actor: Actor): Record<string, AnimClipDef> {
  const idle = clip(145, true, (_, b) => [...Array<number>(14).fill(b), b+1, b]);
  const pace = actor === "brute" ? 148 : actor === "chaser" ? 78 : actor === "queen" ? 133 : 100;
  const move = clip(pace, true, (_, b) => actor === "slime" ? [b, b+2, b+3, b+3, b] : [b+2, b, b+3, b]);
  if (actionSheet(actor)) return {
    idle, move,
    cast: clip(65, false, (i, b) => [12+i, 12+i, 12+i, b]),
    castQ: clip(85, false, (i, b) => [24+i, 24+i, 24+i, 12+i, 12+i, b]),
    hurt: clip(72, false, (i, b) => [16+i, 16+i, 16+i, b]),
    dash: clip(54, false, i => [20+i, i === 1 ? 23 : 20+i, 20+i, 20+i]),
    death: clip(100, false, i => [16+i, 19, 28, 29, 30, 31]),
    victory: clip(154, true, () => [15, 27, 27, 15, 15, 15]),
  };
  const strike = clip(80, false, (i, b) => {
    const attack = i === 0 ? 12 : i === 1 ? 13 : actor === "slime" ? 11 : 10;
    return [b+1, attack, attack, attack, attack, attack];
  });
  return {
    idle, move, cast: strike, attack: strike,
    hurt: clip(85, false, (_, b) => [14, 14, b]),
    death: clip(98, false, () => [14, 15, 15, 15]),
  };
}

/** 旧清单仍提供高度、角色名与未替换角色，动作索引和图集文件始终一起替换。 */
export function withWoodlandActors(base: CharacterAnimManifest): CharacterAnimManifest {
  const characters = { ...base.characters };
  const install = (name: Actor, height: number) => {
    const sheet = sheets[name];
    characters[name] = {
      height, file: sheet.file, width: sheet.width, heightPx: sheet.height,
      sheet: name, clips: actorClips(name),
    };
  };
  const wizard = base.characters.wizard;
  if (wizard) for (const name of Object.keys(PLAYER_PAGES) as PlayerSheet[]) install(name, wizard.height);
  for (const name of Object.keys(ENEMY_HEIGHTS) as EnemySheet[]) {
    install(name, base.characters[name]?.height ?? ENEMY_HEIGHTS[name]);
  }
  return { ...base, characters, version: base.version + "-woodland-2" };
}

export function sheetFile(sheet: WoodlandSheet): string { return sheets[sheet].file; }

/** SpriteManager 的 packed 格式。不在运行时读像素或重新打包纹理。 */
export function packedSheet(sheet: WoodlandSheet): string {
  const frames = Object.fromEntries(sheets[sheet].frames.map(([x,y,w,h], i) => ["pose" + i, { frame: { x,y,w,h } }]));
  return JSON.stringify({ frames });
}

export function poseSize(sheet: WoodlandSheet, cell: number, height: number) {
  const page = sheets[sheet];
  const [, , w, h] = page.frames[cell];
  // 不拉伸帧。侧身、倒地、披风和冲刺均保留实际画幅比例。
  const unit = sheet === "wizard" && cell >= 4 && cell <= 7 ? 258 : page.unit;
  const scale = height / unit;
  // 偏心的法杖与披风会移动包围盒中心。以双脚支点对齐，切换施法和站姿时保持原地。
  const offset = "offsets" in page ? page.offsets[cell] * scale : 0;
  // 两张倒地帧的杖尖低于地面接触面。贴地时以角色躯干为准。
  const sole = sheet === "frostbellAction" && cell >= 14 ? 17
    : sheet === "stormcallerAction" && cell >= 14 ? 11 : 4;
  return { width: w*scale, height: h*scale, sole: sole*scale, offset };
}
