/**
 * VfxManager 的无头运行时测试（NullEngine，无 GPU、无浏览器）。
 *
 * 无头环境能做到什么、做不到什么，这里必须说清楚：
 * - 能验证：bundle 的创建/复用/回收、档位降级、资源池计数、事件分发、
 *   元素路由、尾迹与生命周期、暂停、reset/dispose 不泄漏、不抛异常。
 * - 不能验证：像素结果。NullEngine 下 Babylon 的粒子系统不会真正发射
 *   （贴图/effect 永远 not ready），所以「粒子看起来对不对」必须在浏览器里看
 *   —— 见 README 里「已验证 / 未验证」清单与 Playground。
 */
import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { assert, assertClose, assertEqual, assertInRange, TestRunner } from "./harness";
// 这一组专门测历史发射器池及其释放。实战由 r47-vfx 和程序化集成套件覆盖。
import { VfxManager, isSupportedProjectile } from "./LegacyParticlePool";
import { VfxPool } from "../VfxPool";
import { ProjectileVfx } from "../ProjectileVfx";
import { PARTICLE_PRESETS, PRESET_DUST, applyPresetSizeScale } from "../ParticlePresets";
import type { VfxProjectileState } from "../types";

function makeScene(): { scene: Scene; engine: NullEngine } {
  const engine = new NullEngine({ renderWidth: 320, renderHeight: 180, textureSize: 256, deterministicLockstep: false, lockstepMaxSteps: 1 });
  const scene = new Scene(engine);
  const camera = new FreeCamera("test.camera", new Vector3(0, 6, -12), scene);
  camera.setTarget(Vector3.Zero());
  return { scene, engine };
}

/** 造一颗投射物状态：默认沿 +z 飞 */
function projectile(id: number, element = "fire", x = 0, z = 0, vx = 0, vz = 10): VfxProjectileState {
  return {
    id,
    spellId: "spell.test_" + element,
    element,
    owner: "player",
    position: { x, y: 1, z },
    velocity: { x: vx, y: 0, z: vz },
    radius: 0.3,
    age: 0,
    alive: true,
    homing: false,
  };
}

/** 推进 n 帧（默认 60fps） */
function advance(manager: VfxManager, seconds: number, step = 1 / 60): void {
  const frames = Math.max(1, Math.ceil(seconds / step));
  for (let i = 0; i < frames; i += 1) manager.update(step);
}

export async function run() {
  const runner = new TestRunner();

  runner.test("单颗火球：生成满配 bundle + 尾迹，材质数量有上界", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(1)]);
    const stats = manager.getStats();

    assertEqual(stats.bundles, 1, "一个投射物对应一个 bundle");
    assertEqual(stats.fullBundles, 1, "第一个投射物是满配档");
    assertEqual(stats.trails, 1, "满配档带尾迹");
    assertEqual(stats.elements.fire, 1, "元素统计正确");
    assert(stats.pool.createdMaterials <= 6, `材质按色调缓存，不应随投射物增长（实际 ${stats.pool.createdMaterials}）`);
    assert(stats.pool.createdTextures <= 4, `贴图种类有上界（实际 ${stats.pool.createdTextures}）`);
    assert(stats.pool.createdTextures >= 2, "至少生成了核心与火焰贴图");

    manager.dispose();
    engine.dispose();
  });

  runner.test("四种元素都能生成特效，且元素统计互不串味", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([
      projectile(1, "fire", -3),
      projectile(2, "ice", -1),
      projectile(3, "lightning", 1),
      projectile(4, "arcane", 3),
    ]);
    const stats = manager.getStats();
    assertEqual(stats.bundles, 4, "四个元素全部生成");
    assertEqual(stats.elements.fire, 1, "火 1");
    assertEqual(stats.elements.ice, 1, "冰 1");
    assertEqual(stats.elements.lightning, 1, "雷 1");
    assertEqual(stats.elements.arcane, 1, "奥术 1");
    // 材质上界 = 元素数 × 3（核心 / 外晕 / 尾迹），与投射物数量无关
    assert(
      stats.pool.createdMaterials <= 12,
      `元素不会让材质无限增长（实际 ${stats.pool.createdMaterials}，上界 12）`,
    );
    manager.dispose();
    engine.dispose();
  });

  runner.test("敌方投射物与未知元素被忽略（不被画两遍、也不画错元素）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    const enemy: VfxProjectileState = { ...projectile(2), owner: "enemy" };
    // poison 现在有独立档案（游戏数据里已有 spell.thorn / spell.spore），所以要拿真正未知的元素试
    const unknown: VfxProjectileState = { ...projectile(3), element: "shadow" };
    manager.syncProjectiles([enemy, unknown]);
    assertEqual(manager.getStats().bundles, 0, "敌方与未知元素不生成特效");
    assertEqual(isSupportedProjectile(enemy), false, "敌方弹丸不归本模块管");
    assertEqual(isSupportedProjectile(projectile(4, "ice")), true, "玩家的冰锥归本模块管");
    manager.dispose();
    engine.dispose();
  });

  runner.test("多重施法（混合元素）：同屏 24 个投射物按配额分档", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    const elements = ["fire", "ice", "lightning", "arcane"];
    const projectiles: VfxProjectileState[] = [];
    for (let i = 0; i < 24; i += 1) projectiles.push(projectile(i + 1, elements[i % elements.length], i * 0.5));
    manager.syncProjectiles(projectiles);
    manager.update(1 / 60);
    const stats = manager.getStats();

    assertEqual(stats.bundles, 24, "24 个投射物都要有特效");
    assert(stats.fullBundles <= 4, `满配不超过配额（实际 ${stats.fullBundles}）`);
    assert(stats.liteBundles <= 4, `轻量不超过配额（实际 ${stats.liteBundles}）`);
    assert(stats.minimalBundles >= 8, "超出配额的部分只留核心光点");
    assertEqual(stats.fullBundles + stats.liteBundles + stats.minimalBundles, 24, "档位统计不漏项");
    const counted = Object.values(stats.elements).reduce((sum, value) => sum + value, 0);
    assertEqual(counted, 24, "元素统计覆盖全部投射物");

    manager.dispose();
    engine.dispose();
  });

  runner.test("投射物消失后 bundle 会渐隐并回收进池，再次施法不重建资源", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);

    manager.syncProjectiles([projectile(1)]);
    advance(manager, 0.2);
    const afterFirst = manager.getStats().pool;
    assert(afterFirst.createdMeshes >= 2, "首颗投射物创建了核心与光晕网格");
    assert(afterFirst.createdSystems >= 1, "首颗投射物创建了主粒子系统");

    // 投射物消失：先渐隐（尾迹还在），足够长的时间后彻底回收
    manager.syncProjectiles([]);
    assertEqual(manager.getStats().bundles, 0, "消失后不再计为活跃 bundle");
    advance(manager, 1.2);
    assertEqual(manager.getStats().bundles, 0, "回收后 bundles 为 0");

    // 再次施法：网格与粒子系统都应该来自池，不新建
    manager.syncProjectiles([projectile(2)]);
    const afterSecond = manager.getStats().pool;
    assertEqual(afterSecond.createdMeshes, afterFirst.createdMeshes, "第二次施法没有新建网格");
    assertEqual(afterSecond.createdSystems, afterFirst.createdSystems, "同元素第二次施法没有新建粒子系统");
    assert(manager.getStats().bundleReuses >= 1, "bundle 被复用");

    manager.dispose();
    engine.dispose();
  });

  runner.test("同一个 bundle 换元素复用：只换一次粒子系统，不泄漏也不无限增长", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);

    manager.syncProjectiles([projectile(1, "fire")]);
    advance(manager, 0.2);
    const before = manager.getStats().pool;

    manager.syncProjectiles([]);
    advance(manager, 1.5); // 等 bundle 彻底回收进池

    manager.syncProjectiles([projectile(2, "ice")]);
    advance(manager, 0.05);
    const after = manager.getStats().pool;

    assert(after.createdSystems > before.createdSystems, "换元素必须换粒子系统（预设不同）");
    assert(after.createdSystems - before.createdSystems <= 2, `只重建主/次系统各一次（实际 +${after.createdSystems - before.createdSystems}）`);
    assertEqual(after.createdMeshes, before.createdMeshes, "网格不需要重建（只是换材质）");
    assertEqual(manager.getStats().elements.ice, 1, "复用后的 bundle 已经切成冰系");

    manager.dispose();
    engine.dispose();
  });

  runner.test("追踪投射物转向时尾迹持续跟随，不抛异常", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);

    // 沿四分之一圆弧飞行，模拟追踪弹改向
    for (let step = 0; step <= 40; step += 1) {
      const angle = (step / 40) * (Math.PI / 2);
      const x = 6 * Math.sin(angle);
      const z = 6 * (1 - Math.cos(angle));
      const vx = 10 * Math.cos(angle);
      const vz = 10 * Math.sin(angle);
      manager.syncProjectiles([projectile(7, "ice", x, z, vx, vz)]);
      manager.update(1 / 60);
    }
    const stats = manager.getStats();
    assertEqual(stats.bundles, 1, "转向过程中 bundle 保持稳定");
    assertEqual(stats.trails, 1, "尾迹仍然存在");

    manager.dispose();
    engine.dispose();
  });

  runner.test("爆炸事件：生成特效且并发数被预算夹住", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene, { budget: { maxExplosions: 3 } });
    for (let i = 0; i < 12; i += 1) {
      manager.consumeEvent({ type: "explosion", projectileId: i, position: { x: i * 0.2, y: 1, z: 0 }, radius: 2.4, affected: 1 });
    }
    advance(manager, 0.05);
    const stats = manager.getStats();
    assert(stats.explosions <= 3, `爆炸并发被夹到 3（实际 ${stats.explosions}）`);
    assert(stats.explosions >= 1, "至少保留一次爆炸（甩掉的是最老的那次）");
    assert(stats.pool.createdMeshes <= 3 * 3, `爆炸网格数量受池控制（实际 ${stats.pool.createdMeshes}）`);
    assert(stats.pool.reusedMeshes > 0 || stats.pool.reusedSystems > 0, "重复爆炸会复用池中的资源");

    manager.dispose();
    engine.dispose();
  });

  runner.test("命中反馈按元素分流：冰霜挂霜环、闪电挂电弧，火系只有碎屑", () => {
    const runHit = (element: string) => {
      const { scene, engine } = makeScene();
      const manager = new VfxManager(scene);
      manager.consumeEvent({
        type: "projectile-hit",
        projectileId: 1,
        enemyId: 1,
        damage: 10,
        position: { x: 0, y: 1, z: 0 },
        element,
        spellId: "spell.test",
        source: "direct",
      });
      const stats = manager.getStats();
      manager.dispose();
      engine.dispose();
      return stats;
    };

    const fire = runHit("fire");
    const ice = runHit("ice");
    const arc = runHit("lightning");
    assertEqual(fire.impacts, 1, "命中生成一条命中特效");
    assertEqual(ice.impacts, 1, "冰系命中同样生成特效");
    assert(
      ice.pool.liveSystems > fire.pool.liveSystems,
      `冰系命中比火系多一组冷雾粒子（冰 ${ice.pool.liveSystems} / 火 ${fire.pool.liveSystems}）`,
    );
    assert(
      ice.pool.liveMeshes > fire.pool.liveMeshes,
      `冰系命中多一个霜环网格（冰 ${ice.pool.liveMeshes} / 火 ${fire.pool.liveMeshes}）`,
    );
    assert(arc.pool.liveSystems > fire.pool.liveSystems, "雷系命中多一组电弧粒子");
  });

  runner.test("爆炸溅射不叠加二次命中闪光（同一次伤害只闪一次）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.consumeEvent({
      type: "projectile-hit",
      projectileId: 1,
      enemyId: 1,
      damage: 6,
      position: { x: 0, y: 1, z: 0 },
      element: "fire",
      spellId: "spell.test",
      source: "explosion",
    });
    assertEqual(manager.getStats().impacts, 0, "source=explosion 的命中不再单独闪一次");
    manager.dispose();
    engine.dispose();
  });

  runner.test("命中类特效被 maxImpacts 夹住（连续命中不会刷爆战场）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene, { budget: { maxImpacts: 4 } });
    for (let i = 0; i < 30; i += 1) {
      manager.consumeEvent({
        type: "projectile-hit",
        projectileId: i,
        enemyId: i,
        damage: 5,
        position: { x: i * 0.1, y: 1, z: 0 },
        element: "fire",
        spellId: "spell.test",
        source: "direct",
      });
    }
    const stats = manager.getStats();
    assert(stats.impacts <= 4, `命中特效并发被夹到 4（实际 ${stats.impacts}）`);
    assert(stats.impacts >= 1, "至少保留最新的一条（玩家刚打中的那一下必须看得见）");
    manager.dispose();
    engine.dispose();
  });

  runner.test("地形命中：按法线方向喷碎屑，未加载区域只给轻微反馈", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.consumeEvent({
      type: "terrain-hit",
      projectileId: 1,
      position: { x: 0, y: 0, z: 0 },
      normalX: 0,
      normalZ: 1,
      owner: "player",
      blockedByUnloaded: false,
    });
    const normal = manager.getStats();
    assertEqual(normal.impacts, 1, "地形直击生成一条冲击特效");
    assert(normal.pool.liveSystems >= 2, "尘土 + 碎石两组粒子都借出来了");

    manager.reset();
    manager.consumeEvent({
      type: "terrain-hit",
      projectileId: 2,
      position: { x: 0, y: 0, z: 0 },
      normalX: 0,
      normalZ: 1,
      owner: "player",
      blockedByUnloaded: true,
    });
    assertEqual(manager.getStats().impacts, 1, "未加载区域仍然给反馈，但强度更低（不会当成打墙）");
    manager.dispose();
    engine.dispose();
  });

  runner.test("地形爆炸（挖掘）：碎屑量随 cellsRemoved 增加", () => {
    const { scene, engine } = makeScene();
    const measure = (cellsRemoved: number) => {
      const { scene: localScene, engine: localEngine } = makeScene();
      const manager = new VfxManager(localScene);
      manager.consumeEvent({
        type: "terrain-explosion",
        projectileId: 1,
        position: { x: 0, y: 0.2, z: 0 },
        radius: 2.4,
        cellsRemoved,
        incomplete: false,
      });
      const stats = manager.getStats();
      let emitted = 0;
      for (const system of localScene.particleSystems) emitted += Math.max(0, system.manualEmitCount);
      manager.dispose();
      localEngine.dispose();
      return { stats, emitted };
    };

    const small = measure(2);
    const large = measure(40);
    assertEqual(small.stats.explosions, 1, "挖掘生成一次爆炸类特效");
    assertEqual(large.stats.explosions, 1, "大挖掘同样一次（数量只影响碎屑，不影响并发语义）");
    assert(large.emitted > small.emitted, `挖掉的格子越多碎屑越多（${small.emitted} → ${large.emitted}）`);
    // 但必须有上限：一发法术不该刷出上千粒子
    assert(large.emitted < 400, `碎屑总量有硬上限（实际 ${large.emitted}）`);
    scene.dispose();
    engine.dispose();
  });

  runner.test("冻结反馈：playFreeze 的持续时间决定霜环停留多久", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.playFreeze({ x: 0, y: 1, z: 0 }, 1.5, 2.0);
    assertEqual(manager.getStats().impacts, 1, "冻结生成一条命中类特效");
    advance(manager, 1.0);
    assertEqual(manager.getStats().impacts, 1, "长时间冻结在 1 秒时还在");
    advance(manager, 3.0);
    assertEqual(manager.getStats().impacts, 0, "超时后自动回收");

    manager.playFreeze({ x: 0, y: 1, z: 0 }, 1.2, 0.3);
    advance(manager, 1.6);
    assertEqual(manager.getStats().impacts, 0, "短冻结更早收回（duration 真的生效）");
    manager.dispose();
    engine.dispose();
  });

  runner.test("传送：消失与出现都能演，并且会自己回收", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.playTeleport({ x: 0, y: 1, z: 0 }, "vanish");
    const vanish = manager.getStats();
    assertEqual(vanish.impacts, 1, "消失生成特效");
    assert(vanish.pool.liveMeshes >= 3, `闪光 + 竖直环 + 地面环（实际 ${vanish.pool.liveMeshes}）`);

    manager.playTeleport({ x: 1, y: 1, z: 0 }, "appear");
    assertEqual(manager.getStats().impacts, 2, "出现也生成特效");
    advance(manager, 1.5);
    assertEqual(manager.getStats().impacts, 0, "传送特效会自动回收，不留常驻对象");
    manager.dispose();
    engine.dispose();
  });

  runner.test("暂停：时间不推进、粒子系统被冻结，恢复后继续", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(1)]);
    manager.consumeEvent({ type: "explosion", projectileId: 1, position: { x: 0, y: 1, z: 0 }, radius: 2.4, affected: 1 });
    advance(manager, 0.05);

    manager.setPaused(true);
    assertEqual(manager.getStats().paused, true, "统计里能读到暂停状态");
    advance(manager, 3.0);
    assertEqual(manager.getStats().explosions, 1, "暂停期间时间不推进，爆炸不会过期");
    for (const system of scene.particleSystems) {
      if (!system.name.startsWith("vfx.")) continue;
      assertEqual(system.updateSpeed, 0, "暂停时粒子也被冻住（不会「暂停还在冒烟」）");
    }

    manager.setPaused(false);
    for (const system of scene.particleSystems) {
      if (!system.name.startsWith("vfx.")) continue;
      assertEqual(system.updateSpeed, 1 / 60, "恢复后粒子继续按真实时间推进");
    }
    advance(manager, 3.0);
    assertEqual(manager.getStats().explosions, 0, "恢复后特效正常过期");

    manager.dispose();
    engine.dispose();
  });

  runner.test("换元素复用 bundle 不会连带销毁共享贴图（否则之后所有系统都不出粒子）", () => {
    // 真实踩过的坑：Babylon 的 ParticleSystem.dispose() 默认会连贴图一起销毁，
    // 而贴图是池里所有系统共享的。换元素时 dispose 旧系统 → 共享贴图被销毁 →
    // 之后新建的系统 isReady() 永远 false，肉眼表现是「特效整个不发光」。
    const { scene } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(1, "ice")]);
    advance(manager, 0.2);
    const texturesBefore = scene.textures.length;
    assert(texturesBefore >= 1, `至少建过一张共享贴图（实际 ${texturesBefore}）`);

    // reset 之后同一个 id 换元素：bundle 从池里复用，会 dispose 掉旧元素的粒子系统
    manager.reset();
    manager.syncProjectiles([projectile(1, "lightning")]);
    advance(manager, 0.2);
    assertEqual(scene.textures.length, texturesBefore, "贴图归池所有，不能跟着系统一起销毁");
    assertEqual(manager.getStats().elements.lightning, 1, "换元素后确实在画新元素");
  });

  runner.test("reset 之后统计归零、特效与池中残留全部清出场景，且可继续使用", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    // 基线：模板网格建好之后（第一次施法才会惰性建模板），此时场景里没有特效网格
    manager.syncProjectiles([projectile(1), projectile(2, "ice", 1)]);
    advance(manager, 0.1);
    manager.reset();
    const baselineMeshes = scene.meshes.filter((mesh) => !mesh.name.startsWith("vfx.tpl.")).length;

    manager.syncProjectiles([projectile(1), projectile(2, "ice", 1)]);
    manager.consumeEvent({ type: "explosion", projectileId: 1, position: { x: 0, y: 1, z: 0 }, radius: 2.4, affected: 2 });
    manager.playTeleport({ x: 0, y: 1, z: 0 }, "appear");
    assert(manager.getStats().pool.liveMeshes > 0, "特效确实从池里借出了网格");
    // 记在 reset 之前：4 种贴图（glow/flame/spark/ring）在这一轮才全部建出来，
    // 断言的是「reset 不会销毁已经建好的共享贴图」，不是「贴图种类不再增加」
    const texturesBefore = scene.textures.length;
    manager.reset();

    const stats = manager.getStats();
    assertEqual(stats.bundles, 0, "reset 后没有活跃 bundle");
    assertEqual(stats.explosions, 0, "reset 后没有活跃爆炸");
    assertEqual(stats.impacts, 0, "reset 后没有活跃命中特效");
    // V-10：reset 是「重开一局」，必须把借出的网格/系统全部归还并摘出场景，
    // 而不是把它们塞进空闲表继续挂在 scene 上（旧实现 100 发后仍常驻 222 个 mesh）
    assertEqual(stats.pool.liveMeshes, 0, "reset 后借出的网格全部归还");
    assertEqual(stats.pool.liveSystems, 0, "reset 后借出的粒子系统全部归还");
    const vfxMeshes = scene.meshes.filter((mesh) => !mesh.name.startsWith("vfx.tpl.")).length;
    assertEqual(vfxMeshes, baselineMeshes, "reset 后场景里的特效网格回到基线（模板网格除外）");
    const vfxSystems = scene.particleSystems.filter((system) => system.name.startsWith("vfx.")).length;
    assertEqual(vfxSystems, 0, "reset 后场景里不再有残留粒子系统");
    assertEqual(scene.textures.length, texturesBefore, "reset 不销毁共享贴图（下次施法直接复用）");
    assertEqual(manager.getActiveParticleCount(), 0, "reset 后引擎侧活跃粒子数为 0（不是「统计说 0、画面还在冒烟」）");

    manager.syncProjectiles([projectile(3, "lightning")]);
    advance(manager, 0.05);
    assertEqual(manager.getStats().bundles, 1, "reset 之后还能继续用");

    manager.dispose();
    engine.dispose();
  });

  runner.test("reset 不会留下「统计报 0 但引擎还在画」的残影（despawn 后仍要如实计数）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(1)]);
    advance(manager, 0.1);
    // 直接往 bundle 的粒子系统里放一个粒子：NullEngine 不渲染，无法自然产生粒子，
    // 但「已 despawn 的 bundle 里的粒子必须被统计到」这件事与引擎无关，注入即可验证。
    const system = scene.particleSystems.find((candidate) => candidate.name.startsWith("vfx."))!;
    assert(Boolean(system), "至少建了一个粒子系统");
    (system as unknown as { _particles: unknown[] })._particles.push({});
    assertEqual(manager.getActiveParticleCount(), 1, "活着的 bundle 的粒子被统计到");

    // 投射物消失 → bundle despawn，但粒子还在（要让它们自然渐隐），此时统计必须仍然如实
    manager.syncProjectiles([]);
    assertEqual(manager.getStats().bundles, 0, "bundle 已经不再跟踪投射物");
    assertEqual(manager.getActiveParticleCount(), 1, "已 despawn 的 bundle 里的粒子仍然被统计（旧实现会报 0）");

    // 重开局：粒子被真正清掉，统计与引擎一致
    manager.reset();
    assertEqual(manager.getActiveParticleCount(), 0, "reset 把残影真正清掉");

    manager.dispose();
    engine.dispose();
  });

  runner.test("dispose 释放场景资源，之后调用不会崩溃", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(1, "fire"), projectile(2, "ice", 2), projectile(3, "lightning", -2)]);
    advance(manager, 0.2);
    manager.consumeEvent({ type: "explosion", projectileId: 1, position: { x: 0, y: 1, z: 0 }, radius: 2.4, affected: 1 });
    manager.playFreeze({ x: 0, y: 1, z: 0 }, 1, 1);
    advance(manager, 0.05);

    manager.dispose();
    // 切场景 / 退出战斗时，场景里不该留下任何 VFX 对象
    assertEqual(scene.particleSystems.length, 0, `粒子系统全部释放（实际 ${scene.particleSystems.length}）`);
    assertEqual(scene.meshes.length, 0, `网格全部释放（实际 ${scene.meshes.length}）`);
    assertEqual(scene.materials.filter((material) => material.name.startsWith("vfx.")).length, 0, "材质全部释放");

    manager.consumeEvent({ type: "explosion", projectileId: 1, position: { x: 0, y: 1, z: 0 }, radius: 2, affected: 0 });
    manager.syncProjectiles([projectile(4)]);
    manager.playTeleport({ x: 0, y: 1, z: 0 }, "vanish");
    manager.update(1 / 60);
    assertEqual(manager.getStats().bundles, 0, "dispose 之后不再生成新特效");
    engine.dispose();
  });

  runner.test("性能采样有输出（update 耗时统计可用）", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(1)]);
    advance(manager, 0.5);
    const stats = manager.getStats();
    assert(stats.updateAvgMs >= 0, "平均耗时不为负");
    assert(stats.updateP95Ms >= stats.updateAvgMs, "p95 不小于平均值");
    assertInRange(stats.pressure, 0, 2, "预算压力是个合理比值");
    manager.dispose();
    engine.dispose();
  });

  runner.test("池化爆发系统归还时复位方向函数与尺寸基准（复用后方向回到球面均匀）", () => {
    const { scene, engine } = makeScene();
    const pool = new VfxPool(scene);
    const presetId = PRESET_DUST.id;
    const preset = PARTICLE_PRESETS[presetId];

    const system = pool.acquireBurstSystem(presetId);
    // 模拟地形命中的锥形喷溅：把方向函数改成固定锥角
    (system as unknown as { startDirectionFunction: (wm: unknown, out: Vector3) => void }).startDirectionFunction = (_wm, out) => {
      out.set(0.2, 0.9, 0.3);
    };
    // 模拟爆炸按半径放大尺寸
    applyPresetSizeScale(system, presetId, 0.4);
    // NullEngine 不渲染、不会自然产生粒子；直接注入引擎内部数组，
    // 用来验证「归还时真的清空」——只 stop() 不清空的话，这个粒子会留到下一次复用。
    (system as unknown as { _particles: unknown[] })._particles.push({});
    assertEqual(system.getActiveCount(), 1, "注入后系统里确实有一个粒子");

    pool.releaseBurstSystem(presetId, system);
    assertEqual(system.getActiveCount(), 0, "归还时清空残留粒子（只 stop 不清 => 残留到下一次复用）");

    const reused = pool.acquireBurstSystem(presetId);
    assertEqual(reused, system, "确实复用了同一个系统（否则下面三条断言没有意义）");
    assertClose(reused.minSize, preset.minSize, 1e-9, "尺寸回到预设基准，不在复用中累乘");
    assertClose(reused.maxSize, preset.maxSize, 1e-9, "尺寸回到预设基准，不在复用中累乘");

    // 方向函数必须回到「球面均匀」：三轴均值接近 0，且正负都出现
    const out = new Vector3();
    const call = reused.startDirectionFunction as unknown as (wm: unknown, target: Vector3) => void;
    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    let positive = 0;
    let negative = 0;
    for (let i = 0; i < 400; i += 1) {
      call(null, out);
      sumX += out.x;
      sumY += out.y;
      sumZ += out.z;
      if (out.x > 0) positive += 1;
      else negative += 1;
    }
    assert(Math.abs(sumX / 400) < 0.15 && Math.abs(sumY / 400) < 0.15 && Math.abs(sumZ / 400) < 0.15,
      `方向均匀（三轴均值应接近 0，实际 ${(sumX / 400).toFixed(2)}/${(sumY / 400).toFixed(2)}/${(sumZ / 400).toFixed(2)}）`);
    assert(positive > 120 && negative > 120, `正负两个半轴都要覆盖（+${positive}/-${negative}）`);

    pool.dispose();
    engine.dispose();
  });

  runner.test("暂停门控：syncProjectiles 不出特效、暂停中新建系统也冻结、恢复还原原 updateSpeed", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    manager.syncProjectiles([projectile(1, "fire", -2)]);
    advance(manager, 0.1);
    assertEqual(manager.getStats().bundles, 1, "暂停前有一个 bundle");

    const vfxSystems = () => scene.particleSystems.filter((system) => system.name.startsWith("vfx."));
    const custom = vfxSystems()[0];
    assert(Boolean(custom), "至少有一个 vfx 粒子系统");
    // 人为改成一个非 1/60 的速度：恢复时若硬写 1/60 会把它覆盖掉
    custom.updateSpeed = 1 / 30;

    manager.setPaused(true);
    assertEqual(custom.updateSpeed, 0, "暂停时落到 0");

    // ① syncProjectiles 被门控：暂停中不建新 bundle（旧实现会继续建，尾迹也继续长）
    manager.syncProjectiles([projectile(1, "fire", -2), projectile(2, "ice", 2)]);
    assertEqual(manager.getStats().bundles, 1, "暂停中 syncProjectiles 不产生新特效");

    // ② 暂停中新建的爆发系统也必须冻结（旧实现会带着 1/60 继续演）
    manager.consumeEvent({ type: "explosion", projectileId: 1, position: { x: 0, y: 1, z: 0 }, radius: 2.4, affected: 1 });
    assertEqual(manager.getStats().explosions, 1, "暂停中仍然可以创建特效（只是不推进）");
    for (const system of vfxSystems()) {
      assertEqual(system.updateSpeed, 0, system.name + " 在暂停中新建也必须冻结");
    }

    manager.setPaused(false);
    assertEqual(custom.updateSpeed, 1 / 30, "恢复时还原**原** updateSpeed（不是硬写 1/60）");
    const others = vfxSystems().filter((system) => system !== custom);
    for (const system of others) {
      assertEqual(system.updateSpeed, 1 / 60, system.name + " 原本是 1/60 的仍恢复为 1/60");
    }

    manager.syncProjectiles([projectile(1, "fire", -2), projectile(2, "ice", 2)]);
    assertEqual(manager.getStats().bundles, 2, "恢复后 syncProjectiles 正常工作");

    manager.dispose();
    engine.dispose();
  });

  runner.test("统计口径：尾迹按真实对象计数、短命粒子不进持续预算、draw call 走 getActiveMeshes", () => {
    const { scene, engine } = makeScene();
    const manager = new VfxManager(scene);
    // 火花弹有尾迹（ribbon），原版火球 trail.mode = "none"——后者不该被算成一条尾迹
    const bolt: VfxProjectileState = {
      ...projectile(1, "lightning", -2),
      spellId: "spell.spark_bolt",
    };
    const fireball: VfxProjectileState = {
      ...projectile(2, "fire", 2),
      spellId: "spell.fireball",
    };
    manager.syncProjectiles([bolt, fireball]);
    advance(manager, 0.1);
    const stats = manager.getStats();
    assertEqual(stats.bundles, 2, "两个 bundle");
    assertEqual(stats.descriptorBundles, 2, "都走描述符");
    assertEqual(stats.trails, 1, "只有火花弹真的有尾迹对象（火球 trail.mode=none 不虚报）");

    // 短命特效的爆发粒子不进持续预算：pressure 只由 bundle 的估算粒子决定
    const beforeExplosion = manager.getStats();
    manager.consumeEvent({ type: "explosion", projectileId: 1, position: { x: 0, y: 1, z: 0 }, radius: 2.4, affected: 1 });
    const afterExplosion = manager.getStats();
    assert(afterExplosion.impactParticles > 0, `爆炸的爆发粒子数被如实报出（实际 ${afterExplosion.impactParticles}）`);
    assertEqual(afterExplosion.particles, beforeExplosion.particles, "短命粒子不混进 bundle 的估算粒子数");
    assertEqual(
      afterExplosion.pressure,
      Math.round((afterExplosion.particles / afterExplosion.particleBudget) * 100) / 100,
      "pressure 仍只按 bundle 预算算（预算只覆盖 bundle，见 types.ts 注释）",
    );

    // draw call 口径必须与 scene.getActiveMeshes() 一致
    assertEqual(stats.drawCalls, scene.getActiveMeshes().length, "drawCalls 用 scene.getActiveMeshes() 口径");

    manager.dispose();
    engine.dispose();
  });

  runner.test("hardReset 真的清掉已发出的粒子（不能靠 dispose 兜底）", () => {
    // 这条用例是被反向验证逼出来的：把 hardReset 里的 system.reset() 去掉后，
    // 「reset 不留残影」那条仍然全绿——因为 VfxManager.reset() 随后会 dispose 掉整个 bundle，
    // dispose 掩盖了 hardReset 自己的缺失。所以要**直接对一个 bundle** 断言它的清场语义。
    const { scene, engine } = makeScene();
    const pool = new VfxPool(scene);
    const bundle = new ProjectileVfx(1, scene, pool, "full");
    bundle.spawn("fire", { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 12 }, 0.3, 0);
    const system = scene.particleSystems.find((candidate) => candidate.name.startsWith("vfx."))!;
    assert(Boolean(system), "bundle 建了粒子系统");
    // NullEngine 不渲染，粒子不会自然产生：直接注入引擎内部数组来表示「已经发出去的粒子」
    (system as unknown as { _particles: unknown[] })._particles.push({}, {});
    assertEqual(bundle.activeParticles, 2, "注入后 bundle 里有 2 个粒子");

    bundle.hardReset();
    assertEqual(bundle.isActive, false, "hardReset 之后不再跟踪投射物");
    assertEqual(bundle.activeParticles, 0, "hardReset 必须真的清空粒子（只 stop 不清会把残影留到下一局）");
    assertEqual(bundle.hasTrailGeometry, false, "尾迹几何体一起清掉");

    bundle.dispose();
    pool.dispose();
    engine.dispose();
  });

  runner.test("高速弹在真实 sync 路径上仍然画出尾迹（旧 maxStep=4 会让它整条消失，ISSUE-20261029-080）", () => {
    for (const speed of [60, 115]) {
      const { scene, engine } = makeScene();
      const manager = new VfxManager(scene);
      // VfxManager 把 dt 夹在 0.1 秒：46 单位/秒 × 0.1 = 4.6 米已经超过旧 maxStep = 4，
      // 于是采样器每帧都判「瞬移」→ 每帧重置 → 尾迹网格永远是隐藏的（旧实现 + 旧用例全绿）。
      const dt = 0.1;
      let z = 0;
      for (let frame = 0; frame < 5; frame += 1) {
        z += speed * dt;
        manager.syncProjectiles([projectile(1, "fire", 0, z, 0, speed)]);
        manager.update(dt);
      }
      const stats = manager.getStats();
      assertEqual(stats.trails, 1, `${speed} 单位/秒：尾迹对象存在`);
      const mesh = scene.getMeshByName("vfx.trail.1");
      assert(mesh !== null, "尾迹网格已创建");
      assert(
        mesh !== null && mesh.isVisible,
        `${speed} 单位/秒：尾迹真的画出来了（≥2 个可绘制点），没有被逐帧判成瞬移后重置`,
      );
      manager.dispose();
      engine.dispose();
    }
  });

  return runner.run();
}
