import { DynamicTexture, MaterialPluginBase, TargetCamera, Texture, Vector3, type Scene, type StandardMaterial, type UniformBuffer } from "../render/runtime";
import { playerAnchor } from "./cameraRig";
import { WALL_CLEARANCE, projectActor } from "./visual/actorFocus";
import { hash2 } from "./noise";
import { paintFoliage, paintShoot } from "./forest/canopyPaint";
import { realmBrush } from "./landmarks/realmBrush";

type Brush = CanvasRenderingContext2D;
const SIZE = 256;
const TAU = 2 * Math.PI;

/** 叶面由两瓣软笔和一条短叶脉组成。叶片成簇时共用底面的青色反光。 */
function leaf(g: Brush, x: number, y: number, angle: number, length: number, width: number, tone: number, green = false): void {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.scale(length, width);
  const pigment = (v: number) => {
    const n = Math.round(Math.min(255, v * tone));
    return green ? "rgb(" + Math.floor(.67 * n) + "," + n + "," + Math.floor(.53 * n + 13) + ")"
      : "rgb(" + n + "," + n + "," + n + ")";
  };
  for (const sign of [-1, 1]) {
    const light = sign < 0 ? 1 : .82;
    const wash = g.createLinearGradient(0, 0, 1, 0);
    wash.addColorStop(0, pigment(.74 * light));
    wash.addColorStop(.72, pigment(.98 * light));
    wash.addColorStop(1, pigment(1.11 * light));
    g.fillStyle = wash;
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(.14, sign * .87, .56, sign * .86, .8, sign * .41 - .1);
    g.quadraticCurveTo(1.02, sign * .23 - .11, 1, -.19);
    g.quadraticCurveTo(.61, -.11 - sign * .076, 0, 0);
    g.fill();
  }
  g.fillStyle = pigment(1.07);
  g.beginPath();
  g.moveTo(.1, .02);
  g.quadraticCurveTo(.32, -.07, .77, -.14);
  g.quadraticCurveTo(.43, -.17, .1, -.066);
  g.fill();
  g.restore();
}

function twig(g: Brush, x: number, y: number, u: number, v: number, thickness: number): void {
  g.strokeStyle = "#acb684";
  g.lineWidth = thickness;
  g.beginPath();
  g.moveTo(x, y);
  g.quadraticCurveTo((x + u) * .5 + 3, (y + v) * .5, u, v);
  g.stroke();
}

/** 树冠用宽叶组。蕨叶与林下幼株分别用弯曲的错生叶、舒展的圆叶。 */
function spray(g: Brush, seed: number): void {
  if (seed < 7) {
    paintShoot(g, seed);
    return;
  }
  const fern = seed === 7;
  const count = fern ? 11 : 7;
  const bend = fern ? 13 : -17;
  twig(g, 128, 234, 128 + bend, 42, 6);
  for (let j = 0; j < count; j++) {
    const t = j / count;
    const side = j % 2 === 0 ? -1 : 1;
    const x = 128 + Math.sin(t * 2.96) * 7 + bend * t, y = 213 - 158 * t;
    const a = -1.51 + side * (.97 - t * .42 + hash2(seed, j, 8219) * .23);
    const len = (fern ? 68 : 79) * (.91 + .37 * Math.sin(Math.PI * t) - .36 * t);
    leaf(g, x, y, a, len, len * (fern ? .315 : .49), 180 + 55 * t + 16 * hash2(seed, j, 8243));
  }
  leaf(g, 128 + bend, 63, -1.57 + bend * .013, 51, fern ? 19 : 29, 242);
}

/** 树皮使用原图集第四格。深色裂缝、受光卷边、树瘤和根部苔斑沿纵向铺开。 */
function bark(g: Brush): void {
  g.fillStyle = "#dcbca1";
  g.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 22; i++) {
    const x = i * 12 + 9 * hash2(i, 1, 3581);
    const r = 2 + hash2(i, 2, 3581) * 9;
    const phase = hash2(i, 3, 3581) * TAU;
    for (let layer = 0; layer < 3; layer++) {
      g.beginPath();
      for (let j = -1; j <= 16; j++) {
        const u = x + Math.cos(j * 0.67 + phase) * 4.7 + Math.sin(j * 0.28 + phase) * 8.3;
        const y = j * 16 + 8;
        const dx = layer === 1 ? -r * 0.54 : layer === 2 ? r * 0.38 : 0;
        if (j === -1) g.moveTo(u + dx, y);
        else g.lineTo(u + dx, y);
      }
      g.lineWidth = layer === 0 ? r : layer === 1 ? 1 + r * 0.52 : 1 + r * 0.39;
      g.strokeStyle = layer === 0 ? "#a99c96" : layer === 1 ? "#564f55" : "#fffdeb";
      g.stroke();
    }
  }
  for (let i = 0; i < 6; i++) {
    const x = 18 + hash2(i, 1, 3593) * 201, y = 18 + hash2(i, 2, 3593) * 184;
    const t = hash2(i, 3, 3593) * 0.44 - 0.22;
    for (let j = 3; j > 0; j--) {
      g.beginPath();
      g.ellipse(x, y + j * 1.6, j * 3.4, j * 7.9, t, 0, TAU);
      g.fillStyle = j === 2 ? "#e4cfa8" : "#6e6263";
      g.fill();
    }
  }
  for (let i = 0; i < 550; i++) {
    const x = hash2(i, 1, 3607) * 256, y = hash2(i, 2, 3607) * 192 + 62;
    const r = hash2(i, 3, 3607);
    const moss = y > 184 + 32 * Math.sin(x * 0.14);
    g.beginPath();
    g.ellipse(x, y, 1 + r * (moss ? 6 : 1.4), 2 + r * 4, 0.18, 0, TAU);
    g.fillStyle = moss ? r > 0.62 ? "#a9eb93" : "#65aa8e" : r > 0.6 ? "#ffefd8" : "#635968";
    g.fill();
  }
}

/** 低草与花丛保持相连的根团。少数种穗伸出色块，花苞一大二小偏向光面。 */
function meadow(g: Brush, seed: number): void {
  const flower = seed === 10 || seed === 11;
  const r = (i: number, n: number) => hash2(i, n, 6389 + seed * 31);
  const count = flower ? 12 : 15;
  for (let i = 0; i < count; i++) {
    const side = (i % 2 ? -1 : 1) * (.23 + .77 * r(i, 1));
    const x = 127 + side * 52, y = 227 - r(i, 2) * 18;
    const a = -1.52 + .56 * side + (r(i, 3) - .5) * .42;
    const h = 66 + (flower ? 68 : 123) * (.86 - Math.abs(side) * .43 + .32 * r(i, 4));
    leaf(g, x, y, a, h, 15 + 12 * r(i, 5), 174 + 56 * r(i, 6), true);
    if (!flower && i % 5 === 0) {
      const px = x + Math.cos(a) * h, py = y + Math.sin(a) * h;
      twig(g, x, y, px, py, 3.5);
      for (let j = 0; j < 3; j++) leaf(g, px, py + j * 7, a + (j % 2 ? .55 : -.41), 19, 8, 246);
    }
  }
  for (let i = 0; i < 6; i++) {
    const a = -.55 - .4 * i;
    leaf(g, 130 + Math.cos(a) * 35, 225 - 11 * r(i, 7), a, 52 + r(i, 11) * 32, 31, 186 + 45 * r(i, 8), true);
  }
  if (!flower) return;
  const warm = seed === 10;
  for (let i = 0; i < 4; i++) {
    const x = [69, 185, 109, 149][i] + (r(i, 15) - .5) * 19;
    const y = [109, 83, 46, 127][i] + (r(i, 18) - .5) * 17;
    const size = [11, 13, 17, 9][i];
    twig(g, 128 + (x - 128) * .57, 190, x, y, 4.5);
    leaf(g, x + 2, y + 51, i % 2 ? -.79 : -2.31, 32, 15, 232, true);
    for (let j = 0; j < 5; j++) {
      const a = j * TAU / 5 + .62 * i;
      g.beginPath();
      g.fillStyle = warm ? j > 2 ? "#fff7d4" : "#ffc667" : j > 2 ? "#ffb094" : "#fa5c67";
      g.ellipse(x + Math.cos(a) * size, y + Math.sin(a) * .87 * size, size * 1.13, size * .77, a, 0, TAU);
      g.fill();
    }
    g.beginPath();
    g.fillStyle = warm ? "#f9a528" : "#ffda65";
    g.arc(x, y, size * .83, 0, TAU);
    g.fill();
    g.beginPath();
    g.fillStyle = "#fff5b8";
    g.arc(x - size * .25, y - size * .29, size * .38, 0, TAU);
    g.fill();
  }
}

function curtain(g: Brush, seed: number): void {
  for (let i = 0; i < 6; i++) {
    const x = 34 + i * 37, h = 64 + hash2(i, 7, seed) * 149;
    const step = Math.floor(h / 20);
    let u = x, v = 239;
    for (let j = 0; j < step; j++) {
      const nx = u + Math.sin(j * .8 + i) * 5;
      const ny = v - h / step;
      twig(g, u, v, nx, ny, 3.8);
      leaf(g, u, v, -1.5 + (j % 2 ? .76 : -.86), 36 - j * .97, 17, 186 + hash2(i, j, seed) * 63);
      u = nx; v = ny;
    }
  }
}

/** 裂隙、细碎风化层和成片的地衣。仅岩块使用这一格，不增加材质。 */
function patina(g: Brush): void {
  g.fillStyle = "#c7c8bb";
  g.fillRect(0, 0, SIZE, SIZE);
  for (let j = 0; j < 12; j++) {
    let x = hash2(j, 0, 3413) * 256, y = hash2(j, 1, 3413) * 246;
    g.beginPath();
    g.moveTo(x, y);
    for (let i = 0; i < 6; i++) {
      x += hash2(j, i, 3419) * 52 - 26;
      y -= 5 + hash2(j, i, 3433) * 17;
      g.lineTo(x, y);
    }
    g.lineWidth = j % 3 ? 2 : 5;
    g.strokeStyle = j % 4 ? "#586767" : "#e2dfcd";
    g.stroke();
  }
  for (let i = 0; i < 2700; i++) {
    const x = hash2(i, 0, 3449) * SIZE, y = hash2(i, 1, 3449) * SIZE;
    const moss = Math.sin(x * 0.093 + Math.sin(y * 0.106)) * Math.cos(y * 0.087 - x * 0.065);
    const h = hash2(i, 2, 3449);
    g.globalAlpha = 0.18 + h * 0.63;
    g.fillStyle = moss > 0.37 ? h > 0.66 ? "#d8ed86" : "#6a994f" : h > 0.79 ? "#fafafa" : "#858887";
    g.beginPath();
    g.ellipse(x, y, 1 + 6.7 * h, 1.3 + 3.1 * h, 0.31 - h, 0, TAU);
    g.fill();
  }
}

function atlas(scene: Scene): DynamicTexture | undefined {
  if (typeof document === "undefined") return;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE * 4;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, SIZE, SIZE);
  for (let i = 1; i < 16; i++) {
    ctx.save();
    ctx.translate(i % 4 * SIZE, Math.floor(i / 4) * SIZE);
    ctx.beginPath();
    ctx.rect(4, 4, SIZE - 8, SIZE - 8);
    ctx.clip();
    if (i < 4) paintFoliage(ctx, i, SIZE);
    else if (i === 4) bark(ctx);
    else if (i <= 8) spray(ctx, i);
    else if (i < 12) meadow(ctx, i);
    else if (i < 14) curtain(ctx, i);
    else if (i === 14) patina(ctx);
    else {
      for (let j = 0; j < 9; j++) {
        const a = hash2(i, j, 3019) * TAU;
        const x = 34 + hash2(i, j, 3023) * 170;
        const y = 56 + hash2(i, j, 3037) * 132 - (x - 124) * 0.24;
        leaf(ctx, x, y, a, 19 + j * 1.6, 13, 166 + j * 9);
      }
    }
    ctx.restore();
  }
  const texture = new DynamicTexture("forest.sprays", canvas, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  texture.hasAlpha = true;
  texture.anisotropicFilteringLevel = 4;
  texture.update(false);
  return texture;
}

const shared = new WeakMap<Scene, { texture: DynamicTexture; users: number }>();

/** 在原地物材质中做枝梢风动和萤火浮动，不为这些小物件分配单独的动画或网格。 */
class ForestWind extends MaterialPluginBase {
  private readonly focus = new Vector3();
  constructor(material: StandardMaterial, private readonly mode: "branches" | "wall" | "sun" = "branches") {
    // Babylon 按编译定义缓存材质效果。没有模式标记时墙面会复用先绘制的地表代码。
    super(material, "ForestWind", 207, { SPELLWEFT_FOREST_MODE: mode === "sun" ? 1 : mode === "wall" ? 2 : 3 }, true, true);
  }

  override getUniforms() {
    const declaration = "uniform vec4 woodlandFocus;";
    return {
      ubo: [{ name: "woodlandFocus", size: 4, type: "vec4" }],
      vertex: declaration, fragment: declaration,
    };
  }

  override bindForSubMesh(buffer: UniformBuffer, scene: Scene): void {
    if (this.mode === "sun") {
      buffer.updateFloat4("woodlandFocus", 0, 0, 0, performance.now() * 0.001);
      return;
    }
    const camera = scene.activeCamera;
    const target = camera instanceof TargetCamera ? playerAnchor(camera) ?? camera.getTarget() : undefined;
    if (this.mode === "wall" && target) {
      // 墙只在角色显示平面前渐隐。沿用固定站姿中心，避免奔跑或换页时岩壁跟着闪烁。
      projectActor(this.focus, camera, target.x, target.z, .95, WALL_CLEARANCE);
      buffer.updateFloat4("woodlandFocus", this.focus.x, this.focus.y, this.focus.z, performance.now() * 0.001);
      return;
    }
    // 树冠、下垂枝叶和突出的苔石要让出整条视线，保留原来的深度范围。
    const centerY = target ? target.y - .06 : -100;
    buffer.updateFloat4("woodlandFocus", target?.x ?? 0, centerY, target?.z ?? 0, performance.now() * 0.001);
  }

  override getCustomCode(stage: string): Record<string, string> {
    // 地面原有顶点色随林冠缓慢透光。平面采样用绝对坐标，岩底、角色、投射物和战斗预警不参与。
    if (this.mode === "sun") {
      if (stage !== "vertex") return {};
      return {
        CUSTOM_VERTEX_MAIN_END: `
          #ifdef VERTEXCOLOR
            float woodlandTime = woodlandFocus.w * .46;
            vec2 soil = position.xz;
            float opening = sin(dot(soil, vec2(.67, .53)) + woodlandTime * .28)
                          + sin(dot(soil, vec2(.41,-.91)) - woodlandTime * .35);
            float sliver = sin(dot(soil, vec2(2.48, .43)) + woodlandTime)
                         + sin(dot(soil, vec2(.73,-1.96)) - woodlandTime * .72);
            float warmth = smoothstep(.22, 1.54, opening) * smoothstep(-.24, 1.52, sliver);
            vColor.rgb *= mix(vec3(.967, .981, .998), vec3(1.235, 1.143, 1.037), warmth);
          #endif
        `,
      };
    }
    const wall = this.mode === "wall";
    if (stage === "vertex") return {
      CUSTOM_VERTEX_DEFINITIONS: "varying float woodMask;",
      CUSTOM_VERTEX_UPDATE_POSITION: wall ? "woodMask = 1.;" : `
        woodMask = 0.;
        #ifdef UV1
          if (abs(uv.x - .065) < .0002 && uv.y > .03 && uv.y < .14) {
            // 2–7 是地标材质。保留近身遮挡渐隐，禁止用树梢风动拉扯石料。
            woodMask = floor(uv.y * 50. + .5);
          } else if ((uv.y > .75 && uv.x > .5 && uv.x < .75) || (uv.x < .25 && uv.y > .25 && uv.y < .5)) {
            woodMask = 1.;
          } else if (uv.y < .25 && uv.x > .25) {
            // 1–3 号是闭合冠体，按世界位置一起摆动，不随纹理坐标拉扯接缝。
            woodMask = 1.;
            float gust = sin(woodlandFocus.w * 1.26 + position.x * .51 + position.z * .36);
            positionUpdated.x += .048 * gust * smoothstep(1., 4.3, position.y);
          } else if (uv.x > .25 || uv.y > .25) {
            woodMask = 1.;
            float wind = sin(woodlandFocus.w * 1.7 + position.x * .74 + position.z * .53);
            float sway = .022 + .012 * clamp(position.y, 0., 4.);
            positionUpdated.x += wind * sway * (1. - fract(uv.y * 4.));
          } else if (uv.x > .14) {
            float phase = woodlandFocus.w + uv.x * 171.;
            positionUpdated.xyz += vec3(.19 * cos(phase), .13 * sin(1.3 * phase), .11 * sin(phase));
          } else if (uv.x < .11) {
            woodMask = 1.;
          }
        #endif
      `,
      CUSTOM_VERTEX_MAIN_END: wall ? "" : `
        #if defined(UV1) && defined(VERTEXCOLOR) && defined(VERTEXALPHA)
          if (uv.x > .14 && uv.x < .21 && uv.y < .2) {
            vColor.a *= .63 + .37 * sin(woodlandFocus.w * 2.3 + uv.x * 239.);
          }
        #endif
      `,
    };
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: "varying float woodMask;" + (wall ? "" : realmBrush),
      CUSTOM_FRAGMENT_UPDATE_DIFFUSE: wall ? "" : `
        if (woodMask > 1.5) baseColor.rgb = weftEnamel(baseColor.rgb, vPositionW, woodMask);
      `,
      // 在视线周围按像素淡出前景树叶，保留深度测试，后方植被和脚下地面不参与。
      CUSTOM_FRAGMENT_UPDATE_ALPHA: `
        if (woodMask > .5 && vPositionW.y > .12) {
          vec3 axis = normalize(vEyePosition.xyz - woodlandFocus.xyz);
          vec3 toLeaf = vPositionW - woodlandFocus.xyz;
          float front = dot(toLeaf, axis);
          float dist = length(toLeaf - front * axis);
          float opacity = ${wall
            ? "smoothstep(.1, .52, front) * (1. - smoothstep(1.02, 1.7, dist))"
            : "smoothstep(.56, 1.04, front) * (1. - smoothstep(.90, 1.31, dist))"};
          float threshold = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
          if (opacity > threshold) discard;
        }
      `,
    };
  }
}

/** 岩壁没有叶片图集，只沿用遮挡裁剪。 */
export function attachWallFade(material: StandardMaterial): void {
  if (typeof document !== "undefined" && !material.getScene().getEngine().isWebGPU) new ForestWind(material, "wall");
}

export function attachCanopyLight(material: StandardMaterial): void {
  if (typeof window === "undefined" || material.getScene().getEngine().isWebGPU) return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  new ForestWind(material, "sun");
}

/** 每个场景只绘制一次图集。粗格和微块共用，最后一个持有者释放时同步回收。 */
export function attachSprays(material: StandardMaterial): void {
  const scene = material.getScene();
  let entry = shared.get(scene);
  if (!entry) {
    const texture = atlas(scene);
    if (!texture) return;
    entry = { texture, users: 0 };
    shared.set(scene, entry);
  }
  entry.users++;
  material.diffuseTexture = entry.texture;
  material.alphaCutOff = 0.44;
  if (!scene.getEngine().isWebGPU) new ForestWind(material);
  material.onDisposeObservable.addOnce(() => {
    if (--entry.users === 0) {
      shared.delete(scene);
      entry.texture.dispose();
    }
  });
}
