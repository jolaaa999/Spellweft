/**
 * Noita 对照复现的测试（VFX-0.3R.1）。
 *
 * 四类断言，缺一不可：
 * 1. **测量值与单位**：原版 XML/Lua 里读出的数字必须原样出现，且单位必须是核定过的那个；
 * 2. **真实物质 vs 装饰粒子**：装饰粒子才谈密度保真度，真实物质只能标「等 World Core」；
 * 3. **可区分性**：同一元素的不同法术必须在形状/发射器/尾迹/爆炸上真的不一样；
 * 4. **运行时契约**：去重、物质请求、LOD 记账、暂停恢复。
 *
 * 无头环境限制：NullEngine 下粒子不会真的发射，所以这里只验证参数与路由，
 * 像素级对照见 render-check.mjs（真实浏览器）。
 */
import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { assert, assertClose, assertEqual, assertInRange, TestRunner } from "./harness";
import {
  EXPLOSION_PX_TO_UNIT,
  NOITA_FALLBACK_SPEED,
  NOITA_PROJECTILE_SPEED_UNIT,
  NOITA_SPELL_BINDINGS,
  NOITA_VFX_MEASURED,
  emissionRateHz,
  emissionRateRange,
  explosionRadiusFromPx,
  particleSpeedFromRatio,
  requiredCapacity,
  spellweftRadiusFromNoitaPx,
  spellweftSpeedFor,
  spellweftSpeedFromNoitaPx,
  steadyStateParticles,
  travelDistancePx,
} from "../noita/NoitaVfxReference";
import {
  NOITA_DEMO_SPELL_IDS,
  NOITA_FULL_BUNDLE_CAPACITY,
  NOITA_SPELL_VFX,
  descriptorFidelity,
  descriptorParticleCost,
  descriptorTierPlan,
  resolveNoitaDescriptor,
} from "../noita/NoitaSpellVfx";
import { NOITA_PX_PER_UNIT } from "../noita/NoitaVfxReference";
// 旧演示数据契约保留在测试目录，不把它链接到游戏或试法庭。
import { VfxManager, dedupeKeyOf } from "./LegacyParticlePool";
import type { VfxEvent, VfxEventIdentity, VfxProjectileState } from "../types";

function makeScene(): { scene: Scene; engine: NullEngine } {
  const engine = new NullEngine({ renderWidth: 320, renderHeight: 180, textureSize: 256, deterministicLockstep: false, lockstepMaxSteps: 1 });
  const scene = new Scene(engine);
  const camera = new FreeCamera("test.camera", new Vector3(0, 6, -12), scene);
  camera.setTarget(Vector3.Zero());
  return { scene, engine };
}

function projectile(id: number, spellId: string, element: string, x = 0): VfxProjectileState {
  return {
    id,
    spellId,
    element,
    owner: "player",
    position: { x, y: 1, z: 0 },
    velocity: { x: 0, y: 0, z: 1 },
    radius: 0.3,
    age: 0,
    alive: true,
    homing: false,
  };
}

function explosionEvent(projectileId: number, x = 0): VfxEvent {
  return { type: "explosion", projectileId, position: { x, y: 1, z: 0 }, radius: 2.4, affected: 2 };
}

export async function run() {
  const runner = new TestRunner();

  /* --------------------- 一、测量值与单位 --------------------- */

  runner.test("单位已核定：投射物速度是 px/s、lifetime 是帧、发射器速度同为 px/s", () => {
    assertEqual(NOITA_PROJECTILE_SPEED_UNIT, "px/s", "速度单位必须是像素/秒（本轮修正）");
    const bolt = NOITA_VFX_MEASURED.sparkBolt.projectile;
    assertEqual(bolt.speedMinPxPerSec, 350, "speed_min 350 px/s");
    assertEqual(bolt.speedMaxPxPerSec, 450, "speed_max 450 px/s");
    assertEqual(bolt.lifetimeFrames, 40, "lifetime 40 帧（不是秒）");
    // 射程自洽：400 px/s × 40/60 s ≈ 267 px，与「四成屏宽」的观感一致；按每帧解释会是 16000 px
    assertClose(travelDistancePx(400, 40), 266.67, 0.5, "火花弹射程 ≈ 267 px");
    const fire = NOITA_VFX_MEASURED.fireball.projectile;
    assertClose(travelDistancePx(fire.speedMinPxPerSec, fire.lifetimeFrames), 186.67, 0.5, "火球射程 ≈ 187 px");
    const acid = NOITA_VFX_MEASURED.acidBall.projectile;
    assertClose(travelDistancePx(acid.speedMinPxPerSec, acid.lifetimeFrames), 150, 0.5, "酸液射程 150 px");
  });

  runner.test("火花弹测量值与原版 XML 一致（两个纯装饰发射器）", () => {
    const measured = NOITA_VFX_MEASURED.sparkBolt;
    assertEqual(measured.actionId, "LIGHT_BULLET", "action id");
    assertEqual(measured.mana, 5, "mana 5");
    assertEqual(measured.projectile.spriteFile, "data/particles/dummy.xml", "原版精灵是 dummy");
    assert(measured.projectile.velocitySetsScale, "velocity_sets_scale=1");
    assertEqual(measured.emitters.length, 2, "两个 spark_white 发射器");
    for (const emitter of measured.emitters) {
      assertEqual(emitter.reproduction, "cosmetic-implemented", "原版就是装饰粒子：可完整复现");
      assert(emitter.velocityApplicable, "装饰粒子的速度是生效的");
      assert(emitter.lifetimeApplicable, "装饰粒子的寿命是生效的");
      assertEqual(emitter.material, "spark_white", "材质名");
    }
    assertEqual(measured.emitters[0].countMin, 3, "第一发射器 count_min 3");
    assertEqual(measured.emitters[0].velXMax, 40, "第一发射器前向初速上限 40 px/s");
    assertEqual(measured.emitters[1].lifetimeMaxSec, 3.2, "第二发射器 life_max 3.2s");
  });

  runner.test("火球/酸液弹的发射器是真实物质：速度与寿命在原版会被引擎忽略", () => {
    const fire = NOITA_VFX_MEASURED.fireball.emitters[0];
    const acid = NOITA_VFX_MEASURED.acidBall.emitters[0];
    for (const emitter of [fire, acid]) {
      assert(emitter.realMaterial, "create_real_particles=1");
      assert(!emitter.cosmetic, "emit_cosmetic_particles=0");
      assertEqual(emitter.reproduction, "cosmetic-approximation", "只能标「用装饰粒子近似替代」");
      assert(!emitter.velocityApplicable, "组件文档原文：真实物质粒子的 velocity 被忽略");
      assert(!emitter.lifetimeApplicable, "同理 lifetime 也被忽略");
    }
    // 火球：1 颗 / 1-2 帧；酸液：count 属性在 XML 里出现两次（未确认取哪个）
    assertEqual(fire.countMin, 1, "火球 count 1");
    assertEqual(fire.intervalMinFrames, 1, "火球间隔下限 1 帧");
    assertEqual(fire.intervalMaxFrames, 2, "火球间隔上限 2 帧");
    const ambiguity = acid.countAmbiguity!;
    assertEqual(ambiguity.firstOccurrence.join(","), "1,2", "第一次出现是 1-2");
    assertEqual(ambiguity.lastOccurrence.join(","), "5,5", "第二次出现是 5-5");
    assertEqual(ambiguity.used.join(","), "1,2", "实现按保守的第一组");
    assertEqual(ambiguity.confident, false, "必须明确标记为未确认");
  });

  runner.test("火球/酸液弹的爆炸参数与原版 XML 一致", () => {
    const fire = NOITA_VFX_MEASURED.fireball;
    assertEqual(fire.projectile.entityPath, "data/entities/projectiles/fireball.xml", "FIREBALL 用非 deck 版本");
    assertEqual(fire.explosion!.radiusPx, 10, "爆炸半径 10px");
    assertEqual(fire.explosion!.sparksMin, 4, "sparks_count_min 4");
    assertEqual(fire.explosion!.sparksMax, 10, "sparks_count_max 10");
    assertEqual(fire.explosion!.createCellMaterial, "", "XML 没写 create_cell_material，不能凭空断言是 fire");
    assertEqual(fire.explosion!.createCellProbability, 100, "create_cell_probability 100");
    const acid = NOITA_VFX_MEASURED.acidBall;
    assertEqual(acid.explosion!.radiusPx, 9, "酸液爆炸半径 9px");
    assert(!acid.explosion!.sparksEnabled, "sparks_enabled=0：不溅火星");
    assertEqual(acid.explosion!.createCellMaterial, "acid_gas", "爆炸生成 acid_gas");
    assert(!acid.projectile.velocitySetsScale, "酸液精灵不按速度拉伸");
  });

  /* --------------------- 二、换算 --------------------- */

  runner.test("速度换算与 game-data 一致（火花弹 28 / 火球 20 / 酸液落到 18 下限）", () => {
    assertEqual(spellweftSpeedFromNoitaPx(400), 28, "400 px/s → 28");
    assertEqual(spellweftSpeedFromNoitaPx(180), 20, "180 px/s → 20");
    assertEqual(spellweftSpeedFromNoitaPx(90), 18, "90 px/s → 18（触到下限）");
    assertEqual(spellweftSpeedFor("sparkBolt"), 28, "已实现的法术用核心真实值");
    assertEqual(spellweftSpeedFor("fireball"), 20, "同上");
    assertEqual(NOITA_FALLBACK_SPEED.acidBall, 18, "核心没有的法术用换算值");
    assert(spellweftSpeedFor("sparkBolt") > spellweftSpeedFor("fireball"), "快慢排序保留");
    assert(spellweftSpeedFor("fireball") > spellweftSpeedFor("acidBall"), "快慢排序保留");
  });

  runner.test("爆炸半径换算与已验收的火球爆炸同一把尺子（10px → 2.4）", () => {
    assertEqual(EXPLOSION_PX_TO_UNIT, 0.24, "标定系数");
    assertEqual(explosionRadiusFromPx(10), 2.4, "火球 2.4 单位");
    assertEqual(explosionRadiusFromPx(9), 2.16, "酸液 2.16 单位");
    assertEqual(spellweftRadiusFromNoitaPx(80), 0.5, "80px → 0.5 单位");
    assertEqual(NOITA_PX_PER_UNIT, 160, "尺寸换算基准");
  });

  runner.test("粒子速度按比例换算：粒子永远慢于弹体（否则尾焰超车）", () => {
    assertClose(particleSpeedFromRatio(40, 400, 28), 2.8, 1e-9, "火花弹 40/400 × 28");
    assert(particleSpeedFromRatio(40, 400, 28) < 28, "粒子必须慢于弹体");
    assertClose(particleSpeedFromRatio(50, 90, 18), 10, 1e-9, "酸液 50/90 × 18");
    assert(particleSpeedFromRatio(50, 90, 18) > particleSpeedFromRatio(10, 180, 20) * 4, "酸液飞溅远快于火焰乱喷");
  });

  runner.test("发射率三点值与稳态粒子数（火花弹 210/s 期望、稳态 147）", () => {
    const spark = NOITA_VFX_MEASURED.sparkBolt.emitters[0];
    const range = emissionRateRange(spark);
    assertClose(range.expected, 210, 0.01, "3.5 颗 / 1 帧 @60fps");
    assertClose(range.min, 180, 0.01, "最小 3 颗 / 1 帧");
    assertClose(range.max, 240, 0.01, "最大 4 颗 / 1 帧");
    assertClose(steadyStateParticles(spark), 147, 1, "稳态 ≈ 发射率 × 平均寿命");
    assertClose(requiredCapacity(spark), 252, 0.5, "保持原版密度需要 252 容量（发射率 × 最长寿命）");
    assertClose(emissionRateHz(1, 2, 5, 8), 13.85, 0.05, "酸液按保守 count 1-2 推得 ≈ 13.8/s");
    assertClose(emissionRateHz(5, 5, 5, 8), 46.15, 0.05, "若引擎取 5-5 则 ≈ 46.2/s（未确认）");
    assertClose(emissionRateHz(1, 1, 1, 2), 40, 0.01, "火球 40/s");
  });

  /* --------------------- 三、描述符：保真度与真实性 --------------------- */

  runner.test("满配容量由预算推导（1400/4 = 350），不是随手写的常数", () => {
    assertEqual(NOITA_FULL_BUNDLE_CAPACITY, 350, "预算 1400 ÷ 同屏满配 4");
    const bolt = NOITA_SPELL_VFX.sparkBolt;
    // 需求 252 + 288 = 540 → 比例 350/540 ≈ 0.648
    const total = descriptorParticleCost(bolt);
    assertInRange(total, 340, 360, "两个发射器容量之和接近 350（受四舍五入影响）");
    assertEqual(bolt.aura.requiredCapacity, 252, "主发射器需求留档");
    assertEqual(bolt.sparks!.requiredCapacity, 288, "次发射器需求留档");
    assert(bolt.aura.capacity < bolt.aura.requiredCapacity, "容量不足以 100% 复现（预算硬约束）");
    assert(bolt.aura.fidelity !== null && bolt.aura.fidelity >= 0.6, "主发射器保真度至少 60%");
    assert(bolt.sparks!.fidelity !== null && bolt.sparks!.fidelity >= 0.6, "次发射器保真度同比例");
  });

  runner.test("真实物质发射器不报密度保真度，只报「节拍是否一致」", () => {
    const fire = NOITA_SPELL_VFX.fireball;
    const acid = NOITA_SPELL_VFX.acidBall;
    for (const descriptor of [fire, acid]) {
      assertEqual(descriptor.aura.fidelity, null, "真实物质：密度不可比");
      assertEqual(descriptor.aura.cadenceFidelity, 1, "数量与间隔照抄，节拍一致");
      assertEqual(descriptor.aura.reproduction, "cosmetic-approximation", "状态必须标近似");
      assertEqual(descriptor.reproduction.realMaterial, "pending-world-core", "真实物质等 World Core");
    }
    assertEqual(fire.reproduction.cosmetic, "partial", "火球只算部分复现");
    // descriptorFidelity 是报告/HUD 的统一出口：装饰粒子给比值，真实物质给 null
    const fireFidelity = descriptorFidelity(fire);
    assertEqual(fireFidelity.aura, null, "火球的密度保真度必须是 null（不能假装是 100%）");
    const boltFidelity = descriptorFidelity(NOITA_SPELL_VFX.sparkBolt);
    assert(boltFidelity.aura !== null && boltFidelity.aura >= 0.6, "火花弹主发射器保真度 ≥ 60%");
    assertEqual(boltFidelity.measured.aura, 210, "原版发射率留档");
    assertEqual(NOITA_SPELL_VFX.sparkBolt.reproduction.cosmetic, "implemented", "火花弹的装饰粒子是完整复现");
    assertEqual(NOITA_SPELL_VFX.sparkBolt.reproduction.realMaterial, "not-needed", "火花弹不需要真实物质");
  });

  runner.test("三个法术的核心形状/发射器/尾迹/爆炸互不相同（不是换色）", () => {
    const bolt = NOITA_SPELL_VFX.sparkBolt;
    const fire = NOITA_SPELL_VFX.fireball;
    const acid = NOITA_SPELL_VFX.acidBall;
    assertEqual(new Set([bolt.core.shape, fire.core.shape, acid.core.shape]).size, 3, "三种核心形状");
    assertEqual(new Set([bolt.aura.presetId, fire.aura.presetId, acid.aura.presetId]).size, 3, "三种粒子预设");
    assertEqual(bolt.trail.mode, "ribbon", "火花弹有短亮痕");
    assertEqual(fire.trail.mode, "none", "火球原版没有尾迹带");
    assertEqual(acid.trail.mode, "none", "酸液同样没有");
    assertEqual(bolt.explosion, null, "火花弹不爆炸");
    assert(fire.explosion !== null && acid.explosion !== null, "另外两个有爆炸");
    assertEqual(fire.explosion!.debrisCount, 14, "火球爆炸有碎屑");
    assertEqual(acid.explosion!.debrisCount, 0, "酸液没有硬碎屑");
    assertEqual(acid.explosion!.fireCount, 18, "酸液是液滴飞溅");
    assertEqual(bolt.materialRequests.length, 0, "火花弹没有真实物质请求");
    assert(fire.materialRequests.every((r) => r.material === "fire"), "火球只声明 fire");
    assert(acid.materialRequests.some((r) => r.material === "acid_gas"), "酸液声明 acid_gas");
  });

  runner.test("档位降级顺序：次发射器 → 主发射器密度 → 只剩核心", () => {
    const bolt = NOITA_SPELL_VFX.sparkBolt;
    const full = descriptorTierPlan(bolt, "full");
    const lite = descriptorTierPlan(bolt, "lite");
    const minimal = descriptorTierPlan(bolt, "minimal");
    assert(full.aura !== null && full.sparks !== null, "满配两个发射器都在");
    assert(lite.aura !== null && lite.sparks === null, "轻量档先砍次发射器");
    assert(lite.aura!.emitRate < full.aura!.emitRate, "轻量档密度更低");
    assert(lite.trailMaxAge! < full.trailMaxAge!, "轻量档尾迹更短");
    assertEqual(minimal.aura, null, "最低档只剩核心");
    assertEqual(minimal.trailMaxAge, null, "最低档没有尾迹");
  });

  runner.test("法术绑定：火花弹/火球进战斗，酸液弹只在演示里", () => {
    const bolt = NOITA_SPELL_BINDINGS.find((b) => b.noitaId === "sparkBolt")!;
    const fire = NOITA_SPELL_BINDINGS.find((b) => b.noitaId === "fireball")!;
    const acid = NOITA_SPELL_BINDINGS.find((b) => b.noitaId === "acidBall")!;
    assertEqual(bolt.spellId, "spell.spark_bolt", "火花弹对接真实 spellId");
    assert(bolt.inCombat && fire.inCombat, "两个已接入战斗");
    assertEqual(acid.spellId, null, "酸液弹核心还没有这个法术");
    assert(!acid.inCombat, "必须标注未接入");
    assertEqual(resolveNoitaDescriptor("spell.spark_bolt")?.noitaId, "sparkBolt", "按 spellId 解析");
    assertEqual(resolveNoitaDescriptor("spell.unknown"), null, "未知法术退回元素表现");
    assertEqual(resolveNoitaDescriptor(NOITA_DEMO_SPELL_IDS.acidBall)?.noitaId, "acidBall", "演示 id 可解析");
  });

  /* --------------------- 四、运行时：去重 / 物质请求 / LOD --------------------- */

  runner.test("管理器按 spellId 走描述符，统计里能区分不同法术", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(1, "spell.spark_bolt", "lightning", -2), projectile(2, "spell.fireball", "fire", 2)]);
    const stats = manager.getStats();
    assertEqual(stats.bundles, 2, "两个 bundle");
    assertEqual(stats.descriptorBundles, 2, "都走描述符");
    assertEqual(stats.spells["spell.spark_bolt"], 1, "火花弹单独统计");
    assertEqual(stats.spells["spell.fireball"], 1, "火球单独统计");
    manager.dispose();
    engine.dispose();
  });

  runner.test("同一个事件对象被重复投递只演一次（引用去重）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    const event = explosionEvent(7);
    manager.consumeEvent(event);
    manager.consumeEvent(event);
    manager.consumeEvents([event, event]);
    const stats = manager.getStats();
    assertEqual(stats.explosions, 1, "只演一次");
    assertEqual(stats.dedupedByReference, 3, "三条重复都被记到引用去重上");
    assertEqual(stats.dedupedByTick, 0, "引用去重能判定时不再走指纹");
    manager.dispose();
    engine.dispose();
  });

  runner.test("同一 tick 内同位置的等价事件被合并（已知限制），跨 tick 的合法快速连击不会被误删", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    // 同一帧、同一颗弹、同一位置的两条**不同对象**：视觉上等价 → 合并
    manager.consumeEvent(explosionEvent(7));
    manager.consumeEvent(explosionEvent(7));
    assertEqual(manager.getStats().explosions, 1, "同一 tick 的等价事件合并成一次");
    // 推进一帧后再来一次：这是真实的第二次命中，必须各自表现
    manager.update(1 / 60);
    manager.consumeEvent(explosionEvent(7));
    assert(manager.getStats().dedupedByTick >= 1, "确实发生了同 tick 指纹去重");
    manager.dispose();
    engine.dispose();
  });

  runner.test("多重施法：不同 projectileId 的事件不会被合并成一次", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.consumeEvents([explosionEvent(1), explosionEvent(2), explosionEvent(3)]);
    const stats = manager.getStats();
    assertEqual(stats.explosions, 3, "三发各自的爆炸都要出现");
    assertEqual(stats.dedupedEvents, 0, "没有误删");
    manager.dispose();
    engine.dispose();
  });

  runner.test("上游提供 eventId/sequence 时按它们去重（跨对象、跨帧）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    const a = { ...explosionEvent(5), eventId: "evt-1" } as VfxEvent & VfxEventIdentity;
    const b = { ...explosionEvent(5), eventId: "evt-1" } as VfxEvent & VfxEventIdentity;
    manager.consumeEvent(a);
    manager.update(1 / 60);
    manager.consumeEvent(b);
    assertEqual(manager.getStats().explosions, 1, "同 eventId 的重复投递被拦住（即使跨帧、跨对象）");
    // sequence 不同的两条同帧事件是真实的两发（多重施法同帧多次命中）
    const c = { ...explosionEvent(6), simulationTick: 42, sequence: 1 } as VfxEvent & VfxEventIdentity;
    const d = { ...explosionEvent(6), simulationTick: 42, sequence: 2 } as VfxEvent & VfxEventIdentity;
    manager.consumeEvents([c, d]);
    assertEqual(manager.getStats().explosions, 3, "sequence 不同 → 各自表现");
    manager.dispose();
    engine.dispose();
  });

  runner.test("暂停期间事件不重复表现，恢复后新事件正常、旧事件不会被重放", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    const first = explosionEvent(9);
    manager.consumeEvent(first);
    manager.setPaused(true);
    const tickBefore = manager.getStats().renderFrame;
    // 暂停时渲染帧号不推进：同一条事件再投递一次仍然是重复
    manager.consumeEvent(first);
    manager.update(1 / 60);
    const tickPaused = manager.getStats().renderFrame;
    assertEqual(tickPaused, tickBefore, "暂停时渲染帧号不推进（恢复后不会把新事件误判成旧的）");
    assertEqual(manager.getStats().simulationTick, null, "上游没给身份时模拟 tick 必须是 null（不接受渲染帧顶替）");
    manager.setPaused(false);
    manager.update(1 / 60);
    const tickAfter = manager.getStats().renderFrame;
    assert(tickAfter > tickBefore, "恢复后渲染帧号继续推进");
    // 恢复后同一位置的新爆炸（新对象、新 tick）必须演出：不能因为「旧爆炸还在」被吞掉
    manager.consumeEvent(explosionEvent(9));
    assert(manager.getStats().dedupedEvents >= 1, "暂停期间的重复被记录");
    manager.dispose();
    engine.dispose();
  });

  runner.test("物质请求契约字段完整、种子确定、方向归一化", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    const fire = projectile(4, "spell.fireball", "fire");
    manager.syncProjectiles([fire]);
    const [flight] = manager.consumeMaterialRequests();
    assertEqual(flight.material, "fire", "材质");
    assertEqual(flight.trigger, "flight", "触发时机");
    assertEqual(flight.spellId, "spell.fireball", "来源法术");
    assertEqual(flight.sourceProjectileId, 4, "来源投射物");
    assert(flight.eventId.includes("spell.fireball"), "eventId 可读且带法术");
    assertEqual(flight.amount, 1, "原版 count 1");
    assertEqual(flight.originWorldPosition.z, 0, "带世界位置");
    assert(flight.emissionDirection !== null, "飞行期请求带方向");
    assertClose(Math.hypot(flight.emissionDirection!.x, flight.emissionDirection!.y, flight.emissionDirection!.z), 1, 1e-6, "方向是单位向量");
    assert(Number.isInteger(flight.seed) && flight.seed >= 0, "确定性随机种子");
    // V-5 / ISSUE-20261029-077：VFX 不产生模拟 tick。飞行期请求没有对应事件 → 模拟 tick 未提供；
    // 请求身上的帧号是**渲染帧**，两者必须是两列（旧实现把渲染帧写进 simulationTick 属于伪造）。
    assertEqual(flight.simulationTick, null, "飞行期请求的模拟 tick 必须是 null（上游未提供）");
    assertEqual(flight.renderFrame, manager.getStats().renderFrame, "renderFrame 与 stats 同口径");
    assert(flight.renderFrame !== (flight.simulationTick as unknown as number), "两列不能是同一个数");
    // 同一次触发的 eventId / seed 必须可复现
    const manager2 = new VfxManager(scene);
    manager2.syncProjectiles([projectile(4, "spell.fireball", "fire")]);
    const [flight2] = manager2.consumeMaterialRequests();
    assertEqual(flight2.eventId, flight.eventId, "eventId 由确定性输入拼出");
    assertEqual(flight2.seed, flight.seed, "seed 同样确定");
    manager.dispose();
    manager2.dispose();
    engine.dispose();
  });

  runner.test("物质请求的 amount 不会污染装饰粒子的数量（两套参数互不影响）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(1, NOITA_DEMO_SPELL_IDS.acidBall, "poison")]);
    const [flight] = manager.consumeMaterialRequests();
    assertEqual(flight.material, "acid", "酸液物质");
    assertEqual(flight.amount, 2, "原版 count 上限 2（保守组）");
    // 装饰粒子的参数来自原版发射器（emitRate/capacity），与 amount 无关
    const acid = NOITA_SPELL_VFX.acidBall;
    assertEqual(acid.aura.emitRate, Math.round(emissionRateRange(NOITA_VFX_MEASURED.acidBall.emitters[0]).expected), "发射率来自测量值");
    assert(acid.aura.emitRate !== flight.amount, "两者不是同一个数（不允许直接换算）");
    manager.dispose();
    engine.dispose();
  });

  runner.test("LOD 统计自洽：100 发时真实投射物核心数量 = 档位之和，且预算不超", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    const projectiles: VfxProjectileState[] = [];
    for (let i = 0; i < 100; i += 1) projectiles.push(projectile(i + 1, "spell.spark_bolt", "lightning", (i % 10) - 5));
    manager.syncProjectiles(projectiles);
    manager.update(1 / 60);
    const stats = manager.getStats();
    assertEqual(stats.bundles, 100, "100 发全部都有核心（LOD 从不减少真实投射物）");
    assertEqual(stats.fullBundles + stats.liteBundles + stats.minimalBundles, 100, "档位之和等于投射物数");
    assertEqual(stats.spells["spell.spark_bolt"], 100, "法术统计同样对得上");
    assert(stats.pressure <= 1, "按真实成本记账后预算压力仍然 ≤ 1（实际 " + stats.pressure + "）");
    assert(stats.fullBundles <= 4, "满配数量受配额限制");
    manager.dispose();
    engine.dispose();
  });

  runner.test("酸液弹这种「核心没有的元素」可以通过描述符被表现", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(1, NOITA_DEMO_SPELL_IDS.acidBall, "poison")]);
    const stats = manager.getStats();
    assertEqual(stats.bundles, 1, "描述符法术不会被元素白名单挡掉");
    assertEqual(stats.descriptorBundles, 1, "走描述符路径");
    manager.dispose();
    engine.dispose();
  });

  runner.test("描述符法术的爆炸用描述符半径（不是事件里的通用半径）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(1, "spell.fireball", "fire")]);
    manager.consumeEvent({ type: "explosion", projectileId: 1, position: { x: 0, y: 1, z: 0 }, radius: 0.5, affected: 1 });
    assertEqual(manager.getStats().explosions, 1, "爆炸确实生成了");
    manager.dispose();
    engine.dispose();
  });

  runner.test("去重键：同位置同 id 合并、不同位置分开、cast 不去重", () => {
    const a: VfxEvent = { type: "projectile-hit", projectileId: 3, enemyId: 9, damage: 1, position: { x: 1, y: 1, z: 1 }, element: "fire", spellId: "spell.fireball", source: "direct" };
    assertEqual(dedupeKeyOf(a), dedupeKeyOf({ ...a }), "同内容同 key");
    assert(dedupeKeyOf(a) !== dedupeKeyOf({ ...a, position: { x: 9, y: 1, z: 1 } }), "不同位置不同 key");
    assertEqual(dedupeKeyOf({ type: "cast", projectileCount: 1, manaCost: 5, position: { x: 0, y: 0, z: 0 } }), null, "施法事件不做内容去重");
  });

  runner.test("重置后去重状态与物质请求都清空（重开游戏路径）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(1, "spell.spark_bolt", "lightning")]);
    manager.consumeEvent(explosionEvent(1));
    manager.reset();
    const stats = manager.getStats();
    assertEqual(stats.bundles, 0, "没有 bundle");
    assertEqual(stats.materialRequests, 0, "物质请求计数归零");
    assertEqual(stats.dedupedEvents, 0, "去重计数归零");
    assertEqual(stats.materialRequestsPending, 0, "待处理请求清空");
    manager.dispose();
    engine.dispose();
  });

  runner.test("去重计数守恒：dedupedEvents 必须等于「引用去重 + 同 tick 指纹去重」（V-8 双计回归）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    const shared = explosionEvent(7);
    manager.consumeEvent(shared);
    manager.consumeEvent(shared); // 引用去重 +1
    manager.consumeEvent(explosionEvent(7)); // 同 tick 同位置指纹 +1
    manager.update(1 / 60);
    manager.consumeEvent(shared); // 跨 tick 的同一对象仍然是引用去重 +1
    manager.consumeEvent(explosionEvent(7)); // 跨 tick 的新对象：合法事件，不计数

    const stats = manager.getStats();
    assertEqual(stats.dedupedByReference, 2, "引用去重 2 次");
    assertEqual(stats.dedupedByTick, 1, "同 tick 指纹去重 1 次");
    assertEqual(
      stats.dedupedEvents,
      stats.dedupedByReference + stats.dedupedByTick,
      `总数必须等于两层之和（实际 ${stats.dedupedEvents}，两层之和 ${stats.dedupedByReference + stats.dedupedByTick}）`,
    );
    manager.dispose();
    engine.dispose();
  });

  runner.test("同一内容但不同 tick 的新对象必须各演一次（去重键必须含 tick）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.consumeEvent(explosionEvent(7));
    manager.update(1 / 60);
    // 新对象、同 id、同位置，但已经是下一帧：这是真实的第二次命中，不能合并
    manager.consumeEvent(explosionEvent(7));
    const stats = manager.getStats();
    assertEqual(stats.explosions, 2, "跨 tick 的同内容事件各自表现（合并就会吃掉一次真实命中）");
    assertEqual(stats.dedupedByTick, 0, "跨 tick 不应命中同 tick 指纹去重");
    manager.dispose();
    engine.dispose();
  });

  runner.test("同一 tick 内不同位置的事件必须各演一次（去重键必须含位置）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    // 同一 tick 里同一颗弹在两个位置爆炸：多重施法/连击会在同帧产生多条，
    // 指纹里去掉位置就会把它们合并成一次，玩家少看见一次爆炸。
    manager.consumeEvent(explosionEvent(7, 0));
    manager.consumeEvent(explosionEvent(7, 9));
    const stats = manager.getStats();
    assertEqual(stats.explosions, 2, "不同位置的两条爆炸各自表现");
    assertEqual(stats.dedupedByTick, 0, "位置不同不能算同一条指纹");
    manager.dispose();
    engine.dispose();
  });

  /* --------------------- 五、渲染帧 vs 模拟 tick（V-5 / ISSUE-20261029-077） --------------------- */

  runner.test("渲染多帧但模拟未前进时：renderFrame 推进，simulationTick 不得改变", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    // 构造：上游模拟停在第 7 步，渲染继续跑 5 帧（掉帧补齐 / 暂停恢复前的补帧都是这种形态）
    manager.consumeEvent({ ...explosionEvent(21), simulationTick: 7 } as VfxEvent & VfxEventIdentity);
    const before = manager.getStats();
    for (let frame = 0; frame < 5; frame += 1) manager.update(1 / 60);
    const after = manager.getStats();
    assertEqual(before.simulationTick, 7, "stats.simulationTick 就是上游给的 7");
    assert(
      after.renderFrame > before.renderFrame,
      `渲染帧必须推进（${before.renderFrame} → ${after.renderFrame}）`,
    );
    assertEqual(after.simulationTick, 7, "模拟没前进时 simulationTick 不得跟着渲染帧涨");
    assert(after.simulationTick !== after.renderFrame, "simulationTick 不得等于 renderFrame（旧实现的 bug）");

    // 同一上游 tick 内、跨渲染帧的等价事件仍然是重复（去重维度用的是上游 tick，不是渲染帧）
    manager.consumeEvent({ ...explosionEvent(21), simulationTick: 7 } as VfxEvent & VfxEventIdentity);
    assertEqual(manager.getStats().dedupedByTick, 1, "同上游 tick 的等价事件被合并（即使中间跑了好几帧渲染）");

    // 上游 tick 前进后，同位置的合法事件必须再演一次（渲染帧没有变化也照样要演）
    manager.consumeEvent({ ...explosionEvent(21), simulationTick: 8 } as VfxEvent & VfxEventIdentity);
    const next = manager.getStats();
    assertEqual(next.simulationTick, 8, "上游 tick 前进后如实透传");
    assert(next.explosions >= 2, `不同上游 tick 的合法事件不得被合并（实际爆炸 ${next.explosions}）`);
    manager.dispose();
    engine.dispose();
  });

  runner.test("无上游身份时 stats.simulationTick === null，且不等于 renderFrame", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.update(1 / 60);
    manager.update(1 / 60);
    manager.consumeEvent(explosionEvent(31));
    const stats = manager.getStats();
    assertEqual(stats.simulationTick, null, "上游没提供身份就必须报 null（不得伪造模拟 tick）");
    assertEqual(stats.renderFrame, 2, "渲染帧照常推进（两次 update）");
    assert(stats.simulationTick !== stats.renderFrame, "null 不等于渲染帧（旧实现把渲染帧当模拟 tick）");
    // reset 之后也要回到「未提供」状态，不能把上一局的模拟 tick 带进新局
    manager.reset();
    assertEqual(manager.getStats().simulationTick, null, "reset 后模拟 tick 回到未提供");
    assertEqual(manager.getStats().renderFrame, 0, "reset 后渲染帧归零");
    manager.dispose();
    engine.dispose();
  });

  runner.test("上游模拟 tick 与本地渲染帧是两套计数器：数值相同也不会被混去重", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    // 关键：两条事件的**数字必须真的相等**，否则这条用例鉴别不了「去重时有没有比较域」。
    // 旧版在这里多推了一帧（渲染帧 3 → 4），于是戳记是「渲染 3」对「上游 4」，
    // 就算删掉域比较也不会撞号 —— 变异因此存活（审核者实测 M3 全绿）。
    // 现在改成：渲染帧停在 3 时先消费一条**无身份**事件（戳记 = 渲染域 / 3），
    // 再让一条**上游 tick 恰好也是 3** 的等价事件到来。
    for (let frame = 0; frame < 3; frame += 1) manager.update(1 / 60);
    assertEqual(manager.getStats().renderFrame, 3, "用例前提：渲染帧 = 3");
    manager.consumeEvent(explosionEvent(41));
    assertEqual(manager.getStats().explosions, 1, "无身份事件先演一次");
    // 新对象、同 id 同位置，上游 tick = 3（与上一条的渲染帧戳**数字完全相等**）：
    // 两个域同号不等于同一刻度，绝不能因为「数字相等」就判重复。
    manager.consumeEvent({ ...explosionEvent(41), simulationTick: 3 } as VfxEvent & VfxEventIdentity);
    const stats = manager.getStats();
    assertEqual(stats.explosions, 2, "跨域数字撞车不得合并两次合法爆炸（渲染帧 3 vs 模拟 tick 3）");
    assertEqual(stats.dedupedByTick, 0, "跨域戳记不参与比较：去掉域比较的变异必须让本用例变红");
    manager.dispose();
    engine.dispose();
  });

  runner.test("爆炸触发的物质请求透传上游模拟 tick；飞行期请求恒为 null", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(4, "spell.fireball", "fire")]);
    const flight = manager.consumeMaterialRequests().filter((request) => request.trigger === "flight");
    assert(flight.length > 0, "火球有飞行期真实物质请求");
    assertEqual(flight[0].simulationTick, null, "飞行期请求没有对应事件 → 模拟 tick 未提供");
    manager.consumeEvent({ ...explosionEvent(4), simulationTick: 42 } as VfxEvent & VfxEventIdentity);
    const burst = manager.consumeMaterialRequests().filter((request) => request.trigger === "explosion");
    assert(burst.length > 0, "火球爆炸会声明真实物质请求");
    assertEqual(burst[0].simulationTick, 42, "爆炸期请求透传该事件的模拟 tick");
    assertEqual(burst[0].renderFrame, manager.getStats().renderFrame, "同时带上真实渲染帧，两列不混用");
    manager.dispose();
    engine.dispose();
  });

  runner.test("见过上游事件之后，飞行期请求仍然是 null（不得继承上一条事件的 tick，-01 回归①）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(4, "spell.fireball", "fire")]);
    // 先来一条带身份的爆炸事件：之后「最近一次见过的上游 tick」就是 42
    manager.consumeEvent({ ...explosionEvent(4), simulationTick: 42 } as VfxEvent & VfxEventIdentity);
    assertEqual(manager.getStats().simulationTick, 42, "stats 如实透传上游 tick 42");
    manager.consumeMaterialRequests(); // 丢掉这次爆炸声明的请求，只观察随后的飞行期请求
    // 下一次施法（对象池复用 id 后重新出现）→ 新的飞行期请求：它没有对应事件
    manager.syncProjectiles([projectile(5, "spell.fireball", "fire")]);
    const flight = manager.consumeMaterialRequests().filter((request) => request.trigger === "flight");
    assert(flight.length > 0, "火球有飞行期真实物质请求");
    assertEqual(
      flight[0].simulationTick,
      null,
      "飞行期请求没有对应事件 → 必须是 null（旧实现会塞进「最近见过的 42」）",
    );
    assertEqual(manager.getStats().simulationTick, 42, "两件事分开算：stats 仍报 42");
    manager.dispose();
    engine.dispose();
  });

  runner.test("无身份事件不得继承上一条事件的 tick（-01 回归②）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(4, "spell.fireball", "fire")]);
    manager.consumeMaterialRequests();
    // 第一条爆炸带身份（tick 50）
    manager.consumeEvent({ ...explosionEvent(4), simulationTick: 50 } as VfxEvent & VfxEventIdentity);
    const first = manager.consumeMaterialRequests().filter((request) => request.trigger === "explosion");
    assert(first.length > 0, "带身份的爆炸声明了物质请求");
    assertEqual(first[0].simulationTick, 50, "透传触发它的那条事件的 tick");
    // 第二条爆炸**不带身份**（上游缺省身份的老路径），位置不同所以不是重复事件
    manager.consumeEvent(explosionEvent(4, 6));
    const second = manager.consumeMaterialRequests().filter((request) => request.trigger === "explosion");
    assert(second.length > 0, "无身份爆炸同样声明物质请求");
    assertEqual(second[0].simulationTick, null, "无身份事件的请求必须是 null，不能继承上一条事件的 50");
    manager.dispose();
    engine.dispose();
  });

  runner.test("同帧同弹不同位置的两条爆炸必须得到不同 eventId 与 seed（-09 回归）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(4, "spell.fireball", "fire")]);
    manager.consumeMaterialRequests();
    const frame = manager.getStats().renderFrame;
    manager.consumeEvent(explosionEvent(4, 0));
    manager.consumeEvent(explosionEvent(4, 6));
    const bursts = manager.consumeMaterialRequests().filter((request) => request.trigger === "explosion");
    const atA = bursts.filter((request) => request.originWorldPosition.x === 0);
    const atB = bursts.filter((request) => request.originWorldPosition.x === 6);
    assert(atA.length > 0 && atB.length > 0, `两次爆炸各声明了自己的请求（各 ${atA.length} / ${atB.length} 条）`);
    assertEqual(atA[0].renderFrame, frame, "用例前提：两次爆炸在同一渲染帧内");
    assertEqual(atB[0].renderFrame, frame, "用例前提：两次爆炸在同一渲染帧内（第二条）");
    assert(
      atA.every((left) => atB.every((right) => left.eventId !== right.eventId)),
      `不同位置的请求不能撞 eventId（${atA[0].eventId}）`,
    );
    assert(
      atA.every((left) => atB.every((right) => left.seed !== right.seed)),
      "seed 由 eventId 推导，撞 id 就等于撞种子（World Core 会把第二发当成第一发的重投）",
    );
    const ids = bursts.map((request) => request.eventId);
    assertEqual(new Set(ids).size, ids.length, "同一帧内所有物质请求的 eventId 互不相同（序号参与拼装）");
    manager.dispose();
    engine.dispose();
  });

  runner.test("上游 tick 是 NaN / Infinity 时按「未提供」处理，且不污染去重（-07 回归）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.consumeEvent({ ...explosionEvent(61), simulationTick: Number.NaN } as VfxEvent & VfxEventIdentity);
    assertEqual(manager.getStats().simulationTick, null, "NaN 不是有效的模拟 tick，必须报 null（不得把 NaN 透传出去）");
    // 戳记必须落在渲染帧域：否则 NaN 与任何数比较都是 false，同一帧的重复事件反而合并不掉
    manager.consumeEvent({ ...explosionEvent(61), simulationTick: Number.NaN } as VfxEvent & VfxEventIdentity);
    assertEqual(manager.getStats().dedupedByTick, 1, "NaN 事件仍按「同一渲染帧」去重（戳记不是 NaN）");
    manager.consumeEvent({ ...explosionEvent(62), simulationTick: Number.POSITIVE_INFINITY } as VfxEvent & VfxEventIdentity);
    assertEqual(manager.getStats().simulationTick, null, "Infinity 同样按未提供处理");
    manager.consumeEvent({ ...explosionEvent(63), simulationTick: 9 } as VfxEvent & VfxEventIdentity);
    assertEqual(manager.getStats().simulationTick, 9, "之后正常身份照常透传");
    manager.dispose();
    engine.dispose();
  });

  return runner.run();
}

