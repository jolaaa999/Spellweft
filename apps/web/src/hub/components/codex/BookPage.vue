<template>
  <HubShell>
    <template #backdrop><PageBackdrop /><div class="codex-sky" aria-hidden="true" /></template>
    <div :class="['page', 'codex-page', mode]">
      <header class="page-head">
        <div class="page-head-main">
          <button type="button" class="back-btn" aria-label="返回" @click="goBack"><HubIcon name="back" :size="18" /></button>
          <div class="page-titles"><h1>{{ title }}</h1></div>
        </div>
        <nav class="book-nav" :class="{ 'journal-links': root === '/journal' }"
             :aria-label="title" @keydown="focusChoice($event, 'button', 'row')">
          <button v-for="[slug, label] in tabs" :key="slug" :aria-current="mode === slug ? 'page' : undefined"
                  @click="turnPage($event, slug)">{{ label }}</button>
        </nav>
      </header>
      <div :key="mode" class="book-spread"><slot /></div>
    </div>
  </HubShell>
</template>

<script setup lang="ts">
import { nextTick } from "vue";
import { focusChoice } from "./choiceKeys";
import HubIcon from "../HubIcon.vue";
import HubShell from "../HubShell.vue";
import PageBackdrop from "../PageBackdrop.vue";
import { goBack, navigateTo } from "../../state/navigation";
const props = defineProps<{ title: string; root: string; mode: string; tabs: string[][] }>();

function turnPage(event: MouseEvent, slug: string) {
  const host = (event.currentTarget as HTMLElement).closest(".hub-root");
  navigateTo(props.root + (slug === "index" ? "" : "/" + slug));
  // App 以路径为 key 重建书页。键盘翻页后在新页签继续左右移焦。
  if (event.detail === 0) void nextTick(() => {
    host?.querySelector<HTMLButtonElement>('.book-nav [aria-current="page"]')?.focus({ preventScroll: true });
  });
}
</script>

<style scoped>
.codex-sky {
  position: absolute; inset: 0; pointer-events: none;
  background: radial-gradient(ellipse at 32% 20%, #20524880, #0d1e26a3 60%, #08101dd9);
}
.codex-page {
  --jade: var(--sw-jade, #8ce1c5);
  --mist: var(--muted);
  --seam: var(--line-soft);
  --padding: clamp(15px, 1.85vw, 32px);
  font-size: calc(clamp(13px, 1.04vw, 16px) * var(--ui-scale, 1));
  font-variant-numeric: tabular-nums;
}
.codex-page .page-head { align-items: center; flex-wrap: wrap; gap: 8px; border: 0; }
.codex-page .page-titles h1 { font-size: 1.86em; }
.book-nav { display: flex; flex-wrap: wrap; gap: 4px; }
.book-nav button {
  position: relative; background: transparent; border: 0; border-bottom: 2px solid transparent;
  color: var(--mist); cursor: pointer; padding: .6em clamp(9px, 1.3vw, 23px);
}
.book-nav button:hover, .book-nav button[aria-current] {
  color: var(--gold-bright); border-color: var(--gold); background: linear-gradient(transparent, #dbaf5417);
}
.book-nav button[aria-current]::after {
  content: ""; position: absolute; left: calc(50% - 3px); bottom: -4px; width: 6px; height: 6px;
  transform: rotate(45deg); background: var(--gold); box-shadow: 0 0 0 2px #122832;
}
.book-spread {
  display: flex; min-height: 0; flex: 1;
  border-block: 1px solid var(--line-gold);
  background:
    radial-gradient(ellipse at 48% 0, #42656556, transparent 46%),
    linear-gradient(102deg, #0a1a24ed, #15313add 55%, #091d29f2);
}
.book-spread :deep(:is(.ribbon, .leaf, .margin-notes)) {
  overflow: auto; padding: var(--padding); min-width: 0;
}
.book-spread :deep(.ribbon) {
  flex: 0 0 clamp(194px, 22%, 340px);
  background: linear-gradient(90deg, #08171f75, #0b242b30 91%, #07151e80);
  border-right: 1px solid var(--line);
}
.book-spread :deep(.leaf) {
  flex: 1;
  background:
    repeating-linear-gradient(117deg, #f2e1ae04 0 1px, transparent 1px 9px),
    linear-gradient(90deg, #f6cf8f06, transparent 15%, transparent 92%, #050e1533);
}
.book-spread :deep(.margin-notes) {
  flex: 0 0 clamp(240px, 29%, 440px);
  border-left: 1px solid var(--line);
  background: radial-gradient(ellipse at 84% 6%, #3472692b, transparent 55%), #071a2352;
}
.codex-page :deep(:where(h2, h3, p)) { margin: 0; }
.codex-page :deep(:where(h2, h3)) { font-family: var(--display); letter-spacing: .07em; color: var(--gold-bright); }
.codex-page :deep(:where(h2)) { font-size: 1.73em; }
.codex-page :deep(:where(h3)) { font-size: 1.3em; }
.codex-page :deep(:where(p)) { line-height: 1.8; color: var(--mist); text-wrap: pretty; }
.codex-page :deep(:where(small)) { color: var(--mist); font-size: .91em; }
.codex-page :deep(.jade) { color: var(--jade); }
.codex-page :deep(.ribbon h3) { margin-bottom: .68em; }
.codex-page :deep(.book-item) {
  padding: .88em .72em; display: flex; width: 100%; gap: .72em; align-items: center; cursor: pointer;
  text-align: left; color: var(--text); background: transparent; border: 0; border-bottom: 1px solid var(--seam);
}
.codex-page :deep(.book-item:hover) { background-color: #8ce1c50e; color: var(--jade); }
.codex-page :deep(.book-item[aria-pressed=true]) {
  color: var(--jade); background: linear-gradient(105deg, #317c6863, #18476414);
  box-shadow: inset 2px 0 var(--jade);
}
.codex-page :deep(.book-item :is(img, .workshop-art)) { width: 2.75em; height: 2.75em; flex: none; object-fit: contain; }
.codex-page :deep(.book-item strong) { display: block; font: 600 1.14em/1.4 var(--display); letter-spacing: .025em; }
.codex-page :deep(.book-item small) { display: block; margin-top: .18em; }
.codex-page :deep(.book-item :is(.hub-icon, .trailing)) { margin-left: auto; flex: none; }
.codex-page :deep(.book-lead) {
  display: flex; min-height: clamp(105px, 16vh, 190px); align-items: center; gap: var(--padding);
  border-bottom: 1px solid var(--line-gold); padding-bottom: .9em; margin-bottom: 1em;
  background: radial-gradient(ellipse at 10% 60%, #7c8d7d30, transparent 66%);
}
.codex-page :deep(.book-lead > :is(img, .workshop-art)) {
  flex: none; width: 29%; max-width: 172px; height: clamp(84px, 15vh, 165px);
  object-fit: contain; filter: drop-shadow(0 6px 7px #0513227a);
}
.codex-page :deep(.book-lead p) { margin-top: .43em; }
.codex-page :deep(.book-line) {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .45em .9em;
  padding: .74em 0; border-bottom: 1px solid var(--seam);
}
.codex-page :deep(.book-line b) { color: var(--jade); font-weight: 500; }
.codex-page :deep(.book-line .gbtn) { margin: 0; }
.codex-page :deep(:is(.gbtn, .spaced)) { margin-top: 1.16em; }
.codex-page :deep(.gbtn) { min-height: 39px; }
.codex-page :deep(.leaf > .gbtn:not(:last-child)) { margin-inline-end: .75em; }
.codex-page :deep(.chapter-art) { display: block; width: 75%; height: clamp(100px, 17vh, 200px); margin: 0 auto 1.2em; }
.codex-page :deep(:is(.leaf, .margin-notes):focus-visible) { outline: 1px solid var(--jade); outline-offset: -2px; }
@media (max-width: 980px) {
  .codex-page { --padding: 12px; }
  .book-spread :deep(.ribbon) { flex-basis: 22%; }
  .book-spread :deep(.margin-notes) { flex-basis: 29%; }
  .codex-page :deep(.book-item) { padding: .7em .46em; gap: .45em; }
  .codex-page :deep(.book-item :is(img, .workshop-art)) { width: 2.25em; height: 2.25em; }
  .codex-page :deep(.book-lead) { min-height: 0; }
  .book-nav button { padding: .5em .72em; }
}
@media (max-width: 920px) {
  .bestiary .book-spread { display: block; overflow: auto; }
  .book-nav.journal-links { gap: 1px; }
  .book-nav.journal-links button { padding-inline: .5em; }
}
@media (max-width: 760px) {
  .book-spread { display: block; overflow: auto; }
  .book-spread :deep(.leaf), .book-spread :deep(.margin-notes) { overflow: visible; }
  .book-spread :deep(.ribbon) { max-height: min(44vh, 260px); border-right: 0; border-bottom: 1px solid var(--line); }
  .book-spread :deep(.margin-notes) { border-left: 0; border-top: 1px solid var(--seam); }
  .book-nav { gap: 0; }
  .book-nav button { padding: .45em .5em; }
}
</style>
