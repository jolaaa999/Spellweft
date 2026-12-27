<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

defineProps<{ kind: "victory" | "gameover" }>();
const emit = defineEmits<{ skip: [] }>();
const button = ref<HTMLButtonElement>();
let sent = false;

function finish() {
  if (sent) return;
  sent = true;
  emit("skip");
}
function onKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.key === "Tab") {
    event.preventDefault();
    button.value?.focus({ preventScroll: true });
    return;
  }
  if (event.key !== "Escape" && event.key !== "Enter" && event.code !== "Space") return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!event.repeat) finish();
}
function hidden() { if (document.hidden) finish(); }

onMounted(() => {
  window.addEventListener("keydown", onKey, true);
  document.addEventListener("visibilitychange", hidden);
  button.value?.focus({ preventScroll: true });
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey, true);
  document.removeEventListener("visibilitychange", hidden);
});
</script>

<template>
  <div class="ending" :class="kind" :data-finale="kind">
    <div class="caption" role="status">
      <svg aria-hidden="true" viewBox="0 0 224 30" fill="none" stroke="currentColor">
        <path d="M2 15H86L95 9l6 6-6 6-9-6m136 0H138l-9-6-6 6 6 6 9-6M100 15H124" />
        <path d="M112 1l9 14-9 14-9-14Z" class="gem"/>
        <path d="m112 8 4 7-4 7-4-7Z" fill="currentColor"/>
      </svg>
      <strong>{{ kind === "victory" ? "遗迹守卫已击败" : "织者倒下了" }}</strong>
    </div>
    <button ref="button" type="button" @click="finish" aria-label="跳过演出，查看本局战果">
      查看战果 <kbd>Esc</kbd>
    </button>
  </div>
</template>

<style scoped>
.ending {
  --edge: #ffd694; --mask: #130b1b;
  position: absolute; inset: 0; z-index: 48;
  pointer-events: auto; color: var(--edge);
  background:linear-gradient(180deg,var(--mask), transparent 13% 72%,color-mix(in srgb, var(--mask) 89%, transparent));
  font: 600 clamp(12px,1.7vh,17px)/1.4 var(--sw-body);
  text-shadow: 0 2px 8px #080d19;
  animation: settle .32s ease-out;
}
.gameover { --edge:#bfe4f3; --mask:#091927; }
.caption {
  position:absolute; bottom:6%; left:50%; transform:translateX(-50%);
  display:grid; justify-items:center; text-align:center; gap:.12em;
  font:700 clamp(19px,3.85vh,42px)/1.2 var(--serif);
  letter-spacing:.16em; text-indent:.16em; white-space:nowrap;
}
.caption svg { width:7.8em; filter:drop-shadow(0 1px 2px #080d19); }
.gem { fill:var(--mask); }
button {
  position:absolute; bottom:5%; right:3%; display:flex; gap:.7em; align-items:center;
  border:1px solid #ffc98975; border-radius:.4em; background:#0d1622cf; color:#fff4d8;
  font:inherit; padding:.46em .7em; cursor:pointer;
}
kbd { font:normal .85em/1.45 Georgia,serif; border:1px solid currentColor; border-radius:.28em; padding:0 .22em; }
button:focus-visible, button:hover { outline:2px solid var(--edge); outline-offset:2px; }
@keyframes settle { from { opacity:0 } to { opacity:1 } }
@media(max-width:680px) { button { bottom:auto; top:4%; } }
@media(prefers-reduced-motion: reduce) { .ending { animation:none; } }
</style>
