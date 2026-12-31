import { Color4, Sprite, SpriteManager, type Scene } from "../render/runtime";
import { actorAtlas, actorPageReady, EnemyPageResidency } from "./visual/characters/actorAtlas";
import { playerAtlasUrl } from "./visual/assets/characterAnimAssets";
import { enemySheet, ENEMY_HEIGHTS, hoverLift, playerSheet, poseSize, type EnemySheet, type PlayerSheet } from "./visual/assets/woodlandActors";
import type { CombatState, EnemyState } from "@spellweft/combat-core";
import type { ArtLibrary } from "./artAssets";
import { keeperClearance, PLAYER_CLEARANCE, projectActor } from "./visual/actorFocus";

/**
 * 角色精灵层：玩家与敌人从几何体换成 billboard sprite。
 *
 * 为什么用 SpriteManager 而不是每角色一个 plane：
 * - 精灵永远正对镜头（相机是固定倾角的 FreeCamera，不转视角），无需自己做 billboard；
 * - 一个 SpriteManager = 一次 draw call，几十个敌人也不会把提交次数顶上去；
 * - cellIndex 切换就能换朝向/姿态，不需要多张独立贴图。
 *
 * 朝向约定（来自 combat-core）：yaw = atan2(dirX, dirZ)，
 * 相机在玩家 -Z 侧看向 +Z，所以：
 *   dirZ > 0 → 背对镜头（背面图）  dirZ < 0 → 面向镜头（正面图）
 *   dirX > 0 → 侧身朝 +X（侧身图，必要时水平镜像）
 *
 * **表现与逻辑严格分离**：这个文件只读 CombatState，不写任何字段。
 * 角色的权威位置、碰撞半径、固定步长 Tick 全部在 combat-core，这里只负责"看起来怎么样"。
 */

/** 兜底格宽；真值来自派生图集（见 ArtLibrary.spriteAtlas） */
const DEFAULT_CELL = 196;
/** 同屏最多同时存在的角色精灵数（玩家 + 敌人）；超过就不再新建，避免无限增长 */
const CAPACITY = 96;

/**
 * 渲染位置追随逻辑位置的速率（1/s）。
 *
 * 为什么需要它：模拟是固定步长 + 累积器，逻辑位置每 Tick 跳一次；
 * 渲染帧率与 Tick 频率不同步时，精灵会按逻辑步进"顿"着跳，看起来像贴图瞬移。
 * 这里用指数平滑把"上一帧位置 → 权威位置"摊平到连续时间上，
 * 既消掉顿挫，也不会改变任何逻辑结果（偏差最大约 1/20 秒的运动量）。
 */
const FOLLOW_RATE = 20;
/** 攻击脉冲时长（秒） */
const ATTACK_TIME = 0.22;

/** 每种角色在 atlas 里的行：v0 正面 / v1 侧身 / v2 背面 / v3 正面变体 */
const CHAR_ROWS: Record<string, number> = {
  wizard: 0,
  slime: 1,
  shroom: 2,
  bat: 3,
};

/** 旧的四向图集只对有对应行的三类普通敌人兜底，其余敌人使用各自的独立页。 */
const LEGACY_ROWS: Partial<Record<EnemySheet, string>> = {
  slime: "slime", mage: "shroom", skeleton: "bat",
};

interface CharLook {
  row: number;
  /** 世界显示高度（角色本体的高度，不是格子的高度） */
  height: number;
  /** 格子 / 内容高度的比，用来把角色本体高度换算成精灵尺寸 */
  scale: number;
  /** 步态振幅系数：越"胖"的角色压扁越明显 */
  squash: number;
}

/**
 * 渲染侧状态。全部是表现数据，**不回写** CombatState。
 * x/z 是插值后的渲染位置，逻辑位置每帧从 state 里读。
 */
interface ViewState {
  sprite: Sprite;
  sheet?: EnemySheet;
  /** 相机跟随后再按原锚点投影一次，不能拿上帧的缩放结果继续缩。 */
  focus?: { x: number; lift: number; width: number; height: number; clearance: number };
  /** 最近一次有效朝向（速度接近 0 时保持，避免原地抖动时朝向乱跳） */
  facing: number;
  x: number;
  z: number;
  /** 步态相位（弧度）；只有真的在移动时才推进 */
  phase: number;
  /** 0..1 的移动强度（平滑过），所有步态振幅都乘它 */
  moveAmt: number;
  /** 剩余攻击脉冲时间 */
  attack: number;
  /** 阴影尺寸：跟精灵走，避免阴影和角色错位 */
  shadowSize: number;
}

function lookUp(library: ArtLibrary, name: keyof typeof CHAR_ROWS, targetHeight: number): CharLook {
  const tileId = name + ".v0";
  const info = library.manifest.atlases.characters;
  const tile = info?.tiles[tileId];
  const cell = info?.gridCell ?? DEFAULT_CELL;
  const contentH = tile?.contentH ?? cell;
  // 精灵尺寸按整格画，所以要把「角色本体高度」换算成「整格的世界尺寸」
  return {
    row: CHAR_ROWS[name],
    height: targetHeight,
    scale: cell / Math.max(1, contentH),
    // 史莱姆是软体，压扁拉伸比人形角色夸张一倍才读得出来
    squash: name === "slime" ? 2.0 : 1.0,
  };
}

/** yaw/速度方向 → 朝向码：0 正面 / 1 背面 / 2 侧面(右) / 3 侧面(左) */
function facingFromDirection(dirX: number, dirZ: number): number {
  if (Math.abs(dirX) > Math.abs(dirZ)) {
    return dirX > 0 ? 2 : 3;
  }
  return dirZ > 0 ? 1 : 0;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** 帧率无关的指数平滑系数 */
function followK(dt: number, rate: number): number {
  return 1 - Math.exp(-dt * rate);
}

export class CharacterSprites {
  private readonly manager: SpriteManager;
  private readonly playerLook: CharLook;
  private readonly pages = new Map<EnemySheet, SpriteManager>();
  private readonly unavailable = new Set<EnemySheet>();
  private readonly residency = new EnemyPageResidency();
  private readonly enemyLooks = new Map<string, CharLook>();
  private readonly player: ViewState;
  private readonly classicPlayer: Sprite;
  private disposed = false;
  private selected?: { sheet: PlayerSheet; manager: SpriteManager; sprite: Sprite; failed: boolean };
  private readonly enemies = new Map<number, ViewState>();
  private elapsed = 0;
  private playerAlive = true;
  /** 上一帧的玩家弹丸数：用来识别"刚刚开火"，给一个攻击脉冲 */
  private lastPlayerShots = 0;

  private readonly playerPose = { width: 0, height: 0, lift: 0, offset: 0 };

  constructor(private readonly scene: Scene, library: ArtLibrary, characterId = "character.emberwright") {
    // 优先用"四周留白"的派生图集：原图集内容贴边，格子边缘会采到隔壁格像素
    const atlas = library.spriteAtlas("characters");
    if (!atlas) throw new Error("characters atlas missing");
    // cellSize 必须等于图集的格子步长，否则 cellIndex 会取到隔壁格子的像素
    const cell = atlas.cell ?? DEFAULT_CELL;
    // 角色是带 alpha 的插画，用默认混合模式即可（不需要加法混合）
    this.manager = new SpriteManager("sm.characters", atlas.url, CAPACITY, cell, scene);
    this.manager.isPickable = false;
    // 插画图集是带 alpha 的 PNG：显式声明，避免被当成不透明贴图参与排序
    this.manager.texture.hasAlpha = true;

    // 小巫师：主角，视觉高度按原有胶囊高度给。
    // Art-0.2 把角色整体调大一号（1.7→2.0）：2~2.5 头身的 Q 版角色在 13.2 单位
    // 高的相机下只占屏高 9% 会显得"人太小、地图太空"，2.0 之后约占 12%。
    this.playerLook = lookUp(library, "wizard", 2.0);
    this.enemyLooks.set("slime", lookUp(library, "slime", 1.05));
    this.enemyLooks.set("shroom", lookUp(library, "shroom", 1.7));
    this.enemyLooks.set("bat", lookUp(library, "bat", 1.25));

    const playerSprite = new Sprite("player", this.manager);
    this.classicPlayer = playerSprite;
    playerSprite.width = this.playerLook.height * this.playerLook.scale;
    playerSprite.height = playerSprite.width;
    playerSprite.cellIndex = this.playerLook.row * 4;
    this.player = {
      sprite: playerSprite,
      facing: 0,
      x: NaN,
      z: NaN,
      phase: 0,
      moveAmt: 0,
      attack: 0,
      shadowSize: 2.4,
    };
    this.setCharacter(characterId);
  }

  /** 动画清单缺失时，只有当前选中的新角色按需取基础页。加载期间仍保留旧四向精灵。 */
  setCharacter(characterId: string): void {
    if (this.disposed) return;
    const sheet = playerSheet(characterId);
    if (this.selected?.sheet === sheet) return;
    this.releaseSelected();
    if (sheet === "wizard") return;
    const manager = actorAtlas(this.scene, "sm.characters." + sheet, sheet, playerAtlasUrl(sheet), 1, page => {
      if (this.selected?.manager === page) this.selected.failed = true;
    });
    if (!manager) return;
    const sprite = new Sprite("player." + sheet, manager);
    sprite.isVisible = false;
    this.selected = { sheet, manager, sprite, failed: false };
  }

  private releaseSelected(): void {
    const current = this.selected;
    if (!current) return;
    this.selected = undefined;
    this.player.sprite = this.classicPlayer;
    current.sprite.dispose();
    current.manager.dispose();
  }

  /** 所选角色与旧四向页独立判断。受伤闪烁不触发几何角色穿插。 */
  isPlayerReady(): boolean {
    if (this.disposed || !Number.isFinite(this.player.x)) return false;
    const art = this.selected;
    return art && this.player.sprite === art.sprite
      ? !art.failed && actorPageReady(art.manager, art.sprite)
      : actorPageReady(this.manager, this.classicPlayer);
  }

  isEnemyReady(id: number): boolean {
    const view = this.enemies.get(id);
    if (!view || this.disposed || !view.sprite.isVisible) return false;
    return actorPageReady(view.sheet ? this.pages.get(view.sheet) : this.manager, view.sprite);
  }

  /** 清单未能装入时也保留独立轮廓；纹理真的缺失则由 SceneViews 对应的几何体接管。 */
  private enemyPage(sheet: EnemySheet): SpriteManager | null {
    if (this.unavailable.has(sheet)) return null;
    const prior = this.pages.get(sheet);
    if (prior) return prior;
    const page = actorAtlas(this.scene, "sm.characters." + sheet, sheet, playerAtlasUrl(sheet), CAPACITY, failed => {
      if (this.pages.get(sheet) === failed) this.unavailable.add(sheet);
    });
    if (page) this.pages.set(sheet, page);
    else this.unavailable.add(sheet);
    return page;
  }

  /** 应用朝向 + 水平镜像到精灵 */
  private applyFacing(sprite: Sprite, look: CharLook, facing: number, variant = 0): void {
    // 史莱姆没有分朝向的素材：四张都当"待机/挤压"帧用，绝不当成四向动画
    if (look.row === CHAR_ROWS.slime) {
      sprite.cellIndex = look.row * 4 + clamp(variant, 0, 3);
      sprite.invertU = false;
      return;
    }
    if (facing === 0) {
      sprite.cellIndex = look.row * 4 + 0;
      sprite.invertU = false;
    } else if (facing === 1) {
      sprite.cellIndex = look.row * 4 + 2;
      sprite.invertU = false;
    } else {
      sprite.cellIndex = look.row * 4 + 1;
      // 素材只提供一侧侧身，另一侧靠水平镜像，不额外造素材
      sprite.invertU = facing === 3;
    }
  }

  /**
   * 把渲染插值 + 步态/攻击姿态一次性写进精灵。
   *
   * 步态只做三件事（都是程序化的，不新增素材）：一步一浮、触地压扁离地拉长、
   * 轻微朝移动方向倾斜。压扁时按缩放后的半高反推 Y，否则角色会陷进地面。
   */
  private applyPose(
    view: ViewState,
    look: CharLook,
    size: number,
    hopAmp: number,
    velocityX: number,
  ): void {
    const sprite = view.sprite;
    const step = Math.sin(view.phase);
    const hop = Math.abs(step);
    const contact = 1 - hop;
    const attack = view.attack > 0 ? view.attack / ATTACK_TIME : 0;

    // 压扁 / 拉伸：移动时触地压扁，攻击时再来一下"前压"
    const squash = view.moveAmt * contact * 0.06 * look.squash + attack * 0.09;
    const stretch = view.moveAmt * hop * 0.04 * look.squash;
    const scaleY = 1 - squash + stretch;
    const scaleX = 1 + squash * 0.75 - stretch * 0.55;

    const width = size * scaleX;
    const height = size * scaleY;
    sprite.width = width;
    sprite.height = height;

    // 待机呼吸：不移动时的极轻微起伏，避免"完全静止像一张贴图"
    const idle = (1 - view.moveAmt) * Math.sin(this.elapsed * 2.2) * 0.018;
    const y = height / 2 + 0.02 + hopAmp * view.moveAmt * hop + idle;
    sprite.position.set(view.x, y, view.z);

    // 倾斜：相机固定朝 +Z，世界 X 与屏幕 X 同向，所以直接用横向速度算倾斜角
    const screenVx = clamp(velocityX / 5, -1, 1);
    sprite.angle = -screenVx * 0.075 * view.moveAmt - (attack > 0 ? 0.05 : 0);
  }

  private syncEnemy(enemy: EnemyState, dt: number, state: CombatState): void {
    /**
     * Boss 由 bossView.ts 单独渲染（体型/剪影/阶段换色都不是精灵图集能表达的）。
     * 这里顺手把可能已经存在的精灵回收，避免「Boss 底下还压着一只史莱姆」。
     */
    if (enemy.isBoss) {
      const stale = this.enemies.get(enemy.id);
      if (stale) {
        stale.sprite.dispose();
        this.enemies.delete(enemy.id);
      }
      return;
    }

    const page = enemySheet(enemy.definitionId) ?? "slime";
    const row = LEGACY_ROWS[page];
    const sheet = row ? undefined : page;
    const look = this.enemyLooks.get(row ?? "slime")!;
    let view = this.enemies.get(enemy.id);
    const size = look.height * look.scale;
    if (!view) {
      const manager = sheet ? this.enemyPage(sheet) : this.manager;
      if (!manager || manager.sprites.length >= manager.capacity) return;
      const sprite = new Sprite("enemy." + String(enemy.id), manager);
      sprite.width = size;
      sprite.height = size;
      view = {
        sprite, sheet,
        facing: 0,
        // 新精灵直接落在逻辑位置，避免从上一个位置"滑"进来
        x: enemy.position.x,
        z: enemy.position.z,
        phase: 0,
        moveAmt: 0,
        attack: 0,
        shadowSize: Math.max(0.85, enemy.radius * 4.4),
      };
      this.enemies.set(enemy.id, view);
    }
    view.shadowSize = Math.max(0.85, enemy.radius * 4.4);

    const speed = Math.hypot(enemy.velocity.x, enemy.velocity.z);
    if (enemy.windupTimer > 0 && (enemy.ai.aimX || enemy.ai.aimZ)) {
      view.facing = facingFromDirection(enemy.ai.aimX, enemy.ai.aimZ);
    } else if (speed > 0.25) {
      view.facing = facingFromDirection(enemy.velocity.x, enemy.velocity.z);
    }

    // 渲染位置插值：把固定步长的台阶摊平成连续运动
    const k = followK(dt, FOLLOW_RATE);
    view.x += (enemy.position.x - view.x) * k;
    view.z += (enemy.position.z - view.z) * k;

    // 移动强度平滑（0..1）：起步/停下不会突然把步态振幅从 0 跳到满
    const target = clamp(speed / Math.max(0.6, enemy.speed * 0.6), 0, 1);
    view.moveAmt += (target - view.moveAmt) * followK(dt, 9);
    view.phase += dt * (6.5 + speed * 1.8) * view.moveAmt;

    // 蓄力 → 攻击姿态；蓄力结束的瞬间不会突然"松"回去，靠脉冲尾随时间衰减
    if (enemy.windupTimer > 0) view.attack = Math.max(view.attack, ATTACK_TIME * 0.6);
    view.attack = Math.max(0, view.attack - dt);

    if (sheet) {
      const sprite = view.sprite;
      const base = view.facing === 0 ? 0 : view.facing === 1 ? 8 : 4;
      const pose = enemy.windupTimer > 0 ? 1 : view.moveAmt > .35 ? (Math.sin(view.phase) > 0 ? 2 : 3) : 0;
      const cell = base + pose;
      const frame = poseSize(sheet, cell, ENEMY_HEIGHTS[sheet]);
      sprite.cellIndex = cell;
      sprite.cellRef = "pose" + cell;
      sprite.invertU = view.facing === 3;
      const x = view.x + (sprite.invertU ? -frame.offset : frame.offset);
      const lift = frame.height / 2 - frame.sole + hoverLift(sheet, this.elapsed + enemy.id * .31, cell);
      const clearance = keeperClearance(state, enemy);
      if (clearance > 0 || view.focus) {
        const focus = view.focus ??= { x: 0, lift: 0, width: 0, height: 0, clearance: 0 };
        focus.x = x;
        focus.lift = lift;
        focus.width = frame.width;
        focus.height = frame.height;
        focus.clearance = clearance;
      }
      const scale = projectActor(sprite.position, this.scene.activeCamera, x, view.z, lift, clearance);
      sprite.width = frame.width * scale;
      sprite.height = frame.height * scale;
      sprite.isVisible = actorPageReady(this.pages.get(sheet), sprite);
    } else {
      const variant = enemy.windupTimer > 0 ? 2 : view.moveAmt > .35 ? (Math.sin(view.phase) > 0 ? 1 : 3) : 0;
      this.applyFacing(view.sprite, look, view.facing, variant);
      this.applyPose(view, look, size, .035, enemy.velocity.x);
      view.sprite.isVisible = actorPageReady(this.manager, view.sprite);
    }

    // 蓄力时轻微泛红：不新增血条也能读出「要打过来了」
    const charging = enemy.windupTimer > 0;
    view.sprite.color = charging
      ? new Color4(1.35, 0.75, 0.75, 1)
      : new Color4(1, 1, 1, 1);
  }

  /** 每帧调用：只读 CombatState，同步玩家与敌人精灵 */
  update(state: CombatState, dt: number): void {
    if (this.disposed) return;
    this.elapsed += dt;
    const player = state.player;
    const look = this.playerLook;
    const size = look.height * look.scale;
    const view = this.player;

    if (this.selected?.failed) this.releaseSelected();
    const art = actorPageReady(this.selected?.manager) ? this.selected : undefined;
    view.sprite.isVisible = false;
    view.sprite = art?.sprite ?? this.classicPlayer;
    const speed = Math.hypot(player.velocity.x, player.velocity.z);
    this.player.facing = art && speed > .35
      ? facingFromDirection(player.velocity.x, player.velocity.z)
      : facingFromDirection(Math.sin(player.yaw), Math.cos(player.yaw));
    if (!Number.isFinite(view.x) || player.dashTimer > 0.5) {
      // 首帧 / 传送 / 冲刺起步：直接对齐，插值在这里没有意义
      view.x = player.position.x;
      view.z = player.position.z;
    } else {
      const k = followK(dt, FOLLOW_RATE);
      view.x += (player.position.x - view.x) * k;
      view.z += (player.position.z - view.z) * k;
    }

    const moving = speed > 0.3;
    const moveTarget = moving ? 1 : 0;
    view.moveAmt += (moveTarget - view.moveAmt) * followK(dt, moving ? 12 : 8);
    view.phase += dt * (7.2 + speed * 1.6) * view.moveAmt;

    // 开火检测：玩家弹丸数增加 = 刚施法一次。
    // 不读武器冷却的内部字段（那是 combat-core 的账），只数结果，表现层不越界。
    let playerShots = 0;
    for (const projectile of state.projectiles) {
      if (projectile.owner === "player") playerShots += 1;
    }
    if (playerShots > this.lastPlayerShots) view.attack = ATTACK_TIME;
    this.lastPlayerShots = playerShots;
    view.attack = Math.max(0, view.attack - dt);

    this.applyPose(view, look, size, 0.05, player.velocity.x);
    this.playerPose.offset = 0;
    if (art) {
      const facing = view.facing === 0 ? 0 : view.facing === 1 ? 2 : 1;
      const cell = view.attack > .07 ? 12 + facing : facing * 4;
      const sprite = view.sprite;
      const pose = poseSize(art.sheet, cell, look.height);
      const sway = sprite.position.y - .02 - sprite.height * .5;
      sprite.cellIndex = cell;
      sprite.cellRef = "pose" + cell;
      sprite.invertU = view.facing === 3;
      sprite.width *= pose.width / size;
      sprite.height *= pose.height / size;
      this.playerPose.offset = sprite.invertU ? -pose.offset : pose.offset;
      sprite.position.set(view.x + this.playerPose.offset, .02 + sprite.height * .5 - pose.sole + sway, view.z);
    } else {
      this.applyFacing(view.sprite, look, this.player.facing);
    }
    // 保留投影前的呼吸和步态，切相机或暂停时反复对齐也不会逐帧缩小。
    this.playerPose.width = view.sprite.width;
    this.playerPose.height = view.sprite.height;
    this.playerPose.lift = view.sprite.position.y - 0.02;

    // 受击无敌期间闪烁
    const blink = player.invulnerableTimer > 0 ? Math.sin(this.elapsed * 40) > 0 : true;
    this.playerAlive = player.alive;
    view.sprite.isVisible = player.alive && this.isPlayerReady();
    view.sprite.color.a = blink ? 1 : .45;

    const alive = new Set<number>();
    for (const enemy of state.enemies) {
      if (!enemy.alive) continue;
      alive.add(enemy.id);
      this.syncEnemy(enemy, dt, state);
    }
    for (const [id, tracked] of this.enemies) {
      if (alive.has(id)) continue;
      tracked.sprite.dispose();
      this.enemies.delete(id);
    }
    this.residency.sweep(this.pages, this.elapsed);
  }

  /** 相机跟随地面锚点，避免把显示层向前的偏移带入下一帧。 */
  getPlayerPosition(): { x: number; y: number; z: number } {
    const { x, z } = this.player;
    if (!Number.isFinite(x)) return { x: 0, y: 1, z: 0 };
    return { x, y: this.playerLook.height * this.playerLook.scale / 2 + 0.02, z };
  }

  alignPlayerToCamera(): void {
    for (const view of this.enemies.values()) {
      const focus = view.focus;
      if (!focus || !view.sprite.isVisible) continue;
      const scale = projectActor(view.sprite.position, this.scene.activeCamera, focus.x, view.z, focus.lift, focus.clearance);
      view.sprite.width = focus.width * scale;
      view.sprite.height = focus.height * scale;
    }
    const { x, z, sprite } = this.player;
    if (!Number.isFinite(x) || !sprite.isVisible) return;
    const { width, height, lift, offset } = this.playerPose;
    const scale = projectActor(sprite.position, this.scene.activeCamera, x + offset, z, lift, PLAYER_CLEARANCE);
    sprite.width = width * scale;
    sprite.height = height * scale;
  }

  /**
   * 接触阴影的跟随点：必须用**渲染位置**。
   * 精灵做了插值，阴影如果还按逻辑位置画，会明显"跑在角色前面"。
   */
  getShadowAnchors(): { x: number; z: number; size: number; strength: number }[] {
    const anchors: { x: number; z: number; size: number; strength: number }[] = [];
    if (this.playerAlive && Number.isFinite(this.player.x)) {
      anchors.push({ x: this.player.x, z: this.player.z, size: 2.4, strength: 0.9 });
    }
    for (const view of this.enemies.values()) {
      anchors.push({ x: view.x, z: view.z, size: view.shadowSize, strength: 0.72 });
    }
    return anchors;
  }

  reset(): void {
    for (const tracked of this.enemies.values()) tracked.sprite.dispose();
    this.enemies.clear();
    this.player.sprite.isVisible = false;
    this.player.x = NaN;
    this.player.z = NaN;
    this.player.phase = 0;
    this.player.moveAmt = 0;
    this.player.attack = 0;
    this.lastPlayerShots = 0;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.reset();
    this.releaseSelected();
    this.classicPlayer.dispose();
    for (const page of this.pages.values()) page.dispose();
    this.pages.clear();
    this.unavailable.clear();
    this.manager.dispose();
  }
}
