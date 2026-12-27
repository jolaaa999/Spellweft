<template>
  <div class="workshop-home">
    <div class="workshop-hero">
      <button v-for="card in cards" :key="card.id" type="button" class="workshop-card"
              :class="card.id" @click="emit('go', card.path)">
        <span class="workshop-card-art" :class="'art-' + card.id">
          <FolioDial v-if="card.id === 'research'" />
          <RelicIcon v-if="card.id === 'relics'" :id="featured.id" :rank="featured.rank" />
          <WorkshopArt v-else :item="card.art" />
          <span v-if="card.id === 'research' && path" class="pinned-rune" aria-hidden="true">
            <img :src="spellIconUrl(path.goal.spellId, spellView(path.goal.spellId)?.kind ?? 'projectile')" alt="" />
          </span>
        </span>
        <span class="workshop-card-body">
          <strong class="workshop-card-top">{{ card.title }}</strong>
          <span class="description">{{ card.description }}</span>
          <span class="workshop-card-stats">
            <span v-for="[label, value] in card.stats" :key="label"><b>{{ value }}</b>{{ label }}</span>
          </span>
        </span>
        <HubIcon class="arrow" name="chevron" :size="17" />
      </button>
    </div>

    <section class="recent">
      <header>
        <h2>已解锁织式</h2>
        <span>已完成 {{ completed.length }} / {{ RESEARCH_PROJECTS.length }} 项</span>
        <button class="browse" type="button" @click="emit('go', '/workshop/spells')">
          查看法术库 <HubIcon name="chevron" :size="14" />
        </button>
      </header>
      <div v-if="recent.length" class="list">
        <button v-for="project in recent" :key="project.id" type="button" class="list-row"
                :title="'查看' + project.name" @click="readSpell(project.spellId)">
          <img :src="spellIconUrl(project.spellId, spellView(project.spellId)?.kind ?? 'projectile')" alt="" />
          <span>
            <strong>{{ project.name }} <small>第 {{ project.tier }} 阶</small></strong>
            <span class="facts">{{ researchEffect(project) }}</span>
          </span>
        </button>
      </div>
      <div v-else class="empty-state">
        <WorkshopArt item="quill-ink" />
        <h3>还没有完成任何研究</h3>
        <p>解析第一张织式后，就能把它装进法杖。</p>
        <GameButton label="前往研究台" icon="research" variant="gold" :sound="false" @click="emit('go', '/workshop/research')" />
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { countItem, usedSlots } from "@spellweft/progression-core";
import { spellIconUrl } from "../../../game/spellIcons";
import { researchProject, RESEARCH_PROJECTS, spellView, SPELL_VIEWS, type HubProfile } from "../../data/content";
import { readSpell } from "../../state/trySpell";
import GameButton from "../GameButton.vue";
import HubIcon from "../HubIcon.vue";
import WorkshopArt from "../WorkshopArt.vue";
import FolioDial from "../codex/FolioDial.vue";
import RelicIcon from "../relics/RelicIcon.vue";
import { relicShelf } from "../../relics/collection";
import { researchPath } from "./researchPath";
import { researchEffect, researchRows } from "./workshop";

const props = defineProps<{ profile: HubProfile }>();
const emit = defineEmits<{ go: [path: string] }>();
const completed = computed(() => props.profile.research.completed);
const path = computed(() => researchPath(props.profile));
const recent = computed(() => completed.value.slice(-4).reverse().map(researchProject).filter(project => !!project));
const relics = computed(() => relicShelf(props.profile));
const featured = computed(() => relics.value.find(r => r.worn) ?? relics.value.find(r => r.ready) ?? relics.value[0]);
const cards = computed(() => {
  const { meta, facilityUpgrades } = props.profile;
  const available = researchRows(props.profile).filter(entry => entry.state === "available").length;
  const plan = path.value;
  return [
    {
      id: "research", title: "研究台", path: "/workshop/research", art: "astrolabe-large",
      description: plan ? "研习目标 · " + plan.goal.name + "。" +
        (plan.steps.length > 1 ? "先研究" + plan.next.project.name + "。" : plan.next.affordable ? "已备齐，可以研究。" : "查看还缺哪些材料和研究点。")
        : "用遗迹材料解析新织式，完成研究后永久解锁。",
      stats: [["可研究", available], ["已完成", completed.value.length + "/" + RESEARCH_PROJECTS.length]],
    },
    {
      id: "spells", title: "永久法术库", path: "/workshop/spells", art: "open-grimoire",
      description: "查阅法术，试射不同元素的织式。",
      stats: [["已解锁", meta.library.unlocked.length + "/" + SPELL_VIEWS.length], ["研究点", meta.library.researchPoints]],
    },
    {
      id: "relics", title: "遗物工坊", path: "/workshop/relics", art: "astrolabe-large",
      description: featured.value.worn ? "正在佩戴 · " + featured.value.name + " " + featured.value.rank + " 阶"
        : "击败各地精英，锻造能随行出战的遗物。",
      stats: [["已铸成", relics.value.filter(r => r.rank).length + "/6"], ["可锻造", relics.value.filter(r => r.ready).length]],
    },
    {
      id: "storage", title: "仓库", path: "/workshop/storage", art: "arcane-chest",
      description: "清点药剂、遗物容器和材料。",
      stats: [["已用", usedSlots(meta.stash) + "/" + meta.stash.capacity], ["药剂", countItem(meta.stash, "item.heal-potion")]],
    },
    {
      id: "facilities", title: "设施", path: "/workshop/facilities", art: "purple-furnace",
      description: "扩建仓库，前往编杖台。",
      stats: [["仓库等级", "Lv." + (facilityUpgrades + 1)], ["矿石", meta.resources.wallet.ore]],
    },
  ] as const;
});
</script>

<style scoped>
.workshop-home {
  display: grid;
  min-height: 100%;
  grid-template-rows: 1fr auto;
  gap: clamp(12px, 2.4vh, 27px);
}
.workshop-hero {
  display: grid;
  grid-template-columns: minmax(0, 1.22fr) minmax(0, 1fr);
  grid-template-rows: repeat(4, minmax(0, 1fr));
  background: linear-gradient(105deg, #15303ab3, #07191ee0 60%, #11263190);
  border-block: 1px solid var(--edge);
}
.workshop-card {
  display: grid;
  position: relative;
  grid-template-columns: minmax(75px, 21%) minmax(0, 1fr) auto;
  gap: var(--inset);
  align-items: center;
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--edge);
  padding: .72em var(--inset);
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.workshop-card:last-child { border-bottom: 0; }
.workshop-card.relics { background: linear-gradient(90deg, #56dfb211, transparent); }
.workshop-card.relics strong { color: var(--sea); }
.workshop-card.relics .relic-icon { width: 100%; max-height: 7.4em; }
.workshop-card.research {
  grid-row: 1 / span 4;
  grid-template-columns: 50% minmax(0, 1fr) auto;
  padding-block: 1.6em;
  border: 0;
  border-right: 1px solid var(--edge);
  background:
    radial-gradient(ellipse at 27% 40%, #a07c4759, transparent 47%),
    radial-gradient(ellipse at 22% 61%, #16635a96, transparent 67%),
    repeating-linear-gradient(113deg, #cfb77d06 0 1px, transparent 1px 12px),
    linear-gradient(155deg, #193b3dba, #091d28e8 89%);
}
.workshop-card::before {
  content: ""; position: absolute; inset: 0;
  background: linear-gradient(90deg, #efd7991c, #98f0d108);
  opacity: 0; transition: opacity .2s;
}
.workshop-card:is(:hover, :focus-visible)::before { opacity: 1; }
.workshop-card:focus-visible, .recent button:focus-visible { outline: 2px solid var(--sea); outline-offset: -3px; }
.workshop-card-art { display: grid; place-items: center; position: relative; }
.workshop-card-art::before {
  content: ""; position: absolute; inset: 0;
  background: radial-gradient(closest-side, #b1a5ed38, transparent);
}
.workshop-card-art :is(.workshop-art, .relic-icon) {
  width: 100%; height: clamp(61px, 9.2vh, 110px);
  filter: drop-shadow(0 .55em .43em #020c1e9c);
}
.research .workshop-card-art { aspect-ratio: 1; }
.folio-dial { width: 100%; position: absolute; color: #eac97391; transform: rotate(15deg); }
.research .workshop-art { width: 73%; height: auto; filter: drop-shadow(0 .85em .62em #030e23ae); }
.pinned-rune {
  position: absolute; bottom: 4%; right: 7%; display: grid; place-items: center;
  width: 30%; aspect-ratio: 1; background: radial-gradient(#245651, #061b27 70%);
  border-radius: 50%; border: 1px solid var(--gold); box-shadow: 0 0 0 3px #10232b, 0 0 0 4px var(--edge);
}
.pinned-rune img { width: 77%; }
.workshop-card-body { display: grid; gap: .35em; }
.workshop-card-top, .recent h2 {
  margin: 0; color: var(--gold-bright); font: 600 1.5em/1.3 var(--display); letter-spacing: .09em;
}
.research .workshop-card-top { font-size: clamp(28px, 2.85vw, 52px); }
.description { color: var(--muted); line-height: 1.65; text-wrap: pretty; }
.research .description { margin: .35em 0 .8em; font-size: 1.07em; }
.workshop-card-stats { display: flex; gap: 5px 1.5em; flex-wrap: wrap; color: var(--muted); font-size: .98em; }
.workshop-card-stats b { color: var(--sea); font: 600 1.21em var(--serif); margin-right: .45em; }
.research .workshop-card-stats b { display: block; font-size: 1.8em; margin: 0 0 .1em; }
.arrow, .browse { color: var(--gold); }
.recent header, .browse, .recent .list-row { display: flex; align-items: center; gap: .9em; }
.recent header { flex-wrap: wrap; color: var(--muted); padding-bottom: .5em; }
.recent h2 { font-size: 1.3em; }
.browse, .recent .list-row { border: 0; background: none; text-align: left; cursor: pointer; }
.browse { margin-left: auto; gap: .1em; padding: .4em; }
.recent .list { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 0 1.1em; }
.recent .list-row { padding: .9em .5em; border-top: 1px solid var(--edge); color: var(--text); gap: .65em; }
.recent button:hover { color: var(--sea); background-color: #8ce1c50d; }
.recent img { flex: none; width: 3.2em; height: 3.2em; }
.recent strong { font: 600 1.17em var(--display); }
.recent small { color: var(--gold); font: 400 .78em var(--sans); }
.facts { display: block; margin-top: .3em; font-size: max(12px, .92em); line-height: 1.55; color: var(--muted); }
.empty-state .workshop-art { width: 5em; }
@media (prefers-reduced-motion: no-preference) {
  .workshop-card-art .workshop-art, .arrow { transition: transform .22s ease; }
  .folio-dial { transition: transform .6s ease; }
  .workshop-card:is(:hover, :focus-visible) .workshop-art { transform: translateY(-3px); }
  .workshop-card:is(:hover, :focus-visible) .arrow { transform: translateX(3px); }
  .research:is(:hover, :focus-visible) .folio-dial { transform: rotate(30deg); }
}
@media (max-width: 1100px) {
  .workshop-hero { grid-template-columns: minmax(0, 43%) minmax(0, 1fr); }
  .workshop-card.research { grid-template-columns: 1fr; justify-items: center; text-align: center; gap: 9px; padding-block: 12px; }
  .research .workshop-card-art { width: min(57%, 20vh); }
  .research .description { margin-block: 0; }
  .research .workshop-card-stats { justify-content: center; }
  .research .workshop-card-stats b { display: inline; margin-right: .4em; font-size: 1.25em; }
  .research .arrow { position: absolute; top: 1em; right: 1em; }
  .recent .list { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 660px) {
  .workshop-hero { display: block; }
  .workshop-card, .workshop-card.research {
    grid-template-columns: 22% minmax(0, 1fr) auto; width: 100%; gap: 10px; text-align: left;
    justify-items: start; border: 0; border-bottom: 1px solid var(--edge);
  }
  .research .workshop-card-art { width: 100%; }
  .research .arrow { position: static; }
  .research .workshop-card-stats { justify-content: start; }
  .workshop-card-stats { gap: 4px .68em; }
  .recent .list { grid-template-columns: 1fr; }
}
</style>
