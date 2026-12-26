/**
 * VFX Playground：元素特效的独立演示入口（火 / 冰 / 雷 / 奥术 + 冻结 / 传送 / 挖掘）。
 *
 * 重要：这是**独立演示页**，不修改主游戏入口（apps/web/index.html / main.ts / GameApp.ts）。
 * 打开方式（Vite 开发服务器）：
 *   pnpm --filter @spellweft/web dev
 *   浏览器访问 http://localhost:5173/src/vfx/playground/index.html
 *
 * 页面里的「投射物」是演示用的假数据，只做位置积分与「到点就爆」，
 * 不计算伤害、不判命中、不扣法力——真实的这些规则全在 combat-core。
 * 它存在的意义只有一个：用和游戏完全相同的方式（consumeEvents + syncProjectiles）
 * 驱动 VfxManager，从而在浏览器里肉眼验证特效。
 */
import {
  ArcRotateCamera,
  Color3,
  Color4,
  Engine,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  PointLight,
  RawTexture,
  Scene,
  StandardMaterial,
  Texture,
  Vector3,
} from "@babylonjs/core";
import { VfxManager } from "../VfxManager";
import { NOITA_DEMO_SPELL_IDS, NOITA_SPELL_VFX, descriptorFidelity, type NoitaSpellVfxDescriptor } from "../noita/NoitaSpellVfx";
import type { NoitaVfxSpellId } from "../noita/NoitaVfxReference";
import type { VfxEvent, VfxProjectileState } from "../types";

interface DemoProjectile {
  id: number;
  /** 演示用的法术 id：真实游戏里来自 ProjectileState.spellId（决定用哪个 Noita 描述符） */
  spellId: string;
  /** 演示用的元素标记：真实游戏里这个字段来自 ProjectileState.element */
  element: string;
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  radius: number;
  age: number;
  ttl: number;
  /** 仅性能测量场景使用。普通演示弹的寿命与命中流程不变。 */
  orbit?: { angle: number; radius: number; speed: number };
  homing: boolean;
  /**
   * 生成时瞄定的目标点。演示页的命中判定必须用「本发自己的目标」：
   * 多重施法时每发都有自己的偏移航道，拿全局 aimPoint 判定会导致偏航道的那几发永远打不中，
   * 于是火球永远等不到爆炸（上一版就是因为这点在软件渲染帧率下随机不命中）。
   */
  target: { x: number; y: number; z: number };
  /** 到点即爆的距离（演示用的「命中」判定，只有视觉意义） */
  explodeRadius: number;
}

const canvas = document.getElementById("stage") as HTMLCanvasElement | null;
if (!canvas) throw new Error("找不到 canvas#stage");

const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true }, true);
const scene = new Scene(engine);
scene.clearColor = new Color4(0.03, 0.02, 0.05, 1);
// 一点雾，暗色奇幻世界不至于黑成一片
scene.fogMode = Scene.FOGMODE_EXP2;
scene.fogDensity = 0.012;
scene.fogColor = new Color3(0.05, 0.04, 0.08);

const camera = new ArcRotateCamera("camera", -Math.PI / 2.2, 1.12, 16, new Vector3(0, 1.1, 0), scene);
camera.attachControl(canvas, true);
camera.lowerRadiusLimit = 5;
camera.upperRadiusLimit = 40;
camera.wheelDeltaPercentage = 0.02;

const ambient = new HemisphericLight("light.ambient", new Vector3(0.2, 1, 0.1), scene);
ambient.intensity = 0.32;
ambient.diffuse = new Color3(0.62, 0.55, 0.78);
const torch = new PointLight("light.torch", new Vector3(0, 2.6, -3.5), scene);
torch.intensity = 1.4;
torch.diffuse = new Color3(1, 0.68, 0.36);

/** 程序化棋盘地面：不依赖外部贴图文件，暗色石板感 */
function createGround(): Mesh {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const checker = ((x >> 4) + (y >> 4)) % 2 === 0;
      const line = x % 16 === 0 || y % 16 === 0;
      const base = checker ? 26 : 18;
      const value = line ? base + 26 : base;
      const index = (y * size + x) * 4;
      data[index] = value;
      data[index + 1] = value - 3;
      data[index + 2] = value + 8;
      data[index + 3] = 255;
    }
  }
  const texture = RawTexture.CreateRGBATexture(data, size, size, scene, true, false, Texture.NEAREST_SAMPLINGMODE);
  texture.uScale = 6;
  texture.vScale = 6;

  const ground = MeshBuilder.CreateGround("ground", { width: 60, height: 60, subdivisions: 2 }, scene);
  const material = new StandardMaterial("ground.mat", scene);
  material.diffuseTexture = texture;
  material.diffuseColor = new Color3(0.55, 0.5, 0.65);
  material.specularColor = new Color3(0.05, 0.04, 0.08);
  ground.material = material;
  return ground;
}
createGround();

/** 演示靶标：让爆炸与命中有一个明确的落点 */
const target = MeshBuilder.CreateTorus("target", { diameter: 2.4, thickness: 0.16, tessellation: 32 }, scene);
target.position.y = 0.1;
const targetMaterial = new StandardMaterial("target.mat", scene);
targetMaterial.emissiveColor = new Color3(0.35, 0.12, 0.5);
targetMaterial.diffuseColor = new Color3(0.2, 0.08, 0.3);
target.material = targetMaterial;

const manager = new VfxManager(scene);
const projectiles: DemoProjectile[] = [];
let nextId = 1;
let spawnQueue: { at: number; run: () => void }[] = [];
let elapsed = 0;

/** 演示用的目标点（追踪演示会让它绕圈） */
const aimPoint = { x: 0, y: 1.1, z: 8 };
let aimAngle = 0;

interface SpawnOptions {
  /**
   * 生成一根「长命」弹道：把目标点推到很远的地方，让它在 ttl（3.2s）内不会命中。
   * 用途是性能/统计类场景——它们需要投射物在采样窗口内一直活着，
   * 否则统计读到的永远是「已经命中消失」的空场面。命中演出场景不要用它。
   */
  far?: boolean;
  element?: string;
  /** 指定法术 id 时走 Noita 对照描述符（例：spell.spark_bolt / spell.fireball） */
  spellId?: string;
  homing?: boolean;
  speed?: number;
  radius?: number;
  from?: { x: number; y: number; z: number };
  toward?: { x: number; y: number; z: number };
}

/** 把目标点沿同方向推到 200 单位外：投射物在 ttl 内不会命中，用于统计/压力场景 */
function farTarget(
  from: { x: number; y: number; z: number },
  toward: { x: number; y: number; z: number },
): { x: number; y: number; z: number } {
  const dx = toward.x - from.x;
  const dy = toward.y - from.y;
  const dz = toward.z - from.z;
  const length = Math.hypot(dx, dy, dz) || 1;
  return { x: from.x + (dx / length) * 200, y: from.y + (dy / length) * 200, z: from.z + (dz / length) * 200 };
}

function spawnProjectile(options: SpawnOptions = {}): void {
  const element = options.element ?? "fire";
  const from = options.from ?? { x: (Math.random() - 0.5) * 2, y: 1.35, z: -7 };
  const baseTarget = options.toward ?? aimPoint;
  const toward = options.far ? farTarget(from, baseTarget) : baseTarget;
  const speed = options.speed ?? 16;
  const dx = toward.x - from.x;
  const dy = toward.y - from.y;
  const dz = toward.z - from.z;
  const length = Math.hypot(dx, dy, dz) || 1;
  projectiles.push({
    id: nextId,
    spellId: options.spellId ?? "spell.demo_" + element,
    element,
    position: { ...from },
    velocity: { x: (dx / length) * speed, y: (dy / length) * speed, z: (dz / length) * speed },
    radius: options.radius ?? 0.3,
    age: 0,
    ttl: 3.2,
    homing: options.homing ?? false,
    explodeRadius: 2.4,
    target: { ...toward },
  });
  nextId += 1;
}

/** 把演示投射物转成 VFX 期望的只读状态（结构等同 combat-core 的 ProjectileState） */
function toVfxState(projectile: DemoProjectile): VfxProjectileState {
  return {
    id: projectile.id,
    spellId: projectile.spellId,
    element: projectile.element,
    owner: "player",
    position: projectile.position,
    velocity: projectile.velocity,
    radius: projectile.radius,
    age: projectile.age,
    alive: true,
    homing: projectile.homing,
  };
}

function onHit(projectile: DemoProjectile): void {
  // 事件形状与 combat-core 的 CombatEvent 完全一致：接入时直接透传即可
  const events: VfxEvent[] = [
    {
      type: "projectile-hit",
      projectileId: projectile.id,
      enemyId: 0,
      damage: 0,
      position: { ...projectile.position },
      element: projectile.element,
      spellId: projectile.spellId,
      source: "direct",
    },
  ];
  // 只有火系在演示里带范围爆炸；冰系额外演一次「冻结反馈」，
  // 这两条都只是演示脚本的编排，真实游戏里分别由 explosion 事件与冻结状态驱动。
  // 有没有爆炸由「这个法术在档案里有没有爆炸段」决定，而不是按元素猜
  const descriptorKey = noitaIdOfSpell(projectile.spellId);
  const descriptor = descriptorKey ? NOITA_SPELL_VFX[descriptorKey] : null;
  const hasExplosion = descriptor ? descriptor.explosion !== null : projectile.element === "fire";
  if (hasExplosion) {
    events.push({
      type: "explosion",
      projectileId: projectile.id,
      position: { ...projectile.position },
      radius: projectile.explodeRadius,
      affected: 1,
    });
  } else if (projectile.element === "ice") {
    manager.playFreeze({ ...projectile.position }, 1.5, 0.9);
  }
  manager.consumeEvents(events);
}

/** 演示：挖掘一发（地形直击 + 地形爆炸两条事件，核心侧真实存在） */
function digAt(x: number, z: number): void {
  manager.consumeEvents([
    {
      type: "terrain-hit",
      projectileId: -1,
      position: { x, y: 0.1, z },
      normalX: 0,
      normalZ: 1,
      owner: "player",
      blockedByUnloaded: false,
    },
    {
      type: "terrain-explosion",
      projectileId: -1,
      position: { x, y: 0.2, z },
      radius: 2.2,
      cellsRemoved: 18,
      incomplete: false,
    },
  ]);
}

/** 演示：传送到某点（消失 + 出现）。核心目前没有传送法术，这两个调用就是集成层要接的位置 */
function teleportTo(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }): void {
  manager.playTeleport(from, "vanish");
  spawnQueue.push({ at: elapsed + 0.18, run: () => manager.playTeleport(to, "appear") });
}

/** 点到线段的最近距离（演示页的扫掠命中判定用） */
function distancePointToSegment(
  point: { x: number; y: number; z: number },
  from: { x: number; y: number; z: number },
  to: { x: number; y: number; z: number },
): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const lengthSquared = dx * dx + dy * dy + dz * dz;
  if (lengthSquared < 1e-9) return Math.hypot(point.x - from.x, point.y - from.y, point.z - from.z);
  const raw = ((point.x - from.x) * dx + (point.y - from.y) * dy + (point.z - from.z) * dz) / lengthSquared;
  const t = Math.max(0, Math.min(1, raw));
  return Math.hypot(point.x - (from.x + dx * t), point.y - (from.y + dy * t), point.z - (from.z + dz * t));
}

/** 性能试验让同一批弹沿闭合路径持续飞行，防止弹道到期后只测到空场。 */
function startSteadyLoad(count: number): void {
  if (![10, 50, 100].includes(count) || projectiles.length || paused) throw new Error("性能场景未就绪");
  stressSpawn(count, "sparkBolt");
  projectiles.forEach((projectile, index) => {
    const radius = 2.5 + (index % 8) * 0.6;
    const { x, y, z } = projectile.velocity;
    projectile.orbit = { angle: index * 2.4, radius, speed: Math.hypot(x, y, z) };
  });
  perfFrameLog.length = 0;
  lastPerfAt = performance.now();
}

let movingCount = 0;
function stepSimulation(dt: number): void {
  elapsed += dt;
  aimAngle += dt * 0.7;
  // 追踪目标绕圈：追踪弹必须跟着转，尾迹才看得出来
  aimPoint.x = Math.sin(aimAngle) * 3.2;
  aimPoint.z = 8 + Math.cos(aimAngle * 0.9) * 1.2;
  target.position.x = aimPoint.x;
  target.position.z = aimPoint.z;

  for (let i = projectiles.length - 1; i >= 0; i -= 1) {
    const projectile = projectiles[i];
    projectile.age += dt;
    if (projectile.orbit) {
      const orbit = projectile.orbit;
      orbit.angle += dt * orbit.speed / orbit.radius;
      const c = Math.cos(orbit.angle), s = Math.sin(orbit.angle);
      const x = orbit.radius * c, z = orbit.radius * s;
      if (x !== projectile.position.x || z !== projectile.position.z) movingCount++;
      projectile.position.x = x;
      projectile.position.z = z;
      projectile.velocity.x = -s * orbit.speed;
      projectile.velocity.y = 0;
      projectile.velocity.z = c * orbit.speed;
      continue;
    }

    if (projectile.homing) {
      // 有转向速率限制的追踪：制造明显的弧线，验证尾迹跟随
      const dx = aimPoint.x - projectile.position.x;
      const dy = aimPoint.y - projectile.position.y;
      const dz = aimPoint.z - projectile.position.z;
      const distance = Math.hypot(dx, dy, dz) || 1;
      const speed = Math.hypot(projectile.velocity.x, projectile.velocity.y, projectile.velocity.z);
      const steer = Math.min(1, dt * 3.4);
      const targetVx = (dx / distance) * speed;
      const targetVy = (dy / distance) * speed;
      const targetVz = (dz / distance) * speed;
      projectile.velocity.x += (targetVx - projectile.velocity.x) * steer;
      projectile.velocity.y += (targetVy - projectile.velocity.y) * steer;
      projectile.velocity.z += (targetVz - projectile.velocity.z) * steer;
    }

    const previous = { x: projectile.position.x, y: projectile.position.y, z: projectile.position.z };
    projectile.position.x += projectile.velocity.x * dt;
    projectile.position.y += projectile.velocity.y * dt;
    projectile.position.z += projectile.velocity.z * dt;

    // 命中判定用「本帧位移线段到目标的最近距离」，而不是只看终点：
    // 演示页在软件渲染下可能只有 ~10fps，高速弹一帧能走 2 个单位，
    // 只看终点会「跨过」目标点导致永远不命中（火球因此从来不爆炸）。
    // 追踪弹追活动靶，普通弹打自己生成时瞄定的点（见 DemoProjectile.target 的说明）
    const targetPoint = projectile.homing ? aimPoint : projectile.target;
    const distanceToTarget = distancePointToSegment(targetPoint, previous, projectile.position);
    if (distanceToTarget < 0.75 || projectile.age > projectile.ttl) {
      onHit(projectile);
      projectiles.splice(i, 1);
    }
  }
}

/**
 * 三个已经对照原版核对过的法术的演示参数。
 * speed / radius 说明：
 * - 火花弹、火球用 game-data 里的真实数值（28/0.3、20/0.5），与战斗层完全一致；
 * - 酸液弹核心还没有这个法术，速度 18 是按项目换算公式算的、半径 0.42 是适配值，
 *   所以它的按钮标了「未接入」。
 */
const NOITA_DEMO_SPELLS: Record<NoitaVfxSpellId, { label: string; spellId: string; element: string; radius: number; speed: number }> = {
  sparkBolt: { label: "火花弹", spellId: "spell.spark_bolt", element: "lightning", radius: 0.3, speed: 28 },
  fireball: { label: "火球", spellId: "spell.fireball", element: "fire", radius: 0.5, speed: 20 },
  acidBall: { label: "酸液弹（未接入）", spellId: NOITA_DEMO_SPELL_IDS.acidBall, element: "nature", radius: 0.42, speed: 18 },
};

/** spellId → Noita 法术键（找不到返回 null，走元素通用表现） */
function noitaIdOfSpell(spellId: string): NoitaVfxSpellId | null {
  for (const key of Object.keys(NOITA_DEMO_SPELLS) as NoitaVfxSpellId[]) {
    if (NOITA_DEMO_SPELLS[key].spellId === spellId) return key;
  }
  return null;
}

/** 按原版法术生成一发（演示用） */
function spawnNoitaSpell(noitaId: NoitaVfxSpellId, options: { speedScale?: number; spreadIndex?: number; spreadCount?: number; far?: boolean } = {}): void {
  const spec = NOITA_DEMO_SPELLS[noitaId];
  const index = options.spreadIndex ?? 0;
  const count = options.spreadCount ?? 1;
  const offset = count > 1 ? (index - (count - 1) / 2) * 0.5 : (Math.random() - 0.5) * 0.8;
  spawnProjectile({
    spellId: spec.spellId,
    element: spec.element,
    radius: spec.radius,
    speed: spec.speed * (options.speedScale ?? 1),
    from: { x: offset, y: 1.35, z: -7 },
    toward: { x: aimPoint.x + offset * 2, y: 1.1, z: aimPoint.z },
    far: options.far ?? false,
  });
}

/**
 * 压力测试：**同帧**生成 count 发，而不是排队逐发。
 * 为什么必须同帧：LOD 统计要能对账——「真实投射物 100 发 → 视觉核心 100 个 → 档位之和 100」，
 * 如果按时间排队，采样时刻本来就没到 100 发，统计永远对不上，也就无法证明 LOD 没有偷偷减少投射物。
 */
let lastStressCount = 0;
function stressSpawn(count: number, noitaId: NoitaVfxSpellId): void {
  spawnQueue = [];
  lastStressCount = count;
  for (let i = 0; i < count; i += 1) {
    spawnNoitaSpell(noitaId, { spreadIndex: i % 8, spreadCount: 8, far: true });
  }
}

/** LOD 对账数据（HUD 与自动化验证共用同一份口径） */
function lodReportForDebug(): Record<string, number> {
  const stats = manager.getStats();
  return {
    projectiles: projectiles.length,
    bundles: stats.bundles,
    fullBundles: stats.fullBundles,
    liteBundles: stats.liteBundles,
    minimalBundles: stats.minimalBundles,
    tierSum: stats.fullBundles + stats.liteBundles + stats.minimalBundles,
    particles: stats.particles,
    particleBudget: stats.particleBudget,
    pressure: stats.pressure,
    lastStressCount,
  };
}

// ---- 按钮 ----
function bindButton(id: string, handler: () => void): void {
  const button = document.getElementById(id);
  if (button) button.addEventListener("click", handler);
}

const DEMO_ELEMENTS = ["fire", "ice", "lightning", "arcane"];

bindButton("btn-single", () => spawnProjectile({ element: "fire" }));
bindButton("btn-ice", () => spawnProjectile({ element: "ice" }));
bindButton("btn-lightning", () => spawnProjectile({ element: "lightning" }));
bindButton("btn-arcane", () => spawnProjectile({ element: "arcane" }));
bindButton("btn-elements", () => {
  // 全元素齐射：验证四种元素在同一帧里并存（材质/系统/尾迹各自独立）
  DEMO_ELEMENTS.forEach((element, index) => {
    spawnQueue.push({
      at: elapsed + index * 0.06,
      run: () =>
        spawnProjectile({
          element,
          from: { x: (index - 1.5) * 1.2, y: 1.35, z: -7 },
          toward: { x: (index - 1.5) * 1.8, y: 1.1, z: aimPoint.z },
        }),
    });
  });
});
bindButton("btn-burst", () => {
  spawnQueue = [];
  for (let i = 0; i < 10; i += 1) {
    spawnQueue.push({ at: elapsed + i * 0.26, run: () => spawnProjectile({ element: "fire" }) });
  }
});
bindButton("btn-multi", () => {
  // 多重施法：一帧内 8 发扇形（元素轮换），验证同屏多 bundle 的分档与预算
  for (let i = 0; i < 8; i += 1) {
    const spread = (i - 3.5) * 0.13;
    spawnProjectile({
      element: DEMO_ELEMENTS[i % DEMO_ELEMENTS.length],
      from: { x: Math.sin(spread) * 3, y: 1.35, z: -7 },
      toward: { x: aimPoint.x + Math.sin(spread) * 6, y: 1.1, z: aimPoint.z },
    });
  }
});
bindButton("btn-homing", () => spawnProjectile({ element: "lightning", homing: true, speed: 13 }));
bindButton("btn-explode", () => spawnProjectile({ element: "fire", from: { x: 0, y: 1.35, z: -6 } }));
bindButton("btn-freeze", () => manager.playFreeze({ x: aimPoint.x, y: 1.1, z: aimPoint.z }, 2.2, 1.6));
bindButton("btn-teleport", () =>
  teleportTo({ x: -4, y: 1.1, z: -2 }, { x: 4, y: 1.1, z: 1 }),
);
bindButton("btn-dig", () => digAt(aimPoint.x, aimPoint.z));
bindButton("btn-pause", () => {
  setPaused(!paused);
});
bindButton("btn-stress", () => {
  for (let i = 0; i < 24; i += 1) {
    spawnQueue.push({
      at: elapsed + i * 0.05,
      run: () =>
        spawnProjectile({
          element: DEMO_ELEMENTS[i % DEMO_ELEMENTS.length],
          from: { x: (Math.random() - 0.5) * 5, y: 1.2 + Math.random() * 0.8, z: -7 },
          toward: { x: aimPoint.x + (Math.random() - 0.5) * 5, y: 1.1, z: aimPoint.z + (Math.random() - 0.5) * 3 },
          speed: 12 + Math.random() * 10,
        }),
    });
  }
});
bindButton("btn-noita-bolt", () => spawnNoitaSpell("sparkBolt"));
bindButton("btn-noita-fireball", () => spawnNoitaSpell("fireball"));
bindButton("btn-noita-acid", () => spawnNoitaSpell("acidBall"));
bindButton("btn-noita-haste", () => spawnNoitaSpell("sparkBolt", { speedScale: 2.5 }));
bindButton("btn-noita-multi", () => {
  // 多重施法：三发火花弹各自一个核心、各自一条尾迹（不是「一张更大的特效」）
  for (let i = 0; i < 3; i += 1) spawnNoitaSpell("sparkBolt", { spreadIndex: i, spreadCount: 3 });
});
bindButton("btn-stress10", () => stressSpawn(10, "sparkBolt"));
bindButton("btn-stress50", () => stressSpawn(50, "sparkBolt"));
bindButton("btn-stress100", () => stressSpawn(100, "sparkBolt"));
bindButton("btn-clear", () => {
  projectiles.length = 0;
  spawnQueue = [];
  manager.reset();
});

/** 暂停：演示页自己也要停模拟，否则「暂停后投射物还在飞」 */
let paused = false;
function setPaused(value: boolean): void {
  paused = value;
  manager.setPaused(value);
  const button = document.getElementById("btn-pause");
  if (button) button.textContent = value ? "继续" : "暂停";
}

const qualityInput = document.getElementById("quality") as HTMLInputElement | null;
qualityInput?.addEventListener("input", () => {
  manager.setQuality(Number(qualityInput.value));
});

// ---- HUD ----
const hud = {
  fps: document.getElementById("hud-fps"),
  counts: document.getElementById("hud-counts"),
  tiers: document.getElementById("hud-tiers"),
  particles: document.getElementById("hud-particles"),
  update: document.getElementById("hud-update"),
  mesh: document.getElementById("hud-mesh"),
  system: document.getElementById("hud-system"),
  assets: document.getElementById("hud-assets"),
  degrade: document.getElementById("hud-degrade"),
  elements: document.getElementById("hud-elements"),
  spells: document.getElementById("hud-spells"),
  descriptors: document.getElementById("hud-descriptors"),
  fidelity: document.getElementById("hud-fidelity"),
  lod: document.getElementById("hud-lod"),
  materials: document.getElementById("hud-materials"),
  impacts: document.getElementById("hud-impacts"),
  paused: document.getElementById("hud-paused"),
};

function setText(element: HTMLElement | null, value: string): void {
  if (element) element.textContent = value;
}

let hudTimer = 0;

/**
 * 性能门禁专用测量缓冲（ISSUE-20261031-155）：逐帧记录 update 的**执行耗时**与帧间隔。
 *
 * 为什么必须单独记：profiler 只暴露滑动窗口的 average/p95，拿不到原始样本，
 * 而「帧间隔」混合了渲染、GC 与调度，不能当 update 耗时用。这里只做计时，
 * 不改变 update 的调用时机、顺序或参数，也不参与任何生产逻辑。
 */
const PERF_CAPACITY = 8192;
interface PerfFrame {
  t: number;
  updateMs: number;
  gapMs: number;
  projectiles?: number;
  bundles?: number;
  moving?: boolean;
}
const perfFrameLog: PerfFrame[] = [];
/**
 * 引擎侧活跃 bundle 数的时间线（复用 HUD 已有的 0.15s 采样，不额外调用 getStats）。
 * 性能门禁用它确定「创建阶段何时结束」——这是状态边界，不是猜的等待时间。
 */
const bundleTimeline: { t: number; bundles: number }[] = [];
let lastPerfAt = 0;
function recordPerfFrame(startedAt: number, endedAt: number): void {
  if (perfFrameLog.length >= PERF_CAPACITY) return;
  const frame: PerfFrame = {
    t: Math.round(endedAt * 100) / 100,
    updateMs: Math.round((endedAt - startedAt) * 1000) / 1000,
    gapMs: lastPerfAt > 0 ? Math.round((endedAt - lastPerfAt) * 100) / 100 : 0,
  };
  if (projectiles[0]?.orbit) {
    frame.projectiles = projectiles.length;
    frame.bundles = manager.getStats().bundles;
    frame.moving = movingCount === projectiles.length;
  }
  perfFrameLog.push(frame);
  lastPerfAt = endedAt;
}

engine.runRenderLoop(() => {
  const dt = Math.min(0.05, engine.getDeltaTime() / 1000);

  // 延迟生成队列（连续/压力测试用）
  for (let i = spawnQueue.length - 1; i >= 0; i -= 1) {
    if (spawnQueue[i].at <= elapsed) {
      spawnQueue[i].run();
      spawnQueue.splice(i, 1);
    }
  }

  movingCount = 0;
  if (!paused) stepSimulation(dt);

  // === 和游戏完全一致的接入顺序：事件 → 状态 → update ===
  manager.syncProjectiles(projectiles.map(toVfxState));
  // 测量钩子：只夹计时，不改变 update 行为（性能门禁读取 perfFrames()）
  const updateStartedAt = performance.now();
  manager.update(dt);
  recordPerfFrame(updateStartedAt, performance.now());

  scene.render();

  hudTimer += dt;
  if (hudTimer > 0.15) {
    const stats = manager.getStats();
    hudTimer = 0;
    if (bundleTimeline.length < 4096) bundleTimeline.push({ t: Math.round(performance.now() * 100) / 100, bundles: stats.bundles });
    setText(hud.fps, String(Math.round(engine.getFps())));
    setText(hud.counts, `${stats.bundles} / ${stats.trails} / ${stats.explosions}`);
    setText(hud.tiers, `${stats.fullBundles} / ${stats.liteBundles} / ${stats.minimalBundles}`);
    setText(hud.particles, `${stats.particles} / ${stats.particleBudget}（${Math.round(stats.pressure * 100)}%）`);
    setText(hud.update, `${stats.updateAvgMs} / ${stats.updateP95Ms} ms`);
    setText(hud.mesh, `${stats.pool.createdMeshes} / ${stats.pool.reusedMeshes}`);
    setText(hud.system, `${stats.pool.createdSystems} / ${stats.pool.reusedSystems}`);
    setText(hud.assets, `${stats.pool.createdMaterials} / ${stats.pool.createdTextures}`);
    setText(hud.degrade, String(stats.degradations));
    const elementText = Object.keys(stats.elements)
      .map((key) => key + " " + stats.elements[key])
      .join(" · ");
    setText(hud.elements, elementText || "-");
    const spellText = Object.keys(stats.spells)
      .map((key) => key.replace("spell.", "") + " " + stats.spells[key])
      .join(" · ");
    setText(hud.spells, spellText || "-");
    setText(hud.descriptors, stats.descriptorBundles + " / " + stats.bundles);
    // 密度保真度只有「装饰粒子」才有意义；火球/酸液是真实物质，显示「等 World Core」
    const bolt = descriptorFidelity(NOITA_SPELL_VFX.sparkBolt);
    const fire = descriptorFidelity(NOITA_SPELL_VFX.fireball);
    const percent = (value: number | null) => (value === null ? "等 World Core" : Math.round(value * 100) + "%");
    setText(hud.fidelity, "火花弹 " + percent(bolt.aura) + " · 火球 " + percent(fire.aura));
    setText(hud.materials, stats.materialRequests + "（待接 World Core）");
    const alive = projectiles.length;
    setText(
      hud.lod,
      alive + " 投射物 / " + stats.bundles + " 核心 / " + stats.fullBundles + "·" + stats.liteBundles + "·" + stats.minimalBundles,
    );
    setText(hud.impacts, stats.impacts + " / " + stats.explosions + "（爆发粒子 " + stats.impactParticles + "）");
    setText(hud.paused, stats.paused ? "已暂停" : "运行中");
  }
});

window.addEventListener("resize", () => engine.resize());

/**
 * 场景对象计数（无头验证的确定性判据）。
 *
 * 为什么需要：软件渲染只有 ~10fps，用「像素峰值」判断「有没有炸开」等于在测帧率，
 * 同一份代码会时而 2654px、时而 88px。数量类判据与帧率无关，才可复现。
 */
interface SceneCounts {
  /** scene.meshes 总数（含 vfx.tpl.* 模板） */
  meshes: number;
  /** 名字以 vfx. 开头、且不是 vfx.tpl.* 模板的网格数（reset 后应为 0） */
  vfxMeshes: number;
  visibleVfxMeshes: number;
  particleSystems: number;
  /** 名字以 vfx. 开头的粒子系统数（reset + trimFree 后应为 0） */
  vfxSystems: number;
  runningVfxSystems: number;
  materials: number;
  textures: number;
  /** scene.getActiveMeshes().length（本模块 drawCalls 统计的同一口径） */
  activeMeshes: number;
}

/** 场地残留快照：跨场景断言「上一个场景真的清干净了」 */
interface ResidueSnapshot {
  bundles: number;
  explosions: number;
  impacts: number;
  trails: number;
  activeParticles: number;
  vfxMeshes: number;
  visibleVfxMeshes: number;
  vfxSystems: number;
  runningVfxSystems: number;
  liveMeshes: number;
  liveSystems: number;
}

/**
 * 逐帧引擎侧探针（无头验证的**确定性判据**来源，ISSUE-20261029-119）。
 *
 * 为什么单独做一个接口，而不是让脚本去拼 stats()：
 * 1. 判据必须落在**真实场景对象**上（mesh.isVisible / mesh.scaling / 粒子系统的 getActiveCount），
 *    而不是模块自己报的计数——否则实现方改个计数器就能把断言买通（ISSUE-20261029-122 同类风险）；
 * 2. 一次 evaluate 就能取到「当帧全部证据」，配合页面内 requestAnimationFrame 采样，
 *    可以做到**每个渲染帧恰好采一次**，不受 CDP 往返耗时影响（旧判据的抖动全部来自采样落点）。
 *
 * 详细 mesh / 系统明细只保留判定需要的几类（冲击环 / 投射物核心与外晕 / 酸液液滴系统），
 * 其余只报**计数**，避免 100 发时把几万条数据搬进 JSON。
 */
interface FrameProbe {
  /** 采样时刻（页面内 performance.now()，毫秒）：判据要按**时长**而不是帧数下结论 */
  t: number;
  renderFrame: number;
  bundles: number;
  descriptorBundles: number;
  activeParticles: number;
  explosions: number;
  impacts: number;
  impactParticles: number;
  /** 场景里 vfx. 网格（不含 vfx.tpl.*）中 isVisible 的数量：引擎真的在画的网格 */
  visibleVfxMeshes: number;
  /** vfx. 粒子系统里 isStarted() 的数量 */
  startedVfxSystems: number;
  /** 判定需要的网格明细：名字 / 可见 / 缩放（世界单位）/ 透明度 */
  /**
   * 判定需要的网格明细：名字 / 可见 / 缩放（世界单位）/ 透明度 / **世界坐标**。
   * 为什么要坐标：核心网格的 position 只在 ProjectileVfx.update() 里写。某档位/某特效被
   * 「跳过更新」时，网格会停在上一帧的位置——只有比较逐帧坐标才能把「还在画」和「画的是陈货」分开。
   */
  meshes: { name: string; visible: boolean; scale: number; visibility: number; p: number[] }[];
  /**
   * 判定需要的粒子系统明细：名字 / 当帧活跃粒子数 / 是否在发射 / **发射器世界坐标**。
   * 为什么要坐标（ISSUE-20261030-135）：尾迹「跟不跟随弹体」不能只看像素质心——
   * 质心被核心网格的高亮拖拽，即使发射器留在起点也能移动几像素（实测变异 M3 存活）。
   * 发射器位置是 ProjectileVfx.sync() 里 setEmitterPosition() 直接写的权威值，
   * 与核心网格坐标的同帧距离才是「跟随」的定义。emitter 不是 Vector3 时为 null。
   */
  systems: { name: string; active: number; started: boolean; emitter: number[] | null }[];
}

/** frameProbe 的明细过滤：只留冲击环与投射物核心/外晕（其余只计数） */
const PROBE_MESH_PATTERN = /^(vfx\.(groundRing|ringCard)$|vfx\.proj\.(core|halo)\.)/;

// 给自动化验证（无头浏览器）用的钩子：截图前可以按需触发固定场景
interface PlaygroundDebugApi {
  /** 生成一颗投射物（可指定元素 / 追踪 / 起点） */
  spawnProjectile: (options?: SpawnOptions) => void;
  /** 兼容旧脚本的别名（= 火焰投射物） */
  spawnFireball: (options?: SpawnOptions) => void;
  /** 冻结反馈 */
  freeze: (x: number, y: number, z: number, radius: number, duration: number) => void;
  /** 传送：消失或出现 */
  teleport: (x: number, y: number, z: number, variant: "vanish" | "appear") => void;
  /** 挖掘：地形直击 + 地形爆炸 */
  dig: (x: number, z: number) => void;
  /** 暂停 / 恢复 */
  setPaused: (value: boolean) => void;
  isPaused: () => boolean;
  stats: () => ReturnType<VfxManager["getStats"]>;
  /** 引擎侧真实活跃粒子数（头无浏览器验证用） */
  activeParticles: () => number;
  clear: () => void;
  setQuality: (value: number) => void;
  /** 按原版法术生成一发（火花弹 / 火球 / 酸液弹） */
  spawnNoita: (noitaId: NoitaVfxSpellId, options?: { speedScale?: number }) => void;
  /** LOD 对账：真实投射物数 / 视觉核心数 / 档位之和 */
  lodReport: () => Record<string, number>;
  /** 压力测试：count 发火花弹 */
  stress: (count: number, noitaId?: NoitaVfxSpellId) => void;
  /** 法描述符档案（HUD / 自动化验证用） */
  descriptor: (noitaId: NoitaVfxSpellId) => NoitaSpellVfxDescriptor;
  /** 取走并返回真实物质请求（验证「VFX 只声明、不执行」） */
  takeMaterialRequests: () => ReturnType<VfxManager["consumeMaterialRequests"]>;
  /** 直接在一个世界坐标制造爆炸（无头验证用，跳过演示用的飞行命中） */
  explode: (x: number, y: number, z: number, radius: number) => void;
  /** 导出场景里 VFX 对象的真实状态：无头验证时用来定位「为什么看不见」 */
  inspect: () => unknown;
  /** 场景里 VFX 对象的真实数量（**确定性**判据：与帧率无关） */
  sceneCounts: () => SceneCounts;
  /** 场地残留快照：跨场景断言「上一个场景真的清干净了」 */
  residue: () => ResidueSnapshot;
  /** 逐帧引擎侧探针（真实场景对象状态；自动化判据用它，见 FrameProbe） */
  frameProbe: () => FrameProbe;
  /**
   * 性能门禁专用：逐帧 update **执行耗时**与帧间隔的副本。
   * 与 stats().updateAvgMs 的区别：那个是 120 帧滑动窗口的均值，拿不到原始样本；
   * 这里返回逐帧原始值，供三阶段测量与「不剔除异常样本」的判定使用。
   */
  perfFrames: () => PerfFrame[];
  startSteadyLoad: (count: number) => void;
  /** 性能门禁专用：清空逐帧缓冲与 bundle 时间线（返回是否执行成功） */
  perfReset: () => boolean;
  /** 性能门禁专用：引擎侧活跃 bundle 数时间线（0.15s 采样，用于判定创建阶段何时结束） */
  bundleTimeline: () => { t: number; bundles: number }[];
}

declare global {
  interface Window {
    __vfxPlayground?: PlaygroundDebugApi;
  }
}

/** 场景对象计数的唯一实现（sceneCounts 与 residue 复用，避免两份口径） */
const sceneCountRef = (): SceneCounts => {
  const vfxMeshes = scene.meshes.filter((mesh) => mesh.name.startsWith("vfx.") && !mesh.name.startsWith("vfx.tpl."));
  const vfxSystems = scene.particleSystems.filter((system) => system.name.startsWith("vfx."));
  return {
    meshes: scene.meshes.length,
    vfxMeshes: vfxMeshes.length,
    visibleVfxMeshes: vfxMeshes.filter((mesh) => mesh.isVisible).length,
    particleSystems: scene.particleSystems.length,
    vfxSystems: vfxSystems.length,
    runningVfxSystems: vfxSystems.filter((system) => system.isStarted()).length,
    materials: scene.materials.length,
    textures: scene.textures.length,
    activeMeshes: scene.getActiveMeshes().length,
  };
};

/** 逐帧引擎侧探针的唯一实现（判据只看它，不看模块自报计数） */
const frameProbeRef = (): FrameProbe => {
  const stats = manager.getStats();
  const vfxMeshes = scene.meshes.filter((mesh) => mesh.name.startsWith("vfx.") && !mesh.name.startsWith("vfx.tpl."));
  const meshes = vfxMeshes
    .filter((mesh) => PROBE_MESH_PATTERN.test(mesh.name))
    .map((mesh) => ({
      name: mesh.name,
      visible: mesh.isVisible,
      scale: Math.round(mesh.scaling.x * 1000) / 1000,
      visibility: Math.round(mesh.visibility * 100) / 100,
      p: [
        Math.round(mesh.position.x * 1000) / 1000,
        Math.round(mesh.position.y * 1000) / 1000,
        Math.round(mesh.position.z * 1000) / 1000,
      ],
    }));
  // 只报「当帧有活跃粒子」的系统：判定只关心「液滴真的在发」，100 发场景下也避免搬运上百条空记录
  const systems = scene.particleSystems
    .filter((system) => system.name.startsWith("vfx.") && system.getActiveCount() > 0)
    .map((system) => ({
      name: system.name,
      active: system.getActiveCount(),
      started: system.isStarted(),
      // 只认 Vector3 发射器（setEmitterPosition 写的正是它）；mesh/函数式发射器不参与本判据
      emitter:
        system.emitter instanceof Vector3
          ? [
              Math.round(system.emitter.x * 1000) / 1000,
              Math.round(system.emitter.y * 1000) / 1000,
              Math.round(system.emitter.z * 1000) / 1000,
            ]
          : null,
    }));
  return {
    t: Math.round(performance.now() * 10) / 10,
    renderFrame: stats.renderFrame,
    bundles: stats.bundles,
    descriptorBundles: stats.descriptorBundles,
    activeParticles: manager.getActiveParticleCount(),
    explosions: stats.explosions,
    impacts: stats.impacts,
    impactParticles: stats.impactParticles,
    visibleVfxMeshes: vfxMeshes.filter((mesh) => mesh.isVisible).length,
    startedVfxSystems: scene.particleSystems.filter((system) => system.name.startsWith("vfx.") && system.isStarted()).length,
    meshes,
    systems,
  };
};

/** 场地残留快照：只要这里非零，后面所有像素/统计结论都不可信 */
const residueRef = (): ResidueSnapshot => {
  const stats = manager.getStats();
  const counts = sceneCountRef();
  return {
    bundles: stats.bundles,
    explosions: stats.explosions,
    impacts: stats.impacts,
    trails: stats.trails,
    activeParticles: manager.getActiveParticleCount(),
    vfxMeshes: counts.vfxMeshes,
    visibleVfxMeshes: counts.visibleVfxMeshes,
    vfxSystems: counts.vfxSystems,
    runningVfxSystems: counts.runningVfxSystems,
    liveMeshes: stats.pool.liveMeshes,
    liveSystems: stats.pool.liveSystems,
  };
};

window.__vfxPlayground = {
  spawnProjectile,
  spawnNoita: (noitaId, options) => spawnNoitaSpell(noitaId, options),
  stress: (count, noitaId) => stressSpawn(count, noitaId ?? "sparkBolt"),
  descriptor: (noitaId) => NOITA_SPELL_VFX[noitaId],
  takeMaterialRequests: () => manager.consumeMaterialRequests(),
  lodReport: () => lodReportForDebug(),
  spawnFireball: spawnProjectile,
  freeze: (x: number, y: number, z: number, radius: number, duration: number) =>
    manager.playFreeze({ x, y, z }, radius, duration),
  teleport: (x: number, y: number, z: number, variant: "vanish" | "appear") =>
    manager.playTeleport({ x, y, z }, variant),
  dig: (x: number, z: number) => digAt(x, z),
  setPaused: (value: boolean) => setPaused(value),
  isPaused: () => manager.isPaused(),
  stats: () => manager.getStats(),
  activeParticles: () => manager.getActiveParticleCount(),
  clear: () => {
    projectiles.length = 0;
    spawnQueue = [];
    manager.reset();
  },
  setQuality: (value: number) => manager.setQuality(value),
  explode: (x: number, y: number, z: number, radius: number) =>
    manager.consumeEvent({ type: "explosion", projectileId: -1, position: { x, y, z }, radius, affected: 0 }),
  inspect: () => ({
    meshes: scene.meshes
      .filter((mesh) => mesh.name.startsWith("vfx."))
      .map((mesh) => ({
        name: mesh.name,
        visible: mesh.isVisible,
        visibility: Math.round(mesh.visibility * 100) / 100,
        scale: Math.round(mesh.scaling.x * 100) / 100,
        alphaMode: mesh.material && "alphaMode" in mesh.material ? (mesh.material as { alphaMode: number }).alphaMode : -1,
        blend: mesh.material ? mesh.material.needAlphaBlending() : false,
        vertexAlpha: mesh.hasVertexAlpha,
      })),
    systems: scene.particleSystems.map((system) => ({
      name: system.name,
      started: system.isStarted(),
      ready: system.isReady(),
      active: system.getActiveCount(),
      emitRate: system.emitRate,
      manual: system.manualEmitCount,
    })),
  }),
  sceneCounts: () => sceneCountRef(),
  residue: () => residueRef(),
  frameProbe: () => frameProbeRef(),
  /** 性能门禁专用：返回逐帧 update 耗时与帧间隔的副本 */
  perfFrames: () => perfFrameLog.slice(),
  startSteadyLoad,
  perfReset: () => {
    perfFrameLog.length = 0;
    bundleTimeline.length = 0;
    lastPerfAt = 0;
    return true;
  },
  /** 性能门禁专用：引擎侧 bundle 数时间线（0.15s 采样） */
  bundleTimeline: () => bundleTimeline.slice(),
};
