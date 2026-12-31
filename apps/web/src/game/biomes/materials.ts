import { Color3, DynamicTexture, StandardMaterial, Texture, type Scene } from "../../render/runtime";
import type { Region, Surface } from "../biomeSurface";
import { attachWallFade } from "../forestSprays";
import { lightReceiver } from "../visual/folio/lanterns";
import { paintTile, type Layer } from "./paint";
import { addStrata } from "./strata";
import { attachWash } from "./wash";

type Skin = Record<Layer, StandardMaterial>;

function paint(scene: Scene, style: Surface, layer: Layer, canvas: HTMLCanvasElement, g: CanvasRenderingContext2D) {
  const wall = layer === "wall";
  canvas.width = layer === "crest" ? 256 : 512;
  canvas.height = wall ? 128 : canvas.width;
  if (layer === "crest") g.scale(0.5, 0.5);
  paintTile(style, layer, (color, opacity, points) => {
    g.fillStyle = color;
    g.globalAlpha = opacity;
    g.beginPath();
    for (const [x, y] of points) g.lineTo(x, y);
    g.closePath();
    g.fill();
  });
  const id = "biome." + style.id + "." + layer;
  const map = new DynamicTexture(id, canvas, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  map.wrapU = Texture.WRAP_ADDRESSMODE;
  map.wrapV = wall ? Texture.CLAMP_ADDRESSMODE : Texture.WRAP_ADDRESSMODE;
  map.anisotropicFilteringLevel = 4;
  map.update(false);
  addStrata(scene, style.id, layer, g, map);
  const material = new StandardMaterial("mat." + id, scene);
  material.diffuseTexture = map;
  // 主光和天空光仍然来自场景。降低侧壁背光补偿以保留凹槽，冰层有一道稍窄的反光。
  const gain = wall ? 1.52 : 0.92;
  material.diffuseColor = new Color3(gain, gain, gain);
  material.emissiveColor = wall ? new Color3(0.095, 0.094, 0.13) : Color3.Black();
  material.specularColor = style.id === "ice" ? new Color3(0.14, 0.18, 0.22) : new Color3(0.04, 0.04, 0.05);
  material.specularPower = style.id === "ice" ? 38 : 17;
  if (layer !== "ground") attachWallFade(material);
  attachWash(material, layer);
  lightReceiver(material);
  return material;
}

/** 由 WorldTerrainView 持有。每种地貌在第一次经过时绘一次，粗格、开挖后的微格与回程共用。 */
export class BiomeMaterials {
  private readonly skins = new Map<Region, Skin>();

  for(scene: Scene, style: Surface): Skin | undefined {
    if (typeof document === "undefined") return;
    const existing = this.skins.get(style.id);
    if (existing) return existing;
    const canvases = Array.from({ length: 3 }, () => document.createElement("canvas"));
    const [base, top, side] = canvases.map(canvas => canvas.getContext("2d"));
    if (!base || !top || !side) return;
    const skin = {
      ground: paint(scene, style, "ground", canvases[0], base),
      crest: paint(scene, style, "crest", canvases[1], top),
      wall: paint(scene, style, "wall", canvases[2], side),
    };
    this.skins.set(style.id, skin);
    return skin;
  }

  *materials(): Iterable<StandardMaterial> {
    for (const skin of this.skins.values()) {
      yield skin.ground;
      yield skin.crest;
      yield skin.wall;
    }
  }

  dispose(): void {
    for (const material of this.materials()) {
      material.diffuseTexture?.dispose();
      material.dispose();
    }
    this.skins.clear();
  }
}
