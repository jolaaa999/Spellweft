import { Color4, Sprite, SpriteManager, Texture, type Scene } from "../../../render/runtime";
import { keeperClearance, PLAYER_CLEARANCE, projectActor } from "../actorFocus";
import type { CombatEvent, CombatState, EnemyState } from "@spellweft/combat-core";
import { CharacterAnimator, type AnimClip, type CharacterAnimState } from "../animation/characterAnimator";
import { actionSheet, enemySheet, hoverLift, playerSheet, poseSize } from "../assets/woodlandActors";
import { actorAtlas, actorPageReady, EnemyPageResidency } from "./actorAtlas";
import { CharacterAnimLibrary, type AnimViewName, type CharacterAnimDef } from "../assets/characterAnimAssets";

/**
 * 正式角色视觉层：把 CombatState 的**状态与事件**翻译成逐帧精灵动画。
 *
 * 与旧的 CharacterSprites 的分工差异：
 * - 旧版只有「4 个朝向 × 1 张静态图」，靠程序化拍扁假装动作，读不出"在干什么"；
 * - 新版每个角色有 5~7 个动作，每个动作是真正烘焙好的帧序列（idle / move /
 *   cast / attack / hurt / dash / death / victory），由战斗事件驱动。
 *
 * 三条硬约束（和 Combat Core 的边界）：
 * 1. **只读** CombatState：位置、朝向、冲刺、无敌、蓄力；不回写任何字段；
 * 2. 逻辑碰撞半径与视觉尺寸解耦：sprite 大小只由 manifest 的 height 决定，
 *    与 enemy.radius 无关（阴影尺寸才参考 radius）；
 * 3. 同角色的所有实例共用图集与 SpriteManager。玩家的特殊动作单独预热一页。
 */

/** 同屏每种角色最多同时存在多少精灵（含冲刺残影）。超过就不再新建，避免无限增长 */
const CAPACITY = 64;
/** 渲染位置追随逻辑位置的速率（1/s） */
const FOLLOW_RATE = 20;
/** 冲刺残影存活时间（秒） */
const AFTERIMAGE_TIME = 0.26;
/** 死亡后保留尸体的最短时间（秒）：太短会"啪一下消失"，太长会拖帧 */
const DEATH_HOLD = 0.62;

interface ActorView {
  clearance?: number;
  /** 敌人蓄势与释放只读当前攻击状态；切回存档时也能对应上预警。 */
  winding?: boolean;
  strikeLeft?: number;
  phaseOffset?: number;
  character: string;
  def: CharacterAnimDef;
  sprite: Sprite;
  /** 仅玩家有两页画稿。同一帧只显示一页，换页时不销毁纹理。 */
  other?: Sprite;
  action: boolean;
  animator: CharacterAnimator;
  /** 渲染位置（插值后），与逻辑位置分离 */
  x: number;
  z: number;
  /** 当前朝向槽位：0 正面 / 1 背面 / 2 右侧 / 3 左侧 */
  facing: number;
  shadowSize: number;
  /** 死亡后剩余的保留时间（秒）；> 0 表示正在演死亡 */
  dying: number;
  /** 已死亡：不再从 CombatState 更新位置 */
  dead: boolean;
  /** 最近一次实际使用的视角与图集格（验收读它证明"朝向真的变了"） */
  viewName: AnimViewName;
  cell: number;
}

interface PendingTrigger {
  state: CharacterAnimState;
  holdMs: number;
}

function followK(dt: number, rate: number): number {
  return 1 - Math.exp(-dt * rate);
}

/**
 * 速度方向 → 朝向槽位。
 * 相机固定在玩家 -Z 侧朝 +Z 看（不做旋转），所以：
 *   dirZ > 0 → 背对镜头，dirZ < 0 → 面向镜头，X 方向为侧身（素材朝右，向左靠镜像）。
 * 加了 20% 的轴向迟滞：斜向移动时不会在两个视角之间每帧来回闪。
 */
function resolveFacing(dx: number, dz: number, current: number): number {
  const absX = Math.abs(dx);
  const absZ = Math.abs(dz);
  if (absX < 1e-4 && absZ < 1e-4) return current;
  const sideDominant = absX > absZ * 1.2;
  const frontDominant = absZ > absX * 1.2;
  if (sideDominant) return dx > 0 ? 2 : 3;
  if (frontDominant) return dz > 0 ? 1 : 0;
  // 斜向：保持当前视角，避免抖动
  return current;
}

function viewOfFacing(facing: number): AnimViewName {
  return facing === 1 ? "back" : facing >= 2 ? "side" : "front";
}

export class CharacterVisuals {
  private readonly scene: Scene;
  private readonly library: CharacterAnimLibrary;
  private readonly managers = new Map<string, SpriteManager>();
  private readonly residency = new EnemyPageResidency();
  private readonly missingPages = new Set<string>();
  private requestedCharacter = "character.emberwright";
  private disposed = false;
  private readonly enemies = new Map<number, ActorView>();
  /** 同帧生成又被秒掉的实体：补一个尸体视图，让击杀有视觉交代 */
  private readonly corpses: ActorView[] = [];
  /** 事件先于实体创建到达时的暂存（每帧清） */
  private readonly pending = new Map<number, PendingTrigger[]>();
  private player: ActorView | null = null;
  private fallbackFocus: { x: number; z: number } | null = null;
  private afterimages: { sprite: Sprite; life: number; total: number }[] = [];
  private elapsed = 0;
  private lastDashTimer = 0;
  private lastDashCooldown = 0;
  private victoryPlayed = false;
  private playerAlive = true;
  /** 最近播过的玩家动作（验收用：headless 下帧率低，瞬时状态可能采样不到） */
  private readonly playerTrace: string[] = [];
  /** 事件计数（验收/排障用：证明"事件真的到了表现层"） */
  private readonly counters = {
    cast: 0,
    hurt: 0,
    telegraph: 0,
    fired: 0,
    hit: 0,
    died: 0,
    /** 死亡走"已有视图"的次数 */
    deathView: 0,
    /** 死亡走"补尸体视图"的次数（实体在同帧就被秒掉） */
    deathCorpse: 0,
    /** 实际渲染过的死亡帧数（applyCell 统计，证明尸体动画真的在画） */
    deathFrames: 0,
  };

  constructor(scene: Scene, library: CharacterAnimLibrary, characterId = "character.emberwright") {
    this.scene = scene;
    this.library = library;
    this.setCharacter(characterId);
  }

  /** 冷读可能在图集清单就绪后才知道真实角色。仅切换玩家两页，保留在场敌人和相机锚点。 */
  setCharacter(characterId: string): void {
    if (this.disposed) return;
    this.requestedCharacter = characterId;
    const selected = playerSheet(characterId);
    let next: ActorView | null = null;
    for (const name of [selected, "wizard", "legacyWizard"]) {
      if (this.missingPages.has(name) || !this.library.character(name)) continue;
      if (this.player?.character === name) return;
      next = this.createPlayer(name);
      if (next) break;
    }
    const old = this.player;
    if (next && old) {
      next.x = old.x;
      next.z = old.z;
      next.facing = old.facing;
      if (Number.isFinite(next.x)) this.applyCell(next);
    }
    if (old) {
      // 选中页与两级后备都失败时释放旧角色，交由本帧几何后备接管。
      this.clearAfterimages();
      old.sprite.dispose();
      old.other?.dispose();
      for (const key of [old.character, old.character + ".action"]) {
        const previous = this.managers.get(key);
        this.managers.delete(key);
        previous?.dispose();
      }
    }
    this.player = next;
    this.playerTrace.length = 0;
  }

  // ------------------------------------------------------------ 资源与实体

  private managerFor(character: string, action = false): SpriteManager | null {
    const key = action ? character + ".action" : character;
    if (this.missingPages.has(key)) return null;
    const existing = this.managers.get(key);
    if (existing) return existing;
    const url = this.library.atlasUrl(character, action);
    const def = this.library.character(character);
    if (!url || !def) return null;
    const sheet = action ? actionSheet(def.sheet) : def.sheet;
    const manager = sheet
      ? actorAtlas(this.scene, "sm.anim." + key, sheet, url, actionSheet(def.sheet) ? 8 : CAPACITY, page => {
          // 换人后旧页晚到的失败不能污染重开的同名角色。切页留给下一次渲染更新。
          if (this.managers.get(key) === page) this.missingPages.add(key);
        })
      : new SpriteManager("sm.anim." + key, url, CAPACITY, this.library.manifest.cell,
          this.scene, .002, Texture.BILINEAR_SAMPLINGMODE);
    if (!manager) {
      this.missingPages.add(key);
      return null;
    }
    manager.isPickable = false;
    manager.texture.hasAlpha = true;
    this.managers.set(key, manager);
    return manager;
  }

  private clipsOf(def: CharacterAnimDef): Partial<Record<CharacterAnimState, AnimClip>> {
    const clips: Partial<Record<CharacterAnimState, AnimClip>> = {};
    for (const [state, spec] of Object.entries(def.clips)) {
      const view = spec.views.front ?? Object.values(spec.views)[0];
      clips[state as CharacterAnimState] = {
        frameMs: spec.frameMs,
        loop: spec.loop,
        frames: view?.frames ?? 0,
      };
    }
    return clips;
  }

  private createView(character: string, x: number, z: number): ActorView | null {
    const def = this.library.character(character);
    const manager = this.managerFor(character);
    if (!def || !manager) return null;
    const sprite = new Sprite(character + "@" + String(x.toFixed(2)) + "," + String(z.toFixed(2)), manager);
    const cellWorld = def.height / this.library.manifest.contentHeight;
    sprite.width = cellWorld;
    sprite.height = cellWorld;
    sprite.position.set(x, this.groundY(cellWorld), z);
    return {
      character,
      def,
      sprite, action: false,
      animator: new CharacterAnimator(this.clipsOf(def)),
      x,
      z,
      facing: 0,
      shadowSize: def.height * 1.15,
      dying: 0,
      dead: false,
      viewName: "front",
      cell: 0,
    };
  }

  private createPlayer(character: string): ActorView | null {
    const view = this.createView(character, 0, 0);
    if (view) {
      view.sprite.isVisible = false;
      view.x = view.z = NaN;
      const second = actionSheet(view.def.sheet) ? this.managerFor(character, true) : undefined;
      if (second) {
        view.other = new Sprite(character + ".action", second);
        view.other.isVisible = false;
      }
    }
    return view;
  }

  /**
   * 精灵中心的高度。
   *
   * 图集里角色脚底固定在格子的 baseline（0.95，即距格子顶部 95%），
   * 而 Babylon 的 Sprite 位置是**中心点**。设精灵格世界尺寸 h，则
   *   脚底世界高度 = 中心高度 + h/2 - baseline*h
   * 令脚底落在地面（0.02）即得下式。符号写反会让角色整体沉到地底下，
   * 只剩头顶一条边——这是本模块最容易看不出来的错误。
   */
  private groundY(cellWorld: number): number {
    const baseline = this.library.manifest.baseline ?? 0.95;
    return 0.02 + (baseline - 0.5) * cellWorld;
  }

  /** 把动画状态与视角写进精灵的 cellIndex */
  private applyCell(view: ActorView): void {
    const viewName = viewOfFacing(view.facing);
    let cell = this.library.cellIndex(view.character, view.animator.current, viewName, view.animator.frame);
    if (cell === null) {
      view.sprite.isVisible = false;
      return;
    }
    if (view.dead && view.animator.current === "death") this.counters.deathFrames += 1;
    const sheet = view.def.sheet;
    const alternate = actionSheet(sheet);
    if (sheet && !alternate && !view.dead && view.animator.current !== "hurt") {
      // 释放画稿不会在蓄力开始时就提前出现。背面只有朝前的轮廓，沿用该角度迈步帧。
      if (view.winding) cell = viewName === "front" ? 1 : viewName === "side" ? 5 : 9;
      else if ((view.strikeLeft ?? 0) > 0) cell = viewName === "front" ? 12 : viewName === "side" ? 13 : sheet === "slime" ? 11 : 10;
    }
    if (alternate && cell >= 16 && (!view.other || !this.pageReady(view.character + ".action"))) {
      // 慢网与损坏的动作页都先用本人基础姿势。每帧重新判断，加载完毕直接承接当前动作进度。
      const state = view.animator.current;
      const fallback = state === "castQ" ? "cast" : state === "dash" ? "move" : "idle";
      const fallbackFrame = state === "hurt" || state === "death" ? 14 : 0;
      cell = state === "victory" ? 15 : this.library.cellIndex(view.character, fallback, viewName, fallbackFrame) ?? 0;
    }
    const action = !!alternate && cell >= 16;
    if (action !== view.action && view.other) {
      view.sprite.isVisible = false;
      [view.sprite, view.other] = [view.other, view.sprite];
      view.action = action;
    }
    const sprite = view.sprite;
    sprite.isVisible = this.pageReady(view.character + (action ? ".action" : ""), sprite);
    view.viewName = viewName;
    view.cell = cell;
    sprite.invertU = view.facing === 3;
    if (!sheet) {
      sprite.cellIndex = cell;
      this.placeSprite(view, 0);
      return;
    }
    const pose = cell % 16;
    sprite.cellIndex = pose;
    // packed manager 首帧要有有效引用，否则 Babylon 会把 cellIndex 重置为 0。
    sprite.cellRef = "pose" + pose;
    this.placeSprite(view, 0);
    const motion = view.animator.current;
    const t = view.animator.frame;
    const alpha = view.dead ? Math.min(1, view.dying / 0.19) : 1;
    if (motion === "hurt" && t === 0) sprite.color.set(1.65, 1.28, 1.18, alpha);
    else sprite.color.set(1, 1, 1, alpha);
  }

  /** 镜头已跟随，沿本帧视线留出岩壁净空。始终从脚底锚点重算，暂停和切换姿势不累积偏移。 */
  alignPlayerToCamera(): void {
    if (this.player?.sprite.isVisible && Number.isFinite(this.player.x)) this.placeSprite(this.player, PLAYER_CLEARANCE);
    for (const view of this.enemies.values()) {
      if (view.clearance && !view.dead && view.sprite.isVisible) this.placeSprite(view, view.clearance);
    }
  }

  private placeSprite(view: ActorView, clearance: number): void {
    const { sprite, action, cell } = view;
    const sheet = action ? actionSheet(view.def.sheet) : view.def.sheet;
    if (!sheet) {
      const size = view.def.height / this.library.manifest.contentHeight;
      const scale = projectActor(sprite.position, this.scene.activeCamera, view.x, view.z,
        this.groundY(size) - .02, clearance);
      sprite.width = sprite.height = size * scale;
      return;
    }
    const frame = poseSize(sheet, cell % 16, view.def.height);
    const motion = view.animator.current;
    const t = view.animator.frame;
    const bounce = view.def.sheet === "slime" && motion === "move" && (t === 2 || t === 3) ? 0.23
      : motion === "victory" && cell === 27 ? 0.16 : motion === "castQ" && action ? 0.1 : 0;
    const lift = frame.height / 2 - frame.sole + bounce + hoverLift(sheet, this.elapsed + (view.phaseOffset ?? 0), cell);
    const centerX = view.x + (sprite.invertU ? -frame.offset : frame.offset);
    const scale = projectActor(sprite.position, this.scene.activeCamera, centerX, view.z, lift, clearance);
    sprite.width = frame.width * scale;
    sprite.height = frame.height * scale;
  }

  // ------------------------------------------------------------ 事件消费

  /** 接收本帧的战斗事件（GameApp 在 drainEvents 之后调用） */
  handleEvents(events: CombatEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case "cast": {
          this.counters.cast += 1;
          this.player?.animator.trigger("cast");
          break;
        }
        case "player-hit": {
          this.counters.hurt += 1;
          this.player?.animator.trigger("hurt", 300);
          break;
        }
        case "player-died": {
          this.player?.animator.trigger("death");
          break;
        }
        case "victory": {
          if (!this.victoryPlayed) {
            this.victoryPlayed = true;
            this.player?.animator.trigger("victory");
          }
          break;
        }
        case "enemy-telegraph": {
          this.counters.telegraph += 1;
          const state: CharacterAnimState = event.kind === "ranged" ? "cast" : "attack";
          this.triggerEnemy(event.enemyId, state, Math.max(120, event.duration * 1000));
          break;
        }
        case "enemy-fired": {
          // 蓄力结束真正出手：把动作切到释放帧，读得出来"这一下已经打出去了"
          this.counters.fired += 1;
          this.triggerEnemy(event.enemyId, "cast", 220);
          break;
        }
        case "enemy-attack-missed": {
          this.triggerEnemy(event.enemyId, "attack", 240);
          break;
        }
        case "projectile-hit": {
          this.counters.hit += 1;
          this.triggerEnemy(event.enemyId, "hurt", 260);
          break;
        }
        case "enemy-died": {
          this.counters.died += 1;
          this.markEnemyDead(event.enemyId, event.position.x, event.position.z, event.definitionId);
          break;
        }
        default:
          break;
      }
    }
  }

  private triggerEnemy(id: number, state: CharacterAnimState, holdMs: number): void {
    const view = this.enemies.get(id);
    if (view && !view.dead) {
      view.animator.trigger(state, holdMs);
      return;
    }
    // 实体还没建出来（同帧生成并出事）：先存着，建视图时再补
    const list = this.pending.get(id) ?? [];
    list.push({ state, holdMs });
    if (list.length > 4) list.shift();
    this.pending.set(id, list);
  }

  private markEnemyDead(id: number, x: number, z: number, definitionId: string): void {
    if (definitionId === "enemy.guardian") return;
    const view = this.enemies.get(id);
    if (view) {
      view.dead = true;
      view.dying = DEATH_HOLD;
      view.animator.trigger("death");
      this.counters.deathView += 1;
      return;
    }
    // 没有视图（刚生成就被秒）：补一个尸体视图，让击杀有视觉交代。
    // 尸体列表独立于 enemies 表，不参与 CombatState 同步。
    const corpse = this.createView(enemySheet(definitionId) ?? "slime", x, z);
    if (!corpse) return;
    corpse.dead = true;
    corpse.dying = DEATH_HOLD;
    corpse.animator.trigger("death");
    this.corpses.push(corpse);
    this.counters.deathCorpse += 1;
  }

  // ------------------------------------------------------------ 每帧同步

  update(state: CombatState, dt: number): void {
    if (this.disposed) return;
    this.elapsed += dt;
    this.syncPlayer(state, dt);
    this.syncEnemies(state, dt);
    this.updateAfterimages(dt);
    this.updateCorpses(dt);
    this.residency.sweep(this.managers, this.elapsed);
    this.pending.clear();
  }

    /**
   * 技能施放成功的**显式**通知入口（总控在 GameApp 技能成功分支里调用）。
   *
   * 为什么不再用冷却变化反推：冷却从「就绪」跳到「刚进冷却」只能说明**有人动了冷却**，
   * 分不清是 E 还是 Q、也分不清是成功施放还是被别的规则重置；一旦以后加「冷却刷新/减半」
   * 类效果，反推就会误播动作。现在由施放入口直接给槽位，语义明确、不猜。
   * 普通法杖施法不走这里（法杖施法有自己的动画通道）。
   */
  notifySkillCast(slot: "E" | "Q"): void {
    const view = this.player;
    if (!view) return;
    view.animator.trigger(slot === "Q" ? "castQ" : "cast");
    this.counters.cast += 1;
  }

  private pageReady(key: string, sprite?: Sprite): boolean {
    return !this.missingPages.has(key) && actorPageReady(this.managers.get(key), sprite);
  }

  /** 调用者先 update，再按本帧的实际绘制结果分别决定主角、敌人的几何后备。 */
  isPlayerReady(): boolean {
    const view = this.player;
    return !!view && !this.disposed && view.sprite.isVisible && Number.isFinite(view.x)
      && this.pageReady(view.character + (view.action ? ".action" : ""), view.sprite);
  }

  isEnemyReady(id: number): boolean {
    const view = this.enemies.get(id);
    return !!view && !this.disposed && !view.dead && view.sprite.isVisible && this.pageReady(view.character, view.sprite);
  }

  private syncPlayer(state: CombatState, dt: number): void {
    const player = state.player;
    this.playerAlive = player.alive;
    if (this.player) {
      const base = this.player.character;
      // 旧版均匀图集由 SpriteManager 自己加载，没有 packed 页的失败回调。
      if (this.managers.get(base)?.texture.loadingError) this.missingPages.add(base);
      if (this.missingPages.has(base)) this.setCharacter(this.requestedCharacter);
    }
    const view = this.player;
    if (!view) {
      this.fallbackFocus ??= { x: 0, z: 0 };
      this.fallbackFocus.x = player.position.x;
      this.fallbackFocus.z = player.position.z;
      return;
    }
    this.fallbackFocus = null;

    // 朝向：有速度用速度，静止时用 yaw（和几何体视图、瞄准方向保持一致）
    const speed = Math.hypot(player.velocity.x, player.velocity.z);
    const facingX = speed > 0.35 ? player.velocity.x : Math.sin(player.yaw) * 2;
    const facingZ = speed > 0.35 ? player.velocity.z : Math.cos(player.yaw) * 2;
    view.facing = resolveFacing(facingX, facingZ, view.facing);

    // 渲染插值：固定步长模拟的台阶摊平成连续运动
    if (!Number.isFinite(view.x) || !Number.isFinite(view.z)) {
      view.x = player.position.x;
      view.z = player.position.z;
    } else {
      const k = followK(dt, FOLLOW_RATE);
      view.x += (player.position.x - view.x) * k;
      view.z += (player.position.z - view.z) * k;
    }

    /*
     * 冲刺检测。
     *
     * 不能只看 dashTimer：冲刺只有 0.16s，而低帧率环境（headless 约 7fps）
     * 一帧里可能已经跑完整个冲刺，采样时 dashTimer 已经归零，动画永远不播。
     * 所以同时看冷却的**上升沿**——只有真正起冲的那一步才会把 dashCooldown 抬高。
     */
    const dashStarted =
      (player.dashTimer > 0 && this.lastDashTimer <= 0) ||
      player.dashCooldown > this.lastDashCooldown + 1e-6;
    if (dashStarted) {
      view.animator.trigger("dash", 210);
      this.spawnAfterimages(view);
    }
    this.lastDashTimer = player.dashTimer;
    this.lastDashCooldown = player.dashCooldown;

    if (!player.alive) view.animator.trigger("death");
    else if (state.run.phase === "victory") view.animator.trigger("victory");

    view.animator.update(dt * 1000, speed > 0.35 ? "move" : "idle");
    this.tracePlayer(view.animator.current);
    // 死亡动作播完停在最后一帧、不隐藏：尸体留在地上，重开一局才清
    this.applyCell(view);
  }

  private syncEnemies(state: CombatState, dt: number): void {
    const alive = new Set<number>();
    for (const enemy of state.enemies) {
      if (!enemy.alive || enemy.isBoss) continue;
      alive.add(enemy.id);
      let view = this.enemies.get(enemy.id);
      if (!view) {
        const look = enemySheet(enemy.definitionId) ?? "slime";
        view = this.createView(look, enemy.position.x, enemy.position.z) ?? undefined;
        if (!view) continue;
        this.enemies.set(enemy.id, view);
        // 同时进入屏幕的一组敌人错开眨眼时刻。
        view.phaseOffset = ((enemy.id * 397) % 2197) / 1000;
        view.animator.update(view.phaseOffset * 1000, "idle");
        // 补上同帧先到的事件（受击/蓄力）
        const queued = this.pending.get(enemy.id);
        if (queued) for (const item of queued) view.animator.trigger(item.state, item.holdMs);
      }
      const motion = view.animator.current;
      const winding = enemy.windupTimer > 0;
      view.strikeLeft = view.winding && !winding ? .16 : Math.max(0, (view.strikeLeft ?? 0) - dt);
      view.winding = winding;
      if (winding || view.strikeLeft > 0 || enemy.ai.lungeLeft > 0) {
        view.facing = resolveFacing(enemy.ai.aimX, enemy.ai.aimZ, view.facing);
      } else if (motion === "attack" || motion === "cast") {
        view.facing = resolveFacing(state.player.position.x - view.x, state.player.position.z - view.z, view.facing);
      }
      view.clearance = keeperClearance(state, enemy);
      this.syncEnemyView(view, enemy, dt);
    }

    for (const [id, view] of this.enemies) {
      if (alive.has(id)) continue;
      // 从 CombatState 消失：如果死亡事件没收到（不该发生），补一次死亡演出
      if (view.dying <= 0) {
        view.dead = true;
        view.dying = DEATH_HOLD;
        view.animator.trigger("death");
      }
      view.dying -= dt;
      if (view.dying <= 0) {
        view.sprite.dispose();
        this.enemies.delete(id);
        continue;
      }
      // 尸体不再跟随逻辑位置，但仍要推进动画
      view.animator.update(dt * 1000, "idle");
      this.applyCell(view);
    }
  }

  private syncEnemyView(view: ActorView, enemy: EnemyState, dt: number): void {
    const speed = Math.hypot(enemy.velocity.x, enemy.velocity.z);
    if (speed > 0.2 && !view.winding && !view.strikeLeft && !(enemy.ai.lungeLeft > 0)
        && !["attack", "cast"].includes(view.animator.current)) {
      view.facing = resolveFacing(enemy.velocity.x, enemy.velocity.z, view.facing);
    }

    const k = followK(dt, FOLLOW_RATE);
    view.x += (enemy.position.x - view.x) * k;
    view.z += (enemy.position.z - view.z) * k;
    view.shadowSize = Math.max(0.85, enemy.radius * 4.4);
    view.animator.update(dt * 1000, speed > 0.25 ? "move" : "idle");
    this.applyCell(view);
  }

  /** 记录玩家最近的动作切换（同一状态不重复记录） */
  private tracePlayer(state: CharacterAnimState): void {
    if (this.playerTrace[this.playerTrace.length - 1] === state) return;
    this.playerTrace.push(state);
    if (this.playerTrace.length > 12) this.playerTrace.shift();
  }

  // ------------------------------------------------------------ 冲刺残影

  private spawnAfterimages(view: ActorView): void {
    const manager = this.managers.get(view.action ? view.character + ".action" : view.character);
    if (!manager || !view.sprite.isVisible || !actorPageReady(manager, view.sprite)) return;
    if (manager.sprites.length > manager.capacity - 2) return;
    const baseCell = view.sprite.cellIndex;
    for (const delay of [0.0, 0.07]) {
      const sprite = new Sprite("dash.ghost", manager);
      sprite.width = view.sprite.width;
      sprite.height = view.sprite.height;
      sprite.cellIndex = baseCell;
      sprite.cellRef = view.sprite.cellRef;
      sprite.invertU = view.sprite.invertU;
      // 残影是"刚才在哪"：位置略微后拖，颜色偏冷
      sprite.color = new Color4(0.55, 0.62, 1.0, 1);
      sprite.position.copyFrom(view.sprite.position);
      this.afterimages.push({
        sprite,
        life: AFTERIMAGE_TIME - delay,
        total: AFTERIMAGE_TIME,
      });
    }
  }

  private clearAfterimages(): void {
    for (const ghost of this.afterimages) ghost.sprite.dispose();
    this.afterimages.length = 0;
  }

  private updateAfterimages(dt: number): void {
    for (let i = this.afterimages.length - 1; i >= 0; i -= 1) {
      const ghost = this.afterimages[i];
      ghost.life -= dt;
      if (ghost.life <= 0) {
        ghost.sprite.dispose();
        this.afterimages.splice(i, 1);
        continue;
      }
      // 残影只淡出，不追位置：它表现的是"刚才在哪"
      const t = ghost.life / ghost.total;
      // Babylon 的 Sprite 没有独立 alpha 通道，透明度走 color.a（与贴图 alpha 相乘）
      ghost.sprite.color = new Color4(0.55, 0.62, 1.0, 0.42 * t);

    }
  }

  private updateCorpses(dt: number): void {
    for (let i = this.corpses.length - 1; i >= 0; i -= 1) {
      const view = this.corpses[i];
      view.dying -= dt;
      view.animator.update(dt * 1000, "idle");
      this.applyCell(view);
      if (view.dying <= 0) {
        view.sprite.dispose();
        this.corpses.splice(i, 1);
      }
    }
  }

  // ------------------------------------------------------------ 对外接口

  /** 相机跟随点：始终取玩家精灵位置（精灵做了插值，跟随才不抖） */
  getPlayerPosition(): { x: number; y: number; z: number } {
    const view = this.player;
    if (!view || !Number.isFinite(view.x)) return { x: this.fallbackFocus?.x ?? 0, y: 1, z: this.fallbackFocus?.z ?? 0 };
    // 跟随地面锚点，换页、跳跃、受击不把相机一起带动。
    return { x: view.x, y: this.groundY(view.def.height / this.library.manifest.contentHeight), z: view.z };
  }

  /** 接触阴影锚点：用**渲染位置**，否则阴影会跑在角色前面 */
  getShadowAnchors(): { x: number; z: number; size: number; strength: number }[] {
    const anchors: { x: number; z: number; size: number; strength: number }[] = [];
    if (this.playerAlive && this.player && Number.isFinite(this.player.x)) {
      anchors.push({ x: this.player.x, z: this.player.z, size: this.player.def.height * 1.2, strength: 0.9 });
    } else if (this.playerAlive && this.fallbackFocus) {
      anchors.push({ ...this.fallbackFocus, size: 2.4, strength: .9 });
    }
    for (const view of this.enemies.values()) {
      if (view.dead) continue;
      anchors.push({ x: view.x, z: view.z, size: view.shadowSize * 0.85, strength: 0.72 });
    }
    return anchors;
  }

  /** 调试：当前每个实体在播什么动作（浏览器验收与单测读它，不参与渲染决策） */
  getDebugSnapshot(): {
    player: string;
    playerCharacter: string;
    playerSheet: string;
    playerReady: boolean;
    playerFrame: number;
    playerView: string;
    playerCell: number;
    /** 最近 12 次玩家动作切换（低帧率环境下瞬时状态的证据） */
    playerTrace: string[];
    /** 到表现层的事件计数 */
    counters: Record<string, number>;
    enemies: Record<string, string>;
    enemySheets: Record<string, { sheet: string; cell: number; ready: boolean }>;
    /** 补尸体视图当前在播什么（击杀时实体还没建出来的情况） */
    corpses: string[];
  } {
    const enemies: Record<string, string> = {};
    const enemySheets: Record<string, { sheet: string; cell: number; ready: boolean }> = {};
    for (const [id, view] of this.enemies) {
      enemySheets[id] = { sheet: view.character, cell: view.cell, ready: this.isEnemyReady(id) };
      enemies[String(id)] = view.animator.current + ":" + String(view.animator.frame);
    }
    return {
      player: this.player?.animator.current ?? "none",
      playerCharacter: this.player?.character ?? "none",
      playerReady: this.isPlayerReady(),
      playerSheet: (this.player?.action ? actionSheet(this.player.def.sheet) : this.player?.def.sheet)
        ?? this.player?.def.file ?? "none",
      playerFrame: this.player?.animator.frame ?? -1,
      playerView: this.player?.viewName ?? "none",
      playerCell: this.player?.cell ?? -1,
      playerTrace: [...this.playerTrace],
      counters: { ...this.counters },
      enemies,
      enemySheets,
      corpses: this.corpses.map((view) => view.animator.current + ":" + String(view.animator.frame)),
    };
  }

  reset(): void {
    for (const view of this.enemies.values()) view.sprite.dispose();
    this.enemies.clear();
    for (const corpse of this.corpses) corpse.sprite.dispose();
    this.corpses.length = 0;
    this.clearAfterimages();
    this.pending.clear();
    this.fallbackFocus = null;
    this.victoryPlayed = false;
    this.lastDashTimer = 0;
    this.playerTrace.length = 0;
    this.lastDashCooldown = 0;
    for (const key of Object.keys(this.counters) as (keyof typeof this.counters)[]) this.counters[key] = 0;
    if (this.player) {
      this.player.x = NaN;
      this.player.z = NaN;
      this.player.dead = false;
      this.player.dying = 0;
      this.player.animator.unlock();
      this.player.sprite.isVisible = false;
      if (this.player.action && this.player.other) {
        [this.player.sprite, this.player.other] = [this.player.other, this.player.sprite];
        this.player.action = false;
      }
      this.player.cell = 0;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.reset();
    this.player?.sprite.dispose();
    this.player?.other?.dispose();
    this.player = null;
    for (const manager of this.managers.values()) manager.dispose();
    this.managers.clear();
    this.missingPages.clear();
  }
}
