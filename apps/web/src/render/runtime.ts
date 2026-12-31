/**
 * 游戏、试法庭和角色页的渲染入口。只注册实战、图鉴和试法庭用到的模块。
 * 纯类型导出编译后消失，射线扩展则需要显式注册供鼠标瞄准使用。
 */
export type * from "@babylonjs/core";
import "@babylonjs/core/Culling/ray.js";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder.js";
import { CreateCapsule } from "@babylonjs/core/Meshes/Builders/capsuleBuilder.js";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder.js";
import { CreateDisc } from "@babylonjs/core/Meshes/Builders/discBuilder.js";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder.js";
import { CreateIcoSphere } from "@babylonjs/core/Meshes/Builders/icoSphereBuilder.js";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder.js";
import { CreatePolyhedron } from "@babylonjs/core/Meshes/Builders/polyhedronBuilder.js";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder.js";

export { Buffer, VertexBuffer } from "@babylonjs/core/Buffers/buffer.js";
export { Camera } from "@babylonjs/core/Cameras/camera.js";
export { FreeCamera } from "@babylonjs/core/Cameras/freeCamera.js";
export { TargetCamera } from "@babylonjs/core/Cameras/targetCamera.js";
export { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo.js";
export { Constants } from "@babylonjs/core/Engines/constants.js";
export { Engine } from "@babylonjs/core/Engines/engine.js";
export { DirectionalLight } from "@babylonjs/core/Lights/directionalLight.js";
export { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight.js";
export { Material } from "@babylonjs/core/Materials/material.js";
export { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase.js";
export { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial.js";
export { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
export { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture.js";
export { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture.js";
export { Texture } from "@babylonjs/core/Materials/Textures/texture.js";
export { Color3, Color4 } from "@babylonjs/core/Maths/math.color.js";
export { Plane } from "@babylonjs/core/Maths/math.plane.js";
export { Matrix, Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector.js";
export { Viewport } from "@babylonjs/core/Maths/math.viewport.js";
export { Mesh } from "@babylonjs/core/Meshes/mesh.js";
export { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData.js";
export { SubMesh } from "@babylonjs/core/Meshes/subMesh.js";
export { TransformNode } from "@babylonjs/core/Meshes/transformNode.js";
export { Scene } from "@babylonjs/core/scene.js";
export { Sprite } from "@babylonjs/core/Sprites/sprite.js";
export { SpriteManager } from "@babylonjs/core/Sprites/spriteManager.js";

// MeshBuilder 总入口还会注册本作从未创建的几何体，按绘图调用保留所需构造器。
export const MeshBuilder = {
  CreateBox, CreateCapsule, CreateCylinder, CreateDisc, CreateGround,
  CreateIcoSphere, CreatePlane, CreatePolyhedron, CreateTorus,
};
