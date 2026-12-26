<template>
  <main class="login-screen">
    <div class="login-stars" aria-hidden="true" />
    <div class="login-hero">
      <LogoMark />
      <div class="login-eyebrow">THE ASTRAL RUINS</div>
      <h1>星落遗迹</h1>
      <div class="login-sub">以法杖为梭，将星火织成咒语</div>
      <div class="login-rule" aria-hidden="true"><HubIcon name="star" :size="13" /></div>
      <p class="login-desc">
        收集法杖，编排织式。击败守卫，带着战利品归来。
      </p>
    </div>

    <section v-if="hub.profileFault" class="login-card" aria-labelledby="profile-fault">
      <div role="alert">
        <h2 id="profile-fault">{{ hub.profileFault.title }}</h2>
        <p class="login-fine">{{ hub.profileFault.detail }}</p>
      </div>
      <GameButton label="重新读取档案" variant="primary" :loading="hub.loginBusy" @click="retryProfile" />
    </section>

    <section v-else class="login-card" aria-labelledby="login-title">
      <WorkshopArt class="login-quill" item="quill-ink" />
      <h2 id="login-title">进入大厅</h2>
      <p class="login-hint">为你的织者取一个名字</p>

      <div class="login-mode">
        <span class="status-pill" role="status" :class="hub.account.status">
          <span class="dot" />
          {{ statusText }}
        </span>
        <button
          v-if="!localEdition && hub.account.status === 'offline'"
          type="button"
          class="footer-link"
          :disabled="hub.loginBusy"
          @click="refresh"
        >
          <HubIcon name="continue" :size="12" />重试连接
        </button>
      </div>

      <form @submit.prevent="submit" :aria-busy="hub.loginBusy">
        <div class="field">
          <label class="field-label" for="nickname">
            <span>织者之名</span>
            <span class="field-value">{{ nickname.length }}/16</span>
          </label>
          <input
            id="nickname"
            v-model="nickname"
            class="text-input"
            type="text"
            minlength="2"
            maxlength="16"
            :aria-invalid="hub.loginError ? 'true' : undefined"
            :aria-describedby="hub.loginError ? 'nickname-error' : 'login-storage'"
            @input="hub.loginError = ''"
            autocomplete="nickname"
            placeholder="输入 2–16 个字符"
            :disabled="hub.loginBusy"
          />
        </div>

        <div v-if="hub.loginError" id="nickname-error" class="login-error" role="alert">
          <HubIcon name="info" :size="14" />
          <span>{{ hub.loginError }}</span>
        </div>

        <GameButton
          :label="hub.account.status === 'online' ? '注册并进入' : '以本地档案进入'"
          :icon="hub.account.status === 'online' ? 'star' : 'storage'"
          variant="primary"
          :loading="hub.loginBusy"
          type="submit"
          :sound="false"
          :disabled="nickname.trim().length < 2 || checking"
        />
      </form>

      <p id="login-storage" class="login-fine">
        <template v-if="hub.account.status === 'online'">
          请保存注册后显示的账号恢复码。游戏进度保存在此浏览器中。
        </template>
        <template v-else>
          进度将保存在此浏览器中。清除网站数据会移除本地档案。
        </template>
      </p>
    </section>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import GameButton from "../components/GameButton.vue";
import HubIcon from "../components/HubIcon.vue";
import LogoMark from "../components/LogoMark.vue";
import WorkshopArt from "../components/WorkshopArt.vue";
import { playHubSound } from "../state/hubAudio";
import { hub, loginWithNickname, refreshAccountStatus, retryProfile } from "../state/hubStore";

const localEdition = import.meta.env.MODE === "release";
const nickname = ref("");

const checking = computed(() => hub.account.status === "checking");
const statusText = computed(() => {
  if (checking.value) return "正在连接账号服务…";
  if (hub.account.status === "online") return "账号服务在线";
  return "本地单机档案";
});

onMounted(() => {
  // 已恢复的昵称直接填上，减少重复输入
  if (hub.profile?.nickname) nickname.value = hub.profile.nickname;
});

async function submit(): Promise<void> {
  if (hub.loginBusy || checking.value || hub.profileFault) return;
  const name = nickname.value.trim();
  if (name.length < 2) {
    hub.loginError = "昵称至少需要 2 个字符";
    return;
  }
  playHubSound("confirm");
  await loginWithNickname(name);
}

async function refresh(): Promise<void> {
  playHubSound("click");
  await refreshAccountStatus();
}
</script>
