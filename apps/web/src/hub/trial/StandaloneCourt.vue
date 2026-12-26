<template>
  <div class="lobby">
    <main v-if="!trialSession" aria-labelledby="brand">
      <header>
        <div>
          <p class="kicker">SPELLWEFT　·　咒织</p>
          <h1 id="brand">共鸣试法庭</h1>
          <p>选一个流派就能开战。换下任何一项加持，观察下一发会怎样改变。</p>
        </div>
        <label>画质
          <select v-model="quality">
            <option value="high">高</option><option value="medium">中</option><option value="low">低</option>
          </select>
        </label>
      </header>
      <div class="gallery">
        <button type="button" v-for="(item,i) in bundles" :key="item.name" :data-set="i"
                :class="{ picked:chosen===item.name }" @click="enter(item.name)">
          <RewardDiagram :reward="plates[i]" :trait="gifts.get(plates[i])?.face" />
          <span v-if="chosen===item.name" class="last">上次试演</span>
          <span class="detail"><small>{{ trialHeroes.find(h=>h.id===item.characterId)?.name }}　·　{{ item.mode==="wall"?"岩壁":"群潮" }}</small>
          <strong>{{ item.name }}</strong><span>{{ item.hint }}</span></span>
        </button>
      </div>
      <footer>
        <svg viewBox="0 0 120 60" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.2">
          <circle cx="60" cy="30" r="25" stroke-dasharray="1 4" />
          <path d="M0 30h30m60 0h30M60 2 88 30 60 58 32 30Z M22 26l4 4-4 4-4-4zm76 0 4 4-4 4-4-4z"/>
          <path d="m48 42 20-20 3 3-20 20zM72 10q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8Z" fill="currentColor"/>
        </svg>
        <div><b>离线练习</b>静音试演，离场后清空。完整冒险与背包在完整版中开放。</div>
        <button @click="license">许可与署名</button>
        <button class="cta" @click="enter('')">自由组杖　→</button>
      </footer>
    </main>
    <SpellCourt v-else :session="trialSession" :quality="quality" :initial-bundle="chosen" />
  </div>
</template>
<script setup lang="ts">
import {nextTick, onMounted, ref, watch} from "vue";
import {gifts} from "../../game/draft/gifts";
import RewardDiagram from "../../ui/battleHud/RewardDiagram.vue";
import {trialSession,trySpells} from "../state/trySpell";
import {bundles,trialHeroes} from "./ensembles";
import SpellCourt from "./SpellCourt.vue";
const plates=["gift.evolution.split.icicle","gift.skill.nova","gift.wand.echo","gift.talent.bloom","gift.wand.gilt","gift.talent.lattice","gift.wand.rebound"];
const quality=ref<"low"|"medium"|"high">("high");
const chosen=ref("");
function enter(name:string) {
  chosen.value=name;
  trySpells();
}
function license() { document.querySelector<HTMLDialogElement>("#license")?.showModal(); }
watch(trialSession,async value=>{
  if (value) return;
  await nextTick();
  document.querySelector<HTMLButtonElement>(".picked, .cta")?.focus();
});
onMounted(()=>enter("鎏金星爆"));
</script>
<style>
:root {
  color-scheme: dark;
  --display: var(--sw-display);
  --serif: Georgia,"Songti SC","STSong","SimSun",serif;
  --sans: var(--sw-body);
  color: var(--sw-paper); font: 15px/1.55 var(--sans); background:var(--sw-ink);
}
body, #court { margin:0; }
*, *::after, *::before { box-sizing:border-box; }
body:has(dialog[open]) { overflow:hidden; }
button,select,input { font:inherit; border:1px solid #8ccbbc69; border-radius:5px; background:#0e2333; color:inherit; }
button,select { cursor:pointer; }
button:focus-visible,select:focus-visible,input:focus-visible { outline: 2px solid #98f4dc; outline-offset:2px; }
#license { max-width:min(94vw,960px); background:#0e2333; padding:1.6rem; border:1px solid #e3c180; }
#license form { position:sticky; top:0; text-align:right; }
#license button { padding:.45em .9em; }
#license pre { white-space:pre-wrap; overflow-wrap:anywhere; font:14px/1.6 var(--sans); }
#license::backdrop { background:#04101ae8; }
</style>
<style scoped>
.lobby {
  min-height: 100dvh;
  display: grid;
  align-items: center;
  background:
    radial-gradient(ellipse at 28% 3%,#12474780,transparent 56%),
    radial-gradient(ellipse at 90% 72%,#30225360,transparent 54%),var(--sw-ink);
}
main {
  width: min(93%,1320px);
  margin: auto;
  padding-block: clamp(20px,3dvh,55px);
  display: grid;
  grid-template-columns: repeat(4,minmax(0,1fr));
  gap: clamp(12px,1.3vw,24px);
}
header {
  grid-column: 1 / -1;
  display: flex;
  align-items: end;
  flex-wrap: wrap;
  gap: .8rem 1.6rem;
  margin-bottom: .45em;
}
header div { flex: 1 1 300px; }
header p, footer { margin: 0; color: var(--sw-muted); }
header label { font-size: .94rem; color: #bcd2d1; }
header select { margin-left: .3em; padding: .25em .8em; }
header .kicker { letter-spacing: .22em; font: bold .94em var(--serif); color: var(--sw-gold); }
h1 { margin: .1em 0; color: #fff1c9; font: 700 clamp(36px,4.45vw,72px)/1.2 var(--display); letter-spacing: .1em; }
.gallery { display: contents; }
.gallery button {
  position: relative;
  text-align: left;
  background: linear-gradient(140deg,#153440,#0c202d);
  display: flex;
  flex-direction: column;
  padding: 0;
  border-radius: 1.1em .25em;
  border-color: #c4b27c52;
  overflow: hidden;
  box-shadow: 0 8px 22px #0209134d;
}
.gallery button:is(:hover,:focus-visible), .gallery button.picked { border-color: var(--sw-gold); }
.gallery :deep(svg) { display: block; width: 100%; aspect-ratio: 2.2; border-bottom: 1px solid var(--sw-rule); }
.last {
  position: absolute;
  top: 0;
  right: .85em;
  padding: .35em .75em;
  border-radius: 0 0 7px 2px;
  color: var(--sw-ink);
  background: var(--sw-gold);
  font-size: 13px;
  font-weight: 700;
}
.detail { padding: .82em 1.1em 1em; display: grid; gap: .48em; font-size: clamp(13px,1vw,15px); color: #c6dde1; }
.detail small { color: var(--sw-jade); font-size: max(12px,.92em); }
strong { color: #ffe3af; font: 700 clamp(1.25rem,1.82vw,1.82rem) var(--display); }
footer {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: .55em;
  padding: 1em 1.5em;
  font-size: .93em;
  text-align: center;
  text-wrap: balance;
  border-block: 1px solid var(--sw-rule);
  background: radial-gradient(ellipse at top,#b68d5435,transparent 72%);
}
footer svg { width: min(76%,140px); color: var(--sw-gold); }
footer b { display: block; color: var(--sw-paper); font: 700 1.35em/1.65 var(--sw-display); }
footer button { padding: .35em .7em; color: var(--sw-jade); background: transparent; border-color: transparent; }
footer button:hover { color: var(--sw-paper); border-color: var(--sw-rule); }
footer .cta { font-size: 1rem; padding: .55em 1.4em; color: var(--sw-ink); background: var(--sw-gold); border-color: #ffdc93; font-weight: 700; }
footer .cta:hover { background: #ffe1a3; }
@media (max-width: 1010px) { main { grid-template-columns: repeat(2,minmax(0,1fr)); } }
@media (max-width: 530px) { main { grid-template-columns: 1fr; } }
@media (prefers-reduced-motion: no-preference) {
  .gallery button { transition: transform .17s var(--sw-ease), border-color .16s; }
  .gallery button:is(:hover,:focus-visible) { transform: translateY(-4px); }
  .gallery button:enabled:active { transform: translateY(-1px); }
}
</style>
