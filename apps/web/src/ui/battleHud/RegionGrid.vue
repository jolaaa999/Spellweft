<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from "vue";
import { routeIcon } from "./expeditionInk";
import { ArtLibrary } from "../../game/artAssets";
import { hud, type HudMapPoi } from "../hud";
import { pointLayout, regionLayout, rumorDirection } from "./cartography";
import { placeMarkers, type MarkPosition } from "./placeMarkers";

const props = defineProps<{ mini?: boolean }>();
const emit = defineEmits<{ track: [poi: HudMapPoi] }>();

const colors: Record<string, string> = {
  forest: "#235e4c", ruins: "#806447", mine: "#8c4c32",
  fungal: "#653d85", ice: "#21698a", abyss: "#832845",
};
const marker: Record<string, string> = {
  ore_vein: "ore", arcane_ruin: "ruin", hidden_vault: "vault", elite_nest: "nest",
  boss_lair: "boss", extraction: "exit", spawn: "spawn",
};

const size = computed(() => Math.max(1, hud.regionMapWidth));
const grid = computed(() => {
  const tracks = "repeat(" + size.value + ", minmax(0, 1fr))";
  return { gridTemplateColumns: tracks, gridTemplateRows: tracks };
});

const board = ref<HTMLElement>();
const side = ref(props.mini ? 40 : 136);
let observer: ResizeObserver | undefined;
// 只在画布尺寸或格网发生变化时量一次格子，避免每个战斗 Tick 强制布局。
function measure() {
  const width = board.value?.querySelector<HTMLElement>("[data-region]")?.clientWidth;
  if (width) side.value = width;
}
onMounted(() => {
  measure();
  if (board.value && typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(measure);
    observer.observe(board.value);
  }
});
watch(size, measure, { flush: "post" });
onBeforeUnmount(() => observer?.disconnect());

function markerView(poi: HudMapPoi, position: MarkPosition) {
  const kind = marker[poi.kind];
  const dx = position.x - position.anchorX, dy = position.y - position.anchorY;
  return {
    poi,
    kind: "poi-" + (kind ?? "other"),
    tracked: hud.map.trackedId === "obj." + poi.id,
    title: poi.label + (poi.done ? " · 已完成" : ""),
    leader: Math.hypot(dx, dy) >= .5 ? position : null,
    style: {
      ...pointLayout(poi),
      "--dot": position.diameter + "px",
      "--dx": dx + "px",
      "--dy": dy + "px",
      backgroundImage: routeIcon(poi.kind) ?? (kind ? "url(" + ArtLibrary.poiIconUrl(kind) + ")" : undefined),
    },
  };
}

// 位置布局只与探明集合、锚点和格宽有关。玩家走动、距离排序、完成状态刷新时复用。
const cache = new Map<number, { signature: string; markers: Map<string, MarkPosition> }>();
const cells = computed(() => {
  const groups = new Map<number, HudMapPoi[]>();
  for (const poi of hud.map.pois) {
    const key = poi.gz * size.value + poi.gx;
    const bucket = groups.get(key) ?? [];
    bucket.push(poi);
    groups.set(key, bucket);
  }
  return hud.regionMap.map(cell => {
    const key = cell.gz * size.value + cell.gx;
    const pois = cell.visited ? groups.get(key) ?? [] : [];
    const known = pois.filter(p => p.known);
    const unknown = pois.filter(p => !p.known);
    const directions = [...new Set(unknown.map(rumorDirection))].join("、");
    const hint = unknown.length ? "未探明 " + unknown.length + " · " + directions : "";
    const signature = side.value + "/" + !!hint + "/" + known.map(p => p.id + ":" + p.fx + ":" + p.fz).sort().join("|");
    let saved = cache.get(key);
    if (saved?.signature !== signature) {
      saved = { signature, markers: placeMarkers(known, side.value, !!props.mini, !!hint) };
      cache.set(key, saved);
    }
    const positions = saved.markers;
    return {
      ...cell, hint,
      points: known.map(poi => markerView(poi, positions.get(poi.id)!)),
      style: {
        ...regionLayout(cell, size.value),
        "--biome": cell.visited ? colors[cell.biome] : undefined,
      },
    };
  });
});
</script>

<template>
  <div ref="board" :class="mini ? 'region-map-grid' : 'map-grid'" :style="grid" role="group" aria-label="区域和地点">
    <svg class="rose" viewBox="0 0 200 200" fill="none" stroke="currentColor" aria-hidden="true">
      <circle cx="100" cy="100" r="91" />
      <circle cx="100" cy="100" r="88" stroke-dasharray="1 5" stroke-width="4"/>
      <circle cx="100" cy="100" r="74" />
      <path d="M1 100 100 1l99 99-99 99Z M0 100h200M100 0v200M12 12l176 176M188 12 12 188" />
    </svg>
    <div
      v-for="cell in cells" :key="cell.gx + '-' + cell.gz" data-region
      :class="[mini ? 'region-cell' : 'map-cell', { visited: cell.visited, current: cell.current }]"
      :style="cell.style" :aria-current="cell.current ? 'location' : undefined"
      :title="cell.visited ? cell.label + ' · 发现 ' + cell.discovered + ' / 采集 ' + cell.cleared + ' ' + cell.hint : '未探索区域'"
    >
      <!-- 只在已知区域压印群系图案。它不表示地形或地标，也不接收交互。 -->
      <svg v-if="!mini && cell.visited" class="region-seal" viewBox="0 0 112 86" fill="none"
           stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
        <path d="M11 68Q27 59 48 64T100 66M23 74q12-6 27-3t38 1"/>
        <path d="M21 59a37 37 0 1 1 70 0" opacity=".63" stroke-dasharray="2 3"/>
        <g v-if="cell.biome === 'forest'">
          <path d="M55 7 42 30l7-3-15 18 10-3-15 17q24 5 48-1L65 43l10 2-14-18 7 3Z"/>
          <path d="M56 31v34m-10-28 10 7 7-7M42 50l14 6 14-7M41 27 31 12 19 37l7-2-13 17h18M73 34l11-18 11 19-5-1 13 20H81"/>
        </g>
        <g v-else-if="cell.biome === 'mine'">
          <path d="M9 59 29 30l6 8L59 8l17 28 7-8 19 31M39 34l15-2 9-9 5 10"/>
          <path d="m39 62 9-19 8-3 8 3 10 20M47 62l5-14h8l5 15M23 49l7-10M86 40l8 13"/>
        </g>
        <g v-else-if="cell.biome === 'ruins'">
          <path d="M20 64V27L54 9l12 6-4 6 8 4 4-6 17 9v36m-8 0V33H29v30m10 0V48a17 17 0 0 1 34 0v16"/>
          <path d="M16 27h36m20 0h23M46 63V48a10 10 0 1 1 20 0v15M20 44h9m54 8h8M53 17l5 5-5 4-5-4Z"/>
        </g>
        <g v-else-if="cell.biome === 'fungal'">
          <path d="M21 32q30-49 63-4 7 13-31 11T21 32ZM49 40q5 12-7 23m17-24q-3 17 11 23M19 34q29-8 65-4"/>
          <path d="M11 52q8-18 29-3 4 7-15 6T11 52Zm15 4-3 8m10-9 3 9M73 48q8-18 26-4 9 10-12 9t-14-5Zm12 5-4 8"/>
          <circle cx="42" cy="20" r="3.5"/><circle cx="63" cy="18" r="5"/>
        </g>
        <g v-else-if="cell.biome === 'ice'">
          <path d="M54 63 38 28 58 5l13 26-17 32Z M58 5l-1 28-3 30M38 28l19 5 14-2"/>
          <path d="M41 63 22 50l-7-21 19 6 7 28ZM15 29l26 34m23 0 14-27 18-7-6 23-26 11Zm32-34L64 63"/>
        </g>
        <g v-else>
          <path d="M16 59q19-15 23-38L54 4l16 17q7 27 27 38M30 53q22-3 26-21 6 18 25 21M56 33V12"/>
          <path d="M29 17 18 29l10 6M79 14l14 10-8 8M48 63l8-13 10 13"/>
        </g>
      </svg>
      <span v-if="!cell.visited" class="region-unknown">{{ mini ? '·' : '未探索' }}</span>
      <span v-else-if="!mini" class="map-cell-name">
        {{ cell.label }}<small v-if="cell.hint">{{ cell.hint }}</small>
      </span>
      <svg v-if="cell.points.some(item => item.leader)" class="leaders" :viewBox="'0 0 ' + side + ' ' + side" aria-hidden="true">
        <template v-for="item in cell.points" :key="item.poi.id">
          <g v-if="item.leader">
            <line :x1="item.leader.anchorX" :y1="item.leader.anchorY" :x2="item.leader.x" :y2="item.leader.y" />
            <circle :cx="item.leader.anchorX" :cy="item.leader.anchorY" :r="mini ? .9 : 2.4" />
          </g>
        </template>
      </svg>
      <template v-for="item in cell.points" :key="item.poi.id">
        <button
          v-if="!mini" type="button" class="map-poi clickable"
          :class="[item.kind, { done: item.poi.done, tracked: item.tracked }]" :style="item.style"
          :aria-label="(item.tracked ? '取消追踪' : '追踪') + item.poi.label"
          :aria-pressed="item.tracked" :title="item.title + (item.tracked ? ' · 取消追踪' : ' · 点击追踪')"
          @click.stop="emit('track', item.poi)"
        />
        <span
          v-else class="poi-dot"
          :class="[item.kind, { done: item.poi.done, tracked: item.tracked }]"
          :style="item.style" :title="item.title"
        ></span>
      </template>
    </div>
  </div>
</template>

<style scoped>
.rose, .leaders {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  color: #e7bb755c;
  pointer-events: none;
}
.leaders { z-index: 1; stroke: var(--brass); stroke-width: 1.1; fill: #fff4ce; }
.rose { opacity: .9; }
.map-cell-name small { display: block; font-size: max(11px,.9em); color: #f0deb6; }
.region-map-grid,
.map-grid {
  position: relative;
  display: grid;
  gap: 3px;
  width: 100%;
  min-height: 0;
  aspect-ratio: 1;
  background: radial-gradient(ellipse at center, #37564c48, transparent 75%);
}
.map-grid { gap: clamp(4px, .5vw, 8px); filter: drop-shadow(0 5px 10px #020d1577); }
.map-cell,
.region-cell {
  --biome: #142c31b8;
  min-width: 0;
  display: grid;
  place-items: center;
  color: #99bcb6;
  background: radial-gradient(ellipse at 55% 20%, #bad8b21a, transparent 82%), var(--biome);
  border: 1px solid #93beb126;
  border-radius: 2px;
}
.map-cell {
  font-size: var(--hud-small);
  background-image:
    radial-gradient(ellipse at 30% 20%, #eee1ac26, transparent 75%),
    linear-gradient(120deg, transparent 50%, #0b1f2b35);
  box-shadow: inset 0 0 15px #0b181855;
}
.region-seal {
  position: absolute;
  width: 84%;
  height: 73%;
  top: 4%;
  left: 8%;
  color: #ffdf90;
  opacity: .4;
  pointer-events: none;
}
.map-cell.visited:not(.current) { border-color: #ccb58170; }
.map-grid .map-cell::after {
  content: "";
  position: absolute;
  inset: 3px;
  border: 1px solid #d2cbab20;
  clip-path: polygon(0 0, 100% 0, 100% 22%, 78% 22%, 78% 78%, 100% 78%, 100% 100%, 0 100%, 0 78%, 22% 78%, 22% 22%, 0 22%);
  pointer-events: none;
}
.map-cell:not(.visited),
.region-cell:not(.visited) {
  background-image: repeating-linear-gradient(135deg, #c9c9a209 0 1px, transparent 1px 6px);
}
.region-unknown { color: #9ab1aa; letter-spacing: .08em; }
.region-cell .region-unknown { font-size: 1.7em; line-height: 1; }
.current {
  outline: 1px solid var(--brass);
  outline-offset: 1px;
  border-color: #f5dc9277;
  box-shadow: inset 0 0 12px #ddc47647, 0 0 6px #d6ba6440;
}
.map-cell-name {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  font-weight: 600;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--ivory);
  text-shadow: 0 1px 3px #000;
  padding: 1em 0 .3em;
  background: linear-gradient(transparent, #071712a8);
}
.poi-dot, .map-poi {
  width: var(--dot);
  height: var(--dot);
  padding: 0;
  position: absolute;
  transform: translate(calc(-50% + var(--dx)), calc(-50% + var(--dy)));
  background: #0a2027 center/contain no-repeat;
  border: 1px solid #f6e2af7a;
  border-radius: 31%;
  z-index: 2;
  box-shadow: 0 1px 3px #031117ed;
}
.done { filter: grayscale(1) brightness(.75); }
.tracked {
  filter: none;
  outline: 2px solid #ffd572;
  outline-offset: 1px;
  box-shadow: 0 0 9px #ffcf77ac;
  z-index: 3;
}
.clickable { cursor: pointer; }
.clickable:hover { z-index: 4; filter: brightness(1.25); }
.clickable:focus-visible {
  z-index: 4;
  filter: brightness(1.3);
  outline: 2px solid var(--mint);
  outline-offset: 4px;
}
</style>
