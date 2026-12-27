<script setup lang="ts">
import { computed } from "vue";
import type { HubProfile } from "../data/content";
import { relicShelf } from "./collection";
import { showForge } from "./navigation";
import RelicIcon from "../components/relics/RelicIcon.vue";
import HubIcon from "../components/HubIcon.vue";
const props = defineProps<{ profile: HubProfile }>();
const entries = computed(() => relicShelf(props.profile).filter(item => item.rank)
  .sort((a,b) => (b.triggers ?? 0) - (a.triggers ?? 0)));
</script>

<template>
  <section v-if="entries.length" class="relic-ledger" aria-label="遗物战绩">
    <h3>随行遗物</h3>
    <div>
      <button type="button" v-for="entry in entries" :key="entry.id"
              @click="showForge(profile,entry.id)" :data-record-relic="entry.id">
        <RelicIcon :id="entry.id" :rank="entry.rank" />
        <span><strong>{{ entry.name }} · {{ entry.rank }} 阶</strong>
          <small>{{ entry.played ?? 0 }} 局　触发 {{ entry.triggers ?? 0 }} 次</small></span>
        <HubIcon name="chevron" :size="13" />
      </button>
    </div>
  </section>
</template>

<style scoped>
.relic-ledger { margin-block: .8em 1.2em; }
.relic-ledger h3 { margin-block: .65em; color:var(--gold-bright); font:600 1.38em var(--display); }
.relic-ledger div { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(15em,100%),1fr)); gap:.25em .88em; }
.relic-ledger button { display:flex; gap:.7em; align-items:center; border:0; border-top:1px solid var(--sw-rule);
  padding:.56em .3em; cursor:pointer; text-align:left; background:none; color:var(--gold-bright); }
.relic-ledger button:hover { background:#6cd3bc12; }
.relic-ledger button:focus-visible { outline:2px solid var(--sw-jade); }
.relic-ledger :deep(.relic-icon) { width:3em; flex:none; }
.relic-ledger span { flex:1; }
.relic-ledger small { display:block; color:var(--jade); font-size:max(.95em,12px); margin-top:.25em; }
</style>
