<template>
  <HubShell>
    <template #backdrop>
      <HallBackdrop />
      <HubScene mode="menu" :character-id="character.id" :show-character="true" :room="!hallArtEnabled()" />
    </template>

    <div class="menu-layout">
      <nav ref="menu" class="menu-nav" aria-label="主要功能" @keydown="moveFocus($event)">
        <h2 class="hall-title">遗迹大厅</h2>
        <button
          v-for="item in entries"
          :key="item.id"
          type="button"
          class="menu-entry"
          :class="{ 'is-locked': item.disabled, 'is-primary': item.id === primary }"
          :aria-describedby="item.id === 'continue' && (sessionActive || saveProblem) ? 'hall-save-details' : undefined"
          :data-resume-tick="item.id === 'continue' && !session.active ? resumeTick : undefined"
          :disabled="item.disabled"
          :aria-disabled="item.disabled ? 'true' : undefined"
          @mouseenter="!item.disabled && playHubSound('hover')"
          @click="activate(item)"
        >
          <span class="entry-icon"><HubIcon :name="item.icon" :size="22" /></span>
          <span class="entry-body">
            <span class="entry-label">{{ item.label }}</span>
            <span class="entry-sub">{{ item.sub }}</span>
          </span>
          <HubIcon class="entry-chevron" :name="item.disabled ? 'lock' : 'chevron'" :size="15" />
        </button>
      </nav>

      <div class="menu-center">
        <div class="hall-caption" :style="weaverTheme(character)" role="group" aria-label="选择织者" @keydown="weaverKey">
          <button class="weaver-step prev" type="button" aria-label="上一位织者" @click="cycle(-1)"><HubIcon name="chevron" :size="15" /></button>
          <h1 aria-live="polite" aria-atomic="true"><HubIcon :name="weaverSigil(character)" :size="18" />{{ character.name }} <span>· {{ character.title }}</span></h1>
          <button class="weaver-step" type="button" aria-label="下一位织者" @click="cycle(1)"><HubIcon name="chevron" :size="15" /></button>
        </div>
        <nav class="quickbar" aria-label="快捷入口" @keydown="moveFocus($event, true)">
          <button
            v-for="shortcut in shortcuts"
            :key="shortcut.label"
            type="button"
            class="hex"
            :title="shortcut.label"
            @click="go(shortcut.path)"
          >
            <HubIcon :name="shortcut.icon" :size="17" />
            <span class="hex-label">{{ shortcut.label }}</span>
          </button>
          <button type="button" class="hex journal-jump" title="每日委托与目标"
                  aria-controls="hall-journal" @click="showJournal">
            <HubIcon name="journal" :size="17" />
            <span class="hex-label">目标</span>
          </button>
        </nav>
      </div>

      <aside id="hall-journal" ref="journal" class="menu-side" aria-label="冒险与成长">
        <section v-if="saveProblem" class="side-card resume-card" role="status">
          <div class="resume-title">
            <HubIcon name="continue" :size="15" />{{ saveStateHint }}
          </div>
          <div id="hall-save-details" class="resume-stats">
            <span>{{ restorable.detail }}</span>
          </div>
          <div v-if="restorable.state === 'read-error'" class="resume-actions">
            <GameButton label="重新读取冒险" variant="gold" compact :loading="hub.readingAdventureIndex" @click="retryAdventureIndex" />
          </div>
        </section>
        <section v-else-if="sessionActive" class="side-card resume-card suspended-card">
          <div id="hall-save-details">
            <div class="resume-title"><HubIcon name="continue" :size="15" />{{ characterById(session.characterId).name }}的冒险已挂起</div>
            <div class="resume-stats">
              <span v-if="session.summary">击杀 <b>{{ session.summary.kills }}</b></span>
              <span v-if="session.summary">停留 <b>{{ summaryTime }}</b></span>
              <span>药剂 <b>{{ session.potions }}</b></span>
            </div>
          </div>
          <GameButton label="放弃" aria-label="放弃挂起的冒险" aria-haspopup="dialog" variant="ghost" compact
                      class="resume-abandon" :disabled="hub.recordingReward || hub.closing" @click="requestAbandon" />
        </section>

        <!-- 失败原因同样走面向玩家的翻译：内部字段名不进 UI（ISSUE-058 P3） -->
        <p v-if="restoreNotice" class="resume-error" role="alert">{{ restoreNotice }}</p>
        <p v-if="session.restoreError" class="resume-error" role="alert">
          {{ toPlayerFacingRestoreError(session.restoreError) }}
        </p>

        <DailyShortcut v-if="profile" :profile="profile" />
        <HallJournal v-if="profile" :profile="profile" :objectives="objectives" @go="go" />
        <button type="button" class="journal-jump journal-return" @click="focusEntry">
          <HubIcon name="back" :size="15" />返回冒险入口
        </button>
      </aside>
    </div>

    <!-- 读档恢复遮罩：teleport 到 body，盖住 /game 的 canvas 与大厅 UI（ISSUE-058）。
         恢复期间路由仍停在 /menu，大厅视图不卸载，遮罩才不会被一起卸载。 -->
    <RestoreOverlay />
  </HubShell>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import GameButton from "../components/GameButton.vue";
import DailyShortcut from "../daily/DailyShortcut.vue";
import { relicShelf } from "../relics/collection";
import HallJournal from "../components/hall/HallJournal.vue";
import RestoreOverlay from "../components/RestoreOverlay.vue";
import HubIcon from "../components/HubIcon.vue";
import HubScene from "../components/HubScene.vue";
import HallBackdrop from "../components/HallBackdrop.vue";
import { hallArtEnabled } from "../hallLayers";
import HubShell from "../components/HubShell.vue";
import { trySpells } from "../state/trySpell";
import { hallContinuation, savedTick } from "../components/hallSummary";
import { challengeGoal } from "../components/ascent/atlas";
import { weaverSigil, weaverTheme } from "../components/characters/weaverTheme";
import { CHARACTERS, characterById, SPELL_VIEWS, formatSeconds, questsFor } from "../data/content";
import { playHubSound } from "../state/hubAudio";
import { characterSkillsPath, nav, navigateTo } from "../state/navigation";
import {
  continueFromSave,
  hub,
  probeRestorableRun,
  retryAdventureIndex,
  requestAbandon,
  resumeCurrentGame,
  selectedCharacter,
  selectCharacter,
  toPlayerFacingRestoreError,
} from "../state/hubStore";

const profile = computed(() => hub.profile);
const session = computed(() => hub.session);
const character = computed(() => selectedCharacter());
function cycle(direction: number) {
  const current = CHARACTERS.findIndex(hero => hero.id === character.value.id);
  const next = CHARACTERS[(current + direction + CHARACTERS.length) % CHARACTERS.length];
  selectCharacter(next.id);
  playHubSound("click");
}
const skillsPath = computed(() => characterSkillsPath(character.value.id));
const totalSpells = SPELL_VIEWS.length;
const restorable = computed(() => probeRestorableRun());
const resumeTick = computed(() => savedTick(restorable.value));
const saveLabel = computed(() => resumeTick.value !== undefined
  ? "上次冒险 · " + formatSeconds(resumeTick.value / 60) : restorable.value.info);

/** A1：continueFromSave 返回失败时的可感知提示（不假装已开始恢复） */
const restoreNotice = ref("");

/** A2：损坏 / 读取失败 / 版本不兼容必须被明确告知，而不是显示成「暂无存档」 */
const SAVE_STATE_HINT: Partial<Record<ReturnType<typeof probeRestorableRun>["state"], string>> = {
  corrupt: "存档损坏 · 原档已保留",
  restoring: "正在恢复冒险",
  "read-error": "存档读取失败",
  "version-incompatible": "存档版本不兼容",
};

const saveStateHint = computed(() =>
  SAVE_STATE_HINT[restorable.value.state] ?? "暂无进行中的冒险",
);

const continuation = computed(() => hallContinuation(session.value, restorable.value));
const sessionActive = computed(() => continuation.value === "suspended");
const canResume = computed(() => continuation.value !== "none");
const saveProblem = computed(() => !canResume.value && !restorable.value.available && restorable.value.state !== "none");
const mustRetry = computed(() => saveProblem.value && restorable.value.state === "read-error");
const primary = computed(() => mustRetry.value ? null : canResume.value ? "continue" : "adventure");
const summaryTime = computed(() => session.value.summary ? formatSeconds(session.value.summary.survivedSeconds) : "");
const challenge = computed(() => profile.value && challengeGoal(profile.value));
const objectives = computed(() => {
  if (!profile.value) return [];
  const goals = questsFor(profile.value).filter(quest => quest.progress < quest.target);
  const shelves = relicShelf(profile.value);
  const available = shelves.find(r => r.ready && r.worn) ?? shelves.find(r => r.ready);
  if (available && available.goal && (available.worn || !shelves.some(r => r.rank))) {
    goals.unshift({
      id: "quest.relic", title: available.rank ? "升阶 · " + available.name : "铸造第一件遗物",
      description: available.guardian + "的战果和材料已备齐，前往遗物工坊。",
      progress: available.rank, target: available.goal.rank, unit: "阶", link: "/workshop/relics",
    });
  }
  if (challenge.value) goals.unshift(challenge.value);
  return goals.slice(0, 3);
});

// 首个按钮、金色书签和键盘默认焦点指向同一行动。索引读失败时只突出重新读取。
const entries = computed(() => {
  const start = {
    id: "adventure", label: "开始冒险", icon: "start", path: "/adventure/prepare", disabled: false,
    sub: challenge.value?.link === "/adventure/prepare" ? challenge.value.title : "选择法杖与装配织式",
  };
  const resumeEntry = {
    id: "continue", label: "继续冒险", icon: "continue", path: "/game", disabled: !canResume.value,
    sub: sessionActive.value
      ? ["挂起的冒险", summaryTime.value].filter(Boolean).join(" · ")
      : canResume.value ? saveLabel.value : saveStateHint.value,
  };
  return [
    ...(canResume.value ? [resumeEntry, start] : [start, resumeEntry]),
    { id: "trial", label: "试法庭", sub: totalSpells + " 种法术 · 自由编杖试射", icon: "arcane", path: "", disabled: false },
    { id: "characters", label: "角色与技能", sub: character.value.name + " · " + character.value.title, icon: "character", path: "/characters", disabled: false },
    { id: "workshop", label: "魔法工坊", sub: "研究 · 遗物 · 法术库 · 仓库", icon: "workshop", path: "/workshop", disabled: false },
    { id: "grimoire", label: "法术图鉴", sub: totalSpells + " 张织式 · 元素与组合", icon: "grimoire", path: "/grimoire", disabled: false },
    { id: "journal", label: "冒险日志", sub: challenge.value ? "星蚀荣誉 · 远征历史" : "任务 · 成就 · 历史 · 探索", icon: "journal", path: "/journal", disabled: false },
  ];
});

// 主菜单负责各功能首页，舞台下方只保留能省去一次页面切换的入口。
const shortcuts = computed(() => [
  { label: "技能", icon: "skills", path: skillsPath.value },
  { label: "天赋", icon: "talents", path: "/talents" },
  { label: "仓库", icon: "storage", path: "/workshop/storage" },
  { label: "研究", icon: "research", path: "/workshop/research" },
]);

const menu = ref<HTMLElement>();
const journal = ref<HTMLElement>();

function focusEntry() {
  menu.value?.querySelector<HTMLButtonElement>("button:enabled")?.focus();
  menu.value?.scrollIntoView({ block: "start" });
}

function showJournal() {
  journal.value?.querySelector<HTMLButtonElement>("button:enabled:not(.resume-abandon)")?.focus({ preventScroll: true });
  journal.value?.scrollIntoView({ block: "start" });
}

onMounted(() => {
  if (nav.modal || hub.restore.active || document.activeElement !== document.body) return;
  if (mustRetry.value) {
    showJournal();
    return;
  }
  menu.value?.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
});

function customKey(event: KeyboardEvent) {
  return !event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing;
}

function weaverKey(event: KeyboardEvent): void {
  if (!customKey(event) || event.repeat) return;
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  cycle(event.key === "ArrowLeft" ? -1 : 1);
}

function moveFocus(event: KeyboardEvent, horizontal = false): void {
  if (!customKey(event) || !(event.currentTarget instanceof HTMLElement)) return;
  if (!(event.target instanceof HTMLButtonElement)) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"))
    .filter(button => button.getClientRects().length);
  const index = buttons.indexOf(event.target);
  if (index < 0) return;
  let next: number;
  switch (event.key) {
    case horizontal ? "ArrowRight" : "ArrowDown": next = (index + 1) % buttons.length; break;
    case horizontal ? "ArrowLeft" : "ArrowUp": next = (index + buttons.length - 1) % buttons.length; break;
    case "Home": next = 0; break;
    case "End": next = buttons.length - 1; break;
    default: return;
  }
  event.preventDefault();
  buttons[next]?.focus();
}

function go(path: string): void {
  playHubSound("click");
  navigateTo(path);
}

function activate(item: { id?: string; path: string; disabled?: boolean }): void {
  if (item.disabled) return;
  // 「继续冒险」不是普通跳转：进程重启后必须新建 GameApp 再读档，
  // 只切到 /game 会停在一个没有会话的空壳上。
  if (item.id === "continue") {
    void resume();
    return;
  }
  if (item.id === "trial") {
    playHubSound("confirm");
    trySpells();
    return;
  }
  go(item.path);
}

// 同一标签页里还活着 → 只解冻；进程已重启 → 新建实例读档
async function resume(): Promise<void> {
  if (!canResume.value || nav.modal || hub.restore.active || hub.recordingReward || hub.closing) return;
  playHubSound("confirm");
  restoreNotice.value = "";
  if (sessionActive.value) {
    await resumeCurrentGame();
    return;
  }
  // A1：恢复入口必须给出可感知的结果，不能点了没反应
  const result = continueFromSave();
  if (!result.ok) restoreNotice.value = result.message;
}
</script>
