<template>
  <HubShell>
    <template #backdrop><PageBackdrop /></template>

    <div v-if="profile" class="page skill-page" :style="weaverTheme(character)">
      <header class="page-head">
        <div class="page-head-main">
          <button type="button" class="back-btn" aria-label="返回角色" @click="goBack()"><HubIcon name="back" :size="18" /></button>
          <WeaverCameo v-if="!missing" class="headshot" :character="character" />
          <div class="page-titles">
            <h1>{{ missing ? "角色技能树" : character.name + " · 技能树" }}</h1>
            <p v-if="!missing">等级 {{ progress.level }} · 已投入 {{ progress.spentPoints }} 点 · 再完成 {{ 2 - runs % 2 }} 次冒险升级</p>
          </div>
        </div>
        <div class="page-head-side">
          <GameButton v-if="!isSelected && !missing" label="设为出战" icon="character" compact @click="selectCharacter(character.id)" />
          <GameButton label="全局天赋" icon="talents" compact @click="navigateTo('/talents')" />
          <div v-if="!missing" class="point-pill" aria-live="polite">
            <span>可用技能点</span><b>{{ availablePoints }}</b>
          </div>
        </div>
      </header>

      <div v-if="missing" class="page-body">
        <GamePanel title="找不到这位织者" sigil="character">
          <GameButton label="返回角色" icon="back" @click="goBack()" />
        </GamePanel>
      </div>
      <GrowthSpread v-else label="角色技能树" panel="skill-details">
        <template #default="{ reveal }">
          <div class="tree-columns">
            <section v-for="art in arts" :key="art.skillId" class="tree-column">
              <header class="art">
                <span aria-hidden="true" class="medallion" :style="skillIconStyle(art.skillId)" />
                <div>
                  <h2><kbd>{{ art.slot }}</kbd>{{ art.name }} <small>冷却 {{ seconds(art.cooldown) }}</small></h2>
                  <p>{{ art.description }}</p>
                </div>
              </header>
              <div class="branches" role="group" :aria-label="art.name" @keydown="focusChoice($event, '.tree-node', 'column')">
                <button
                  v-for="node in paths[art.slot]" :key="node.id" type="button"
                  class="tree-node" :class="[stateOf(node), { selected: selected.id === node.id }]"
                  :style="{ '--depth': depth(node) }"
                  :aria-pressed="selected.id === node.id" aria-controls="skill-details"
                  @click="selectedId = node.id; reveal()"
                >
                  <span class="node-orb">
                    <img :src="nodeArt(node.id)" alt="" />
                    <span v-if="owned(node)" class="seal"><HubIcon name="check" :size="13" /></span>
                  </span>
                  <span class="node-body">
                    <span class="node-name">{{ node.name }} <span class="rank">{{ node.cost }} 点</span></span>
                    <span class="node-desc">{{ node.description }}</span>
                    <span class="node-req">{{ nodeStatus(node) }}</span>
                  </span>
                </button>
              </div>
            </section>
          </div>

        </template>
        <template #detail>
            <GamePanel :title="character.tree.name" :sigil="weaverSigil(character)">
              <div :key="selected.id" class="focus-node">
                <span class="sigil" :class="{ lit: owned(selected) }">
                  <img :src="nodeArt(selected.id)" alt="" />
                </span>
                <div>
                  <h3>{{ selected.name }}</h3>
                  <p>{{ selected.slot }} · {{ selectedArt.name }}</p>
                </div>
              </div>
              <p class="detail-desc">{{ selected.description }}</p>
              <div class="divider" />
              <div class="detail-section-label">解锁条件</div>
              <div class="kv"><span>消耗</span><b>{{ selected.cost }} 技能点</b></div>
              <div v-for="req in selected.requires" :key="req" class="kv">
                <span>前置 · {{ nodeName(req) }}</span>
                <b :class="has(req) ? 'fulfilled' : 'blocked'">{{ has(req) ? "已解锁" : "未解锁" }}</b>
              </div>
              <div v-for="ex in peers" :key="ex.id" class="kv">
                <span>互斥 · {{ ex.name }}</span>
                <b :class="{ blocked: owned(ex) }">{{ owned(ex) ? "已选择" : "未选择" }}</b>
              </div>
              <GameButton class="unlock"
                :label="owned(selected) ? '已解锁' : '解锁节点'"
                :icon="owned(selected) ? 'check' : 'plus'"
                :variant="owned(selected) ? 'ghost' : 'primary'"
                :disabled="stateOf(selected) !== 'available'" @click="unlock(selected)" />
              <p v-if="hint" class="lock-hint" :class="{ warn: !owned(selected) && stateOf(selected) !== 'available' }">
                {{ hint }}
              </p>
              <div class="divider" />
              <div class="detail-section-label">当前技能强化</div>
              <div class="kv" v-for="row in modifiers" :key="row.label">
                <span>{{ row.label }}</span><b>{{ row.value }}</b>
              </div>
            </GamePanel>
            <p class="footnote"><HubIcon name="info" :size="15" />
              每升一级获得 {{ character.tree.pointsPerLevel }} 点。技能点由{{ character.name }}独享，强化从下次出发起生效。
            </p>
        </template>
      </GrowthSpread>
    </div>
  </HubShell>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ensureCharacterProgress, findExclusiveConflict, missingPrerequisites, type SkillNodeDefinition } from "@spellweft/progression-core";
import { skillIconStyle } from "../../game/skillArt";
import GameButton from "../components/GameButton.vue";
import GamePanel from "../components/GamePanel.vue";
import HubIcon from "../components/HubIcon.vue";
import HubShell from "../components/HubShell.vue";
import PageBackdrop from "../components/PageBackdrop.vue";
import GrowthSpread from "../components/characters/GrowthSpread.vue";
import { nodeArt } from "../components/characters/nodeArt";
import { focusChoice } from "../components/codex/choiceKeys";
import WeaverCameo from "../components/characters/WeaverCameo.vue";
import { activeArts, seconds, weaverSigil, weaverTheme } from "../components/characters/weaverTheme";
import { characterById, completedCharacterRuns, isPlayableCharacter } from "../data/content";
import { characterAvailablePoints } from "../adapters/progressionAdapter";
import { goBack, nav, navigateTo } from "../state/navigation";
import { flash, hub, selectCharacter, unlockSkill } from "../state/hubStore";

const profile = computed(() => hub.profile!);
const routeId = computed(() => nav.path.match(/^\/characters\/([^/]+)\/skills$/)?.[1]);
const missing = computed(() => !!routeId.value && !isPlayableCharacter(routeId.value));
// 后退到另一位织者的旧页面时，查看与点亮都归属路径上的角色，不替玩家切换出战者。
const character = computed(() => characterById(routeId.value ?? profile.value.selectedCharacterId));
const isSelected = computed(() => character.value.id === profile.value.selectedCharacterId);
const progress = computed(() => ensureCharacterProgress(profile.value.meta.characters, character.value.tree));
const runs = computed(() => completedCharacterRuns(profile.value, character.value.id));
const availablePoints = computed(() => characterAvailablePoints(profile.value, character.value.id));
const nodes = computed(() => character.value.tree.nodes);
const arts = computed(() => activeArts(profile.value, character.value));
const paths = computed(() => ({
  E: nodes.value.filter(node => node.slot === "E"),
  Q: nodes.value.filter(node => node.slot === "Q"),
}));
const selectedId = ref("");
const selected = computed(() => nodes.value.find(node => node.id === selectedId.value)
  ?? nodes.value.find(node => stateOf(node) === "available") ?? nodes.value[0]);
const selectedArt = computed(() => arts.value.find(art => art.slot === selected.value.slot) ?? arts.value[0]);
const has = (id: string) => progress.value.unlocked.includes(id);
const owned = (node: SkillNodeDefinition) => has(node.id);
const conflict = (id: string) => findExclusiveConflict(character.value.tree, progress.value, id);
const peers = computed(() => nodes.value.filter(other => other.id !== selected.value.id &&
  findExclusiveConflict(character.value.tree, { ...progress.value, unlocked: [other.id] }, selected.value.id) !== undefined));
const modifiers = computed(() => {
  const art = selectedArt.value;
  const stats = art.runtime;
  const percent = (multiplier: number) => Math.round(multiplier * 1000) / 10 + "%";
  const entries = [
    { label: "伤害倍率", value: percent(stats.damageMultiplier) },
    { label: "爆发半径", value: percent(stats.radiusMultiplier) },
    { label: "冷却时间", value: seconds(art.cooldown) },
  ];
  if (art.slot === "Q") entries.push({ label: "持续时间", value: percent(stats.durationMultiplier) });
  else entries.push({ label: "额外弹数", value: "+" + stats.charges });
  if (stats.flags.includes("ignite")) entries.push({ label: "燎原", value: "铺油点燃" });
  return entries;
});
const hint = computed(() => {
  const node = selected.value;
  if (owned(node)) return "";
  if (stateOf(node) !== "available") return nodeStatus(node);
  if (peers.value.length) return "解锁后无法再选择「" + peers.value.map(entry => entry.name).join("、") + "」。";
  return "";
});

function nodeName(id: string): string {
  return nodes.value.find(node => node.id === id)?.name ?? "前置节点";
}

function depth(node: SkillNodeDefinition): number {
  if (!node.requires.length) return 0;
  return nodes.value.some(other => node.requires.includes(other.id) && other.requires.length) ? 2 : 1;
}

function unmet(node: SkillNodeDefinition): string[] {
  return missingPrerequisites(character.value.tree, progress.value, node.id);
}

function stateOf(node: SkillNodeDefinition): string {
  if (owned(node)) return "owned";
  if (unmet(node).length || conflict(node.id)) return "locked";
  return availablePoints.value >= node.cost ? "available" : "short";
}

function nodeStatus(node: SkillNodeDefinition): string {
  if (owned(node)) return "已解锁";
  const unavailable = [node.id, ...node.requires].map(conflict).find(Boolean);
  if (unavailable) return "与「" + nodeName(unavailable) + "」互斥";
  const need = unmet(node);
  if (need.length) return "先解锁「" + need.map(nodeName).join("、") + "」";
  const lack = node.cost - availablePoints.value;
  if (lack > 0) return "还差 " + lack + " 技能点";
  return "可以解锁";
}

function unlock(node: SkillNodeDefinition): void {
  if (missing.value || stateOf(node) !== "available") return;
  selectedId.value = node.id;
  if (unlockSkill(node.id, character.value.id)) flash("已解锁「" + node.name + "」", "success");
}
</script>

<style scoped>
.skill-page { font-size: calc(clamp(13px, 1vw, 16px) * var(--ui-scale, 1)); }
.skill-page .page-head { align-items: center; }
.headshot { width: 46px; box-shadow: 0 0 0 1px var(--weaver), 0 0 18px var(--weaver-glow); }
.point-pill { display: flex; align-items: center; gap: 10px; font-size: 13px; color: var(--muted); }
.point-pill b { font: 600 27px var(--serif); color: var(--weaver); }
.tree-columns { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); align-items: start; gap: clamp(12px,1.4vw,24px); }
.tree-column {
  --pad: clamp(10px,1.1vw,18px);
  background: linear-gradient(167deg, #16343be8, #091d26ca);
  border-top: 1px solid var(--line-gold);
}
.art {
  display: grid; grid-template-columns: 60px minmax(0,1fr); gap: 16px;
  align-items: center; padding: var(--pad);
  background:
    radial-gradient(ellipse at top left, color-mix(in srgb, var(--weaver) 23%, transparent), transparent 82%),
    repeating-linear-gradient(125deg, #f8f2dc08 0 1px, transparent 1px 13px);
  border-bottom: 1px solid var(--line);
}
.medallion { width: 100%; aspect-ratio: 1; filter: drop-shadow(0 3px 6px var(--weaver-glow)); }
.art h2 { margin: 0; display: flex; align-items: center; gap: 7px; flex-wrap: wrap; color: var(--gold-bright); font: 600 1.3em var(--display); }
.art kbd { font: 600 .9em var(--serif); padding: 2px 5px; border: 1px solid var(--line-gold); color: var(--weaver); }
.art small { margin-left: auto; font: 400 12px var(--sans); color: var(--muted); }
.art p, .focus-node p { margin: 5px 0 0; font-size: max(12px, .94em); line-height: 1.6; color: var(--muted); }
.branches { display: grid; padding: 0 var(--pad) var(--pad); }
.tree-node {
  --step: 16px;
  --size: clamp(38px, 3.4vw, 56px);
  margin-left: calc(var(--depth) * var(--step));
  position: relative; display: flex; align-items: center; gap: 14px;
  padding: .8em .72em; text-align: left; color: var(--text); cursor: pointer;
  background: transparent; border: 0; border-bottom: 1px solid var(--sw-rule, #bad6bf29);
  transition: background-color .2s ease;
}
.tree-node::before {
  content: ""; position: absolute; top: 0; bottom: 0; left: calc(.72em + var(--size) / 2); width: 1px;
  background: linear-gradient(var(--line-gold), var(--weaver), var(--line-gold));
}
.tree-node:last-child::before { bottom: 50%; }
.tree-node.selected {
  box-shadow: inset 2px 0 var(--gold);
  background: linear-gradient(110deg, color-mix(in srgb, var(--weaver) 22%, transparent), #0f303c43);
}
.tree-node:hover { background-color: #72e0d114; }
.tree-node:focus-visible { outline: 2px solid var(--gold-bright); outline-offset: -2px; }
.tree-node.locked .node-orb img { filter: grayscale(.64); }
.node-body { flex: 1; min-width: 0; }
.node-name {
  display: flex; align-items: baseline; gap: .4em; flex-wrap: wrap; justify-content: space-between;
  font: 600 1.17em var(--display); letter-spacing: .045em;
}
.node-name .rank { color: var(--gold); font: 500 .82em var(--sans); white-space: nowrap; }
.node-desc, .node-req { display: block; font-size: max(12px, .94em); line-height: 1.52; margin-top: 2px; }
.node-desc, .node-req { color: var(--muted); }
.available .node-req, .selected .node-name { color: var(--gold-bright); }
.owned .node-req, .fulfilled { color: var(--sw-jade, #8ce1c5); }
.node-orb {
  position: relative; width: var(--size); height: var(--size); flex: none;
  display: grid; place-items: center; border-radius: 50%;
  background: #0c202a; border: 1px solid var(--line-gold);
}
.node-orb img { width: 87%; height: 87%; object-fit: contain; }
.selected .node-orb, .owned .node-orb {
  box-shadow: 0 0 0 3px #091d26, 0 0 0 4px var(--line-gold), 0 0 16px var(--weaver-glow);
  border-color: var(--weaver);
}
.seal { position: absolute; bottom: -3px; right: -4px; border-radius: 50%; padding: 2px; line-height: 0; color: #11272d; background: #8edbc1; }
.focus-node { display: flex; gap: 16px; align-items: center; animation: select-art .25s ease-out; }
.focus-node h3 { margin: 0; font: 600 1.48em var(--display); color: var(--weaver); }
.sigil { width: 60px; aspect-ratio: 1; display: grid; place-items: center;
  border-radius: 50%; border: 1px solid var(--line-gold); background: radial-gradient(var(--weaver-shade), #0a0e21); }
.sigil img { width: 80%; height: 80%; object-fit: contain; }
.sigil.lit { animation: bloom .55s ease-out; box-shadow: 0 0 20px var(--weaver-glow); }
.detail-desc { margin: 12px 0; color: var(--muted); line-height: 1.65; font-size: max(13px, .97em); }
.detail-section-label { color: var(--gold); font: 600 1.08em var(--display); margin-bottom: .36em; }
.kv .blocked { color: #f3a3a4; }
.unlock { justify-content: center; width: 100%; margin-top: 14px; }
.lock-hint, .footnote { font-size: 12px; line-height: 1.65; color: var(--muted); margin: 8px 0 0; }
.lock-hint.warn { color: #f4cb9a; }
.footnote { display: flex; align-items: flex-start; gap: 7px; margin: 0; padding: 4px; }
.footnote svg { margin-top: 2px; color: var(--gold); flex-shrink: 0; }
@keyframes select-art { from { opacity: .4; transform: translateX(5px); } }
@keyframes bloom { 0% { transform: scale(.94); } 45% { transform: scale(1.07); box-shadow: 0 0 34px var(--weaver); } }
@media (prefers-reduced-motion: reduce) {
  .focus-node, .sigil.lit { animation: none; }
  .tree-node { transition: none; }
}
@media (max-height: 780px), (max-width: 1120px) {
  .art { grid-template-columns: 42px minmax(0,1fr); padding: 10px; gap: 9px; }
  .tree-node { --step: 9px; padding: 6px 9px; gap: 8px; }
  .tree-node { --size: 35px; }
  .art small { margin-left: 0; }
}
@media (max-width: 860px) {
  .skill-page .page-head { flex-wrap: wrap; gap: 10px; }
}
@media (min-width: 761px) and (max-width: 940px), (max-width: 560px) {
  .tree-columns { grid-template-columns: minmax(0,1fr); }
  .headshot { display: none; }
}
</style>
