<template>
  <div class="hub-root">
    <div v-if="booting" class="boot-screen">
      <LogoMark />
      <p>正在唤醒遗迹大厅…</p>
    </div>

    <LoginView v-else-if="!hub.profile" />

    <template v-else>
      <component :is="view" v-if="view" :key="nav.path" v-bind="viewProps" />
      <GameViewport v-if="hub.gameVisible" />
      <SpellCourt v-if="trialSession && canTrySpells" :session="trialSession" :quality="hub.profile.settings.quality"
                  :flair="hub.profile.settings.spellFlair"
                  :character-id="hub.profile?.selectedCharacterId" :load-audio="loadCourtAudio" />
    </template>

    <GameModal />
    <Transition name="toast">
      <div v-if="hub.notice && (nav.path !== '/workshop/relics' || !hub.profile || nav.modal)" class="hub-toast" :class="hub.notice.tone" :role="hub.notice.tone==='error'?'alert':'status'" aria-atomic="true">{{ hub.notice.text }}</div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { resolvePage, type ScreenKey } from "./hub/state/routes";
import { computed, type Component, defineAsyncComponent, onBeforeUnmount, onMounted, watch } from "vue";
import GameModal from "./hub/components/GameModal.vue";
import LogoMark from "./hub/components/LogoMark.vue";
import AdventurePrepareView from "./hub/views/AdventurePrepareView.vue";
import CharactersView from "./hub/views/CharactersView.vue";
import WorldCurtain from "./hub/components/WorldCurtain.vue";
import GrimoireView from "./hub/views/GrimoireView.vue";
import JournalView from "./hub/views/JournalView.vue";
import LoginView from "./hub/views/LoginView.vue";
import MainMenuView from "./hub/views/MainMenuView.vue";
import ProfileView from "./hub/views/ProfileView.vue";
import SettingsView from "./hub/views/SettingsView.vue";
import SkillTreeView from "./hub/views/SkillTreeView.vue";
import TalentsView from "./hub/views/TalentsView.vue";
import WorkshopView from "./hub/views/WorkshopView.vue";
import SpellCourt from "./hub/trial/SpellCourt.vue";
import { closeTrial, trialSession } from "./hub/state/trySpell";
import { bootHub, hub, syncPhaseWithRoute } from "./hub/state/hubStore";
import { closeModal, handleEscape, initNavigation, nav, navigateTo } from "./hub/state/navigation";

// 登入和大厅只用原有的界面反馈，进入试法庭后才请求战斗音频。
const loadCourtAudio = async () => (await import("./audio/GameAudioService")).gameAudio;

// 大厅和图鉴不需要 WebGL。真正进场时才下载 Babylon 与战斗场景。
const GameViewport = defineAsyncComponent({
  loader: () => import("./hub/views/GameViewport.vue"),
  delay: 0,
  loadingComponent: WorldCurtain,
  errorComponent: WorldCurtain,
  onError(_error, retry, fail, attempts) {
    if (attempts === 1) retry();
    else fail();
  },
});

const booting = computed(() => hub.phase === "boot");
// 挂起时后台画布仍挂载，战斗输入和渲染都已停止。只有在前台冒险或读档期间互斥。
const canTrySpells = computed(() => !hub.restore.active && hub.phase !== "game" &&
  (!hub.gameVisible || hub.session.suspended));

const screens:Record<ScreenKey, Component|null>={
  login:null,game:null,menu:MainMenuView,prepare:AdventurePrepareView,characters:CharactersView,
  skills:SkillTreeView,talents:TalentsView,workshop:WorkshopView,grimoire:GrimoireView,
  journal:JournalView,settings:SettingsView,profile:ProfileView,
};
const route=computed(()=>resolvePage(nav.path));
const view=computed(()=>screens[route.value.screen]);
const viewProps=computed(()=>route.value.mode?{mode:route.value.mode}:{});

function onKeydown(event: KeyboardEvent): void {
  if(event.key!=="Escape"||event.defaultPrevented||event.isComposing)return;
  if(event.repeat){event.preventDefault();return;}
  if (trialSession.value) {
    event.preventDefault();
    closeTrial();
    return;
  }
  if (nav.modal) {
    event.preventDefault();
    event.stopImmediatePropagation();
    closeModal();
    return;
  }
  // 游戏中的 Esc 交给 GameApp 的输入层统一处理（input.ts 的 window keydown → handleAction）。
  // 这里**不能**再调一次 togglePause：两个 window keydown 监听会把一次按键变成两次切换，
  // 暂停与恢复互相抵消，表现为「按 Esc 没反应」（ISSUE-20261102-004）。
  // 这里只负责挡住浏览器默认行为，并让大厅/菜单的 Esc 继续走下面那条。
  if (hub.phase === "game" && hub.gameVisible) {
    event.preventDefault();
    return;
  }
  if (handleEscape()) {
    event.preventDefault();
  }
}

// 先同步 hash，再订阅导航变化；bootHub 会在拿回档案后决定最终页面
const stopNavigation=initNavigation();

function guardRoute(): void {
  if (!hub.profile) return;
  if (nav.path === "/game" && !hub.session.active) {
    navigateTo("/menu");
    return;
  }
  if (nav.path === "/login") {
    navigateTo("/menu");
  }
}

// 路由是单一事实来源：变化时同步 phase，并拦截没有真实会话的 /game
watch(
  () => nav.path,
  (path) => {
    syncPhaseWithRoute(path);
    guardRoute();
  },
);

watch(() => [nav.path, hub.profile?.accountId, hub.gameVisible, canTrySpells.value], () => {
  if (trialSession.value) closeTrial();
});
onMounted(async () => {
  // 先挂全局按键：bootHub 末尾的 persistNow 可能很慢（账号服务/IndexedDB），
  // 不能让它拖住 Esc 暂停这类与启动数据无关的交互。
  window.addEventListener("keydown", onKeydown);
  await bootHub();
  guardRoute();
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
  stopNavigation?.();
});
</script>

<style scoped>
.hub-root { position: relative; width: 100%; height: 100%; overflow: hidden; }
.boot-screen {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18px;
  background: radial-gradient(ellipse at 50% 40%, #173c41, var(--sw-ink) 70%);
  color: var(--sw-paper);
  font-size: clamp(13px,1vw,16px);
  letter-spacing: 0.24em;
}
</style>
