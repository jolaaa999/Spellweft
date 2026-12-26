<template>
  <component :is="game" v-if="game" />
  <main v-else class="hub-root doorway">
    <div class="message">
      <LogoMark />
      <div class="rule" aria-hidden="true"><i /></div>
      <div aria-live="polite" aria-atomic="true">
        <template v-if="step === 'waiting'">
          <h1>遗迹大厅正在开启</h1>
          <p>正在读取本地档案…</p>
        </template>
        <template v-else-if="step === 'occupied'">
          <h1>另一个标签页正在游玩</h1>
          <p>请回到已打开的咒织窗口。要在这里继续，请先在原窗口保存并返回大厅，关闭原标签页，再重新进入。</p>
        </template>
        <template v-else-if="step === 'unavailable'">
          <h1>无法打开本地档案</h1>
          <p>请使用新版 Edge 或 Chrome，并允许网站保存数据。本地版请从启动器进入，网页版请使用 HTTPS 网址。</p>
        </template>
        <template v-else>
          <h1>大厅未能载入</h1>
          <p>请检查网络或本地启动窗口，再试一次。你的存档没有改动。</p>
        </template>
      </div>
      <button v-if="step !== 'waiting'" class="return" type="button" @click="reload">
        {{ step === 'occupied' ? '重新进入' : '重试' }}
      </button>
    </div>
  </main>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, type Component } from "vue";
import LogoMark from "./hub/components/LogoMark.vue";

const game = shallowRef<Component>();
const step = ref<"waiting" | "occupied" | "unavailable" | "error">("waiting");
const release = import.meta.env.MODE === "release";
let leaving = false;
let deadline = 0;
const pending = new AbortController();

function reload() {
  window.location.reload();
}

async function openHall() {
  try {
    const module = await import("./App.vue");
    if (!leaving) game.value = module.default;
  } catch {
    if (!leaving) step.value = "error";
  }
}

async function enter() {
  if (!release) return openHall();
  try {
    if (!navigator.locks || !window.indexedDB) {
      step.value = "unavailable";
      return;
    }
    // 刷新时旧文档的锁可能还在释放，给原页留一小段交接时间。
    deadline = window.setTimeout(() => pending.abort(), 1200);
    await navigator.locks.request("spellweft-local-profile", {
      mode: "exclusive", signal: pending.signal,
    }, async () => {
      window.clearTimeout(deadline);
      if (leaving) return;
      if (pending.signal.aborted) { step.value = "occupied"; return; }
      await openHall();
      // 只要这个文档还有写入能力，就持有独占锁。切后台、打开菜单都不能让权。
      // 标签关闭、真正刷新或进程退出时，由浏览器终止请求并释放锁。
      if (game.value) await new Promise<void>(() => { /* 此页面关闭时自动解锁 */ });
    });
  } catch {
    if (!leaving) step.value = pending.signal.aborted ? "occupied" : "unavailable";
  } finally {
    window.clearTimeout(deadline);
  }
}

function restorePage(event: PageTransitionEvent) {
  // 历史缓存可能保留旧内存快照。回到这样的页面必须重新竞争锁并从盘上读取。
  if (event.persisted) reload();
}

onMounted(() => {
  if (release) window.addEventListener("pageshow", restorePage);
  void enter();
});
onBeforeUnmount(() => {
  leaving = true;
  window.clearTimeout(deadline);
  pending.abort();
  window.removeEventListener("pageshow", restorePage);
});
</script>

<style scoped>
.doorway {
  display: grid;
  align-items: center;
  width: 100%;
  height: 100%;
  overflow: auto;
  padding: clamp(24px, 9vw, 168px);
  background:
    linear-gradient(90deg, #070b19fc, #0d1024e8 34%, #190e2940 76%),
    url("/assets/art/library/backgrounds/hall-starlight.png") center / cover;
}
.message { width: min(100%, 25em); color: #ffe6ad; }
.rule { display: flex; align-items: center; gap: .5em; margin: 32px 0 22px; }
.rule::before, .rule::after { content: ""; height: 1px; background: linear-gradient(90deg, #d7ae6fa6, transparent); }
.rule::before { width: 28px; transform: scaleX(-1); }
.rule::after { flex: 1; }
.rule i { width: 7px; height: 7px; background: #f5cd89; transform: rotate(45deg); }
h1 { margin: 0 0 .55em; font: 600 clamp(24px, 3vw, 39px)/1.35 var(--display); letter-spacing: .04em; }
p { margin: 0; font-size: 16px; line-height: 1.9; color: #e0d9d6; text-shadow: 0 2px 5px #040511; }
.return {
  margin-top: 28px;
  min-width: 168px;
  min-height: 46px;
  padding: 10px 30px;
  background: linear-gradient(#ffe9ac, #d8a458);
  border: 1px solid #ffdc9f;
  color: #241729;
  font: 700 17px/1.2 var(--display);
  letter-spacing: .15em;
  cursor: pointer;
}
.return:hover { filter: brightness(1.08); }
.return:focus-visible { outline: 2px solid #ffedbd; outline-offset: 5px; }
@media (max-height: 460px) {
  .doorway { padding: 22px 7vw; }
  .rule { margin: 15px 0; }
  .return { margin-top: 14px; }
}
</style>
