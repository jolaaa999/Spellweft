import {
  Color3,
  Texture,
  type Scene,
  type StandardMaterial,
  StandardMaterial as StandardMaterialClass,
  Constants,
} from "../render/runtime";
import type { UvRect } from "./artAssets";
import { paintMeadow, paintOldRoad } from "./forestFloor";
import { LeafLight, makeBoughMask } from "./forest/sunlight";
import { lightReceiver } from "./visual/folio/lanterns";
import { paintStone } from "./forest/stonePaint";
import { attachCanopyLight, attachWallFade } from "./forestSprays";

/**
 * 森林材质包 v0.3 的运行时封装（Art-0.3）。
 *
 * 为什么不复用 ArtLibrary：两者职责不同。
 * - ArtLibrary 管的是「图集切片」类旧素材（terrain atlas / 角色 / 法术），
 *   一个纹理内多 tile，UV 从 manifest 的 cell 布局算出来；
 * - 这里的素材是「整张平铺纹理 + 一张遮罩图集 + 一张装饰图集」，
 *   UV 主要靠世界坐标算，只有遮罩需要按位掩码取单元格。
 * 混进同一个类会让两边都变难读，所以单独一层，彼此不依赖。
 *
 * 几条硬约束（和任务书一致）：
 * - **纯视觉**：这里的任何贴图都不参与碰撞、耐久、生成判定；
 * - 贴图缺失必须能降级：load() 返回 null，调用方退回 Art-0.2 的 atlas 路径；
 * - 代码里不写死像素裁切：所有图集布局参数来自 material-manifest.json。
 */

/** 遮罩位：哪一边「淡出」（与材质包 manifest 的 autotileBits 一致） */
export const MASK_N = 1;
export const MASK_E = 2;
export const MASK_S = 4;
export const MASK_W = 8;

export interface PropCellInfo {
  readonly id: string;
  readonly cell: number;
  readonly contentW: number;
  readonly contentH: number;
}

interface TextureInfo {
  readonly url: string;
  readonly size: [number, number];
  readonly wrap?: string;
}

interface MaterialsManifest {
  pack: string;
  version: string;
  textures: Record<string, TextureInfo>;
  atlases: {
    props: {
      url: string;
      size: [number, number];
      cell: number;
      cols: number;
      rows: number;
      bottomMargin: number;
      props: PropCellInfo[];
    };
    masks: {
      url: string;
      size: [number, number];
      cell: number;
      cols: number;
      rows: number;
      inset: number;
    };
  };
}

const MATERIAL_BASE = "assets/art/materials/forest-v0.3/";

function configureTexture(texture: Texture, wrap: string): void {
  if (wrap === "wrapU") {
    texture.wrapU = Texture.WRAP_ADDRESSMODE;
    texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  } else if (wrap === "clamp") {
    texture.wrapU = Texture.CLAMP_ADDRESSMODE;
    texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  } else {
    texture.wrapU = Texture.WRAP_ADDRESSMODE;
    texture.wrapV = Texture.WRAP_ADDRESSMODE;
  }
  // 地面是斜俯视大平面，各向异性过滤对"远处纹理被压扁"的观感影响最大
  texture.anisotropicFilteringLevel = 8;
}

function loadTexture(scene: Scene, url: string, wrap: string, noMipmap = false): Promise<Texture | null> {
  return new Promise((resolve) => {
    // 第 4 个参数 invertY 必须为 true：本文所有 UV 都是按「v=1 = 贴图上边缘」算的，
    // 传 false 会把每一格在纵向镜像（遮罩取到的是另一格的形状 → 整片地面被切成棋盘格）。
    const texture = new Texture(url, scene, noMipmap, true, Texture.TRILINEAR_SAMPLINGMODE, () => {
      configureTexture(texture, wrap);
      resolve(texture);
    }, () => {
      texture.dispose();
      resolve(null);
    });
  });
}

export class ForestMaterials {
  /** 供 SpriteManager 直接使用的装饰图集 URL */
  readonly propsUrl: string;
  readonly propsCell: number;
  readonly propsBottomMargin: number;
  readonly version: string;

  private readonly textures = new Map<string, Texture>();
  private readonly propByIdMap = new Map<string, PropCellInfo>();
  private readonly maskCols: number;
  private readonly maskRows: number;
  private readonly maskInset: number;
  private readonly maskSize: [number, number];
  readonly maskTexture: Texture;

  private constructor(manifest: MaterialsManifest, textures: Map<string, Texture>) {
    this.textures = textures;
    this.version = manifest.version;
    this.propsUrl = MATERIAL_BASE + manifest.atlases.props.url + "?v=" + manifest.version;
    this.propsCell = manifest.atlases.props.cell;
    this.propsBottomMargin = manifest.atlases.props.bottomMargin;
    for (const prop of manifest.atlases.props.props) this.propByIdMap.set(prop.id, prop);
    this.maskTexture = textures.get("maskAtlas") as Texture;
    this.maskCols = manifest.atlases.masks.cols;
    this.maskRows = manifest.atlases.masks.rows;
    this.maskInset = manifest.atlases.masks.inset;
    this.maskSize = manifest.atlases.masks.size;
  }

  /**
   * 加载整套森林材质。
   * 任何关键贴图缺失都返回 null —— 宁可退回 Art-0.2 的 atlas 路径，
   * 也不要出现「地面白板、装饰消失」的半残状态。
   */
  static async load(scene: Scene): Promise<ForestMaterials | null> {
    let manifest: MaterialsManifest;
    try {
      const response = await fetch(MATERIAL_BASE + "material-manifest.json", { cache: "no-cache" });
      if (!response.ok) return null;
      manifest = (await response.json()) as MaterialsManifest;
    } catch {
      return null;
    }
    if (!manifest?.textures || !manifest?.atlases?.props || !manifest?.atlases?.masks) return null;

    const textures = new Map<string, Texture>();
    const jobs: Promise<void>[] = [];
    const suffix = "?v=" + manifest.version;
    for (const [key, info] of Object.entries(manifest.textures)) {
      jobs.push(
        loadTexture(scene, MATERIAL_BASE + info.url + suffix, info.wrap ?? "wrap").then((texture) => {
          if (texture) textures.set(key, texture);
        }),
      );
    }
    // 遮罩图集必须 CLAMP：它是按位取单元格的，绝不能被 wrap 到隔壁格。
    // 还要关掉 mipmap：图集里每格边缘都是透明（淡出），上层 mip 会把隔壁格的透明
    // 混进来，结果就是一格一格变淡的网格线（远处尤其明显）。
    jobs.push(
      loadTexture(scene, MATERIAL_BASE + manifest.atlases.masks.url + suffix, "clamp", true).then((texture) => {
        if (texture) textures.set("maskAtlas", texture);
      }),
    );
    // 林地草毯是独立可降级层。失败仍保留原有的笔触地表。
    jobs.push(loadTexture(scene, "assets/art/forest-grove/meadow.png", "wrap").then(texture => {
      if (texture) {
        // 相邻重复单元共享边缘像素，避免 NPOT 手绘图的四边出现明暗阶跃。
        texture.wrapU = texture.wrapV = Texture.MIRROR_ADDRESSMODE;
        textures.set("meadow", texture);
      }
    }));
    await Promise.all(jobs);

    // 关键贴图清单：少一张就整体降级，避免出现"半套材质"的怪异画面
    const required = [
      "groundGrass", "groundDirt", "detailLitter", "cliffRockA", "grassLip", "noiseLow", "maskAtlas",
    ];
    for (const key of required) {
      if (!textures.has(key)) {
        for (const texture of textures.values()) texture.dispose();
        return null;
      }
    }
    return new ForestMaterials(manifest, textures);
  }

  texture(key: string): Texture | undefined {
    return this.textures.get(key);
  }

  propById(id: string): PropCellInfo | undefined {
    return this.propByIdMap.get(id);
  }

  /**
   * 邻接遮罩 UV：code 的每一位表示「这一边要淡出」。
   * 遮罩图集按 code 摆放（见 tools/prepare-forest-materials.ps1），所以是纯算术、无查表。
   * inset 的作用是防双线性过滤把隔壁格的边缘采进来。
   */
  maskUv(code: number): UvRect {
    const clamped = Math.max(0, Math.min(15, code | 0));
    const col = clamped % this.maskCols;
    const row = Math.floor(clamped / this.maskCols);
    const cell = this.maskSize[0] / this.maskCols;
    const inset = this.maskInset;
    const u0 = (col * cell + inset) / this.maskSize[0];
    const u1 = ((col + 1) * cell - inset) / this.maskSize[0];
    const vTop = 1 - (row * cell + inset) / this.maskSize[1];
    const vBottom = 1 - ((row + 1) * cell - inset) / this.maskSize[1];
    return { u0, u1, v0: vBottom, v1: vTop };
  }

  get maskCellRows(): number {
    return this.maskRows;
  }

  dispose(): void {
    for (const texture of this.textures.values()) texture.dispose();
    this.textures.clear();
  }
}

/**
 * 森林材质对应的 Babylon 材质集合。
 *
 * 全部用 StandardMaterial（而不是自定义 ShaderMaterial）的原因：
 * 场景的雾、冷暖光、imageProcessing 曝光/对比/暗角都是 StandardMaterial 里做的，
 * 自己写 ShaderMaterial 就等于要手工复刻这一整套，很容易出现"贴片和地面色调不一致"
 * ——那比纹理重复更刺眼。
 */
export interface ForestMaterialSet {
  groundBase: StandardMaterial;
  wallTop: StandardMaterial;
  wallSide: StandardMaterial;
  mossTop: StandardMaterial;
  mossSide: StandardMaterial;
  overlayDirt: StandardMaterial;
  overlayLitter: StandardMaterial;
  grassLip: StandardMaterial;
  dispose(): void;
}

/** 世界单位 → 贴图重复次数（一张 512px 纹理铺多少世界单位） */
export const TILE_UNITS = {
  // 地面：一张 512px 铺 12.5 单位 ≈ 41px/单位，既看得到笔触又不会一眼看出重复
  ground: 12.5,
  // 墙顶：用 rock_base_clean（干净可平铺），苔藓感交给顶点色
  wallTop: 8.5,
  // 侧壁：沿墙走向每 2.4 单位一个循环
  wallSide: 2.4,
  dirtOverlay: 6.9,
  litterOverlay: 9.2,
  lip: 1.35,
};

/**
 * 侧壁贴图的纵向取景（0=贴图底边，1=顶边）。
 * cliff_rock_face_02 是一根"苔藓盖顶 + 深色岩体"的石柱，整张贴上去会把
 * 顶部留出一条黑边；裁到 0.06~0.86 正好让苔藓盖落在墙顶、岩体铺满墙身。
 */
export const SIDE_V_BOTTOM = 0.06;
export const SIDE_V_TOP = 0.86;

export function createForestMaterials(scene: Scene, library: ForestMaterials): ForestMaterialSet {
  const created: StandardMaterial[] = [];

  const makeMaterial = (name: string, key: string, tint?: Color3): StandardMaterial => {
    const texture = library.texture(key);
    const material = new StandardMaterialClass(name, scene);
    if (texture) material.diffuseTexture = texture;
    material.diffuseColor = tint ?? new Color3(1, 1, 1);
    material.specularColor = new Color3(0.03, 0.035, 0.03);
    material.specularPower = 24;
    // 地面是哑光手绘材质，给一点自发光抬亮暗部，避免被方向光压死
    material.ambientColor = new Color3(0.12, 0.13, 0.12);
    created.push(material);
    return material;
  };

  const groundBase = makeMaterial("mat.f31.ground", "groundGrass", new Color3(1.16, 1.18, 1.1));
  const glade = library.texture("meadow");
  const meadow = glade ? undefined : paintMeadow(scene);
  if (glade) {
    groundBase.diffuseTexture = glade;
    groundBase.diffuseColor = new Color3(1.05, .86, 1.08);
  } else if (meadow) groundBase.diffuseTexture = meadow;
  groundBase.ambientColor = new Color3(0.16, 0.17, 0.15);
  // 墙顶：干净的岩石底图 + 苔绿顶点色（moss_stone_01 的大图案在这个尺度会排出格子）
  // 墙顶：干净的岩石底图 + 顶点色做不均匀感。
  // 试过 moss_stone_01：它的大图案铺到成片岩面上会排出非常整齐的格子（材质包这批
  // 图案素材是"一块石头的特写"，不是可平铺纹理），比"平"更糟，所以退回干净底图。
  const wallTop = makeMaterial("mat.f31.wallTop", "groundRock", new Color3(3.3, 3.45, 3.15));
  // 侧壁：材质包只有 3 张岩壁，统一用带苔藓盖顶的那张，diffuseColor 提亮补偿它偏暗
  // 侧壁是竖直面，拿到的光约为顶面的一半，所以系数再高一些
  const wallSide = makeMaterial("mat.f31.wallSide", "cliffRockB", new Color3(4.6, 4.35, 4.1));

  // 只给林地使用叶苔顶和露根侧壁。其他区域沿用中性的石纹，浏览器无画布时也可直接降级。
  const lichen = paintStone(scene, false), cliff = paintStone(scene, true);
  const mossTop = lichen
    ? makeMaterial("mat.f31.mossTop", "groundRock", new Color3(2.81, 2.65, 2.84)) : wallTop;
  const mossSide = cliff
    ? makeMaterial("mat.f31.mossSide", "cliffRockB", new Color3(4.14, 4.06, 4.02)) : wallSide;
  if (lichen) mossTop.diffuseTexture = lichen;
  if (cliff) mossSide.diffuseTexture = cliff;

  // ---- 过渡覆盖层（泥土 / 落叶层）----
  // 两层都用「uv = 遮罩图集（按格取遮罩）」+「uv2 = 世界坐标（细节纹理）」，
  // 一个材质同时读到两个坐标系 —— StandardMaterial 的两个贴图槽支持各自指定 uv 通道。
  const makeOverlay = (name: string, detailKey: string, generated?: Texture): StandardMaterial => {
    const detail = generated ?? library.texture(detailKey);
    const material = new StandardMaterialClass(name, scene);
    if (detail) {
      detail.coordinatesIndex = 1;
      material.diffuseTexture = detail;
    }
    const mask = library.maskTexture;
    mask.coordinatesIndex = 0;
    // opacityTexture 用遮罩的 alpha 通道当权重：白=保留、透明=完全淡出
    material.opacityTexture = mask;
    material.opacityTexture.getAlphaFromRGB = false;
    material.diffuseColor = new Color3(1, 1, 1);
    material.specularColor = new Color3(0, 0, 0);
    material.disableLighting = false;
    // 覆盖层是贴地薄片：不能写深度，否则会和地面互抢 z
    material.disableDepthWrite = true;
    // 贴地薄片：即使某块三角形朝向反了也只是多画一遍，绝不能整片消失
    material.backFaceCulling = false;
    material.alphaMode = Constants.ALPHA_COMBINE;
    created.push(material);
    return material;
  };
  const dust = paintOldRoad(scene);
  const overlayDirt = makeOverlay("mat.f31.overlayDirt", "groundDirt", dust);
  // 细节层用 grass_herbs_02：有草叶笔触，和 grass_base_clean 尺度错开
  const overlayLitter = makeOverlay("mat.f31.overlayLitter", "detailHerbs");
  attachCanopyLight(groundBase);
  attachCanopyLight(overlayDirt);
  const sunMask = makeBoughMask(scene);
  if (sunMask) {
    for (const mat of [groundBase, overlayDirt, overlayLitter]) new LeafLight(mat, sunMask);
  }

  // ---- 草皮悬边 ----
  const lipTexture = library.texture("grassLip");
  const grassLip = new StandardMaterialClass("mat.f31.grassLip", scene);
  if (lipTexture) {
    lipTexture.hasAlpha = true;
    // 用贴图 alpha 通道（草叶才是可见部分），不要用亮度当 alpha
    lipTexture.getAlphaFromRGB = false;
    grassLip.diffuseTexture = lipTexture;
  }
  grassLip.diffuseColor = new Color3(0.94, 1.02, 0.96);
  grassLip.emissiveColor = new Color3(0.29, 0.36, 0.27);
  grassLip.specularColor = new Color3(0, 0, 0);
  grassLip.useAlphaFromDiffuseTexture = true;
  grassLip.alphaMode = Constants.ALPHA_COMBINE;
  grassLip.disableDepthWrite = true;
  // 悬边要能从两侧看到：背面剔除会让远端墙沿"缺一段草"
  grassLip.backFaceCulling = false;
  created.push(grassLip);
  for (const material of new Set([wallTop, wallSide, mossTop, mossSide, grassLip])) attachWallFade(material);
  for (const material of created) lightReceiver(material);

  return {
    groundBase,
    wallTop,
    wallSide,
    mossTop,
    mossSide,
    overlayDirt,
    overlayLitter,
    grassLip,
    dispose() {
      sunMask?.dispose();
      meadow?.dispose();
      dust?.dispose();
      lichen?.dispose();
      cliff?.dispose();
      for (const material of created) {
        const diffuse = material.diffuseTexture;
        if (diffuse && diffuse.coordinatesIndex === 1) diffuse.coordinatesIndex = 0;
        material.dispose();
      }
    },
  };
}
