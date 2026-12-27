<script setup lang="ts">
import { computed } from "vue";
import { hud } from "../hud";

const fraction = computed(() => Math.max(0, Math.min(1, (hud.eclipse?.remaining ?? 0) / (hud.eclipse?.duration ?? 1))));
</script>

<template>
  <div v-if="hud.eclipse" class="eclipse-tell" :class="{ danger: hud.eclipse.danger }"
       data-hazard-note="eclipse">
    <svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.7">
      <circle cx="16" cy="16" r="13" opacity=".38" />
      <circle v-if="hud.eclipse.danger" cx="16" cy="16" r="13" pathLength="1"
              stroke-dasharray="1" :stroke-dashoffset="1 - fraction" transform="rotate(-90 16 16)" />
      <path d="M16 5 20 12 26 16 20 20 16 27 12 20 6 16 12 12Z" fill="currentColor" fill-opacity=".17" />
      <path d="M16 11v6m0 2v2" stroke-width="2.4" />
    </svg>
    <span role="status"><b>{{ hud.eclipse.name }}</b>　{{ hud.eclipse.hint }}</span>
    <time v-if="hud.eclipse.danger">{{ (Math.ceil(hud.eclipse.remaining*10)/10).toFixed(1) }}s</time>
  </div>
</template>

<style scoped>
.eclipse-tell {
  display:flex; align-items:center; justify-content:center; gap:.55em;
  padding:.29em 1.4em; color:#bbffe0; line-height:1.44; max-width:100%;
  box-sizing:border-box; background:linear-gradient(90deg,transparent,#0a3030f0 8% 92%,transparent);
  font-weight:600; text-shadow:0 1px 3px #08050e;
}
.eclipse-tell.danger { color:#ffe5bc; background:linear-gradient(90deg,transparent,#641a31f5 8% 92%,transparent); }
svg { width:1.55em; height:1.55em; flex:none; }
.danger svg, b { color: #ffdb8c; }
time { min-width:2.5em; color:white; font-variant-numeric:tabular-nums; }
@media(max-height:560px){.eclipse-tell { font-size:12px; padding:.22em .8em; }}
</style>
