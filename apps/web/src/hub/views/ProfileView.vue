<template>
  <HubShell>
    <template #backdrop><PageBackdrop /></template>

    <div v-if="profile" class="page account-page">
      <header class="page-head">
        <div class="page-head-main">
          <button type="button" class="back-btn" title="返回" aria-label="返回" @click="goBack()"><HubIcon name="back" :size="18" /></button>
          <div class="page-titles">
            <div class="page-kicker">Profile · Archivist</div>
            <h1>织者档案</h1>
            <p>查看历次冒险的战绩、仓库和保存状态。</p>
          </div>
        </div>
        <div class="page-head-side">
          <span class="tag" :class="profile.accountMode === 'cloud' ? 'gold' : ''">{{ profile.accountMode === "cloud" ? "云端账号" : "本地单机" }}</span>
          <GameButton label="设置" icon="settings" compact @click="navigateTo('/settings')" />
        </div>
      </header>

      <div class="page-body">
        <div class="profile-grid">
          <section class="gpanel profile-card" :style="weaverTheme(character)">
            <div class="profile-hero">
              <WorkshopArt class="profile-seal" item="astrolabe-large" />
              <WeaverCameo class="profile-avatar" :character="character" />
              <div class="profile-id">
                <h2>{{ profile.nickname }}</h2>
                <p>{{ profile.accountMode === "cloud" ? "账号档案 · 本机进度" : "本地单机档案 · 仅此浏览器" }}</p>
                <span class="tag gold">账号 Lv.{{ profile.meta.talents.level }}</span>
              </div>
            </div>

            <div class="divider" />
            <div class="kv"><span>档案创建</span><b>{{ createdLabel }}</b></div>
            <div class="kv"><span>账号 ID</span><b class="mono">{{ shortAccountId }}</b></div>
            <div class="kv"><span>当前角色</span><b>{{ character.name }} · Lv.{{ characterLevel }}</b></div>
            <div class="kv"><span>最近区域</span><b>{{ profile.lastRegion?.label ?? "尚未记录" }}</b></div>
            <div class="kv"><span>保存位置</span><b>当前浏览器</b></div>
            <div class="kv"><span>最近保存</span><b>{{ saveLabel }}</b></div>

            <div class="divider" />
            <div class="account-actions">
              <GameButton label="返回大厅" icon="back" @click="navigateTo('/menu')" />
              <GameButton label="退出档案" variant="danger" icon="close" @click="requestLogout" />
            </div>
          </section>

          <section class="profile-stats" aria-label="冒险记录">
            <div class="stat-grid">
              <div class="stat"><span class="stat-label">冒险次数</span><span class="stat-value">{{ profile.stats.runs }}</span></div>
              <div class="stat"><span class="stat-label">胜利撤离</span><span class="stat-value gold">{{ profile.stats.victories }}</span></div>
              <div class="stat"><span class="stat-label">累计击杀</span><span class="stat-value">{{ profile.stats.totalKills }}</span></div>
              <div class="stat"><span class="stat-label">最佳存活</span><span class="stat-value">{{ formatSeconds(profile.stats.bestSurvival) }}</span></div>
              <div class="stat"><span class="stat-label">永久法术</span><span class="stat-value">{{ profile.meta.library.unlocked.length }}</span></div>
              <div class="stat"><span class="stat-label">常规成就</span><span class="stat-value">{{ achievements }}/{{ ACHIEVEMENTS.length }}</span></div>
            </div>
            <button type="button" class="career-link" @click="navigateTo('/journal/records')">
              <WorkshopArt item="hourglass" />
              <span><b>终身战绩</b>　{{ career.partial ? '已记录' : '实战' }} {{ playTime(career.seconds) }}</span>
              <span>计数成就 <b>{{ tally.earned }}/{{ tally.total }}</b></span>
              <HubIcon name="chevron" :size="16" />
            </button>

            <GamePanel title="资源与仓库" sigil="gem" class="profile-vault" :framed="false">
              <WorkshopArt item="rune-chest" />
              <div class="kv"><span>魔晶</span><b>{{ profile.meta.resources.wallet["mana-crystal"] }}</b></div>
              <div class="kv"><span>矿石</span><b>{{ profile.meta.resources.wallet.ore }}</b></div>
              <div class="kv"><span>特殊结晶</span><b>{{ profile.meta.resources.wallet["special-crystal"] }}</b></div>
              <div class="kv"><span>研究点</span><b>{{ profile.meta.library.researchPoints }}</b></div>
              <div class="kv"><span>仓库</span><b>{{ used }}/{{ profile.meta.stash.capacity }} 格</b></div>
            </GamePanel>

            <GamePanel title="档案说明" sigil="info" class="profile-notes" :framed="false">
              <div class="note-box">
                <span>
                  {{ profile.accountMode === "cloud"
                    ? "账号登录只确认身份，进度保存在当前浏览器中，无法跨设备同步。"
                    : "请使用相同的浏览器和网址继续冒险。清除该站点的数据会删除你的本地进度。" }}
                </span>
              </div>
            </GamePanel>
          </section>
        </div>
      </div>
    </div>
  </HubShell>
</template>

<script setup lang="ts">
import { computed } from "vue";
import GameButton from "../components/GameButton.vue";
import GamePanel from "../components/GamePanel.vue";
import HubIcon from "../components/HubIcon.vue";
import HubShell from "../components/HubShell.vue";
import PageBackdrop from "../components/PageBackdrop.vue";
import WeaverCameo from "../components/characters/WeaverCameo.vue";
import { ACHIEVEMENTS, characterById, formatSeconds } from "../data/content";
import { usedSlots } from "@spellweft/progression-core";
import WorkshopArt from "../components/WorkshopArt.vue";
import { recordsOf } from "../records";
import { playTime } from "../components/records/ledger";
import { medalTally, recordMedals } from "../records/medals";
import { saveTimeLabel } from "../components/hallSummary";
import { weaverTheme } from "../components/characters/weaverTheme";
import { goBack, navigateTo } from "../state/navigation";
import { hub, requestLogout } from "../state/hubStore";

const profile = computed(() => hub.profile!);
const career = computed(() => recordsOf(profile.value));
const tally = computed(() => medalTally(recordMedals(profile.value, career.value)));
const character = computed(() => characterById(profile.value.selectedCharacterId));
const characterLevel = computed(() => profile.value.meta.characters[character.value.id]?.level ?? 1);
const used = computed(() => usedSlots(profile.value.meta.stash));
const achievements = computed(() => ACHIEVEMENTS.filter((achievement) => profile.value.achievements[achievement.id] !== undefined).length);
const createdLabel = computed(() => new Date(profile.value.createdAt).toLocaleString("zh-CN"));
const saveLabel = computed(() => saveTimeLabel(hub.save));
const shortAccountId = computed(() => {
  const id = profile.value.accountId;
  if (!id) return "本地档案（无服务端 ID）";
  return id.length > 12 ? id.slice(0, 6) + "…" + id.slice(-4) : id;
});
</script>

<style scoped>
.career-link {
  display: flex; align-items: center; gap: .55em .8em; flex-wrap: wrap; padding: .55em .9em; width: 100%;
  color: #c6deda; font: inherit; text-align: start; cursor: pointer;
  background: linear-gradient(100deg, #28625b66, #113a4766); border: 1px solid #82beac4d; border-radius: .65em .25em;
}
.career-link:hover, .career-link:focus-visible { background: #2f6c6555; border-color: var(--sw-gold); }
.career-link :deep(.workshop-art) { width: 2.4em; }
.career-link b { color: var(--sw-gold); font-weight: 600; }
.career-link span:nth-of-type(2) { margin-left: auto; }
</style>
