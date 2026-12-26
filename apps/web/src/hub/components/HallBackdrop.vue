<template>
  <!--
    遗迹大厅 0.2（Visual Reboot 0.2 · 只用独立 PNG 资产）
    分层：远景背景 → 中景（拱柱/旗帜/星盘，角色只由 HubScene 绘制） → 前景（蜡烛/奥术球/地面渐隐）。
    纯展示：全程 pointer-events: none，不接管任何交互；
    档案、账号、开始/继续冒险、导航都仍然由 HubShell 原生组件渲染与响应。
    ?nohall 仅用于美术自查（对比 before/after），正常游玩不生效。
  -->
  <div v-if="visible" class="hall-backdrop" aria-hidden="true">
    <div class="hall-layer hall-far">
      <img class="hall-bg" src="/assets/art/library/backgrounds/astral-ruins-hall.png" alt="" />
      <div class="hall-vignette" />
    </div>

    <div class="hall-layer hall-mid">
      <img class="decor column-left" src="/assets/art/library/props/hub/broken-column.png" alt="" />
      <img class="decor arch-right" src="/assets/art/library/props/hub/ruin-gate.png" alt="" />
      <img class="decor banner-left" src="/assets/art/library/props/hub/banner-star.png" alt="" />
      <img class="decor banner-right" src="/assets/art/library/props/hub/banner-moon.png" alt="" />
      <img class="decor astrolabe" src="/assets/art/library/props/hub/astrolabe-circle.png" alt="" />
      <img class="decor pedestal" src="/assets/art/library/props/hub/crystal-pedestal.png" alt="" />
    </div>

    <div class="hall-layer hall-near">
      <img class="decor candle-left" src="/assets/art/library/props/hub/candle-cluster.png" alt="" />
      <img class="decor candelabra-left" src="/assets/art/library/props/hub/candelabra.png" alt="" />
      <img class="decor orb-right" src="/assets/art/library/props/hub/arcane-orb.png" alt="" />
      <img class="decor books-right" src="/assets/art/library/props/hub/magic-books.png" alt="" />
      <img class="decor hanging-star" src="/assets/art/library/props/hub/hanging-star.png" alt="" />
      <div class="near-fade" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { hallArtEnabled } from "../hallLayers";

// 美术自查开关由 hub/hallLayers.ts 统一提供，保证与 HubScene 的 SVG 舞台互斥
const visible = hallArtEnabled();
</script>

<style scoped>
.hall-backdrop {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
}

.hall-layer {
  position: absolute;
  inset: 0;
}

.hall-far { z-index: 0; }
.hall-mid { z-index: 1; }
.hall-near { z-index: 2; }

.hall-bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: 50% 42%;
  /* 背景图本身很亮，压一点亮度让立绘和 UI 文字保持对比 */
  filter: saturate(.88) brightness(.97);
}

.hall-vignette {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(120% 92% at 50% 44%, rgba(8, 5, 18, 0) 40%, rgba(8, 5, 18, 0.66) 100%),
    linear-gradient(180deg, rgba(9, 6, 18, 0.5) 0%, rgba(9, 6, 18, 0) 24%, rgba(9, 6, 18, 0.6) 100%);
}

.decor {
  position: absolute;
  pointer-events: none;
  user-select: none;
  filter: drop-shadow(0 10px 26px rgba(8, 4, 18, 0.6));
}

.column-left {
  left: -2%;
  bottom: 14%;
  width: clamp(110px, 13vw, 210px);
  opacity: 0.9;
}

.arch-right {
  right: -3%;
  bottom: 10%;
  width: clamp(110px, 13vw, 220px);
  opacity: 0.85;
}

.banner-left {
  left: 5%;
  top: 1%;
  height: clamp(120px, 22vh, 250px);
  width: auto;
}

.banner-right {
  right: 5%;
  top: 1%;
  height: clamp(120px, 22vh, 250px);
  width: auto;
}

.astrolabe {
  left: 50%;
  top: 0.5%;
  width: clamp(150px, 17vw, 300px);
  transform: translateX(-50%);
  opacity: .34;
  mix-blend-mode: screen;
}

.pedestal {
  left: 50%;
  bottom: -3%;
  width: clamp(150px, 18vw, 310px);
  transform: translateX(-50%);
  opacity: 0.95;
}

.candle-left {
  left: 4%;
  bottom: 0;
  width: clamp(58px, 6vw, 108px);
}

.candelabra-left {
  left: 16%;
  bottom: 1%;
  width: clamp(50px, 5vw, 92px);
  opacity: 0.95;
}

.orb-right {
  right: 7%;
  bottom: 3%;
  width: clamp(60px, 6vw, 110px);
}

.books-right {
  right: 17%;
  bottom: 1%;
  width: clamp(56px, 5.6vw, 100px);
  opacity: 0.95;
}

.hanging-star {
  right: 20%;
  top: -2%;
  width: clamp(50px, 5vw, 96px);
  opacity: 0.9;
}

.near-fade {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(8, 5, 16, 0) 64%, rgba(8, 5, 16, 0.5) 100%);
}
</style>
