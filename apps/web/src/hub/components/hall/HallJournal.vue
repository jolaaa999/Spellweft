<template>
  <section class="hall-objectives" aria-label="当前目标" @keydown="pageKey">
    <h2 class="hall-heading">
      <HubIcon name="journal" :size="17" />
      当前目标
    </h2>
    <div v-if="objectives.length > 1" class="objective-pages" role="group" aria-label="翻阅目标">
      <button type="button" aria-label="上一项目标" @click="turn(-1)">
        <HubIcon class="back" name="chevron" :size="16" />
      </button>
      <span aria-hidden="true">{{ index + 1 }} / {{ objectives.length }}</span>
      <button type="button" aria-label="下一项目标" @click="turn(1)">
        <HubIcon name="chevron" :size="16" />
      </button>
    </div>
    <div class="objective-page" aria-live="polite" aria-atomic="true">
      <button v-if="objective" type="button" class="objective-row" @click="emit('go', objective.link)">
        <span v-if="objectives.length > 1" class="hub-sr-only">目标 {{ index + 1 }} / {{ objectives.length }}</span>
        <span class="obj-title">
          <strong>{{ objective.title }}</strong>
          <span class="obj-progress">{{ objective.progress }}/{{ objective.target }}{{ objective.unit }}</span>
        </span>
        <span class="obj-desc">{{ objective.description }}</span>
        <span class="obj-action">{{ destination }}<HubIcon name="chevron" :size="15" /></span>
      </button>
      <div v-else class="objectives-clear">
        <HubIcon name="achievements" :size="25" />
        <span>阶段目标已完成，继续冒险寻找新挑战。</span>
      </div>
    </div>
  </section>

  <section class="hall-growth" aria-label="织者成长">
    <h2 class="hall-heading"><HubIcon name="talents" :size="17" />织者成长</h2>
    <button v-for="row in growth" :key="row.path" type="button" class="growth-row" @click="emit('go', row.path)">
      <HubIcon :name="row.icon" :size="18" />
      <span class="grow-main">
        <span class="grow-label"><span>{{ row.label }}</span><b>{{ row.level }}</b></span>
        <span class="progress" :class="{ gold: row.icon === 'spells' }" aria-hidden="true">
          <i :style="{ width: Math.min(100, 100 * row.current / Math.max(1, row.total)) + '%' }" />
        </span>
      </span>
      <span class="grow-value">{{ row.points }}</span>
    </button>
  </section>

  <button type="button" class="region-card" :data-biome="biome" title="查看区域攻略"
          :aria-label="regionTitle + '，' + regionInfo + '，查看区域攻略'" @click="emit('go', '/journal/exploration')">
    <span class="region-art" aria-hidden="true">
      <img :src="regionSample(biome)" decoding="async" alt="" />
    </span>
    <span class="region-meta">
      <span class="region-name">{{ regionTitle }}</span>
      <span class="region-line">{{ regionInfo }}</span>
    </span>
    <HubIcon name="chevron" :size="16" />
  </button>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { biomeLabel } from "../../adapters/progressionAdapter";
import type { HubProfile, QuestView } from "../../data/content";
import { playHubSound } from "../../state/hubAudio";
import HubIcon from "../HubIcon.vue";
import { growthRows, regionSample } from "../hallSummary";

const props = defineProps<{ profile: HubProfile; objectives: QuestView[] }>();
const emit = defineEmits<{ go: [path: string] }>();
const growth = computed(() => growthRows(props.profile));
const biome = computed(() => props.profile.lastRegion?.biomeId ?? "forest");
const regionTitle = computed(() => props.profile.lastRegion?.label ?? biomeLabel(biome.value));
const regionInfo = computed(() => {
  const count = Object.keys(props.profile.exploration ?? {}).length;
  return (props.profile.lastRegion ? "探索足迹" : "下一站") + " · " + count + " 处记录";
});

// 翻页只记目标 ID。换角色、领取奖励或完成目标后，消失的目标回退到第一项。
const chosen = ref("");
const index = computed(() => Math.max(0, props.objectives.findIndex(goal => goal.id === chosen.value)));
const objective = computed(() => props.objectives[index.value]);
const destination = computed(() => {
  const link = objective.value?.link;
  if (link === "/talents") return "前往天赋";
  if (link === "/workshop/research") return "前往研究台";
  if (link === "/workshop/relics") return "前往遗物工坊";
  if (link === "/adventure/prepare") return "出发准备";
  if (link === "/characters") return "选择角色";
  if (link?.endsWith("/skills")) return "前往技能树";
  if (link === "/workshop/facilities") return "前往设施";
  if (link === "/journal/achievements") return "查看成就";
  return "前往查看";
});

function turn(step: -1 | 1) {
  const n = props.objectives.length;
  if (n < 2) return;
  chosen.value = props.objectives[(index.value + step + n) % n].id;
  playHubSound("click");
}

function pageKey(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing || props.objectives.length < 2) return;
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  turn(event.key === "ArrowLeft" ? -1 : 1);
}
</script>
