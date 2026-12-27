<template>
  <CrossingView v-if="transfer && !error" :trip="transfer" />
  <div v-else class="veil" role="status" aria-live="polite">
    <WorkshopArt item="astrolabe-large" />
    <span>S P E L L W E F T</span>
    <strong>{{ error ? "遗迹加载失败" : "正在展开遗迹" }}</strong>
    <p v-if="error">请检查网络或刷新页面重试。</p>
    <p v-else>调整法杖上的织式顺序，可以改变下一次施法。</p>
  </div>
</template>

<script setup lang="ts">
import type { Crossing } from "../../game/passage/route";
import WorkshopArt from "./WorkshopArt.vue";
import CrossingView from "./passage/CrossingView.vue";

defineProps<{ error?: Error; transfer?: Crossing }>();
</script>

<style scoped>
.veil {
  position: absolute; inset: 0; z-index: 44; display: flex; flex-direction: column;
  justify-content: center; align-items: center; gap: 12px; text-align: center;
  color: #f7dfaa; background: radial-gradient(ellipse, #161328dd, #080919fa),
    url("/assets/art/library/backgrounds/astral-ruins-hall.png") center / cover;
}
.workshop-art { width: clamp(118px, 25vh, 230px); aspect-ratio: 1; object-fit: contain; animation: float 2.8s ease-in-out infinite; }
span { font: 13px Georgia,serif; letter-spacing: .28em; }
strong { font: 600 24px var(--serif); letter-spacing: .22em; }
p { color: #c7c2dc; font-size: 14px; }
@keyframes float { 50% { transform: translateY(-7px); filter: drop-shadow(0 0 17px #a18de78a); } }
@media (prefers-reduced-motion: reduce) { .workshop-art { animation: none; } }
</style>
