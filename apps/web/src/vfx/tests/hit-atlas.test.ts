/**
 * 命中图集层的单测。
 *
 * 重点防三类真实风险：
 * 1. **帧数**：契约里四个效果分别是 8/7/6/8 帧，绝不能统一按 8 帧播；
 * 2. **资源与清单对不上**：清单声明的最后一帧在图集里是空的（ISSUE-20261103-001），
 *    这里直接解码 PNG 复算，图集一改就会红；
 * 3. **回退**：贴图不可用 / 未注册的 effectId 必须安静地不画，交给程序化特效兜底。
 */
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { FreeCamera, NullEngine, Scene, Vector3 } from "@babylonjs/core";
import { assert, assertClose, assertEqual, TestRunner } from "./harness";
import {
  HitAtlasVfx,
  MEASURED_EMPTY_TAIL,
  hitAtlasEffectForElement,
  parseHitManifest,
  type HitAtlasEffectId,
  type HitAtlasSpec,
} from "../hit/HitAtlasVfx";

function makeScene(): { scene: Scene; engine: NullEngine } {
  const engine = new NullEngine({ renderWidth: 320, renderHeight: 180, textureSize: 256, deterministicLockstep: false, lockstepMaxSteps: 1 });
  const scene = new Scene(engine);
  const camera = new FreeCamera("test.camera", new Vector3(0, 6, -12), scene);
  camera.setTarget(Vector3.Zero());
  return { scene, engine };
}

/** 生产路径要贴图就绪才播；NullEngine 不解码贴图，测试里关掉这个门槛 */
function makeAtlas(scene: Scene, specs?: readonly HitAtlasSpec[]): HitAtlasVfx {
  const atlas = new HitAtlasVfx(scene, { autoload: false, requireReadyTexture: false });
  if (specs) atlas.applySpecs(specs);
  return atlas;
}

/** 从 PNG 里数出每一列的不透明像素（只用 zlib + 手写反滤波，不引三方库） */
function columnInk(file: string | URL): number[] {
  const buf = readFileSync(file);
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const ch = colorType === 6 ? 4 : 3;
  const stride = width * ch;
  const pixels = Buffer.alloc(height * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const cur = Buffer.from(raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride));
    for (let x = 0; x < stride; x += 1) {
      const a = x >= ch ? cur[x - ch] : 0;
      const b = prev[x];
      const c = x >= ch ? prev[x - ch] : 0;
      if (filter === 1) cur[x] = (cur[x] + a) & 255;
      else if (filter === 2) cur[x] = (cur[x] + b) & 255;
      else if (filter === 3) cur[x] = (cur[x] + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const pr = a + b - c;
        const pa = Math.abs(pr - a);
        const pb = Math.abs(pr - b);
        const pc = Math.abs(pr - c);
        cur[x] = (cur[x] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
    }
    cur.copy(pixels, y * stride);
    prev = cur;
  }
  const columns: number[] = [];
  for (let col = 0; col < 8; col += 1) {
    let ink = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = col * 64; x < Math.min(width, col * 64 + 64); x += 1) {
        const alpha = ch === 4 ? pixels[(y * width + x) * ch + 3] : 255;
        if (alpha > 8) ink += 1;
      }
    }
    columns.push(ink);
  }
  return columns;
}

const ASSET_ROOT = new URL("../../../public/assets/art/vfx/", import.meta.url);

export async function run() {
  const runner = new TestRunner();
  runner.test("进场预热仅创建四张贴图，无重复、无可见网格，销毁后不会复活", () => {
    const { scene, engine } = makeScene();
    const atlas = makeAtlas(scene);
    const textures = () => scene.textures.filter(t => t.name.startsWith("vfx.hit.tex."));
    atlas.prewarm();
    const initial = textures();
    assertEqual(initial.length, 4, "四种命中效果");
    atlas.prewarm();
    assertEqual(textures().length, 4, "预热幂等");
    assertEqual(scene.meshes.length, 0, "不提前创建播放网格");
    assertEqual(atlas.getStats().played, 0, "不伪造命中");
    atlas.play("vfx.hit.fire", { x: 0, y: 0, z: 0 }, 0);
    assert(textures().every(t => initial.includes(t)), "真实播放复用预热贴图");
    atlas.dispose();
    atlas.prewarm();
    assertEqual(textures().length, 0, "已释放");
    engine.dispose();
  });

  runner.test("清单解析：四个效果的帧数/帧率/混合模式与契约一致", () => {
    const { specs, issues } = parseHitManifest({
      effects: [
        { effectId: "vfx.hit.fire", file: "hit/fire/fire.png", fps: 24, anchor: [0.5, 0.5], blendMode: "additive", scale: 1, atlas: { columns: 8, rows: 1, frameCount: 8 } },
        { effectId: "vfx.hit.frost", file: "hit/frost/frost.png", fps: 20, anchor: [0.5, 0.5], blendMode: "additive", scale: 1, atlas: { columns: 8, rows: 1, frameCount: 7 } },
        { effectId: "vfx.hit.lightning", file: "hit/lightning/lightning.png", fps: 26, anchor: [0.5, 0.5], blendMode: "additive", scale: 1, atlas: { columns: 8, rows: 1, frameCount: 6 } },
        { effectId: "vfx.hit.explosion", file: "hit/explosion/explosion.png", fps: 18, anchor: [0.5, 0.5], blendMode: "normal", scale: 1, atlas: { columns: 8, rows: 1, frameCount: 8 } },
        { effectId: "vfx.wand.pickup", file: "wand/pickup.png", fps: 12 },
      ],
    });
    assertEqual(specs.length, 4, "只认契约里的四个 P0 effectId");
    assertEqual(issues.length, 1, "未登记的 effectId 要被记一笔而不是静默吞掉");
    const byId = new Map(specs.map((spec) => [spec.effectId, spec]));
    assertEqual(byId.get("vfx.hit.fire")?.declaredFrames, 8, "火 8 帧");
    assertEqual(byId.get("vfx.hit.frost")?.declaredFrames, 7, "霜 7 帧");
    assertEqual(byId.get("vfx.hit.lightning")?.declaredFrames, 6, "雷 6 帧");
    assertEqual(byId.get("vfx.hit.explosion")?.declaredFrames, 8, "爆炸 8 帧");
    assertEqual(byId.get("vfx.hit.fire")?.fps, 24, "火 24fps");
    assertEqual(byId.get("vfx.hit.lightning")?.fps, 26, "雷 26fps");
    assertEqual(byId.get("vfx.hit.explosion")?.blend, "normal", "碎屑走 normal，不该发亮");
    assertEqual(byId.get("vfx.hit.fire")?.blend, "additive", "命中闪光走 additive");
    assertEqual(byId.get("vfx.hit.frost")?.anchorX, 0.5, "锚点在帧中心");
    assert(byId.get("vfx.hit.fire")!.url.endsWith("assets/art/vfx/hit/fire/fire.png"), "贴图地址按契约拼接");
  });

  runner.test("播放帧数按清单逐个算（火7 霜6 雷5 爆7），不是一律 8 帧", () => {
    const { scene, engine } = makeScene();
    const atlas = makeAtlas(scene);
    const stats = atlas.getStats();
    const expect: Record<string, number> = {
      "vfx.hit.fire": 7,
      "vfx.hit.frost": 6,
      "vfx.hit.lightning": 5,
      "vfx.hit.explosion": 7,
    };
    for (const [effectId, frames] of Object.entries(expect)) {
      const effect = stats.effects[effectId];
      assert(effect !== undefined, effectId + " 必须在册");
      assertEqual(effect.playFrames, frames, effectId + " 实际播放 " + frames + " 帧");
      assert(
        effect.playFrames === effect.declaredFrames - MEASURED_EMPTY_TAIL[effectId as HitAtlasEffectId],
        effectId + " 只裁掉实测的空尾帧，不多不少",
      );
    }
    const allEight = Object.values(stats.effects).every((effect) => effect.playFrames === 8);
    assert(!allEight, "绝不允许「所有效果都播 8 帧」");
    atlas.dispose();
    engine.dispose();
  });

  runner.test("图集实测：末列确实是空的（清单帧数比画出来的多 1）", () => {
    // 这条是资源与清单的对账：如果 Agent 11 重新导出图集（补上最后一帧或删掉空列），
    // 这里会立刻变红，提醒回来更新 MEASURED_EMPTY_TAIL 与清单。
    const files: Record<string, string> = {
      "vfx.hit.fire": "hit/fire/fire.png",
      "vfx.hit.frost": "hit/frost/frost.png",
      "vfx.hit.lightning": "hit/lightning/lightning.png",
      "vfx.hit.explosion": "hit/explosion/explosion.png",
    };
    const declared: Record<string, number> = {
      "vfx.hit.fire": 8,
      "vfx.hit.frost": 7,
      "vfx.hit.lightning": 6,
      "vfx.hit.explosion": 8,
    };
    for (const [effectId, file] of Object.entries(files)) {
      const columns = columnInk(new URL(file, ASSET_ROOT));
      const drawn = columns.filter((ink) => ink > 0).length;
      assertEqual(
        drawn,
        declared[effectId] - MEASURED_EMPTY_TAIL[effectId as HitAtlasEffectId],
        effectId + " 图集里实际画了 " + drawn + " 帧（各列墨量 " + columns.join(",") + "）",
      );
      assertEqual(columns[7], 0, effectId + " 第 8 列应为空列");
    }
  });

  runner.test("帧播放顺序：逐帧推进到最后一帧后回收，不循环", () => {
    const { scene, engine } = makeScene();
    const atlas = makeAtlas(scene);
    const fps = 24;
    const frames = 7;
    assert(atlas.play("vfx.hit.fire", { x: 1, y: 2, z: 3 }, 0), "第一次播放成功");
    assertEqual(atlas.getStats().effects["vfx.hit.fire"].activeFrames[0], 0, "第 0 帧起步");
    const seen: number[] = [];
    for (let step = 0; step < frames; step += 1) {
      const time = step / fps + 0.001;
      atlas.update(time);
      const active = atlas.getStats().effects["vfx.hit.fire"].activeFrames;
      if (active.length === 0) break;
      seen.push(active[0]);
    }
    assertEqual(seen.join(","), "0,1,2,3,4,5,6", "帧号必须逐帧递增，不能跳帧也不能越过最后一帧");
    // 播完应当自动回收：再多推一会儿，活跃槽位归零
    atlas.update(frames / fps + 0.2);
    assertEqual(atlas.getStats().effects["vfx.hit.fire"].active, 0, "播完即回收，不循环");
    atlas.dispose();
    engine.dispose();
  });

  runner.test("命中位置与缩放：原点贴合命中点，尺寸夹在契约区间 0.6–1.5", () => {
    const { scene, engine } = makeScene();
    const atlas = makeAtlas(scene);
    atlas.play("vfx.hit.frost", { x: 4, y: 1.5, z: -2 }, 0, 1);
    const plane = scene.meshes.find((mesh) => mesh.name.startsWith("vfx.hit.vfx.hit.frost"));
    assert(plane !== undefined, "网格已建出来");
    assertClose(plane!.position.x, 4, 1e-4, "x 对齐命中点（锚点 0.5 = 帧中心，不偏移）");
    assertClose(plane!.position.y, 1.5, 1e-4, "y 对齐命中点");
    assertClose(plane!.position.z, -2, 1e-4, "z 对齐命中点");
    assertClose(plane!.scaling.x, 1.0, 1e-4, "霜的基准尺寸");
    // 极端尺寸系数要被夹住，避免一发大招铺满屏幕
    atlas.play("vfx.hit.frost", { x: 0, y: 0, z: 0 }, 0.01, 10);
    const sizes = scene.meshes.filter((mesh) => mesh.name.startsWith("vfx.hit.")).map((mesh) => mesh.scaling.x);
    assert(sizes.every((size) => size <= 1.5 + 1e-6), "尺寸上限 1.5（实际最大 " + Math.max(...sizes) + "）");
    atlas.dispose();
    engine.dispose();
  });

  runner.test("混合模式：火焰 additive、爆炸 normal（碎屑不发亮）", () => {
    const { scene, engine } = makeScene();
    const atlas = makeAtlas(scene);
    atlas.play("vfx.hit.fire", { x: 0, y: 1, z: 0 }, 0);
    atlas.play("vfx.hit.explosion", { x: 0, y: 1, z: 0 }, 0.5);
    const fire = scene.materials.find((mat) => mat.name === "vfx.hit.mat.vfx.hit.fire");
    const boom = scene.materials.find((mat) => mat.name === "vfx.hit.mat.vfx.hit.explosion");
    assert(fire !== undefined && boom !== undefined, "两个材质都建出来了");
    assertEqual((fire as { alphaMode: number }).alphaMode, 1, "ADD 模式（Constants.ALPHA_ADD = 1）");
    assertEqual((boom as { alphaMode: number }).alphaMode, 2, "COMBINE 模式（Constants.ALPHA_COMBINE = 2）");
    atlas.dispose();
    engine.dispose();
  });

  runner.test("对象池：每个 effectId 最多 12 个槽位，超出丢最旧且不新建网格", () => {
    const { scene, engine } = makeScene();
    const atlas = makeAtlas(scene);
    for (let i = 0; i < 20; i += 1) {
      atlas.play("vfx.hit.lightning", { x: i, y: 1, z: 0 }, i * 0.01);
    }
    const meshes = scene.meshes.filter((mesh) => mesh.name.startsWith("vfx.hit."));
    assertEqual(meshes.length, 12, "连续 20 次只建 12 个网格");
    const stats = atlas.getStats();
    assertEqual(stats.evicted, 8, "超出部分丢掉最旧的（20 − 12）");
    assertEqual(stats.effects["vfx.hit.lightning"].active, 12, "12 个槽位全部活跃");
    assertEqual(stats.effects["vfx.hit.lightning"].played, 20, "播放次数如实计数");
    // 槽位回收后要能复用：推进到全部过期再播一次，网格数不变
    atlas.update(10);
    atlas.play("vfx.hit.lightning", { x: 0, y: 1, z: 0 }, 10.1);
    assertEqual(scene.meshes.filter((mesh) => mesh.name.startsWith("vfx.hit.")).length, 12, "复用槽位，不新增网格");
    atlas.dispose();
    engine.dispose();
  });

  runner.test("元素映射：火/冰/雷有图集，毒与奥术保持纯程序化", () => {
    assertEqual(hitAtlasEffectForElement("fire"), "vfx.hit.fire", "火 → vfx.hit.fire");
    assertEqual(hitAtlasEffectForElement("ice"), "vfx.hit.frost", "冰 → vfx.hit.frost");
    assertEqual(hitAtlasEffectForElement("lightning"), "vfx.hit.lightning", "雷 → vfx.hit.lightning");
    assertEqual(hitAtlasEffectForElement("poison"), null, "毒没有图集，返回 null 走程序化");
    assertEqual(hitAtlasEffectForElement("arcane"), null, "奥术没有图集，返回 null 走程序化");
  });

  runner.test("未注册的 effectId 一律不画；注册过的按就绪门控放行", () => {
    const { scene, engine } = makeScene();
    const atlas = new HitAtlasVfx(scene, { autoload: false });
    assertEqual(atlas.play("vfx.hit.unknown", { x: 0, y: 1, z: 0 }, 0), false, "未注册的 effectId 直接返回 false");
    assertEqual(atlas.getStats().played, 0, "没画就不该计入播放数");
    // NullEngine 的贴图建出来即 isReady（不解码像素），所以这里能播；
    // 真正的「还在下载」分支由 requireReadyTexture 门槛在生产里拦住，
    // 但当前环境无法制造纹理错误，404 分支列为未覆盖（见报告残余风险）。
    assertEqual(atlas.play("vfx.hit.fire", { x: 0, y: 1, z: 0 }, 0), true, "注册过且就绪 → 正常播放");
    assertEqual(atlas.getStats().effects["vfx.hit.fire"].ready, true, "统计里能读到贴图就绪");
    atlas.dispose();
    engine.dispose();
  });
  runner.test("同一次爆炸的 double 事件只演一次（近位置 + 短间隔抑制）", () => {
    const { scene, engine } = makeScene();
    const atlas = makeAtlas(scene);
    assert(atlas.play("vfx.hit.explosion", { x: 0, y: 0.5, z: 0 }, 1.0), "第一次爆炸要演");
    assertEqual(
      atlas.play("vfx.hit.explosion", { x: 0.1, y: 0.5, z: 0.1 }, 1.04),
      false,
      "同一位置 40ms 内的第二条爆炸事件不重复演（否则亮度翻倍）",
    );
    assert(atlas.play("vfx.hit.explosion", { x: 6, y: 0.5, z: 0 }, 1.04), "换到远处的另一次爆炸照常演");
    assert(atlas.play("vfx.hit.explosion", { x: 0.1, y: 0.5, z: 0.1 }, 1.5), "间隔足够久后同一位置也可以再演");
    atlas.dispose();
    engine.dispose();
  });

  runner.test("reset 清干净：重开后没有残留槽位", () => {
    const { scene, engine } = makeScene();
    const atlas = makeAtlas(scene);
    atlas.play("vfx.hit.fire", { x: 0, y: 1, z: 0 }, 0);
    atlas.play("vfx.hit.explosion", { x: 3, y: 1, z: 0 }, 0);
    assertEqual(atlas.getStats().active, 2, "两条特效在演");
    atlas.reset();
    assertEqual(atlas.getStats().active, 0, "reset 之后没有活跃槽位");
    const visible = scene.meshes.filter((mesh) => mesh.name.startsWith("vfx.hit.") && mesh.isVisible);
    assertEqual(visible.length, 0, "网格也全部隐藏");
    atlas.dispose();
    engine.dispose();
  });

  return runner.run();
}

