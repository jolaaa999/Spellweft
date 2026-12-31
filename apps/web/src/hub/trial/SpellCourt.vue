<template>
  <dialog ref="dialog" class="spell-court" aria-labelledby="court-title" @cancel.prevent="closeTrial">
    <header>
      <span class="mark"><HubIcon name="arcane" :size="28" /></span>
      <div class="heading"><small>{{ origin ? "本局试演" : "星庭遗迹" }}</small><h1 id="court-title">试法庭</h1></div>
      <div class="chorus-picker">
        <select class="spell-find" title="一键装配共鸣流派，只在试法庭生效" aria-label="共鸣流派"
                :value="bundle" @change="chooseEnsemble">
          <option value="" disabled>共鸣流派</option>
          <option v-for="item in bundles" :key="item.name" :value="item.name">{{ item.name }}</option>
        </select>
        <select class="spell-find" title="仅更换试法角色" aria-label="试法角色"
                :value="caster" @change="setHero">
          <option v-for="item in trialHeroes" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select>
        <select class="spell-find" v-model.number="studyLevel" aria-label="共鸣试演等级"
                title="只模拟局内共鸣阶段，不改变角色养成" @change="setStudyLevel">
          <option v-if="origin && ![3,5,9,13].includes(origin.level)" :value="origin.level">{{ origin.level }} 级 · 本局</option>
          <option :value="3">3 级 · 初鸣</option>
          <option :value="5">5 级 · 和鸣</option>
          <option :value="9">9 级 · 盛放</option>
          <option :value="13">13 级 · 终曲</option>
        </select>
      </div>
      <p>{{ portable ? "离线试演 · 静音" : origin ? "离场后清空试演" : "离场保留原装配" }}</p>
      <div class="study-actions">
        <button v-if="branches.length" class="compare" :aria-pressed="enabled" @click="compare">
          {{ origin ? (enabled ? "关闭加持" : "启用加持") : (enabled ? "对照原版" : "恢复进化") }}
        </button>
        <button class="study-open" :disabled="!ready || !!issue" aria-haspopup="dialog" @click="openStudy">
          <HubIcon name="star" :size="16" />进化试演{{ branches.length ? " · " + branches.length : "" }}
        </button>
      </div>
      <button ref="exitButton" class="exit" autofocus @click="closeTrial">离开试法庭 <kbd>Esc</kbd></button>
    </header>
    <div class="studio" :class="{ expanded:showcase }">
      <aside class="collection" aria-label="全部法术">
        <div class="book-heading">
          <h2>织式簿</h2><span>{{ filtered.length }} / {{ SPELL_VIEWS.length }}</span>
          <select v-model="element" aria-label="筛选元素" class="spell-find">
            <option value="">全部元素</option>
            <option v-for="el in ELEMENTS" :key="el.id" :value="el.id">{{ el.name }}</option>
          </select>
        </div>
        <input v-model="query" class="spell-find" type="search" aria-label="搜索试射法术" placeholder="法术名、反弹、连锁、回蓝…" />
        <nav aria-label="法术类型">
          <button v-for="category in categories" :key="category.id" :aria-pressed="kind === category.id"
                  @click="kind = category.id">{{ category.name }}</button>
        </nav>
        <div class="shelf" v-memo="[query, element, kind, slots, inspected, cursor]">
          <button v-for="spell in filtered" :key="spell.id" draggable="true" :data-trial-id="spell.id"
                  :class="{ using: slots.includes(spell.id), looking: spell.id === inspected }"
                  :title="spell.summary + ' · ' + manaLabel(spell.manaCost)"
                  :aria-label="spell.name + '，装入第 ' + (cursor + 1) + ' 槽'"
                  @dragstart="dragCard($event, spell.id)" @dragend="dragIndex = -1"
                  @focus="inspect(spell.id)" @pointerenter="inspect(spell.id)" @click="insert(spell.id)">
            <img draggable="false" :src="icon(spell.id)" alt="" />
            <span>{{ spell.name }}</span>
            <i v-if="slots.includes(spell.id)" aria-hidden="true">◆</i>
          </button>
          <div v-if="!filtered.length" class="no-match">
            <p>没有匹配的织式</p><button @click="clearSearch">清除筛选</button>
          </div>
        </div>
        <div class="description" v-if="detail">
          <div class="descriptor">
            <img :src="icon(detail.id)" alt="" />
            <div><h3 :style="{ color: detail.element.color }">{{ detail.name }}</h3>
              <small>{{ SPELL_KIND_NAMES[detail.kind] }} · {{ manaLabel(detail.manaCost) }}</small></div>
            <button @click="useOnly(detail.id)" title="补齐必要的搭配并试射">单独试射</button>
          </div>
          <p>{{ detail.summary }}</p>
        </div>
      </aside>

      <main>
        <div class="range-tools">
          <nav aria-label="训练靶阵">
            <button v-for="a in ARRANGEMENTS" :key="a.id" :aria-pressed="!hunt && mode === a.id" :title="a.hint"
                    @click="setMode(a.id)">{{ a.name }}</button>
            <button class="pursuit" type="button" :aria-pressed="!!hunt" aria-haspopup="dialog"
                    :disabled="!ready || !!issue" title="六域精英 · 可用当前法杖对练" @click="openHunts">精英</button>
          </nav>
          <div class="options">
            <button :aria-pressed="showcase" aria-keyshortcuts="V" title="放大试法画面或返回编排 · V" @click="showStage">{{ showcase ? "返回编排" : "大画面" }} <kbd>V</kbd></button>
            <button v-if="showcase" :aria-pressed="auto" :disabled="!!issue || !ready" @click="toggleAuto">{{ auto ? "停止连射" : "自动连射" }}</button>
            <button :aria-pressed="slow" @click="slower">慢放 ×¼</button>
            <button :aria-pressed="paused" @click="togglePause">{{ paused ? '继续' : '暂停' }}</button>
            <button @click="restart">重置场地</button>
          </div>
        </div>
        <div class="arena" :class="{dueling:!!hunt,drilling:mode==='evade'}">
          <canvas ref="surface" tabindex="0" aria-label="试射场，移动鼠标瞄准，按住左键或空格射击，WASD 移动"
                  @pointerdown.prevent="point($event, true)" @pointermove="point($event, false)"
                  @pointerup="renderer?.release()" @pointercancel="renderer?.release()" @lostpointercapture="renderer?.release()" />
          <TrialArenaOverlay :stats="stats" :text="text" :mode="mode" :hunt="hunt" :mana-max="wand.manaMax"
                             :paused="paused" :ready="ready" :fault="fault"
                             @action="doAction" @revive="revive" @retry="loadScene" @hunts="openHunts" @resume="continueFiring" />
        </div>
        <section class="composer">
          <div v-if="origin" class="trial-origin" :data-origin-level="origin.level">
            <strong role="status">{{ atOrigin ? "本局装配" : !enabled && branches.length ? "加持已关闭" : "自由改编" }}</strong>
            <span v-if="always.length" class="always">
              常驻
              <button v-for="item in always" :key="item.index" type="button"
                      :title="item.spell.name + ' · ' + item.spell.summary" :aria-label="'查看常驻织式 ' + item.spell.name"
                      @focus="inspect(item.spell.id)" @pointerenter="inspect(item.spell.id)" @click="inspect(item.spell.id)">
                <img :src="icon(item.spell.id)" alt="" /><span>{{ item.spell.name }}</span>
              </button>
            </span>
            <small>次数重置 · 不记战绩</small>
          </div>
          <div class="rack-title">
            <WandIcon :id="wand.id" />
            <h2>{{ wand.name }}</h2>
            <select class="spell-find" aria-label="选择组合" :value="branches.length ? '' : recipe" @change="choosePreset">
              <option value="" disabled>{{ branches.length ? (enabled ? '自定义进化' : '原版对照') : '试用组合' }}</option>
              <option v-for="p in TRIAL_PATTERNS" :key="p.name" :value="p.name">{{ p.name }}</option>
            </select>
            <div class="rack-tools">
              <button v-if="session.wand || session.slots" :data-origin-restore="origin ? true : undefined"
                      @click="restoreStart">{{ origin ? "还原本局" : "原装配" }}</button>
              <button @click="shift(-1)" :disabled="cursor <= 0" aria-label="左移法术">‹</button>
              <button @click="shift(1)" :disabled="cursor >= slots.length - 1" aria-label="右移法术">›</button>
              <button @click="clearSlot" :disabled="!slots[cursor]">取下</button>
              <button @click="empty">清空</button>
            </div>
          </div>
          <ol class="rack" aria-label="练习法杖槽位">
            <li v-for="(id, i) in slots" :key="i">
              <button :class="{ chosen: i === cursor, vacant: !id, evolved: id && evolved.has(id) }" :draggable="!!id"
                      :title="id ? spellView(id)?.summary : '选择后从织式簿装入'"
                      :aria-label="'槽位 ' + (i + 1) + ' ' + (id ? spellView(id)?.name : '空')"
                      :aria-pressed="i === cursor" @click="select(i)" @dblclick="select(i); clearSlot()"
                      @dragover.prevent @drop.prevent="drop($event, i)" @dragstart="startReorder($event, i)" @dragend="dragIndex = -1">
                <small>{{ i+1 }}</small>
                <template v-if="id"><img :src="icon(id)" draggable="false" alt="" /><span>{{ spellView(id)?.name }}</span></template>
                <span v-else class="vacant-mark">＋</span>
              </button>
            </li>
          </ol>
          <div class="cast">
            <div class="estimate">
              <b v-if="issue">{{ issue }}</b>
              <b v-else>一轮 {{ preview.casts.length }} 次 · {{ manaLabel(preview.manaPerCycle) }} · {{ +preview.cycleSeconds.toFixed(2) }} 秒</b>
              <small :title="branches.length ? hint : activePattern?.text || hint">{{ hint }}</small>
            </div>
            <button class="repeat" :aria-pressed="auto" :disabled="!!issue || !ready" @click="toggleAuto">{{ auto ? '停止连射' : '自动连射' }}</button>
            <button class="fire" :disabled="!!issue || !ready" @click="shoot">试射一发</button>
          </div>
        </section>
      </main>
    </div>
    <TrialHunts v-if="picking" :current="hunt" @choose="train" @cancel="closeHunts" />
    <TrialStudy v-if="editing" :level="studyLevel" :caster="caster" :wand="wand" :slots="slots" :proposed="branches" :focus="slots[cursor] ?? inspected"
                @apply="confirmStudy" @cancel="dismissStudy" />
  </dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { SPELLS } from "@spellweft/game-data";
import { practicePlan } from "../../game/draft/practice";
import { gifts } from "../../game/draft/gifts";
import TrialStudy from "./TrialStudy.vue";
import TrialHunts from "./TrialHunts.vue";
import { eliteBiomes,eliteTip } from "../../game/expedition/elites";
import { spellIconUrl } from "../../game/spellIcons";
import TrialArenaOverlay from "./TrialArenaOverlay.vue";
import { ELEMENTS, manaLabel, matchesSpell, SPELL_KIND_NAMES, SPELL_VIEWS, spellView } from "../data/content";
import { closeTrial, type TrialOrigin, type TrialSession } from "../state/trySpell";
import WandIcon from "../../ui/WandIcon.vue";
import HubIcon from "../components/HubIcon.vue";
import { departureIssue, previewLoadout } from "../components/wand/loadout";
import { ARRANGEMENTS, PRACTICE_WAND, SpellTrial, TRIAL_PATTERNS, trialSetup, type Arrangement, type TrialReadout, type TrialHunt } from "./trial";
import type { FloatingText } from "./damageLabels";
import type { TrialScene } from "./trialScene";
import type { SpellFlair } from "../../game/fieldPreferences";
import type { GameAudioService } from "../../audio/GameAudioService";
import type { TrialAction } from "./trial";
import { bundles,trialHeroes } from "./ensembles";

const props = defineProps<{ session: TrialSession; characterId?: string; quality: "low" | "medium" | "high"; flair?: SpellFlair; initialBundle?: string; loadAudio?: () => Promise<GameAudioService> }>();
const portable=import.meta.env.MODE==="court";
const origin = props.session.origin;
const start = trialSetup(props.session);
const initialHero=trialHeroes.find(h=>h.id===(origin?.characterId ?? props.characterId))?.id ?? trialHeroes[0].id;
const caster=ref(initialHero);
const studyLevel=ref(origin?.level ?? 13);
const bundle=ref("");
const wand = shallowRef(start.wand);
const slots = shallowRef(start.slots);
const recipe = ref(start.preset);
const mode = ref<Arrangement>(start.mode);
const assisted = ref(start.assisted);
const query = ref("");
const element = ref("");
const kind = ref("");
const autoNormal = ref(true);
const autoDrill = ref(false);
const auto = computed({
  get:()=>mode.value==="evade" ? autoDrill.value : autoNormal.value,
  set:(value:boolean)=>{if(mode.value==="evade")autoDrill.value=value;else autoNormal.value=value;},
});
const showcase=ref(false);
const slow = ref(false);
const paused = ref(false);
const branches = shallowRef<string[]>(origin?.traits.slice() ?? []);
const enabled = ref(true);
const atOrigin = computed(() => !!origin && studyLevel.value === origin.level && caster.value === initialHero &&
  enabled.value && wand.value === start.wand && start.slots.every((id, i) => slots.value[i] === id) &&
  branches.value.length === origin.traits.length && origin.traits.every((id, i) => branches.value[i] === id));
const always = computed(() => (wand.value.alwaysCast ?? []).flatMap((id, index) => {
  const spell = id ? spellView(id) : undefined;
  return spell ? [{ index, spell }] : [];
}));
const editing = ref(false);
const picking=ref(false);
const hunt=shallowRef<TrialHunt>();
const active = computed(() => enabled.value ? branches.value : []);
const study = computed(() => active.value.length ? practicePlan(wand.value, slots.value, active.value,caster.value,studyLevel.value,true) : null);
const evolved = computed(() => new Set(active.value.map(id => gifts.get(id)?.evolution?.spellId)));
const stats = shallowRef<TrialReadout>();
const text = shallowRef<FloatingText[]>([]);
const inspected = ref(start.slots.find(id => id) ?? SPELL_VIEWS[0].id);
const cursor = ref(Math.max(0, start.slots.indexOf(null)));
const ready = ref(false);
const fault = ref(false);
const dialog = ref<HTMLDialogElement>();
const exitButton = ref<HTMLButtonElement>();
const surface = ref<HTMLCanvasElement>();
let renderer: TrialScene | undefined;
let dragIndex = -1;
let closed = false;

const categories = [
  { id: "", name: "全部" }, { id: "projectile", name: "弹体" }, { id: "modifier", name: "修正" },
  { id: "trigger", name: "触发" }, { id: "multicast", name: "多重" },
];
const filtered = computed(() => SPELL_VIEWS.filter(s => (!kind.value || s.kind === kind.value)
  && (!element.value || s.element.id === element.value) && matchesSpell(s, query.value)));
const preview = computed(() => previewLoadout(wand.value, slots.value, study.value?.catalog));
const issue = computed(() => departureIssue(preview.value));
const activePattern = computed(() => TRIAL_PATTERNS.find(p => p.name === recipe.value && p.mode === mode.value));
const hint = computed(() => {
  if(mode.value==="evade")return ARRANGEMENTS.find(a=>a.id==="evade")!.hint;
  if(hunt.value)return eliteTip(hunt.value.biome)+"　点选其他靶阵可退出对练。";
  if (branches.value.length) {
    if (!enabled.value) return origin ? "点「启用加持」对照相同装配下的差异。" : "原版对照中。点「恢复进化」切回试演效果。";
    if (bundle.value && studyLevel.value<9) return "此阶段可观察早期加持。选 9 级试演盛放，13 级追加职业招式。";
    return bundles.find(b=>b.name===bundle.value)?.hint ??
      ("试演中 · " + branches.value.map(id=>gifts.get(id)?.definition.name).join("、"));
  }
  if (assisted.value) return "已补入示范弹体。点选任一槽位即可替换。";
  if (preview.value.warnings[0]) return preview.value.warnings[0];
  if (activePattern.value) return activePattern.value.hint;
  if (recipe.value || mode.value==="tide") return ARRANGEMENTS.find(a => a.id === mode.value)?.hint ?? "";
  return "选槽后点左侧法术装入，拖动换位，双击取下。";
});
const detail = computed(() => spellView(inspected.value));
const icon = (id: string) => spellIconUrl(id, SPELLS[id]?.kind);
function inspect(id: string) { inspected.value = id; }
function clearSearch() { kind.value = query.value = element.value = ""; }
function select(i: number) {
  cursor.value = i;
  const id = slots.value[i];
  if (id) inspect(id);
}

function replace(next: (string | null)[], selected: number) {
  recipe.value = "";
  assisted.value = false;
  slots.value = next;
  bundle.value="";
  if (branches.value.length) branches.value = practicePlan(wand.value,next,branches.value,caster.value,studyLevel.value,true).selected;
  cursor.value = selected;
  restart();
}
function insert(id: string, target = cursor.value) {
  const next = slots.value.slice();
  next[target] = id;
  inspect(id);
  replace(next, Math.min(target+1, next.length-1));
}
function shift(delta: number) {
  const from = cursor.value, to = from + delta;
  if (to < 0 || to >= slots.value.length) return;
  const next = slots.value.slice();
  [next[from], next[to]] = [next[to], next[from]];
  replace(next, to);
}
function dragCard(e: DragEvent, id: string) {
  dragIndex = -1;
  e.dataTransfer?.setData("application/x-spellweft-card", id);
}
function startReorder(e: DragEvent, index: number) {
  const id = slots.value[index];
  if (!id) return;
  dragCard(e, id);
  dragIndex = index;
}
function drop(e: DragEvent, index: number) {
  const id = e.dataTransfer?.getData("application/x-spellweft-card");
  if (!id || !Object.hasOwn(SPELLS, id)) return;
  if (dragIndex < 0) insert(id, index);
  else {
    cursor.value = dragIndex;
    shift(index - dragIndex);
    dragIndex = -1;
  }
}
function empty() { replace(Array(wand.value.capacity).fill(null), 0); }
function clearSlot() {
  const next = slots.value.slice();
  next[cursor.value] = null;
  replace(next, cursor.value);
}

function activate(config: ReturnType<typeof trialSetup>, set?: (typeof bundles)[number], original?: TrialOrigin) {
  bundle.value=set?.name ?? "";
  if (set) studyLevel.value=13;
  caster.value=set?.characterId ?? caster.value;
  branches.value=set ? practicePlan(config.wand,config.slots,set.perks,caster.value,studyLevel.value,true).selected : original?.traits.slice() ?? [];
  enabled.value = true;
  wand.value = config.wand;
  slots.value = config.slots;
  assisted.value = config.assisted;
  mode.value = hunt.value ? "tide" : set?.mode ?? config.mode;
  recipe.value = config.preset;
  cursor.value = Math.max(0, slots.value.indexOf(null));
  inspect(slots.value.find(s => s) ?? SPELL_VIEWS[0].id);
  auto.value = true;
  paused.value = false;
  restart();
}
function restoreStart() {
  hunt.value=undefined;
  caster.value=initialHero;
  studyLevel.value=origin?.level ?? 13;
  activate(start, undefined, origin);
  if (origin) focusArena();
}
function setStudyLevel(event:Event) {
  studyLevel.value=Number((event.target as HTMLSelectElement).value);
  restart();
  surface.value?.focus({preventScroll:true});
}
function chooseEnsemble(event:Event) {
  const set=bundles.find(b=>b.name===(event.target as HTMLSelectElement).value);
  if (!set) return;
  activate(trialSetup({wand:PRACTICE_WAND,slots:set.slots}),set);
  surface.value?.focus({preventScroll:true});
}
function setHero(event:Event) {
  caster.value=(event.target as HTMLSelectElement).value;
  bundle.value="";
  restart();
  surface.value?.focus({preventScroll:true});
}
function useOnly(id: string) { activate(trialSetup({ slots: [id] })); }
function choosePreset(event: Event) {
  const preset = TRIAL_PATTERNS.find(p => p.name === (event.target as HTMLSelectElement).value);
  if (preset) activate(trialSetup({ slots: preset.slots, wand: PRACTICE_WAND }));
}
function applyControls() {
  if (!renderer) return;
  renderer.auto = auto.value && !issue.value;
  renderer.slow = slow.value;
  renderer.paused = paused.value || editing.value || picking.value;
}

function openStudy() {
  if (!renderer || !ready.value || issue.value) return;
  editing.value = true;
  renderer.suspendInput();
  applyControls();
}
function dismissStudy() {
  editing.value = false;
  applyControls();
}
function confirmStudy(ids: string[]) {
  const selected=practicePlan(wand.value,slots.value,ids,caster.value,studyLevel.value,true).selected;
  if (selected.join("|")!==branches.value.join("|")) bundle.value="";
  branches.value=selected;
  enabled.value = true;
  editing.value = false;
  restart();
}
function compare() {
  enabled.value = !enabled.value;
  restart();
}
function point(event: PointerEvent, fire: boolean) {
  if (fire && (paused.value || issue.value)) return;
  if (fire) surface.value?.focus();
  renderer?.point(event, fire);
}
function shoot() {
  if (!renderer || issue.value) return;
  auto.value = paused.value = false;
  applyControls();
  renderer.shoot();
}
function toggleAuto() {
  auto.value = !auto.value;
  if (auto.value) paused.value = false;
  renderer?.unlockAudio();
  applyControls();
}
function showStage() {
  showcase.value=!showcase.value;
  renderer?.suspendInput();
  surface.value?.focus({preventScroll:true});
}
function slower() { slow.value = !slow.value; applyControls(); }
function doAction(action:TrialAction) {
  if (!ready.value || editing.value || picking.value || paused.value || stats.value?.defeated || stats.value?.opponent?.cleared) return;
  renderer?.use(action);
}
function revive() {
  paused.value = false;
  restart();
  focusArena();
}
function togglePause() { paused.value = !paused.value; renderer?.suspendInput(); applyControls(); }
function continueFiring() {
  if (paused.value) togglePause();
  focusArena();
}
function setMode(next: Arrangement) {
  hunt.value=undefined;
  mode.value=next;
  if (next==="evade") {
    autoDrill.value=false;
    paused.value=false;
    renderer?.suspendInput();
    renderer?.unlockAudio();
    focusArena();
  }
  restart();
}
function openHunts() {
  if(!ready.value||editing.value||issue.value)return;
  picking.value=true;
  renderer?.suspendInput();
  applyControls();
}
// 先等待嵌套的原生对话框关闭。外层画布在这之前仍不可聚焦。
function focusArena() {
  void nextTick(() => {
    if (closed || picking.value || editing.value || !dialog.value?.open) return;
    surface.value?.focus({ preventScroll: true });
  });
}
function closeHunts() {
  picking.value = false;
  applyControls();
  focusArena();
}
function train(next:TrialHunt) {
  hunt.value=next;
  picking.value=false;
  mode.value="tide";
  auto.value=true;
  paused.value=false;
  restart();
  focusArena();
}
function setupTrial(){
  return new SpellTrial(mode.value,wand.value,slots.value,active.value,caster.value,studyLevel.value,true,hunt.value);
}
function restart() {
  applyControls();
  renderer?.reset(setupTrial());
}
function keyboard(e: KeyboardEvent) {
  // 从战果长按确认转场时，不能让连续 Enter 又点中临时聚焦的退出键。
  if (origin && e.type === "keydown" && e.repeat && e.key === "Enter" && e.target === exitButton.value) {
    e.preventDefault();
    return;
  }
  if(picking.value){
    if(e.key==="Escape"&&e.type==="keydown"){
      e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)closeHunts();
    }
    return;
  }
  if (e.key === "Escape" && e.type === "keydown" && (editing.value || showcase.value || e.repeat)) {
    // 无论焦点是否因按钮变为禁用而退到 body，一次退出只收起最上层。
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat && !e.isComposing) {
      if (editing.value) dismissStudy();
      else if (showcase.value) showStage();
    }
    return;
  }
  if (!renderer || editing.value) return;
  if (e.type === "keyup") {
    renderer.key(e.code, false);
    return;
  }
  if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (e.code==="KeyV") {
    e.preventDefault(); e.stopImmediatePropagation();
    if (!e.repeat) showStage();
    return;
  }
  if (["ShiftLeft","ShiftRight","KeyE","KeyQ"].includes(e.code)) {
    if (e.repeat || paused.value || (e.key==="Shift" && !renderer.steering())) return;
    // 键盘冲刺与冒险一致，按住 WASD 时触发，保留 Shift+Tab 导航。
    if (e.key!=="Shift") e.preventDefault();
    doAction(e.code==="KeyE" ? "E" : e.code==="KeyQ" ? "Q" : "dash");
    return;
  }
  if (e.code === "Space" && e.target instanceof HTMLButtonElement && e.target.matches(":focus-visible")) return;
  if (["KeyA", "KeyD", "KeyW", "KeyS", "Space"].includes(e.code)) {
    e.preventDefault();
    e.stopPropagation();
    if (paused.value || stats.value?.defeated || stats.value?.opponent?.cleared) return;
    if (e.code === "Space") {
      if (issue.value) return;
      renderer.unlockAudio();
    }
    renderer.key(e.code, true);
  }
}

async function loadScene() {
  if (fault.value) focusArena();
  renderer?.dispose();
  renderer=undefined;
  fault.value = ready.value = false;
  try {
    const [{ TrialScene },library] = await Promise.all([
      import("./trialScene"),
      portable ? null : import("../../game/visual/assets/characterAnimAssets").then(m=>m.CharacterAnimLibrary.load()),
    ]);
    if (closed || !surface.value) return;
    const sound=await props.loadAudio?.();
    if (closed || !surface.value) return;
    // 图集清单缺失时试法庭仍可通过场景内的几何后备进行施法。
    renderer = new TrialScene(surface.value, setupTrial(), library,
      (result, lines) => { stats.value = result; text.value = lines; }, props.quality, caster.value, sound,
      success=>{
        if (closed) return;
        if (!success) { fault.value=true; renderer?.dispose(); renderer=undefined; return; }
        ready.value=true;
        // 只接管默认焦点。载入资源时玩家可能已经在选角色、输入搜索词或编排槽位。
        if (document.activeElement === exitButton.value || document.activeElement === dialog.value) focusArena();
      }, props.flair);
    applyControls();
  } catch (error) {
    console.error("试法庭初始化失败", error);
    fault.value = true;
  }
}
onMounted(() => {
  dialog.value?.showModal();
  if(portable&&typeof location!=="undefined"){
    const selected=eliteBiomes.find(key=>location.hash==="#hunt-"+key);
    if(selected){hunt.value={biome:selected,rank:1};mode.value="tide";}
  }
  const preset=bundles.find(b=>b.name===props.initialBundle);
  if (!origin && preset) activate(trialSetup({wand:PRACTICE_WAND,slots:preset.slots}),preset);
  window.addEventListener("keydown", keyboard, true);
  window.addEventListener("keyup", keyboard, true);
  void loadScene();
});
onBeforeUnmount(() => {
  closed = true;
  window.removeEventListener("keydown", keyboard, true);
  window.removeEventListener("keyup", keyboard, true);
  renderer?.dispose();
  dialog.value?.close();
});
</script>

<style scoped src="./trial.css"></style>
