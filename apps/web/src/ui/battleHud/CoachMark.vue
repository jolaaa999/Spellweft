<script setup lang="ts">
import { computed } from "vue";
import type { HudTip } from "../hud";
const props=defineProps<{tip:HudTip}>();
defineEmits<{dismiss:[];mute:[]}>();
const parts=computed(()=>props.tip.text.split(/(WASD|Shift|Esc|Tab|空格|左键|\b[FVM]\b)/));
</script>

<template>
  <aside class="tip" aria-label="冒险提示">
    <div class="tip-head">
      <svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5">
        <path d="m16 2 11 7v14l-11 7-11-7V9Z" opacity=".65"/>
        <path d="m16 6 2.5 7.5L25 16l-6.5 2.5L16 26l-2.5-7.5L7 16l6.5-2.5Z" fill="currentColor"/>
        <circle cx="16" cy="16" r="1" fill="#183538" stroke="none"/>
      </svg>
      <strong class="tip-title">{{ tip.title }}</strong>
      <button type="button" class="tip-mute" @click="$emit('mute')">跳过教学</button>
      <button type="button" class="tip-close" @click="$emit('dismiss')">关闭</button>
    </div>
    <p class="tip-text" role="status" aria-atomic="true">
      <template v-for="(part,i) in parts" :key="i"><kbd v-if="i%2">{{ part }}</kbd><template v-else>{{ part }}</template></template>
    </p>
  </aside>
</template>

<style scoped>
.tip {
  pointer-events:auto;
  width:min(100%,32rem);
  color:#f4ecd8;
  padding:.54em 1em .75em;
  background:linear-gradient(110deg,#103439fa,#091924f7 69%);
  border-radius:15px 5px 15px 5px;
  border:1px solid #b69b68;
  font-size:clamp(13px,var(--hud-small),16px);
  line-height:1.48;
}
.tip-head {display:flex;align-items:center;gap:.5em}
.tip-head svg{flex:none;width:1.7em;color:#f1c777}
.tip-title{flex:auto;color:#ffdf9b;font:600 1.18em/1.3 var(--serif-heading);letter-spacing:.06em}
.tip-text{margin:.36em 0 0;line-height:1.7;text-wrap:pretty}
kbd{
  font:600 .91em/1.4 var(--sw-body);
  display:inline-block;vertical-align:.04em;
  min-width:1.56em;padding:0 .32em;
  margin-inline:.08em;
  text-align:center;
  border-radius:4px;
  color:#baf8e4;
  background:#153f44;
  border:1px solid #558b83;
  white-space:nowrap;
}
button{
  appearance:none;background:none;color:#b9d2cf;font:inherit;font-size:.94em;cursor:pointer;
  min-height:28px;border:1px solid transparent;padding:.15em .55em;border-radius:6px;
}
.tip-close{border-color:#76928c;color:#f1eddd}
button:hover,button:focus-visible{color:#16292b;background:#ffdfa4;border-color:#fff2c7}
button:focus-visible{outline:2px solid #efbd6e;outline-offset:2px}
@media(max-width:900px),(max-height:540px){
 .tip{padding:.36em .68em .51em;max-width:calc(100vw - 26px);width:min(90vw,365px);font-size:12px}
 .tip-head{gap:.32em}
 .tip-head svg{width:1.38em}
 .tip-text{margin-top:.21em;line-height:1.5}
}
@media(prefers-reduced-motion:no-preference){
 .tip{animation:enter .21s cubic-bezier(.16,.88,.22,1)}
 @keyframes enter{from{transform:translateY(5px);opacity:.62}}
}
</style>
