<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, onUpdated, ref } from "vue";
import { dialogActions, wrapDialogTab } from "../dialogFocus";
import { ArtLibrary } from "../../game/artAssets";
import { hud, type HudMapPoi } from "../hud";
import HudMark from "./HudMark.vue";
import RegionGrid from "./RegionGrid.vue";
import ExpeditionCompass from "./ExpeditionCompass.vue";
import NearbyMap from "./NearbyMap.vue";

const props = defineProps<{ startNearby?: boolean }>();
const showNearby = ref(!!props.startNearby);
const local = computed(() => showNearby.value && !!hud.nearbyTerrain);
const target = computed(() => hud.map.pois.find(poi => poi.known && "obj." + poi.id === hud.map.trackedId));
const discoveredKinds = computed(() => [...new Set(hud.map.pois
  .filter(poi => poi.known && poi.regionId === hud.map.currentRegionId)
  .map(poi => poi.label.split(" · ")[0].replace(/\s*(?:[①-⑩]|\(\d+\))$/, "")))].join(" / "));

const emit = defineEmits<{ close: []; track: [poi: HudMapPoi] }>();

const legend = [
  ["ore", "专属矿脉"], ["ruin", "魔法遗迹"], ["vault", "封印宝库"], ["nest", "精英巢穴"],
  ["boss", "守卫遗址"], ["exit", "撤离信标"], ["spawn", "旅者营地"],
];
const dialog = ref<HTMLElement>();
const closeButton = ref<HTMLButtonElement>();
let previous: HTMLElement | null = null;

// Removing a tracked location (or walking past a nearby pin) may detach the
// focused button. Opening another modal must still be free to take focus.
function recoverFocus() {
  if (document.activeElement === document.body && dialog.value?.isConnected) {
    closeButton.value?.focus({ preventScroll: true });
  }
}
function mapTab(event: KeyboardEvent) {
  if (event.key !== "Tab" || !dialog.value || event.defaultPrevented) return;
  if (document.activeElement !== document.body && !dialog.value.contains(document.activeElement)) return;
  wrapDialogTab(event, dialogActions(dialog.value));
}
onUpdated(recoverFocus);

onMounted(() => {
  document.addEventListener("keydown", mapTab);
  previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  closeButton.value?.focus({ preventScroll: true });
});
onBeforeUnmount(() => {
  document.removeEventListener("keydown", mapTab);
  if (dialog.value?.contains(document.activeElement) && previous?.isConnected) previous.focus({ preventScroll: true });
});

function mapKeys(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    emit("close");
    return;
  }
  if (event.code === "Space" || event.key === "Shift") {
    // 空格按按钮，Shift+Tab 反向移动焦点，均不能同时触发战斗冲刺。
    event.stopPropagation();
  }
}
</script>

<template>
  <div class="map-overlay" @click.self="emit('close')">
    <section ref="dialog" class="map-panel" aria-labelledby="map-title" role="dialog" aria-modal="true" @keydown="mapKeys">
      <div class="map-head">
        <HudMark icon="compass" />
        <h2 id="map-title" class="map-title">探索地图</h2>
        <div class="map-sub">
          <span>已发现 <b>{{ hud.map.discoveredCount }}</b></span>
          <span>已完成 <b>{{ hud.map.doneCount }}</b></span>
          <span>未探明 <b>{{ hud.map.unknownCount }}</b></span>
        </div>
        <div v-if="hud.nearbyTerrain" class="map-tabs" role="group" aria-label="地图视图">
          <button type="button" :aria-pressed="!local" @click="showNearby = false">区域全图</button>
          <button type="button" :aria-pressed="local" @click="showNearby = true">附近地形</button>
        </div>
        <button ref="closeButton" type="button" class="map-close" aria-keyshortcuts="M Escape" @click="emit('close')">M 关闭</button>
      </div>
      <div class="map-body">
        <div class="atlas">
          <div v-if="local && hud.nearbyTerrain" class="terrain-sheet">
            <NearbyMap :terrain="hud.nearbyTerrain" @track="emit('track', $event)" />
            <div class="map-scale" title="地形图比例尺">5 m</div>
            <HudMark icon="star" />
          </div>
          <RegionGrid v-else-if="hud.regionMap.length" @track="emit('track', $event)" />
          <p v-else>正在绘制地图</p>
          <p class="map-help">选中地点开始追踪，再选一次取消。<strong v-if="hud.phase === 'playing'">战斗仍在继续。</strong></p>
        </div>
        <aside class="map-side">
          <div v-if="target" class="tracking">
            <HudMark icon="target" />
            <span>{{ target.label }} · {{ target.distance }}m</span>
            <button type="button" @click="target && emit('track', target)">取消追踪</button>
          </div>
          <ExpeditionCompass v-if="hud.journey" full />
          <section v-if="local" class="terrain-key" aria-label="地形图例">
            <h3>附近地形 · 直径 44 米</h3>
            <p><HudMark icon="north" /> 箭头为你的朝向，图上方对应 <kbd>W</kbd>。</p>
            <p>浅色为空地，深色为岩壁，深蓝区尚未测绘。{{ hud.biomeLabel === "forest" ? "金色沿着林间旧道。" : "" }}</p>
            <p v-if="target && target.distance > 22">金箭头指向追踪目标，沿空地绕开岩壁。</p>
          </section>
          <h3>主线目标</h3>
          <p v-if="hud.boss" class="main">
            击败{{ hud.boss.name }} · 阶段 {{ hud.boss.phase }}
            <br />生命 {{ hud.boss.hp }} / {{ hud.boss.maxHp }}
          </p>
          <p v-else-if="hud.journey" class="main">取得三枚猎印，在终战祭坛唤醒遗迹守卫。</p>
          <p v-else-if="hud.bossObjective" class="main">
            {{ hud.bossObjective.title }}
            <template v-if="hud.bossObjective.state === 'unknown'"> · 尚未定位</template>
            <template v-else-if="hud.bossObjective.state === 'done'"> · 已击败</template>
          </p>
          <p v-else>此地没有守卫巢穴</p>
          <h3>{{ hud.regionLabel }}</h3>
          <dl class="map-traits">
            <dt>特产</dt><dd>{{ hud.map.currentResources.join(" / ") || "—" }}</dd>
            <dt>已知地点</dt><dd>{{ discoveredKinds || "—" }}</dd>
            <dt>敌人</dt><dd>{{ hud.map.currentEnemies.join(" / ") || "—" }}</dd>
          </dl>
          <h3>图例</h3>
          <ul class="map-legend">
            <li v-for="[kind, label] in legend" :key="kind"><img alt="" width="17" height="17" :src="ArtLibrary.poiIconUrl(kind)" />{{ label }}</li>
            <li v-if="!local"><HudMark icon="compass" />未探明方位</li>
            <li v-else><HudMark icon="north" />当前位置</li>
          </ul>
          <h3>最近的目标</h3>
          <ul class="map-near">
            <li v-if="!hud.map.nearest.length">还没发现地点，先四处走走</li>
            <li v-for="poi in hud.map.nearest" :key="poi.id">
              <button type="button" :aria-pressed="hud.map.trackedId === 'obj.' + poi.id" @click="emit('track', poi)">
                <span>{{ poi.label }}{{ poi.done ? " · 已完成" : "" }}</span>
                <small>{{ poi.distance }}m</small>
              </button>
            </li>
          </ul>
        </aside>
      </div>
    </section>
  </div>
</template>

<style scoped>
.map-overlay {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: grid;
  place-items: center;
  padding: 3vh 3vw;
  background: #020e14af;
  pointer-events: auto;
}
.map-panel {
  width: min(100%, 1060px, calc(80dvh + 382px));
  box-sizing: border-box;
  max-height: 94dvh;
  background:
    radial-gradient(ellipse at 12% 20%, #37747040, transparent 65%),
    linear-gradient(125deg, var(--sw-slate), var(--sw-ink));
  box-shadow: 0 12px 48px #0009, inset 0 0 0 4px #0e201f, inset 0 0 0 5px #dab7783b;
  border: 1px solid #e0c083ad;
  border-radius: 20px 5px;
  color: #e2efe8;
  padding: clamp(12px, 1.5vw, 25px);
  font-size: clamp(13px, calc(var(--hud-small) * 1.08), 16px);
  line-height: 1.48;
  overflow-y: auto;
  scrollbar-color: #9e966c #0c2121;
}
.map-head {
  display: flex;
  gap: 1em;
  align-items: center;
  padding-bottom: .86em;
  border-bottom: 1px solid #e5c17644;
}
.map-head .rune { color: var(--brass); font-size: 2.2em; }
.map-title { color: var(--ivory); font: 600 1.68em/1.2 var(--display); margin: 0; white-space: nowrap; }
.map-sub {
  display: flex;
  flex-wrap: wrap;
  gap: .12em 1em;
  flex: 1;
  color: var(--sw-muted);
  font-variant-numeric: tabular-nums;
}
.map-sub span { white-space: nowrap; }
.map-sub b { font: 700 1.16em var(--serif); color: var(--ivory); }
.map-sub span:nth-child(2) b { color: var(--mint); }
.map-close, .map-near button, .map-tabs button, .tracking button {
  border: 1px solid #c5a87673;
  padding: .37em .7em;
  background: #efd39a0e;
  color: var(--ivory);
  font: inherit;
  min-height: 2.45em;
  cursor: pointer;
  border-radius: 3px;
}
.map-tabs { display: flex; flex: none; column-gap: 3px; }
.map-tabs button { font-weight: 600; white-space: nowrap; }
.map-tabs button[aria-pressed="true"] {
  border-color: #f3d48e;
  background: linear-gradient(180deg, #e2bf7c, #bd995f);
  box-shadow: inset 0 0 0 2px #654a2b55;
  color: #14251f;
}
.map-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) min(37vw, 326px);
  gap: 1.8em;
  margin-top: 1em;
}
.atlas { width: 100%; max-width: 69dvh; min-width: 0; align-self: center; justify-self: center; text-align: center; }
.terrain-sheet { position: relative; }
.terrain-sheet > .rune { position: absolute; right: 1%; bottom: 1%; opacity: .54; font-size: 2em; color: var(--brass); }
.map-scale {
  position: absolute;
  width: calc(94% * 5 / 44);
  left: 1%;
  bottom: 2%;
  color: var(--ivory);
  font: 600 11px/1.3 var(--serif);
  white-space: nowrap;
}
.map-scale::after {
  content: "";
  display: block;
  height: 5px;
  border: solid var(--brass);
  border-width: 0 1px 2px;
}
.map-help { color: #c6dbd2; margin: .8em 0 0; text-wrap: balance; }
.map-help strong { color: var(--brass); font-weight: 600; }
.map-side .tracking {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: .45em;
  margin-bottom: .7em;
  padding: .5em .1em .6em;
  color: var(--mint);
  border-bottom: 1px solid #ceb7834b;
}
.tracking .rune { font-size: 1.4em; color: #ffdc75; }
.tracking button { padding: .3em .42em; white-space: nowrap; }
.terrain-key { padding-bottom: .65em; border-bottom: 1px solid #ceb7834b; }
.terrain-key .rune { display: inline; width: 1.1em; height: 1.1em; vertical-align: text-bottom; }
.map-side .terrain-key p { color: #c2dbd0; margin-top: .36em; }
.terrain-key kbd { color: var(--ivory); }
.map-side {
  max-height: min(72dvh, calc(94dvh - 8em));
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-gutter: stable;
  padding: 0 .85em 0 1.2em;
  border-left: 1px solid var(--sw-rule);
  scroll-padding: .35em;
}
.map-side h3 { margin: 1em 0 .4em; color: var(--brass); font: 600 1.17em/1.4 var(--display); }
.map-side h3:first-child, .map-side p { margin: 0; }
.map-side .main { color: var(--mint); margin-top: .45em; }
.map-traits { display: grid; grid-template-columns: auto 1fr; gap: .26em 1em; margin: 0; }
.map-traits dt { color: #a3bdb2; }
.map-traits dd { margin: 0; }
.map-near, .map-legend { margin: 0; padding: 0; list-style: none; }
.map-legend { display: grid; grid-template-columns: 1fr 1fr; gap: .28em; }
.map-legend li { display: flex; align-items: center; gap: .4em; }
.map-legend .rune { color: var(--brass); font-size: 17px; }
.map-near button {
  display: flex;
  width: 100%;
  gap: .55em;
  justify-content: space-between;
  align-items: center;
  padding-inline: .46em;
  border: 0;
  border-bottom: 1px solid #d8bb7330;
  border-left: 3px solid transparent;
  background: transparent;
  text-align: left;
}
.map-near button[aria-pressed="true"] { color: var(--brass); background: #c4ac6221; border-left-color: var(--brass); }
.map-near button[aria-pressed="true"] span::before { content: "◆ "; }
.map-near small { color: var(--mint); font-size: 1em; }
button:hover { box-shadow: inset 0 0 0 1px var(--mint); }
button:focus-visible { outline: 2px solid var(--mint); outline-offset: 1px; }
button:active { box-shadow: inset 0 0 8px #e7f1b44f; }
@media (max-width: 920px), (max-height: 625px) {
  .map-panel { font-size: 13px; }
  .map-side { padding-inline: .75em .4em; }
  .map-sub { gap: .15em .5em; }
  .map-head { gap: .75em; }
  .map-head > .rune { display: none; }
  .map-tabs button { padding-inline: .5em; }
  .map-head .map-title { font-size: 1.36em; }
}
@media (max-height: 570px) and (min-width: 601px) {
  .map-head { padding-bottom: .6em; }
  .map-body { grid-template-columns: minmax(0, 1fr) min(43vw, 280px); margin-top: .65em; gap: 1em; }
  .atlas { max-width: min(100%, max(195px, calc(91vh - 111px))); }
  .map-help { margin-top: .5em; font-size: .92em; }
  .map-side { max-height: calc(94dvh - 90px); }
  .map-legend { column-gap: .2em; }
  .map-head .map-sub { font-size: .94em; }
}
@media (max-width: 600px) {
  .map-body { grid-template-columns: 1fr; }
  .map-side { max-height: none; border: none; padding: .6em .35em; }
  .map-head { flex-wrap: wrap; }
  .map-sub { order: 5; flex-basis: 100%; }
  .map-close { margin-left: auto; }
  .map-tabs { font-size: .95em; }
  .map-head .map-title { font-size: 1.25em; }
  .map-head { gap: .4em; }
  .map-sub { font-size: .95em; }
}
</style>
