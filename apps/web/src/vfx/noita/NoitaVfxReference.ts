/**
 * Noita 原版法术视觉参数档案（**测量值**与**适配值**严格分开）。
 *
 * 数据来源（全部来自本地合法获得的游戏数据，不含任何原版美术/音频资源）：
 * - `.noita-ref/game/data/scripts/gun/gun_actions.lua`：action 表（mana / max_uses / 施法延迟 / 用哪个投射物实体）
 * - `.noita-ref/data.wak`：归档里的实体 XML，本文件用解析脚本读出（格式见 `NOITA_REFERENCE.md` 第一节）
 * - `.noita-ref/tools_modding/component_documentation.txt`：**引擎组件字段的官方文档**（默认值、范围、语义原文），本轮用它核定单位
 *
 * 本文件只保存**数值事实**与换算规则，不复制任何原版 XML/Lua/贴图进发行资源。
 *
 * 三层数据必须分清（评审时看这个）：
 * 1. `measured`：原版文件里直接写着的字段，逐条标了来源文件；数值不许改。
 * 2. `adapted`：把原版量换算到 Spellweft 的手段，换算公式写在这里，结果由函数算出。
 * 3. `unknown`：原版文件里读不到、我也没有可靠来源的字段（例如引擎内部如何把材质像素渲染成粒子），
 *    一律标「未确认」，**不填猜测值**。
 */

/** 原版事件循环固定 60fps：所有以帧为单位的字段都按它换算 */
export const NOITA_FPS = 60;

/**
 * ═══ 单位核定（VFX-0.3R.1 重新审计，附证据）═══
 *
 * 结论 1：`ProjectileComponent.speed_min / speed_max` 的单位是 **像素/秒（px/s）**，不是像素/帧。
 *   证据 a（官方文档）：component_documentation.txt 对这两个字段给的是 float、默认 60、范围 [0, 60000]，
 *     同一份文档里凡是「每帧」的量都会在名字里带 frames（如 emission_interval_min_frames）；
 *   证据 b（同引擎的速度域按秒给）：VelocityComponent.gravity_y 默认 400、terminal_velocity 默认 1000。
 *     若按「每帧」理解，重力就是 400 px/帧²、终端速度 1000 px/帧（= 60000 px/s），
 *     而 limit_to_max_velocity 给的上限是 61440——只有把 400/1000 当 px/s（重力 px/s²）才自洽；
 *   证据 c（数据分布自洽）：466 个投射物 XML 里 338 个 speed_min 的中位数是 123、p75 是 250、最大 1800。
 *     若按每帧解释，中位速度就是 7380 px/s，所有投射物都会在一帧内飞出地图；
 *   证据 d（射程自洽）：火花弹 400 px/s × 40 帧 ≈ 267 px（≈四成屏宽），与游戏观感一致；
 *     按每帧解释则是 16000 px（25 倍屏宽），显然不成立。
 *   ⇒ 影响：本项目所有把速度写成「像素/帧」的注释、字段名与文档表述都是错的，已在本轮全部改正。
 *     但「粒子速度 = 相对投射物速度的比例」这条换算与单位无关（同单位相除），结论不变。
 *
 * 结论 2：`ProjectileComponent.lifetime` 的单位是 **模拟帧**。
 *   证据：官方文档原文「lifetime, -1 means it's endless, otherwise it's the frame count」。
 *
 * 结论 3：`ParticleEmitterComponent.emission_interval_min/max_frames` 是**帧**，
 *   `lifetime_min/max` 是**秒**（官方文档默认值与字段名一致：interval 带 frames，lifetime 不带）。
 *
 * 结论 4：发射器的 `x_vel_*` / `y_vel_*` 与投射物速度同一速度域 → **px/s**。
 *
 * 结论 5（本轮最重要的语义修正）：`create_real_particles=1` 时，官方文档原文是
 *   「creates these particles in the grid, if that happens **velocity and lifetime are ignored**」。
 *   也就是说火球/酸液弹这两个法术的发射器里，`x_vel ±10 / ±50` 与 `lifetime 0.1–0.3s` 在引擎里
 *   **根本不生效**——它们生成的是落在世界网格里的物质格子。
 *   所以：这两处数值只能作为「cosmetic 近似时我们自己的取值参考」，不能声称复现了原版运动。
 */
export const NOITA_PROJECTILE_SPEED_UNIT = "px/s";
export const NOITA_PROJECTILE_LIFETIME_UNIT = "frames";

/**
 * 投射物半径的换算：沿用项目既有标定（`NOITA_REFERENCE.md` 第四节）
 * `radius = clamp(px / 160, 0.2, 0.7)`，即 160 像素 ≈ 1 个 Spellweft 世界单位。
 * 注意这只是**尺寸**尺子，与世界尺度（竞技场 64 单位）不是同一件事。
 */
export const NOITA_PX_PER_UNIT = 160;

/**
 * 爆炸半径的换算：项目对火球做过一次「能在 64 单位竞技场里覆盖 3–4 个敌人」的标定
 * （explosion_radius 10 px → 2.4 世界单位），这里固定成 0.24 单位/像素并沿用，
 * 保证新法术与已经验收过的火球爆炸是同一把尺子。
 */
export const EXPLOSION_PX_TO_UNIT = 0.24;

/** 项目既有约定：投射物存活时间 ×1.6（Spellweft 推进比原版慢） */
export const PROJECTILE_LIFETIME_SCALE = 1.6;

/**
 * 一个原版发射器的**复现状态**。
 * 这张枚举是本轮「不得把近似替代误标为完整复现」的落地方式：
 * 报告、HUD、描述符与文档都读同一个字段，不允许口头声明。
 */
export type NoitaEmitterReproduction =
  /** 原版就是装饰粒子（emit_cosmetic_particles=1），按原版 count/interval/lifetime/vel 复现 */
  | "cosmetic-implemented"
  /** 原版生成真实物质（create_real_particles=1），必须等 World Core；本模块只声明请求 */
  | "real-material-pending"
  /** 原版是真实物质，当前用装饰粒子做近似替代（**不完整复现**，必须显式标注） */
  | "cosmetic-approximation";

/** 原版投射物实体里与视觉相关的字段（全部为 measured） */
export interface NoitaProjectileMeasured {
  entityPath: string;
  /** 速度下限/上限（原版单位：**像素/秒**，见文件头单位核定） */
  speedMinPxPerSec: number;
  speedMaxPxPerSec: number;
  /** 存活帧数（原版单位：**模拟帧**，60fps） */
  lifetimeFrames: number;
  lifetimeRandomnessFrames: number;
  /** 是否有 velocity_sets_scale：原版会让精灵/核心按速度拉伸 */
  velocitySetsScale: boolean;
  gravityY: number;
  friction: number;
  directionRandomRad: number;
  onCollisionDie: boolean;
  onLifetimeOutExplode: boolean;
  /** 光源半径（原版像素）；0 表示该实体没有 LightComponent */
  lightRadius: number;
  /** 精灵图像源文件名（**只记录路径，不打包**）；空字符串表示用 dummy */
  spriteFile: string;
  /** 精灵是否加法/自发光混合 */
  spriteAdditive: boolean;
}

/** 原版一个 ParticleEmitterComponent 的实测字段 */
export interface NoitaEmitterMeasured {
  component: "ParticleEmitterComponent" | "SpriteParticleEmitterComponent";
  /** 发射的材质名（cosmetic 粒子也有材质名，只是不落世界） */
  material: string;
  /** create_real_particles：是否在**世界网格**里生成物质（速度/寿命被引擎忽略） */
  realMaterial: boolean;
  /** emit_cosmetic_particles：是否生成纯装饰粒子（本模块能真正复现的对象） */
  cosmetic: boolean;
  /** 该发射器的复现状态（唯一权威来源，报告/HUD 都读它） */
  reproduction: NoitaEmitterReproduction;
  countMin: number;
  countMax: number;
  lifetimeMinSec: number;
  lifetimeMaxSec: number;
  /** 初速（原版 **px/s**）；velocityApplicable=false 时原版会忽略这些值 */
  velXMin: number;
  velXMax: number;
  velYMin: number;
  velYMax: number;
  /** 原版是否会使用上面的速度（create_real_particles=1 时为 false，文档原文） */
  velocityApplicable: boolean;
  /** 原版是否会使用 lifetime_min/max（同上，真实物质粒子为 false） */
  lifetimeApplicable: boolean;
  gravityY: number;
  /** 发射间隔（帧） */
  intervalMinFrames: number;
  intervalMaxFrames: number;
  isTrail: boolean;
  trailGap: number;
  fadeBasedOnLifetime: boolean;
  /** 原版 XML 里出现重复属性时的记录（未确认取哪个值，不许当成精确值） */
  countAmbiguity?: {
    firstOccurrence: readonly [number, number];
    lastOccurrence: readonly [number, number];
    /** 本次实现采用的那一组（并说明为什么） */
    used: readonly [number, number];
    confident: false;
    note: string;
  };
}

/** 原版爆炸参数（config_explosion，measured） */
export interface NoitaExplosionMeasured {
  radiusPx: number;
  damage: number;
  sparksEnabled: boolean;
  sparksMin: number;
  sparksMax: number;
  cameraShake: number;
  /** 会生成的世界材质；空字符串表示 XML 没写 create_cell_material（引擎默认材质） */
  createCellMaterial: string;
  createCellProbability: number;
  spriteFile: string;
  holeEnabled: boolean;
}

export interface NoitaSpellVfxMeasured {
  actionId: string;
  actionName: string;
  actionLine: number;
  mana: number;
  maxUses: number;
  actionNotes: string;
  projectile: NoitaProjectileMeasured;
  explosion: NoitaExplosionMeasured | null;
  emitters: readonly NoitaEmitterMeasured[];
  unknown: readonly string[];
  sources: readonly string[];
}

export const NOITA_VFX_MEASURED = {
  sparkBolt: {
    actionId: "LIGHT_BULLET",
    actionName: "Spark bolt",
    actionLine: 1147,
    mana: 5,
    maxUses: 100,
    actionNotes:
      "add_projectile(deck/light_bullet.xml); fire_rate_wait +3 帧; screenshake +0.5; spread_degrees -1.0",
    projectile: {
      entityPath: "data/entities/projectiles/deck/light_bullet.xml",
      speedMinPxPerSec: 350,
      speedMaxPxPerSec: 450,
      lifetimeFrames: 40,
      lifetimeRandomnessFrames: 7,
      velocitySetsScale: true,
      gravityY: 0,
      friction: 1,
      directionRandomRad: 0,
      onCollisionDie: true,
      onLifetimeOutExplode: false,
      lightRadius: 30,
      spriteFile: "data/particles/dummy.xml",
      spriteAdditive: false,
    },
    explosion: null,
    emitters: [
      {
        component: "ParticleEmitterComponent",
        material: "spark_white",
        realMaterial: false,
        cosmetic: true,
        reproduction: "cosmetic-implemented",
        countMin: 3,
        countMax: 4,
        lifetimeMinSec: 0.2,
        lifetimeMaxSec: 1.2,
        velXMin: 0,
        velXMax: 40,
        velYMin: -10,
        velYMax: 10,
        velocityApplicable: true,
        lifetimeApplicable: true,
        gravityY: 0,
        intervalMinFrames: 1,
        intervalMaxFrames: 1,
        isTrail: false,
        trailGap: 0,
        fadeBasedOnLifetime: true,
      },
      {
        component: "ParticleEmitterComponent",
        material: "spark_white",
        realMaterial: false,
        cosmetic: true,
        reproduction: "cosmetic-implemented",
        countMin: 1,
        countMax: 2,
        lifetimeMinSec: 1.2,
        lifetimeMaxSec: 3.2,
        velXMin: 0,
        velXMax: 0,
        velYMin: -10,
        velYMax: 10,
        velocityApplicable: true,
        lifetimeApplicable: true,
        gravityY: 0,
        intervalMinFrames: 1,
        intervalMaxFrames: 1,
        isTrail: false,
        trailGap: 0,
        fadeBasedOnLifetime: true,
      },
    ],
    unknown: [
      "精灵 dummy.xml 实际渲染成什么样（velocity_sets_scale=1 会按速度拉伸，但拉多长是引擎内部公式）",
      "spark_white 材质在屏幕上的像素尺寸（材质定义不在导出的 XML 里）",
      "MagicConvertMaterialComponent(fan_the_flames=10, radius=10) 的视觉副产品",
    ],
    sources: [
      "gun_actions.lua:1147-1163（mana/max_uses/action 闭包）",
      "deck/light_bullet.xml：ProjectileComponent（speed 350-450 px/s、lifetime 40 帧）、两个 ParticleEmitterComponent、LightComponent=30",
      "component_documentation.txt L2208-2209（speed 为 float，默认 60，范围 [0,60000]）、lifetime 条目（frame count）",
    ],
  },

  fireball: {
    actionId: "FIREBALL",
    actionName: "Fireball",
    actionLine: 1927,
    mana: 70,
    maxUses: 15,
    actionNotes:
      "add_projectile(projectiles/fireball.xml); spread_degrees +2.0; current_reload_time +50 帧; recoil_knockback +20",
    projectile: {
      entityPath: "data/entities/projectiles/fireball.xml",
      speedMinPxPerSec: 160,
      speedMaxPxPerSec: 200,
      lifetimeFrames: 70,
      lifetimeRandomnessFrames: 7,
      velocitySetsScale: true,
      gravityY: 0,
      friction: 0.6,
      directionRandomRad: 0.05,
      onCollisionDie: true,
      onLifetimeOutExplode: true,
      lightRadius: 40,
      spriteFile: "data/projectiles_gfx/grenade_scavenger_small.xml",
      spriteAdditive: true,
    },
    explosion: {
      radiusPx: 10,
      damage: 0,
      sparksEnabled: true,
      sparksMin: 4,
      sparksMax: 10,
      cameraShake: 4,
      // XML 只写了 create_cell_probability="100"，没写 create_cell_material：材质由引擎默认值决定（未确认具体是什么）
      createCellMaterial: "",
      createCellProbability: 100,
      spriteFile: "data/particles/explosion_016.xml",
      holeEnabled: true,
    },
    emitters: [
      {
        component: "ParticleEmitterComponent",
        material: "fire",
        realMaterial: true,
        cosmetic: false,
        reproduction: "cosmetic-approximation",
        countMin: 1,
        countMax: 1,
        lifetimeMinSec: 0.1,
        lifetimeMaxSec: 0.3,
        velXMin: -10,
        velXMax: 10,
        velYMin: -10,
        velYMax: 10,
        // 关键：create_real_particles=1 → 文档原文「velocity and lifetime are ignored」
        velocityApplicable: false,
        lifetimeApplicable: false,
        gravityY: 0,
        intervalMinFrames: 1,
        intervalMaxFrames: 2,
        isTrail: false,
        trailGap: 0,
        fadeBasedOnLifetime: true,
      },
    ],
    unknown: [
      "引擎把 fire 材质像素渲染成多大、什么颜色（材质调色板未导出）",
      "真实 fire 粒子在网格里的寿命与扩散速度（文档明确 velocity/lifetime 被忽略，改用材质自身的燃烧/扩散规则）",
      "explosion_016 精灵的实际尺寸与播放时长（只知 explosion_sprite_lifetime=0，由精灵自身时长决定）",
      "create_cell_material 未在 XML 写出时引擎用哪个材质",
    ],
    sources: [
      "gun_actions.lua:1927-1947（mana/max_uses/reload+50/spread+2/闭包）",
      "projectiles/fireball.xml：ProjectileComponent（speed 160-200 px/s、lifetime 70 帧、damage 0.2 + fire 0.3）、config_explosion（radius 10、sparks 4-10、create_cell_probability 100）、单个 fire 发射器（create_real_particles=1、emit_cosmetic_particles=0）、LightComponent=40",
      "component_documentation.txt create_real_particles 条目：creates these particles in the grid, if that happens velocity and lifetime are ignored",
      "对照：deck/fireball.xml 是**另一个**变体（speed 160-170、lifetime 60、radius 13、额外 smoke/spark/sprite 发射器），FIREBALL 用的是非 deck 版本",
    ],
  },

  acidBall: {
    actionId: "ACIDSHOT",
    actionName: "Acid ball",
    actionLine: 2120,
    mana: 20,
    maxUses: 30,
    actionNotes: "add_projectile(projectiles/acidshot.xml); current_reload_time +10 帧",
    projectile: {
      entityPath: "data/entities/projectiles/acidshot.xml",
      speedMinPxPerSec: 90,
      speedMaxPxPerSec: 90,
      lifetimeFrames: 100,
      lifetimeRandomnessFrames: 0,
      velocitySetsScale: false,
      gravityY: 0,
      friction: 0,
      directionRandomRad: 0,
      onCollisionDie: true,
      onLifetimeOutExplode: true,
      lightRadius: 0,
      spriteFile: "data/projectiles_gfx/slimeball_small.xml",
      spriteAdditive: false,
    },
    explosion: {
      radiusPx: 9,
      damage: 0,
      sparksEnabled: false,
      sparksMin: 7,
      sparksMax: 20,
      cameraShake: 3.5,
      createCellMaterial: "acid_gas",
      createCellProbability: 40,
      spriteFile: "data/particles/explosion_032_slimeburst.xml",
      holeEnabled: true,
    },
    emitters: [
      {
        component: "ParticleEmitterComponent",
        material: "acid",
        realMaterial: true,
        cosmetic: false,
        reproduction: "cosmetic-approximation",
        // 该组件里 count_min/count_max 各出现了两次（先 1-2，后 5-5）。
        // 原版 XML 允许重复属性，但引擎取「第一个」还是「最后一个」**未确认**，
        // 因此这里按保守（数量更少）的第一组实现，并把两组都留档。
        countMin: 1,
        countMax: 2,
        lifetimeMinSec: 0.1,
        lifetimeMaxSec: 0.3,
        velXMin: -50,
        velXMax: 50,
        velYMin: -50,
        velYMax: 50,
        velocityApplicable: false,
        lifetimeApplicable: false,
        gravityY: 0,
        intervalMinFrames: 5,
        intervalMaxFrames: 8,
        isTrail: false,
        trailGap: 0,
        fadeBasedOnLifetime: true,
        countAmbiguity: {
          firstOccurrence: [1, 2],
          lastOccurrence: [5, 5],
          used: [1, 2],
          confident: false,
          note:
            "acidshot.xml 的同一个 ParticleEmitterComponent 里 count_min/count_max 各写了两次；" +
            "组件文档没有说明重复属性的解析顺序，本地也无法运行引擎验证，故按第一组（1-2）实现，" +
            "若引擎取最后一组（5-5），发射率与液滴密度应高 3.3 倍",
        },
      },
    ],
    unknown: [
      "acid 材质的像素颜色（材质调色板未导出），本项目按「黄绿荧光」美术约定取色",
      "acid 物质在网格里的扩散与堆积形态（属 World Core 的材质模拟）",
      "acid_gas 的生成视觉（create_cell_probability=40，属世界反应）",
      "重复 count 属性的实际解析结果（见 countAmbiguity）",
    ],
    sources: [
      "gun_actions.lua:2120-2139（mana 20 / max_uses 30 / reload +10）",
      "projectiles/acidshot.xml：ProjectileComponent（speed 90 px/s 恒定、lifetime 100 帧、damage 0.24）、config_explosion（radius 9、sparks_enabled=0、create_cell acid_gas 40%）、acid 发射器（count 1-2 / 5-5 重复、vel ±50、interval 5-8 帧、create_real_particles=1）",
    ],
  },
} as const satisfies Record<string, NoitaSpellVfxMeasured>;

export type NoitaVfxSpellId = keyof typeof NOITA_VFX_MEASURED;

/** 原版法术 → Spellweft spellId 的对照（Spellweft 尚未实现的法术只在 Playground 演示） */
export interface NoitaSpellBinding {
  noitaId: NoitaVfxSpellId;
  spellId: string | null;
  inCombat: boolean;
}

export const NOITA_SPELL_BINDINGS: readonly NoitaSpellBinding[] = [
  { noitaId: "sparkBolt", spellId: "spell.spark_bolt", inCombat: true },
  { noitaId: "fireball", spellId: "spell.fireball", inCombat: true },
  // Acid ball 在 packages/game-data 里还不存在（spell-core 也没有 acid 元素），只能演示
  { noitaId: "acidBall", spellId: null, inCombat: false },
];

/** 没有对应 Spellweft 法术时，给模拟投射物用的速度（按项目既有速度换算公式算出来的） */
export const NOITA_FALLBACK_SPEED = {
  acidBall: spellweftSpeedFromNoitaPx(NOITA_VFX_MEASURED.acidBall.projectile.speedMinPxPerSec),
} as const;

/**
 * 原版速度（**像素/秒**）→ Spellweft 速度（世界单位/秒）。
 * 公式与 `packages/game-data/src/spells.ts` 完全一致，保证「视觉看到的快慢」与规则层同源。
 * 参数名带 PxPerSec 是为了让单位错误不可能再被悄悄写回来。
 */
export function spellweftSpeedFromNoitaPx(pxPerSec: number): number {
  return Math.round(Math.min(42, Math.max(18, 14 + pxPerSec / 28)));
}

/** 原版半径（像素）→ Spellweft 世界单位（投射物本体半径） */
export function spellweftRadiusFromNoitaPx(px: number): number {
  return Math.round(Math.min(0.7, Math.max(0.2, px / NOITA_PX_PER_UNIT)) * 100) / 100;
}

/**
 * 原版帧数 → 秒。
 * 存活时间沿用项目既有约定（×1.6），而**发射间隔与粒子寿命不乘**：
 * 它们是粒子自己的节奏，乘了就不是原版密度了。
 */
export function framesToSeconds(frames: number, projectTimeScale = 1): number {
  return (frames / NOITA_FPS) * projectTimeScale;
}

/**
 * 原版射程自洽性检查（单位核定的证据 d 用得上）：
 * 速度(px/s) × 存活帧/60 = 飞多远（像素）。
 */
export function travelDistancePx(speedPxPerSec: number, lifetimeFrames: number): number {
  return speedPxPerSec * (lifetimeFrames / NOITA_FPS);
}

/** 原版发射率（次/秒）：count × 60 / interval 帧 */
export function emissionRateHz(countMin: number, countMax: number, intervalMinFrames: number, intervalMaxFrames: number): number {
  const count = (countMin + countMax) / 2;
  const interval = (intervalMinFrames + intervalMaxFrames) / 2;
  return (count * NOITA_FPS) / Math.max(1, interval);
}

/** 原版发射率的三点值（最小/期望/最大）：给「保真度」提供区间而不是单点 */
export function emissionRateRange(emitter: NoitaEmitterMeasured): { min: number; expected: number; max: number } {
  const min = (emitter.countMin * NOITA_FPS) / Math.max(1, emitter.intervalMaxFrames);
  const max = (emitter.countMax * NOITA_FPS) / Math.max(1, emitter.intervalMinFrames);
  const expected = emissionRateHz(emitter.countMin, emitter.countMax, emitter.intervalMinFrames, emitter.intervalMaxFrames);
  return { min, expected, max };
}

/** 稳态粒子数估算：期望发射率 × 平均寿命 */
export function steadyStateParticles(emitter: NoitaEmitterMeasured): number {
  return emissionRateRange(emitter).expected * ((emitter.lifetimeMinSec + emitter.lifetimeMaxSec) / 2);
}

/**
 * 满配要保持原版发射率所需的容量：发射率 × **最长寿命**。
 * 这是「密度保真度」的分母——容量不够时，实际可持续发射率会被 capacity/lifeMax 夹住。
 */
export function requiredCapacity(emitter: NoitaEmitterMeasured): number {
  return emissionRateRange(emitter).expected * emitter.lifetimeMaxSec;
}

/**
 * 原版粒子速度 → Spellweft 粒子速度（世界单位/秒）。
 *
 * 为什么用「相对投射物速度的比例」：原版发射器速度与投射物速度同为 px/s，
 * 相除就得到无量纲比例；再乘 Spellweft 的投射物速度，就能保证「粒子相对弹体的快慢」与原版一致。
 * 若直接按 px→unit 换算，粒子会比投射物快得多，尾焰会「超车」飞到弹体前面。
 */
export function particleSpeedFromRatio(
  emitterSpeedPxPerSec: number,
  projectileSpeedPxPerSec: number,
  spellweftProjectileSpeed: number,
): number {
  if (projectileSpeedPxPerSec <= 0) return 0;
  return (emitterSpeedPxPerSec / projectileSpeedPxPerSec) * spellweftProjectileSpeed;
}

/** 原版爆炸半径（像素）→ 世界单位（与火球爆炸同一把尺子） */
export function explosionRadiusFromPx(px: number): number {
  return Math.round(px * EXPLOSION_PX_TO_UNIT * 100) / 100;
}

/** 该法术在 Spellweft 里应取的速度（有真实法术就用真实法术的值，没有就用换算值） */
export function spellweftSpeedFor(noitaId: NoitaVfxSpellId): number {
  const measured = NOITA_VFX_MEASURED[noitaId];
  const binding = NOITA_SPELL_BINDINGS.find((b) => b.noitaId === noitaId);
  const avgPx = (measured.projectile.speedMinPxPerSec + measured.projectile.speedMaxPxPerSec) / 2;
  if (binding?.spellId) {
    // 与 packages/game-data/src/spells.ts 里的值保持一致（测试会断言这一点）
    const known: Record<string, number> = { "spell.spark_bolt": 28, "spell.fireball": 20 };
    return known[binding.spellId] ?? spellweftSpeedFromNoitaPx(avgPx);
  }
  return spellweftSpeedFromNoitaPx(avgPx);
}
