<template>
  <HubShell>
    <template #backdrop><PageBackdrop /></template>
    <div v-if="profile" class="page workshop">
      <header class="page-head">
        <div class="page-head-main">
          <button type="button" class="back-btn" title="返回" aria-label="返回" @click="back">
            <HubIcon name="back" :size="18" />
          </button>
          <div class="page-titles">
            <h1>{{ station.title }}</h1>
            <p>{{ station.description }}</p>
          </div>
        </div>
        <div class="page-head-side">
          <nav class="page-tabs" aria-label="工坊分区">
            <button v-for="tab in stations" :key="tab.path" type="button" class="page-tab"
                    :class="{ active: tab.mode === mode }" :aria-current="tab.mode === mode ? 'page' : undefined"
                    @click="go(tab.path)">
              {{ tab.label }}
            </button>
          </nav>
          <div class="page-resources">
            <ResourceCounter :value="wallet['mana-crystal']" icon="gem" label="魔晶" />
            <ResourceCounter :value="wallet.ore" icon="ore" label="矿石" />
            <ResourceCounter :value="wallet['special-crystal']" icon="shard" label="结晶" />
            <ResourceCounter :value="profile.meta.library.researchPoints" icon="research" label="研究点" />
          </div>
        </div>
      </header>
      <div class="page-body" :key="mode">
        <WorkshopHome v-if="mode === 'index'" :profile="profile" @go="go" />
        <WorkshopCatalogue v-else-if="mode === 'research' || mode === 'spells'" :profile="profile" :mode="mode" />
        <RelicForge v-else-if="mode === 'relics'" :profile="profile" :initial="selection" />
        <WorkshopStores v-else :profile="profile" :facilities="mode === 'facilities'" />
      </div>
    </div>
  </HubShell>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import HubIcon from "../components/HubIcon.vue";
import HubShell from "../components/HubShell.vue";
import PageBackdrop from "../components/PageBackdrop.vue";
import ResourceCounter from "../components/ResourceCounter.vue";
import WorkshopHome from "../components/workshop/WorkshopHome.vue";
import RelicForge from "../components/relics/RelicForge.vue";
import { takeForgeSelection } from "../relics/navigation";
import type { RelicKey } from "../../game/relics/catalog";
import WorkshopCatalogue from "../components/workshop/WorkshopCatalogue.vue";
import WorkshopStores from "../components/workshop/WorkshopStores.vue";
import { stations, type Station } from "../components/workshop/workshop";
import { playHubSound } from "../state/hubAudio";
import { goBack, navigateTo } from "../state/navigation";
import { hub } from "../state/hubStore";

const props = defineProps<{ mode: Station }>();
const station = computed(() => stations.find(item => item.mode === props.mode) ?? stations[0]);
const profile = computed(() => hub.profile!);
const wallet = computed(() => profile.value.meta.resources.wallet);
const selection = ref<RelicKey>();
watch(() => props.mode, mode => {
  selection.value = mode === "relics" && profile.value ? takeForgeSelection(profile.value) : undefined;
}, { immediate: true });

function back() {
  playHubSound("back");
  goBack();
}

function go(path: string) {
  if (station.value.path === path) return;
  playHubSound("click");
  navigateTo(path);
}
</script>

<style scoped>
.workshop {
  --edge: var(--sw-rule, #d7b67442);
  --sea: var(--sw-jade, #8ce1c5);
  --inset: clamp(14px, 1.7vw, 30px);
  font-size: calc(clamp(13px, 1vw, 16px) * var(--ui-scale, 1));
  font-variant-numeric: tabular-nums;
}
.workshop .page-head { align-items: center; gap: 12px; }
.workshop .page-head-side { flex-wrap: wrap; justify-content: end; gap: 6px 16px; max-width: 67%; }
.workshop .page-tabs { flex-wrap: wrap; max-width: 100%; }
.workshop .page-resources { background: none; border: none; padding: 0; flex-wrap: wrap; }
.workshop .page-body { padding-bottom: 0; }
@media (max-width: 1050px), (max-height: 620px) {
  .workshop .page-titles p { display: none; }
  .workshop .page-tab { padding: 7px 9px; }
  .workshop .page-head-side { max-width: 75%; }
  .workshop .page-head { gap: 7px; }
}
@media (max-width: 680px) {
  .workshop .page-head { flex-wrap: wrap; gap: 7px; }
  .workshop .page-head-side { flex: auto; max-width: 100%; justify-content: start; }
  .workshop .page-tab { padding-inline: 7px; letter-spacing: normal; }
}
</style>
