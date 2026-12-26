/**
 * 命中序列帧特效（Agent 11 / Game Art 0.3 交付的四套图集）。
 *
 * 定位：**增强层**，不是替代品。程序化命中特效（火花、霜环、电弧、碎屑 + 冲击环）
 * 一律保留；图集只是叠在同一位置的一层手绘闪光。任何一张图 404、清单读不到、
 * 或纹理还没加载完，这一层就静默不画，画面等于回到接入前的程序化效果。
 *
 * 关键约束（docs/VFX_0.3_ASSET_CONTRACT.md）：
 * 1. 复用 VfxManager 这一套池化，不新建特效管理器；
 * 2. 每个 effectId 预分配 12 个槽位，超出丢最旧，不每帧 new；
 * 3. 帧数按清单走（8/7/6/8 各不相同），不允许「所有效果都播 8 帧」；
 * 4. 一次性播放，播完即回收，不循环。
 *
 * 实现要点：一个 effectId 只建**一张贴图 + 一个材质**，帧切换靠改每个槽位网格自己的
 * UV 矩形（纹理坐标逐网格，uOffset 逐纹理）。四个效果最多 4 张 512×64 贴图，
 * 不会出现「每个槽位一张贴图」的显存浪费。
 */
import {
  Color3,
  Constants,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  Texture,
  VertexBuffer,
  type Scene,
} from "@babylonjs/core";
import type { VfxHitAtlasEffectStats as HitAtlasEffectStats, VfxHitAtlasStats as HitAtlasStats, VfxVec3 } from "../types";

const HIT_BASE = "assets/art/vfx";
/** 清单路径按契约固定：apps/web/public/assets/art/vfx/vfx-hit-manifest.json */
export const HIT_ATLAS_MANIFEST_URL = HIT_BASE + "/vfx-hit-manifest.json";

/**
 * QA / 对照开关：URL 带 `?vfx-hit=off` 时整层不加载、不播放。
 * 用途有两个，都必须留：
 * 1. 性能 A/B——同一构建、同一机器，开着跑一遍、关掉跑一遍，差值才是这一层的真实成本；
 * 2. 回退验证——证明「图集整体不可用」时游戏画面与逻辑照常（只少一层手绘闪光）。
 */
export function hitAtlasDisabledByQuery(search: string): boolean {
  return /(?:^|[?&])vfx-hit=off(?:&|$)/.test(search);
}

/** 契约里的四个 P0 effectId（不多加，避免和美术资源对不上） */
export type HitAtlasEffectId =
  | "vfx.hit.fire"
  | "vfx.hit.frost"
  | "vfx.hit.lightning"
  | "vfx.hit.explosion";

export interface HitAtlasSpec {
  effectId: HitAtlasEffectId;
  /** 相对站点根的贴图地址（不带前导斜杠，子路径部署也能用） */
  url: string;
  columns: number;
  rows: number;
  /** 清单**声明**的帧数（原值保留，用于和实测对账） */
  declaredFrames: number;
  fps: number;
  /** 锚点 0–1，命中点即播放原点；0.5/0.5 = 帧中心 */
  anchorX: number;
  anchorY: number;
  blend: "additive" | "normal";
  /** 世界单位基准尺寸，最终还会乘事件尺寸系数并夹在 0.6–1.5 */
  scale: number;
}

/**
 * 实测：四张图集的**最后一列都是空的**（2026-11-03 逐列统计不透明像素得出，
 * 见 ISSUE-20261103-001）。清单声明帧数比实际画出来的多 1 帧，照声明播会在末尾
 * 多出 1/fps 秒空白（火 42ms、霜 50ms、雷 38ms、爆 56ms）。这里按实测裁掉空尾帧；
 * 单测会重新解码 PNG 复算，图集一改就会红。
 */
export const MEASURED_EMPTY_TAIL: Record<HitAtlasEffectId, number> = {
  "vfx.hit.fire": 1,
  "vfx.hit.frost": 1,
  "vfx.hit.lightning": 1,
  "vfx.hit.explosion": 1,
};

function makeSpec(
  effectId: HitAtlasEffectId,
  file: string,
  declaredFrames: number,
  fps: number,
  blend: "additive" | "normal",
  scale: number,
): HitAtlasSpec {
  return {
    effectId,
    url: HIT_BASE + "/" + file,
    columns: 8,
    rows: 1,
    declaredFrames,
    fps,
    anchorX: 0.5,
    anchorY: 0.5,
    blend,
    scale,
  };
}

/** 清单读不到时的兜底规格：与 vfx-hit-manifest.json 当前内容一致 */
export const FALLBACK_HIT_ATLAS_SPECS: readonly HitAtlasSpec[] = [
  makeSpec("vfx.hit.fire", "hit/fire/fire.png", 8, 24, "additive", 1.05),
  makeSpec("vfx.hit.frost", "hit/frost/frost.png", 7, 20, "additive", 1.0),
  makeSpec("vfx.hit.lightning", "hit/lightning/lightning.png", 6, 26, "additive", 0.95),
  makeSpec("vfx.hit.explosion", "hit/explosion/explosion.png", 8, 18, "normal", 1.2),
];
/** 元素 → effectId：只有契约登记的四种有图集，其余（毒、奥术）继续走程序化 */
export function hitAtlasEffectForElement(element: string): HitAtlasEffectId | null {
  switch (element) {
    case "fire":
      return "vfx.hit.fire";
    case "ice":
    case "frost":
      return "vfx.hit.frost";
    case "lightning":
      return "vfx.hit.lightning";
    default:
      return null;
  }
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function num(raw: unknown, fallback: number): number {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
}

/**
 * 解析清单。容错优先：单条写错只丢掉那一条并留话，不让整份清单失效
 * （否则一个字段笔误就全盘退回程序化，等于白接）。
 */
export function parseHitManifest(json: unknown): { specs: HitAtlasSpec[]; issues: string[] } {
  const issues: string[] = [];
  const effects = (json as { effects?: unknown } | null)?.effects;
  if (!Array.isArray(effects)) return { specs: [], issues: ["清单缺少 effects 数组"] };
  const specs: HitAtlasSpec[] = [];
  for (const raw of effects) {
    const entry = raw as Record<string, unknown>;
    const effectId = entry.effectId as HitAtlasEffectId;
    if (!FALLBACK_HIT_ATLAS_SPECS.some((known) => known.effectId === effectId)) {
      issues.push(String(entry.effectId) + " 不在契约的四个 P0 effectId 内，已忽略");
      continue;
    }
    const atlas = (entry.atlas ?? {}) as Record<string, unknown>;
    const file = typeof entry.file === "string" ? entry.file : "";
    if (!file) {
      issues.push(effectId + " 缺少 file 字段，已忽略");
      continue;
    }
    const columns = Math.max(1, Math.floor(num(atlas.columns, 8)));
    const rows = Math.max(1, Math.floor(num(atlas.rows, 1)));
    const declaredFrames = Math.max(1, Math.floor(num(atlas.frameCount, columns * rows)));
    const anchor = Array.isArray(entry.anchor) ? (entry.anchor as unknown[]) : [];
    if (declaredFrames > columns * rows) {
      issues.push(effectId + " 声明帧数 " + declaredFrames + " 超出图集容量 " + columns * rows);
    }
    specs.push({
      effectId,
      url: HIT_BASE + "/" + file.replace(/^\/+/, ""),
      columns,
      rows,
      declaredFrames,
      fps: Math.max(1, num(entry.fps, 20)),
      anchorX: num(anchor[0], 0.5),
      anchorY: num(anchor[1], 0.5),
      blend: entry.blendMode === "normal" ? "normal" : "additive",
      scale: clamp(num(entry.scale, 1), 0.6, 1.5),
    });
  }
  return { specs, issues };
}

interface HitSlot {
  mesh: Mesh;
  startedAt: number;
  frame: number;
  alive: boolean;
}

interface HitEffectState {
  spec: HitAtlasSpec;
  /** 真正播放的帧数 = 声明帧数 − 实测空尾帧，并夹在图集容量内 */
  playFrames: number;
  /** 整段时长（秒），由 fps 决定 */
  duration: number;
  texture: Texture | null;
  material: StandardMaterial | null;
  uvBase: Float32Array | null;
  uvFrames: Map<number, Float32Array>;
  slots: HitSlot[];
  played: number;
  failed: boolean;
}

export interface HitAtlasOptions {
  manifestUrl?: string;
  /** 测试用：不自动 fetch，直接把清单喂给 applySpecs */
  autoload?: boolean;
  /** 每个 effectId 的槽位上限，契约要求 12 */
  slotsPerEffect?: number;
  /**
   * 是否要求贴图 isReady 才播。生产必须为 true（没加载完就画会闪一帧空白方块）；
   * 单测在 NullEngine 下不解码贴图，需要置 false 才能验证帧推进。
   */
  requireReadyTexture?: boolean;
}

const MIN_SLOT_SIZE = 0.6;
const MAX_SLOT_SIZE = 1.5;

export class HitAtlasVfx {
  private readonly scene: Scene;
  private readonly manifestUrl: string;
  private readonly slotLimit: number;
  private readonly requireReady: boolean;
  private readonly states = new Map<string, HitEffectState>();
  private manifestSource: HitAtlasStats["manifestSource"] = "loading";
  private evicted = 0;
  private skippedNotReady = 0;
  private playedTotal = 0;
  private readonly failedLoads: string[] = [];
  private lastPlayed: string | null = null;
  private lastPlayFrames: number | null = null;
  /** 最近一次播放的世界坐标：浏览器验收用来核对「特效画在命中点而不是原点」 */
  private lastPosition: { x: number; y: number; z: number } | null = null;
  /** 上一次爆炸图集的播放点：exp/**同一次爆炸的双事件去重用 */
  private lastExplosion: { time: number; x: number; z: number } | null = null;
  private disposed = false;
  /** 被 ?vfx-hit=off 关掉：play 一律返回 false，统计里如实标注 */
  private readonly disabled: boolean;

  constructor(scene: Scene, options: HitAtlasOptions = {}) {
    this.scene = scene;
    this.manifestUrl = options.manifestUrl ?? HIT_ATLAS_MANIFEST_URL;
    this.slotLimit = Math.max(1, options.slotsPerEffect ?? 12);
    this.requireReady = options.requireReadyTexture !== false;
    const search = typeof location === "undefined" ? "" : location.search;
    this.disabled = hitAtlasDisabledByQuery(search);
    if (this.disabled) {
      this.manifestSource = "off";
      return;
    }
    // 先按内置规格建状态：清单还在路上时也能播，读到后以清单值为准覆盖
    this.applySpecs(FALLBACK_HIT_ATLAS_SPECS);
    if (options.autoload !== false) void this.loadManifest().then(() => this.prewarm());
  }

  /** 按最终清单预取贴图。播放网格仍按需创建，不消耗槽位或改变命中计数。 */
  prewarm(): void {
    if (this.disposed || this.disabled) return;
    for (const state of this.states.values()) {
      if (state.failed || state.texture) continue;
      try {
        this.ensureGraphics(state);
      } catch {
        state.failed = true;
        this.failedLoads.push(state.spec.effectId + " 预热失败: " + state.spec.url);
      }
    }
  }

  /** 读清单。失败（404 / 网络 / JSON 坏）一律退回内置规格，不抛不炸。 */
  async loadManifest(): Promise<boolean> {
    try {
      const response = await fetch(this.manifestUrl);
      if (!response.ok) {
        this.manifestSource = "fallback";
        return false;
      }
      const { specs, issues } = parseHitManifest((await response.json()) as unknown);
      if (this.disposed) return false;
      if (specs.length === 0) {
        this.manifestSource = "fallback";
        return false;
      }
      this.applySpecs(specs);
      this.manifestSource = "manifest";
      // 清单里的问题不至于静默：留痕，浏览器验收能读到
      for (const issue of issues) this.failedLoads.push("manifest: " + issue);
      return true;
    } catch {
      this.manifestSource = "fallback";
      return false;
    }
  }

  /** 覆盖规格（清单或测试注入）。已建好的贴图/材质不动，只改帧率、帧数这类元数据。 */
  applySpecs(specs: readonly HitAtlasSpec[]): void {
    for (const spec of specs) {
      const capacity = spec.columns * spec.rows;
      const tail = MEASURED_EMPTY_TAIL[spec.effectId] ?? 0;
      const playFrames = clamp(spec.declaredFrames - tail, 1, capacity);
      const existing = this.states.get(spec.effectId);
      if (existing) {
        existing.spec = spec;
        existing.playFrames = playFrames;
        existing.duration = playFrames / spec.fps;
        existing.uvFrames.clear();
        continue;
      }
      this.states.set(spec.effectId, {
        spec,
        playFrames,
        duration: playFrames / spec.fps,
        texture: null,
        material: null,
        uvBase: null,
        uvFrames: new Map(),
        slots: [],
        played: 0,
        failed: false,
      });
    }
  }

  /**
   * 播放一次。返回 false 表示这一层没画（未注册 / 贴图没就绪 / 加载失败 / 已销毁），
   * 调用方不需要补偿——程序化特效本来就已经画了。
   */
  play(effectId: string, position: VfxVec3, time: number, sizeHint = 1): boolean {
    if (this.disposed || this.disabled) return false;
    const state = this.states.get(effectId);
    if (!state || state.failed) return false;
    if (!this.ensureGraphics(state)) {
      // 纹理还在下载：不硬画一个空白方块，直接让程序化特效顶上去
      this.skippedNotReady += 1;
      return false;
    }
    // 同一次爆炸会同时来 explosion 与 terrain-explosion 两条事件：位置几乎重合、时间相邻，
    // 各演一遍会让爆炸闪光叠成两倍亮。这里做一次「近位置短间隔」抑制，只留一次。
    if (state.spec.effectId === "vfx.hit.explosion" && this.lastExplosion) {
      const dt = time - this.lastExplosion.time;
      const dx = position.x - this.lastExplosion.x;
      const dz = position.z - this.lastExplosion.z;
      if (dt >= 0 && dt < 0.12 && dx * dx + dz * dz < 0.36) return false;
    }
    const slot = this.acquireSlot(state, time);
    const size = clamp(state.spec.scale * sizeHint, MIN_SLOT_SIZE, MAX_SLOT_SIZE);
    const { mesh } = slot;
    mesh.position.set(
      position.x - (state.spec.anchorX - 0.5) * size,
      position.y - (state.spec.anchorY - 0.5) * size,
      position.z,
    );
    mesh.scaling.set(size, size, size);
    mesh.isVisible = true;
    mesh.visibility = 1;
    slot.startedAt = time;
    slot.alive = true;
    state.played += 1;
    this.playedTotal += 1;
    this.lastPlayed = effectId;
    this.lastPlayFrames = state.playFrames;
    this.lastPosition = { x: position.x, y: position.y, z: position.z };
    if (state.spec.effectId === "vfx.hit.explosion") {
      this.lastExplosion = { time, x: position.x, z: position.z };
    }
    this.applyFrame(state, slot, 0);
    return true;
  }

  /** 推进帧。时间由 VfxManager 给（暂停时它根本不走，所以这里天然冻结）。 */
  update(time: number): void {
    if (this.disposed) return;
    for (const state of this.states.values()) {
      if (state.failed) continue;
      for (const slot of state.slots) {
        if (!slot.alive) continue;
        const elapsed = time - slot.startedAt;
        if (elapsed >= state.duration) {
          slot.alive = false;
          slot.mesh.isVisible = false;
          continue;
        }
        const frame = Math.min(state.playFrames - 1, Math.floor(elapsed * state.spec.fps));
        if (frame !== slot.frame) this.applyFrame(state, slot, frame);
      }
    }
  }

  reset(): void {
    for (const state of this.states.values()) {
      // 只隐藏不够：VfxManager 的既有契约是「reset 之后场景里不留特效网格」，
      // 换局时若还挂着 12 个平面，新局的光照/包围盒统计都会被上一局污染。
      // 贴图与材质保留（重开不该重新下载 4 张图集），只回收网格。
      for (const slot of state.slots) slot.mesh.dispose(false, false);
      state.slots.length = 0;
      state.uvBase = null;
    }
    this.lastPlayed = null;
    this.lastExplosion = null;
    this.lastPosition = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const state of this.states.values()) {
      for (const slot of state.slots) slot.mesh.dispose(false, false);
      state.slots.length = 0;
      state.material?.dispose();
      // 图集贴图是这张效果专用的（不像池里的程序化贴图被多处共享），可以一起释放
      state.texture?.dispose();
    }
    this.states.clear();
  }

  getStats(): HitAtlasStats {
    const effects: Record<string, HitAtlasEffectStats> = {};
    let active = 0;
    for (const state of this.states.values()) {
      const live = state.slots.filter((slot) => slot.alive).length;
      active += live;
      effects[state.spec.effectId] = {
        declaredFrames: state.spec.declaredFrames,
        playFrames: state.playFrames,
        fps: state.spec.fps,
        blend: state.spec.blend,
        played: state.played,
        active: live,
        activeFrames: state.slots.filter((slot) => slot.alive).map((slot) => slot.frame),
        ready: state.texture !== null && state.texture.isReady(),
        failed: state.failed,
      };
    }
    return {
      manifestSource: this.manifestSource,
      effects,
      active,
      played: this.playedTotal,
      evicted: this.evicted,
      skippedNotReady: this.skippedNotReady,
      failedLoads: [...this.failedLoads],
      lastPlayed: this.lastPlayed,
      lastPlayFrames: this.lastPlayFrames,
      lastPosition: this.lastPosition,
    };
  }

  /** 建贴图与材质（每个 effectId 各一份）。返回「现在能不能画」。 */
  private ensureGraphics(state: HitEffectState): boolean {
    const gate = (texture: Texture) => !this.requireReady || texture.isReady();
    if (state.texture && state.material) return gate(state.texture);
    const texture = new Texture(
      state.spec.url,
      this.scene,
      false,
      true,
      Texture.TRILINEAR_SAMPLINGMODE,
      undefined,
      () => {
        // 404 / 解码失败：记一笔并永久关掉这一层，绝不每帧重试
        state.failed = true;
        this.failedLoads.push(state.spec.effectId + " 加载失败: " + state.spec.url);
      },
    );
    texture.name = "vfx.hit.tex." + state.spec.effectId;
    texture.hasAlpha = true;
    texture.wrapU = Texture.CLAMP_ADDRESSMODE;
    texture.wrapV = Texture.CLAMP_ADDRESSMODE;

    const material = new StandardMaterial("vfx.hit.mat." + state.spec.effectId, this.scene);
    material.diffuseTexture = texture;
    material.useAlphaFromDiffuseTexture = true;
    // 自发光直接用同一张图：图集是手绘原画，必须按原色显示，不被场景灯光改色
    material.emissiveTexture = texture;
    material.emissiveColor = Color3.White();
    material.diffuseColor = Color3.White();
    material.specularColor = Color3.Black();
    material.disableLighting = true;
    material.backFaceCulling = false;
    // 契约：命中闪光 additive，碎屑 normal（碎屑不该发亮）
    material.alphaMode =
      state.spec.blend === "additive" ? Constants.ALPHA_ADD : Constants.ALPHA_COMBINE;
    state.texture = texture;
    state.material = material;
    return gate(texture);
  }

  private acquireSlot(state: HitEffectState, time: number): HitSlot {
    const free = state.slots.find((slot) => !slot.alive);
    if (free) return free;
    if (state.slots.length < this.slotLimit) {
      const slot = this.createSlot(state);
      state.slots.push(slot);
      return slot;
    }
    // 满 12 个：丢最旧的（契约要求「超出丢弃最旧」，不能无限建网格）
    let oldest = state.slots[0];
    for (const slot of state.slots) if (slot.startedAt < oldest.startedAt) oldest = slot;
    oldest.alive = false;
    oldest.startedAt = time;
    this.evicted += 1;
    return oldest;
  }

  private createSlot(state: HitEffectState): HitSlot {
    const mesh = MeshBuilder.CreatePlane("vfx.hit." + state.spec.effectId, { size: 1 }, this.scene);
    mesh.isPickable = false;
    mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.material = state.material;
    mesh.isVisible = false;
    const baseUv = mesh.getVerticesData(VertexBuffer.UVKind);
    if (baseUv) {
      // 记下平面自己的 UV 排布，之后每帧都是「在它上面做线性映射」，不依赖顶点顺序
      state.uvBase ??= new Float32Array(baseUv);
      mesh.setVerticesData(VertexBuffer.UVKind, new Float32Array(baseUv), true);
    }
    return { mesh, startedAt: -1, frame: -1, alive: false };
  }

  private applyFrame(state: HitEffectState, slot: HitSlot, frame: number): void {
    slot.frame = frame;
    slot.mesh.updateVerticesData(VertexBuffer.UVKind, this.uvFor(state, frame));
  }

  /** 第 frame 帧在图集里的 UV 矩形，按平面自身 UV 排布重映射 */
  private uvFor(state: HitEffectState, frame: number): Float32Array {
    const cached = state.uvFrames.get(frame);
    if (cached) return cached;
    const base = state.uvBase ?? new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]);
    const { columns, rows } = state.spec;
    const col = frame % columns;
    const row = Math.floor(frame / columns);
    const u0 = col / columns;
    const u1 = (col + 1) / columns;
    // 纹理默认 invertY，v=0 落在图片底部，所以行号要从下往上数
    const vBottom = 1 - (row + 1) / rows;
    const vTop = 1 - row / rows;
    const uv = new Float32Array(base.length);
    for (let i = 0; i < base.length; i += 2) {
      uv[i] = u0 + base[i] * (u1 - u0);
      uv[i + 1] = vBottom + base[i + 1] * (vTop - vBottom);
    }
    state.uvFrames.set(frame, uv);
    return uv;
  }
}

