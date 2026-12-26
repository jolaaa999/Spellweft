<template>
  <div ref="shelf" class="figure-shelf" :class="{ hero, showing }" @keydown="keys">
    <div v-show="!showing" class="painted"><slot /></div>

    <button v-if="actorId" type="button" class="figure-toggle" :aria-pressed="requested"
            :title="requested ? '返回原画' : '查看' + label + '的立体造型'" @click="toggle">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round"
           aria-hidden="true" focusable="false">
        <path v-if="requested" d="M3 4H21V20H3ZM4 17L10 10L14 14L17 11L21 15M15 8A1 1 0 1 0 15 8.01Z" />
        <path v-else d="M12 1L22 6.5V17.5L12 23L2 17.5V6.5ZM2 6.5L12 12L22 6.5M12 12V23M7 4L17 9" />
      </svg>
      {{ requested ? "返回原画" : "立体造型" }}
    </button>

    <div v-if="canMount" class="figure-window" :class="{ lit: showing }">
      <canvas ref="surface" :key="Number(reduced)" class="figure-canvas" :data-figure="actorId" :data-painted="readyId || undefined"
              :tabindex="showing ? 0 : -1" :aria-hidden="!showing" role="slider"
              :aria-label="label + '的立体造型，按左右键旋转，空格演示动作'" aria-orientation="horizontal"
              aria-valuemin="0" aria-valuemax="359" :aria-valuenow="degrees" :aria-valuetext="degrees + ' 度'"
              title="拖动或按左右键旋转，Home 复位，空格演示动作"
              @pointerdown="startDrag" @pointermove="rotateDrag"
              @pointerup="endDrag" @pointercancel="endDrag" @lostpointercapture="endDrag" />
    </div>
    <span v-if="showing && !hero" class="figure-hint" aria-hidden="true">拖动旋转</span>
    <div v-if="showing" class="figure-tools" role="group" :aria-label="label + '的造型操作'">
      <button type="button" aria-label="向左旋转" title="向左旋转" @click="turn(-30)">
        <svg viewBox="0 0 22 22" aria-hidden="true"><path d="M6 6L2 10L7 13M2 10C3 3 20 4 20 11C20 15 14 17 9 16" /></svg>
      </button>
      <button type="button" class="perform" :aria-pressed="reduced ? held : undefined" @click="pose">
        <svg viewBox="0 0 22 22" aria-hidden="true"><path d="M11 1Q12 10 21 11Q12 12 11 21Q10 12 1 11Q10 10 11 1ZM16 4L18 2M4 18L6 16" /></svg>
        {{ held ? "还原站姿" : hero ? "演示施法" : "演示攻击" }}
      </button>
      <button type="button" aria-label="向右旋转" title="向右旋转" @click="turn(30)">
        <svg viewBox="0 0 22 22" aria-hidden="true"><path d="M16 6L20 10L15 13M20 10C19 3 2 4 2 11C2 15 8 17 13 16" /></svg>
      </button>
    </div>
    <span v-if="actorId && (unavailable || (canMount && !showing))" class="figure-message" role="status">
      {{ unavailable ? "立体造型暂不可用，已保留原画" : "正在载入造型…" }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { hub } from "../../state/hubStore";
import { nav } from "../../state/navigation";
import { trialSession } from "../../state/trySpell";
import type { FigureStage } from "./portraitStage";

const props = defineProps<{ actorId: string; label: string; hero?: boolean }>();
const requested = defineModel<boolean>({ required: true });
const shelf = ref<HTMLDivElement>();
const surface = ref<HTMLCanvasElement>();
const inView = ref(false), awake = ref(false), reduced = ref(false);
const readyId = ref(""), held = ref(false), unavailable = ref(false);
const angle = ref(0);
const degrees = computed(() => (Math.round(angle.value) % 360 + 360) % 360);
const enabled = computed(() => !!props.actorId && requested.value && !trialSession.value && !nav.modal
  && !hub.restore.active && hub.phase !== "game" && (!hub.gameVisible || hub.session.suspended));
const canMount = computed(() => enabled.value && awake.value && inView.value);
const showing = computed(() => canMount.value && !!readyId.value);
let stage: FigureStage | undefined;
let pointer: { id: number; x: number; angle: number } | undefined;
function yaw() { return -.317 - angle.value * Math.PI / 180; }

function toggle() {
  unavailable.value = false;
  requested.value = !requested.value;
}
function fallback() {
  readyId.value = "";
  unavailable.value = true;
  requested.value = false;
}
function present() {
  if (!stage || !canMount.value) return;
  try { stage.show(props.actorId, yaw()); }
  catch { fallback(); }
}
function pose() {
  if (!showing.value) return;
  held.value = reduced.value && !held.value;
  stage?.pose(held.value);
}
function turn(change: number) {
  angle.value = (angle.value + change) % 360;
  stage?.turn(yaw());
}
function startDrag(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || !surface.value || !showing.value) return;
  surface.value.setPointerCapture(event.pointerId);
  pointer = { id: event.pointerId, x: event.clientX, angle: angle.value };
}
function rotateDrag(event: PointerEvent) {
  if (!pointer || pointer.id !== event.pointerId || !surface.value) return;
  const distance = (event.clientX - pointer.x) / Math.max(1, surface.value.clientWidth);
  turn(pointer.angle + distance * 300 - angle.value);
}
function endDrag(event: PointerEvent) {
  if (pointer?.id === event.pointerId) pointer = undefined;
}
function keys(event: KeyboardEvent) {
  if (!showing.value || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key === "ArrowLeft") turn(-15);
  else if (event.key === "ArrowRight") turn(15);
  else if (event.key === "Home") turn(-angle.value);
  else if (event.target === surface.value && event.key === "End") turn(359 - angle.value);
  else if (event.target === surface.value && event.key === "ArrowUp") turn(15);
  else if (event.target === surface.value && event.key === "ArrowDown") turn(-15);
  else if (event.target === surface.value && (event.key === " " || event.key === "Enter")) {
    if (!event.repeat) pose();
  } else return;
  event.preventDefault();
  event.stopPropagation();
}

// Nothing, including observers or the rendering module, is started by the default portrait.
watch([shelf, enabled] as const, ([root, open], _, clean) => {
  if (!root || !open) return;
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  const setMotion = () => { reduced.value = media.matches; };
  const wake = () => { awake.value = !document.hidden; };
  const sleep = () => { awake.value = false; };
  let closed = false;
  setMotion();
  wake();
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("pagehide", sleep);
  window.addEventListener("pageshow", wake);
  media.addEventListener("change", setMotion);
  const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
    const last = entries[entries.length - 1];
    if (!closed && last) inView.value = last.isIntersecting && last.intersectionRatio > 0;
  }, { threshold: [0, .01] });
  if (observer) observer.observe(root);
  else inView.value = true;
  clean(() => {
    closed = true;
    observer?.disconnect();
    document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("pagehide", sleep);
    window.removeEventListener("pageshow", wake);
    media.removeEventListener("change", setMotion);
    inView.value = awake.value = false;
  });
}, { flush: "post" });

// Unmounting the canvas invalidates a pending import and releases its specific
// gl context. A visible shelf changing page only rebinds the current puppet.
watch(surface, async (canvas, _, clean) => {
  if (!canvas) return;
  let cancelled = false;
  clean(() => {
    cancelled = true;
    const active = stage;
    stage = undefined;
    pointer = undefined;
    readyId.value = "";
    held.value = false;
    active?.dispose();
  });
  try {
    const { mountFigure } = await import("./portraitStage");
    if (cancelled || !canMount.value || canvas !== surface.value) return;
    stage = mountFigure(canvas, reduced.value, id => { readyId.value = id; }, fallback);
    present();
  } catch {
    if (!cancelled) fallback();
  }
}, { flush: "post" });

watch(() => props.actorId, () => {
  // Retain the same canvas through a direct roster switch without flashing its illustration.
  if (!canMount.value || !stage) readyId.value = "";
  unavailable.value = false;
  held.value = false;
  pointer = undefined;
  angle.value = 0;
  present();
});
</script>

<style scoped>
.figure-shelf {
  --tint: var(--aura, var(--sw-jade, #8ce1c5));
  --foot: 2px;
  --crown: 28px;
  position: absolute;
  inset: 0;
  pointer-events: none;
  container: portrait / inline-size;
}
.figure-shelf.hero {
  --tint: var(--weaver, #f0c080);
  --foot: calc(67px * var(--ui-scale, 1) + 20px);
  --crown: 33px;
}
.painted { position: absolute; inset: 0; }
.figure-shelf button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 31px;
  padding: 4px 9px;
  border: 1px solid #d7b88399;
  border-radius: 7px 3px;
  background: linear-gradient(145deg, #244652f7, #081821fa);
  box-shadow: 0 2px 8px #0004, inset 0 1px 0 #ffedbd19;
  font: 600 12px/1.3 var(--sans, sans-serif);
  color: #ffe3ab;
  white-space: nowrap;
  pointer-events: auto;
  cursor: pointer;
  touch-action: manipulation;
}
.figure-shelf button:is(:hover, :focus-visible) {
  color: #fff1c8;
  border-color: #f9da94;
  background: #214451;
}
.figure-shelf :is(button, canvas):focus-visible { outline: 2px solid #ffe79c; outline-offset: 1px; }
.figure-toggle { position: absolute; right: 4px; top: 0; z-index: 3; }
.hero .figure-toggle { top: 9px; right: 10px; }
.figure-toggle svg { width: 16px; height: 16px; }
.figure-shelf .figure-toggle[aria-pressed=true] { color: var(--tint); border-color: var(--tint); }
.figure-window {
  position: absolute;
  z-index: 1;
  inset: var(--crown) 0 calc(var(--foot) + 34px);
  opacity: 0;
  background:
    radial-gradient(ellipse at 51% 61%, color-mix(in srgb, var(--tint) 27%, transparent), transparent 67%),
    radial-gradient(ellipse at 50% 82%, #050e22aa, transparent 60%);
}
.figure-window.lit { opacity: 1; pointer-events: auto; }
.figure-canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: pan-y;
  cursor: grab;
  user-select: none;
  -webkit-user-select: none;
}
.figure-canvas:active { cursor: grabbing; }
.figure-shelf .figure-canvas:focus-visible { outline-offset: -6px; }
.figure-hint {
  position: absolute;
  top: 7px;
  left: 9px;
  color: var(--sw-paper, #f7edda);
  text-shadow: 0 1px 4px #050811;
  font: 500 12px/1.4 var(--sans, sans-serif);
}
.figure-tools {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  bottom: var(--foot);
  z-index: 3;
  display: flex;
  gap: 6px;
}
.figure-tools button:not(.perform) { width: 32px; padding: 0; border-radius: 50%; }
.figure-tools svg { width: 17px; height: 17px; stroke: currentColor; fill: none; stroke-width: 1.75; stroke-linecap: round; }
.figure-tools .perform { color: #fff0c0; border-radius: 4px 9px; }
.perform svg { color: var(--tint); }
.figure-message {
  position: absolute;
  z-index: 3;
  left: 50%;
  transform: translateX(-50%);
  bottom: var(--foot);
  display: block;
  width: max-content;
  max-width: 93%;
  padding: 5px 9px;
  border-radius: 5px;
  color: #fff1ca;
  background: #0b1e29ed;
  font: 500 12px/1.55 var(--sans, sans-serif);
}
@container portrait (max-width: 205px) {
  .figure-toggle svg, .perform svg, .figure-hint { display: none; }
  .figure-tools { gap: 4px; }
  .figure-shelf button { padding-inline: 6px; }
}
</style>
