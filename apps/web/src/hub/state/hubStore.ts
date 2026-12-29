import { activeFamiliar, isFamiliarUnlocked, type FamiliarId } from "../data/familiars";
import { RUN_SETTINGS } from "@spellweft/game-data";
import { normalizeDailyBook } from "../daily/book";
import { claimDailyReward, dailyBoard } from "../daily";
import { recordsOf } from "../records";
import { activeRelic, canRestoreRelic, changeRelic, forgeRelic, ownedRelics, relicShelf } from "../relics/collection";
import type { RelicKey, RelicRank } from "../../game/relics/catalog";
import { isLegacyAdventureSlot, runIdFor } from "../../game/save/types";
/**
 * 遗迹大厅的状态中枢。
 *
 * 负责三件事：身份/档案的装载与持久化、页面导航、GameApp 的生命周期。
 * 业务规则调用 progression-core；引擎生命周期通过 GameApp 的公开方法完成，
 * 不在组件里各自维护一套状态。
 */
import { nextTick, reactive, watch } from "vue";
import {
  countItem,
  createCharacterProgress,
  type CharacterProgressState,
} from "@spellweft/progression-core";
import type { GameApp, GameBootOptions, RunSummary } from "../../game/GameApp";
import { bridge } from "../../game/bridge";
import { hud } from "../../ui/hud";
import { copyChoice, ordinary, type AscentChoice, type VoyageResult } from "../../game/expedition/ascent";
import { campaignOf, choiceAllowed } from "../growth/campaign";
import { playHubSound, setHubVolume } from "./hubAudio";
import { nextRestoreAttempt, restoreBlock, type RestoreBlock } from "./restoreReply";
import { publishBattleMix } from "../../audio/pageAudio";
import { confirmAction, navigateTo, openModal } from "./navigation";
import { isRunSettled, markRunSettled, probeAdventureSave, resolveSettledRunId } from "../adapters/adventureProbe";
import {
  LAST_SAVE_KEY,
  buildSaveMarker,
  parseSaveMarker,
  shouldAcceptMarkerWrite,
} from "../adapters/saveMarker";
import {
  SAVE_HEALTH_TEXT,
  restoreFailureMessage,
  type RestoreFailureKind,
  type RestoreStartResult,
  type SaveHealth,
  type SaveProbeResult,
} from "../../game/save/saveHealth";
import {
  ACHIEVEMENTS,
  RESEARCH_PROJECTS,
  STARTER_SPELL_IDS,
  WAND_UNLOCK_RULES,
  characterById,
  isPlayableCharacter,
  normalizeCharacterFields,
  createInitialProfile,
  DEFAULT_CHARACTER_ID,
  normalizeProfile,
  grantRunWands,
  wandById,
  ownedWandIdsOf,
  withWandUnlocks,
  type HubProfile,
} from "../data/content";
import {
  freezeWandBoot, validateLoadout, type LoadoutResult, type WandInstance, type WandBootSnapshot,
} from "../data/wandCollection";
import {
  allocateTalentNode,
  completeResearch,
  expandStash,
  combatModifiers,
  permanentBonuses,
  recordExploration,
  returnPotionsToStash,
  settleAdventure,
  wasAbandoned,
  takePotionsFromStash,
  unlockCharacterNode,
  type AdventureSettlement,
  type MutationResult,
} from "../adapters/progressionAdapter";
import {
  currentAccount,
  probeAccountService,
  registerAccount,
  logoutAccount,
} from "../adapters/accountAdapter";
import { ProfileAccessError, describeProfileAccess } from "../adapters/profileAccess";
import { createSaveAdapter, legacyProfileRunIdFor, loadProfileWithFallback, profileRunIdFor, type SaveAdapter } from "../adapters/saveAdapter";

export type HubPhase = "boot" | "login" | "menu" | "game";

export interface AccountView {
  status: "checking" | "online" | "offline";
  mode: "cloud" | "local";
  nickname: string;
  accountId: string | null;
  error: string | null;
}

export interface SessionView {
  active: boolean;
  suspended: boolean;
  finalized: boolean;
  runId: string;
  startedAt: number;
  characterId: string;
  wandId: string;
  /**
   * 本局开局时的法术槽配置。
   *
   * 结算界面的「再次踏入遗迹 / 重新挑战」要按玩家这一局的出装直接重开，
   * 第 44 轮起读档局从出发快照回填，角色在局内更换的法杖不会被带到重开局。
   */
  startingSlots: (string | null)[];
  potions: number;
  summary: RunSummary | null;
  /**
   * 上一次「继续冒险」失败的真实原因。
   *
   * 单独一个字段而不是复用 hub.account.error：账号错误与存档错误是两件事，
   * 混在一起会让登录页/大厅显示错误的文案。
   */
  restoreError: string;
}

export interface SettlementView {
  battle?: import("../records").BattleTotals;
  relic?: import("../relics/collection").RelicUse;
  readyDailies?: number;
  voyage?: VoyageResult;
  /** 本次结算实际新增的收藏实例，包含战绩解锁和胜利带出的掉落。 */
  newWandNames?: string[];
  forgeReady?: string[];
  outcome: "victory" | "gameover" | "abandoned";
  grants: { "mana-crystal": number; ore: number; "special-crystal": number };
  lost: { "mana-crystal": number; ore: number; "special-crystal": number };
  researchPoints: number;
  accountLevelGained: number;
  characterLevelGained: number;
  kills: number;
  survivedSeconds: number;
}

export interface AdventureLoadout {
  ascent?: AscentChoice;
  wandInstanceId?: string;
  characterId: string;
  wandId: string;
  slots: (string | null)[];
  potions: number;
}

export interface SaveStatus {
  conflict?: boolean;
  state: "idle" | "saving" | "saved" | "error";
  message: string;
  at: number;
}

/**
 * 「继续冒险」读档恢复的遮罩状态（ISSUE-058）。
 *
 * 只记录**真实可观测**的阶段，没有任何百分比、预计时长或假进度条：
 * - idle：没有恢复
 * - preparing：玩家已点击、遮罩已出现，等一帧后才挂 canvas（GameApp 构造之前）
 * - reading：GameApp 已构造完成（引擎/场景已建），读档流程已被触发
 * - restoring：GameApp 的 continueRun 正在跑（真实信号 hud.menuBusy === true：
 *   IndexedDB 读档 + adoptRestored 重建世界都在这个窗口内）
 * - failed：恢复失败，遮罩保留成可重试的失败态
 *
 * GameApp 内部没有再细分「读档完成」与「重建完成」的回调，也不在本 Agent 的
 * 文件所有权内，所以这里不凭空拆出更多阶段，只沿用真实存在的窗口。
 */
export type RestoreStage = "idle" | "preparing" | "reading" | "restoring" | "failed";

export interface RestoreState {
  active: boolean;
  stage: RestoreStage;
  /** 失败时的真实原因（来自 GameApp 的 failResume 或本地的自动收口），非失败时为空串 */
  error: string;
  /** 首次点击确定的槽，重试不得自动改成另一局。 */
  targetId?: string;
  rechecking?: boolean;
  checks?: number;
  /** 同一失败面板中真正启动恢复的次数。仅检查目录不计入。 */
  attempt: number;
  /** 恢复开始时间戳；遮罩据此算真实已用秒数（不是假进度） */
  startedAt: number;
  /** 当前阶段的开始时间戳：卡死判据按「阶段」计时，而不是按总时长 */
  stageChangedAt: number;
  /** 本轮是否真的观察到 GameApp 进入过 continueRun 的忙碌段 */
  sawBusy: boolean;
  /**
   * 本轮恢复的失败标志，只在开始新一轮时清空。
   *
   * 存在的理由（P2-2）：hud.menuBusy 由 true 翻回 false 既可能是「真的恢复成功」，
   * 也可能是 GameApp 内部 async IIFE 抛异常后被 finally 清掉忙碌标记。
   * 一旦写入失败标志，本轮无论如何都不允许再判成功。
   */
  failure: string | null;

  /**
   * 本次失败的分类（A1）。UI 与日志据此区分「存档不存在 / 损坏 / 读不出来 /
   * 版本不兼容 / 前置条件不满足」，而不是只拿到一句自由文本。
   */
  kind: RestoreFailureKind | null;
}

/** 同一阶段允许停留的最长时间：恢复是几百毫秒级的操作，超时说明读档链路卡住了 */
export const RESTORE_STALL_MS = 25_000;

/** 阶段的中文名，只用于自动收口时的失败文案（原因必须说清卡在哪一步） */
const RESTORE_STAGE_LABEL: Record<RestoreStage, string> = {
  idle: "空闲",
  preparing: "准备",
  reading: "读取存档",
  restoring: "重建世界",
  failed: "失败",
};

/** 空状态/收口状态：attempt 与最后一次失败原因保留给 UI 展示 */
export function emptyRestoreState(attempt = 0, error = ""): RestoreState {
  return {
    active: false,
    stage: "idle",
    error,
    attempt,
    startedAt: 0,
    stageChangedAt: 0,
    sawBusy: false,
    failure: null,
    kind: null,
  };
}

/** 开始新一轮恢复：清空上一轮的失败标志与观察记录 */
export function beginRestoreAttempt(prev: RestoreState): RestoreState {
  const now = Date.now();
  return {
    active: true,
    stage: "preparing",
    error: "",
    attempt: nextRestoreAttempt(prev),
    startedAt: now,
    stageChangedAt: now,
    sawBusy: false,
    failure: null,
    kind: null,
  };
}

/** 推进阶段：刷新卡死计时起点；一旦见过忙碌态就记住，供成功判定使用 */
export function enterRestoreStage(state: RestoreState, stage: RestoreStage): RestoreState {
  if (!state.active) return state;
  if (stage === "failed") return { ...state, stage, stageChangedAt: Date.now() };
  if (state.stage === "failed") return state;
  return {
    ...state,
    stage,
    stageChangedAt: Date.now(),
    sawBusy: state.sawBusy || stage === "restoring",
  };
}

/** 成功判定可用的真实证据：全部取自引擎/会话本身，不允许由遮罩或计时器编造 */
export interface RestoreEvidence {
  /** 会话是否还活着（失败收口会把它清掉） */
  sessionActive: boolean;
  /** GameApp 的失败原因通道：continueRun 的每个失败分支都会往里写 */
  menuError: string;
  /** 引擎里真实 RunState 的阶段；读不到就是 null */
  runPhase: string | null;
  /** 世界是否真的生成并被接管（getRegionInfo 能读到真实区域，且不是占位区域） */
  worldReady: boolean;
}

export type RestoreVerdict = { ok: true } | { ok: false; reason: string };

/**
 * 恢复成功时必须能读到的合法局状态枚举（GameApp.getRunPhase() 的返回类型）。
 *
 * 为什么不用「生命值 > 0」当世界就绪判据（ISSUE-058 R2-2）：读档后 hp ≤ 0 是*合法*存档 ——
 * 死亡边缘、濒死结算、gameover 存档都会被误判成「世界没接管」，把一次其实成功的恢复
 * 判失败并清掉 session。这里只认引擎自报的枚举值，与玩家血量无关。
 */
const RESTORE_RUN_PHASES = ["playing", "paused", "levelup", "victory", "gameover"] as const;

export function isRestoreRunPhase(phase: string | null | undefined): phase is (typeof RESTORE_RUN_PHASES)[number] {
  return typeof phase === "string" && (RESTORE_RUN_PHASES as readonly string[]).includes(phase);
}

/**
 * 「继续冒险」是否真的恢复成功。
 *
 * 只有 menuBusy 由 true→false 这一条是不够的（见 RestoreState.failure 的注释）：
 * 必须同时满足四条正向证据 —— 本轮没有失败标志、忙碌段真的进入过、
 * GameApp 的失败通道为空、引擎里的会话与世界真的就绪。
 * 任一条不成立就按失败收口，绝不静默进 /game。
 */
export function judgeRestoreCompletion(state: RestoreState, ev: RestoreEvidence): RestoreVerdict {
  if (!state.active) return { ok: false, reason: "本轮恢复已经收口" };
  if (state.failure) return { ok: false, reason: state.failure };
  if (!state.sawBusy) return { ok: false, reason: "没有观察到恢复真正开始（menuBusy 从未进入忙碌态）" };
  if (!ev.sessionActive) return { ok: false, reason: "会话已被失败收口，存档没有被接管" };
  if (ev.menuError) return { ok: false, reason: ev.menuError };
  if (!ev.runPhase) return { ok: false, reason: "读不到引擎里的真实局状态，无法确认存档已接管" };
  if (!isRestoreRunPhase(ev.runPhase)) {
    return { ok: false, reason: "引擎给出的局状态不是合法枚举（" + ev.runPhase + "），存档可能没有被接管" };
  }
  if (!ev.worldReady) return { ok: false, reason: "引擎里的世界没有就绪（读不到真实区域），存档可能没有被接管" };
  return { ok: true };
}

/** 防重入：恢复进行中（且不是失败态）时再点「继续冒险」必须被忽略 */
export function canStartRestore(state: RestoreState): boolean {
  return !(state.active && state.stage !== "failed");
}

/** 只有失败态才允许重试；重试只重读同一份存档，不删档、不改格式 */
export function canRetryRestore(state: RestoreState): boolean {
  return state.stage === "failed";
}


export const hub = reactive({
  phase: "boot" as HubPhase,
  ready: false,
  account: {
    status: "checking",
    mode: "local",
    nickname: "",
    accountId: null,
    error: null,
  } as AccountView,
  profile: null as HubProfile | null,
  recordingReward: false,
  loginBusy: false,
  loginError: "",
  profileFault: null as ReturnType<typeof describeProfileAccess> | null,
  save: { state: "idle", message: "", at: 0 } as SaveStatus,
  /**
   * 读档恢复遮罩的真实状态源：RestoreOverlay.vue 只读这里，自己不算进度。
   * 与 session.restoreError 的分工：后者是失败后停在大厅时的内联提示，
   * 这个字段只在「恢复进行中 / 刚失败」期间有效。
   */
  restore: emptyRestoreState() as RestoreState,
  /**
   * 刷新后「继续冒险」是否可用：来自真实存档索引（IndexedDB），
   * 不是内存里的 session.active —— 后者刷新即失效。
   */
  restorable: emptyRestorable(),
  /** 是否已经用真实索引探测过一次（未探测完之前用 localStorage 标记兜底） */
  restorableChecked: false,
  readingAdventureIndex: false,
  session: {
    active: false,
    suspended: false,
  restoreError: "",
    finalized: false,
    runId: "",
    startedAt: 0,
    characterId: DEFAULT_CHARACTER_ID,
    wandId: "",
    startingSlots: [],
    potions: 0,
    summary: null,
  } as SessionView,
  gameVisible: false,
  gameAttached: false,
  lastSettlement: null as SettlementView | null,
  closing: false,
  closeError: "",
  notice: null as { text: string; tone: "info" | "error" | "success" } | null,
});

let adapter: SaveAdapter | null = null;

function bindProfileStorage(next: SaveAdapter | null): void {
  const previous = adapter;
  adapter = next;
  if (previous && previous !== next) {
    void previous.close?.().catch(error => console.warn("[profile] 档案连接未关闭", error));
  }
}
let game: GameApp | null = null;
let bootOptions: GameBootOptions | null = null;
let saveTimer: number | null = null;
let noticeTimer: number | null = null;
let phaseInitialized = false;

function nowRunId(): string {
  return "run." + Date.now().toString(36) + "." + Math.floor(Math.random() * 1e6).toString(36);
}

function setNotice(text: string, tone: "info" | "error" | "success" = "info"): void {
  hub.notice = { text, tone };
  if (noticeTimer !== null) window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    hub.notice = null;
  }, 3200);
}

export function flash(text: string, tone: "info" | "error" | "success" = "info"): void {
  setNotice(text, tone);
}

function applySettingsToDom(): void {
  const profile = hub.profile;
  const settings = profile?.settings ?? { masterVolume: 0.7, quality: "high" as const, uiScale: 1 };
  // 变量名必须与 hub.css 的 --ui-scale 间接层一致，否则会被 .hub-root 的局部值覆盖
  document.documentElement.style.setProperty("--hub-ui-scale", String(settings.uiScale));
  setHubVolume(settings.masterVolume);
  if (profile) publishBattleMix(profile.settings);
  if (game) {
    game.applyQuality(settings.quality);
    game.applyVisuals?.(profile?.settings.guideMode, profile?.settings.spellFlair);
    game.applyBattleRate?.(profile?.settings.battleRate);
  }
  bridge.actions?.setVolume(settings.masterVolume);
}

function setProfile(profile: HubProfile): void {
  // 所有写入口都过一遍法杖字段归一化（第 43 轮）：新档/普通读档/续玩覆盖三条路径共用一份兜底，
  // 已合法时原样返回，不会多存一次、也不会吞掉调用方刚写进去的其它字段。
  hub.profile = normalizeProfile(profile);
  hub.account.nickname = profile.nickname;
  hub.account.accountId = profile.accountId;
  hub.account.mode = profile.accountMode;
  applySettingsToDom();
}

let saveSequence = 0;
async function persistNow(profile: HubProfile | null = hub.profile): Promise<boolean> {
  const destination = adapter;
  if (!destination || !profile) return false;
  const seq = ++saveSequence;
  let conflict = false;
  hub.save = { state: "saving", message: "正在记录…", at: Date.now() };
  try {
    if (destination.durable === false) throw new Error("本地存储不可用");
    const outcome = await destination.save(profile);
    if (destination !== adapter) return false;
    if (!outcome.ok) {
      conflict = outcome.code === "revision-conflict";
      throw new Error(outcome.message);
    }
    if (seq === saveSequence) hub.save = { state: "saved", message: "已保存", at: Date.now() };
    return true;
  } catch (error) {
    if (destination === adapter && seq === saveSequence) {
      const message = describeThrown(error);
      hub.save = { state: "error", message, at: Date.now(), ...(conflict && { conflict: true }) };
      // 结算遇到版本冲突会先重算一次，失败提示由重算的最终结果决定。
      if (!(hub.closing && conflict)) setNotice("档案保存失败，" + message, "error");
    }
    return false;
  }
}

function queueSave(): void {
  if (hub.closing) return;
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  // 防抖期间也属于尚未写入；更早的异步成功回调不得覆盖它。
  saveSequence++;
  hub.save = { state: "saving", message: "正在记录…", at: Date.now() };
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    void persistNow();
  }, 260);
}

export function mutateProfile(
  mutator: (profile: HubProfile) => MutationResult,
  onRecorded?: () => void,
): boolean {
  if (hub.closing || hub.recordingReward) return false;
  const profile = hub.profile;
  if (!profile) return false;
  const result = mutator(profile);
  if (!result.ok || !result.profile) {
    setNotice(result.message ?? "操作未完成", "error");
    return false;
  }
  setProfile(result.profile);
  if (onRecorded) {
    if (saveTimer !== null) window.clearTimeout(saveTimer);
    saveTimer = null;
    const submitted = hub.profile;
    void persistNow(submitted).then(written => {
      if (hub.profile !== submitted) return;
      if (written && hub.save.state === "saved") onRecorded();
      else if (!written && hub.save.state === "error") setProfile(profile);
    });
  } else queueSave();
  return true;
}

// ---------------------------------------------------------------------------
// 登录与档案
// ---------------------------------------------------------------------------

type ProfileRequest = { accountId: string | null; nickname?: string; mode: "cloud" | "local" };
let retryRequest: ProfileRequest | null = null;

function showLogin(): void {
  hub.phase = "login";
  hub.ready = true;
  navigateTo("/login");
}

/** 只有空槽接受新昵称。失败时留在门口，重试沿用刚才的身份并从存储重新开始读。 */
async function openProfile(accountId: string | null, nickname: string | undefined, mode: "cloud" | "local"): Promise<void> {
  const runId = profileRunIdFor(accountId);
  let destination: SaveAdapter | undefined;
  const request = { accountId, nickname, mode };
  retryRequest = request;
  try {
    const profileAdapter = await createSaveAdapter(runId, () => hub.profile);
    destination = profileAdapter;
    if (profileAdapter.durable === false) throw new ProfileAccessError("read");
    const legacyRunId = legacyProfileRunIdFor(accountId);
    const restored = mode === "local" ? await profileAdapter.load() : (await loadProfileWithFallback({
      accountId,
      loadNew: () => profileAdapter.load(),
      loadLegacy: async () => {
        if (legacyRunId === runId) return null;
        const legacy = await createSaveAdapter(legacyRunId, () => hub.profile);
        try {
          // 旧键中的非 ASCII 字符可能被去掉，甚至与本机档同名。绝不跨身份迁移。
          const candidate = await legacy.load();
          return candidate?.accountId === accountId && candidate.accountMode === "cloud" ? candidate : null;
        } finally {
          await legacy.close?.();
        }
      },
      saveNew: (candidate) => profileAdapter.save(candidate),
    })).profile;
    if (retryRequest !== request) return;
    if (restored && ((restored.accountId ?? null) !== accountId ||
        (restored.accountMode && restored.accountMode !== mode))) {
      throw new ProfileAccessError("owner");
    }
    if (!restored && nickname === undefined) {
      hub.profileFault = null;
      retryRequest = null;
      showLogin();
      return;
    }

    const source = restored ?? createInitialProfile(nickname!, accountId, mode);
    const normalized = normalizeProfile(source);
    if (source.daily !== undefined) {
      const daily = normalizeDailyBook(source.daily);
      if (daily) normalized.daily = daily;
      else delete normalized.daily;
    }
    if (source.records !== undefined) normalized.records = recordsOf(source);
    if (source.relics !== undefined) normalized.relics = ownedRelics(source);
    const profile = { ...normalized, accountId, accountMode: mode,
      nickname: mode === "local" && nickname !== undefined ? nickname : normalized.nickname };
    const changed = !restored || nickname !== undefined || !restored.wandCollection ||
      normalizeCharacterFields(restored) !== restored;
    if (changed) {
      try {
        const saved = await profileAdapter.save(profile);
        if (!saved.ok) throw new ProfileAccessError("write");
      } catch {
        throw new ProfileAccessError("write");
      }
    }
    if (retryRequest !== request) return;
    bindProfileStorage(profileAdapter);
    hub.phase = "boot";
    setProfile(profile);
    hub.account.status = mode === "cloud" ? "online" : "offline";
    hub.save = { state: "saved", message: "已保存", at: Date.now() };
    hub.profileFault = null;
    retryRequest = null;
    // 不让大厅暂时把尚未完成探测的存档渲染成空槽。
    await refreshRestorable();
    if (adapter !== profileAdapter) return;
    hub.phase = "menu";
    hub.ready = true;
    navigateTo("/menu");
  } catch (error) {
    if (retryRequest !== request) return;
    hub.profileFault = describeProfileAccess(error);
    showLogin();
  } finally {
    if (destination && destination !== adapter) await destination.close?.().catch(() => {});
  }
}

export async function retryProfile(): Promise<void> {
  if (hub.loginBusy || !retryRequest || !hub.profileFault) return;
  const { accountId, nickname, mode } = retryRequest;
  hub.loginBusy = true;
  try {
    await openProfile(accountId, nickname, mode);
  } finally {
    hub.loginBusy = false;
  }
}

export async function bootHub(): Promise<void> {
  if (hub.ready || phaseInitialized) return;
  phaseInitialized = true;
  applySettingsToDom();

  hub.account.status = "checking";
  const online = await probeAccountService();
  if (online) {
    hub.account.status = "online";
    const me = await currentAccount();
    if (me.ok) {
      await openProfile(me.value.accountId, me.value.nickname, "cloud");
      return;
    }
    hub.account.status = "online";
    hub.account.error = null;
    hub.phase = "login";
    hub.ready = true;
    navigateTo("/login");
    return;
  }

  // 账号服务不可达：尝试恢复同一浏览器里的本地单机档案，并明确标注离线
  hub.account.status = "offline";
  await openProfile(null, undefined, "local");
}

/** 登录页的「重试连接」：重新探测账号服务；若已有会话直接恢复档案 */
export async function refreshAccountStatus(): Promise<void> {
  if (hub.account.status === "checking" || hub.loginBusy || hub.profileFault) return;
  hub.account.status = "checking";
  const online = await probeAccountService();
  hub.account.status = online ? "online" : "offline";
  if (!online) return;
  const me = await currentAccount();
  if (me.ok) await openProfile(me.value.accountId, me.value.nickname, "cloud");
}

export async function loginWithNickname(rawNickname: string): Promise<void> {
  const nickname = rawNickname.trim();
  if (hub.loginBusy || hub.profileFault || (hub.ready && hub.account.status === "checking")) return;
  if (nickname.length < 2 || nickname.length > 16) {
    hub.loginError = "昵称需要 2–16 个字符";
    return;
  }
  hub.loginBusy = true;
  hub.loginError = "";
  try {
    if (hub.account.status === "online") {
      const result = await registerAccount(nickname);
      if (!result.ok) {
        hub.loginError =
          result.code === "nickname_taken"
            ? "这个昵称已经被其他织者占用，换一个吧。"
            : result.code === "rate_limited"
              ? "注册过于频繁，请稍后再试。"
              : result.code === "offline"
                ? "账号服务刚刚断开，请刷新后重试。"
                : result.message;
        return;
      }
      openModal({
        kind: "recovery",
        title: "记下你的恢复码",
        message:
          "这是找回这个账号的唯一凭证，只显示这一次。请把它抄到安全的地方；昵称冲突时无法凭昵称重新登录。",
        code: result.value.recoveryCode,
      });
      await openProfile(result.value.identity.accountId, result.value.identity.nickname, "cloud");
    } else {
      await openProfile(null, nickname, "local");
    }
  } finally {
    hub.loginBusy = false;
  }
}

export async function logout(): Promise<void> {
  if (hub.recordingReward || hub.closing || (hub.session.active && !(await abandonCurrentGame(false)))) return;
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
    if (!(await persistNow())) return;
  }
  const wasCloud = hub.account.mode === "cloud";
  if (wasCloud) await logoutAccount();
  bindProfileStorage(null);
  hub.profile = null;
  hub.account = {
    status: wasCloud ? "online" : "offline",
    mode: "local",
    nickname: "",
    accountId: null,
    error: null,
  };
  hub.phase = "login";
  hub.lastSettlement = null;
  hub.session = {
    active: false,
    suspended: false,
  restoreError: "",
    finalized: false,
    runId: "",
    startedAt: 0,
    characterId: DEFAULT_CHARACTER_ID,
    wandId: "",
    startingSlots: [],
    potions: 0,
    summary: null,
  };
  navigateTo("/login");
}

export function requestLogout(): void {
  if (!hub.profile) return;
  confirmAction(
    "退出当前档案",
    "退出不会删除已保存的永久成长。若当前有未结束的冒险，会按「放弃冒险」处理。",
    "退出",
    () => {
      void logout();
    },
  );
}

// ---------------------------------------------------------------------------
// 设置
// ---------------------------------------------------------------------------

export function updateSettings(patch: Partial<HubProfile["settings"]>): void {
  if (hub.closing || hub.recordingReward) return;
  const profile = hub.profile;
  if (!profile) return;
  const next: HubProfile = { ...profile, settings: { ...profile.settings, ...patch } };
  setProfile(next);
  queueSave();
}

export function selectCharacter(characterId: string): void {
  if (hub.closing || hub.recordingReward) return;
  const profile = hub.profile;
  if (!profile) return;
  if (!isPlayableCharacter(characterId) || !profile.meta.characters[characterId] || profile.selectedCharacterId === characterId) return;
  setProfile({ ...profile, selectedCharacterId: characterId });
  queueSave();
}

// ---------------------------------------------------------------------------
// 成长操作
// ---------------------------------------------------------------------------

export function allocateTalent(nodeId: string): boolean {
  const ok = mutateProfile((profile) => allocateTalentNode(profile, nodeId));
  if (ok) playHubSound("confirm");
  return ok;
}

export function unlockSkill(nodeId: string, characterId?: string): boolean {
  const ok = mutateProfile((profile) => unlockCharacterNode(profile, nodeId, characterId));
  if (ok) playHubSound("confirm");
  return ok;
}

/** 研究目标是档案中的书签。不会预扣资源，也不会自动购买前置。 */
export function setResearchTarget(projectId: string | null): boolean {
  const ok = mutateProfile(profile => {
    const research = { ...profile.research };
    if (projectId === null) delete research.target;
    else {
      if (!RESEARCH_PROJECTS.some(project => project.id === projectId) ||
          research.completed.includes(projectId)) return { ok: false, message: "请选择尚未完成的研究" };
      research.target = projectId;
    }
    return { ok: true, profile: { ...profile, research } };
  }, () => setNotice(projectId ? "研究目标已标记" : "已取消研究目标", "success"));
  if (ok) playHubSound("confirm");
  return ok;
}

/** 先完成持久化，再公开余额、研究与领取状态。旧档案的队列写入先行。 */
async function commitProfileChange(source: HubProfile, candidate: HubProfile, message?: string): Promise<boolean> {
  if (hub.closing || hub.recordingReward || source !== hub.profile ||
      (game && hub.phase === "game" && !hub.session.suspended)) return false;
  hub.recordingReward = true;
  try {
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
      void persistNow(source);
    }
    if (!await persistNow(candidate) || hub.profile !== source) return false;
    setProfile(candidate);
    if (message) {
      setNotice(message, "success");
      playHubSound("confirm");
    }
    return true;
  } finally {
    hub.recordingReward = false;
  }
}

export async function researchProject(projectId: string): Promise<boolean> {
  const source = hub.profile;
  if (!source || hub.closing || hub.recordingReward || hub.phase === "game") return false;
  const result = completeResearch(source, projectId);
  if (!result.ok || !result.profile) {
    setNotice(result.message ?? "未能研究这项法术", "error");
    return false;
  }
  return commitProfileChange(source, result.profile, "研究完成，法术已写入永久法术库");
}

export async function claimDaily(day: string, id: string): Promise<boolean> {
  const source = hub.profile;
  if (!source || hub.closing || hub.recordingReward || hub.phase === "game") return false;
  const result = claimDailyReward(source, day, id);
  if (!result.ok) {
    setNotice(result.message, "error");
    return false;
  }
  return commitProfileChange(source, result.profile, result.message);
}

async function commitRelic(mutate: (profile: HubProfile) => ReturnType<typeof forgeRelic>): Promise<boolean> {
  const source = hub.profile;
  if (!source || hub.phase === "game" || hub.closing || hub.recordingReward) return false;
  const result = mutate(source);
  if (!result.ok) { setNotice(result.message, "error"); return false; }
  return commitProfileChange(source, result.profile, result.message);
}

export function craftRelic(id: RelicKey, rank: RelicRank): Promise<boolean> {
  return commitRelic(source => forgeRelic(source, id, rank));
}
export function wearRelic(id: RelicKey | null): Promise<boolean> {
  return commitRelic(source => changeRelic(source, id));
}

export function upgradeStash(): boolean {
  const ok = mutateProfile((profile) => expandStash(profile));
  if (ok) playHubSound("confirm");
  return ok;
}

export function achievementUnlockedAt(id: string): number | null {
  const value = hub.profile?.achievements[id];
  return value ?? null;
}

export function achievementProgress(id: string): { progress: number; target: number; unlocked: number | null } {
  const profile = hub.profile;
  const def = ACHIEVEMENTS.find((entry) => entry.id === id);
  if (!profile || !def) return { progress: 0, target: 1, unlocked: null };
  return { progress: def.progress(profile), target: def.target, unlocked: profile.achievements[id] ?? null };
}

// ---------------------------------------------------------------------------
// 游戏生命周期
// ---------------------------------------------------------------------------

/**
 * 等浏览器真正绘制一帧。单次 rAF 的回调仍在绘制之前执行，所以用双 rAF，
 * 保证遮罩已经出现在屏幕上，再去跑 GameApp 构造里的同步重活。
 * 非浏览器环境（node 测试）没有 rAF，直接放行，避免把流程卡死。
 */
function nextFrame(): Promise<void> {
  if (typeof requestAnimationFrame !== "function") return Promise.resolve();
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

/**
 * 恢复期间的两道守护（P2-1 / P2-2）：
 *
 * 1. 卡死定时器：同一阶段停留超过 RESTORE_STALL_MS 就自动按失败收口。
 *    这是真实实现，不是文案 —— 每次阶段推进都重新计时，成功/失败/收口时清除。
 * 2. 未捕获异常监听：GameApp 里 continueRun 的 async IIFE 没有 catch，
 *    抛异常时 finally 会把 menuBusy 清回 false，看起来和成功一模一样。
 *    在恢复窗口内捕获 unhandledrejection / error，写进失败标志，
 *    让 settleRestore 判成 failed，而不是把玩家静默送进空世界。
 *    注意这里**只认与本次恢复相关的错误**（见 isRestoreRelatedError）：窗口内
 *    其它无关的 Promise 拒绝必须放行，否则会把一次成功的恢复冤枉成失败。
 */
let restoreStallTimer: ReturnType<typeof setTimeout> | null = null;
let restoreErrorHooked = false;

function clearRestoreStallTimer(): void {
  if (restoreStallTimer === null) return;
  clearTimeout(restoreStallTimer);
  restoreStallTimer = null;
}

function armRestoreStallTimer(): void {
  clearRestoreStallTimer();
  const pending = hub.restore;
  const stage = pending.stage;
  if (!pending.active || stage === "failed") return;
  const timer = setTimeout(() => {
    if (restoreStallTimer !== timer || hub.restore !== pending) return;
    restoreStallTimer = null;
    if (!pending.active || pending.stage !== stage) return;
    abortRestore(
      "恢复在「" + (RESTORE_STAGE_LABEL[stage] ?? stage) + "」阶段停留超过 " + Math.round(RESTORE_STALL_MS / 1000) + " 秒，已自动停止等待。",
    );
  }, RESTORE_STALL_MS);
  // node/vitest 下不要因为定时器挂着而不退出；浏览器里没有 unref
  (timer as unknown as { unref?: () => void }).unref?.();
  restoreStallTimer = timer;
}

/** 把任意抛出物转成可展示的原因，不吞掉真实 message */
function describeThrown(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return "未知错误";
}

/** 写失败标志：一旦写入，本轮不可能再被判成功；只在 beginRestoreAttempt 里清空 */
function markRestoreFailure(reason: string): void {
  if (!hub.restore.active || hub.restore.stage === "failed") return;
  if (!hub.restore.failure) hub.restore.failure = reason;
}

/**
 * 「这次错误与本次恢复有关吗」（ISSUE-058 R2-1）。
 *
 * 为什么不能把恢复窗口里的一切未捕获错误都判失败：恢复期间页面还在跑别的异步
 * （音频解码、遥测上报、存档元信息探测、其它组件的事件…），它们的拒绝跟这次读档
 * 毫无关系。一律计失败会冤枉一次**已经成功**的恢复 —— 清掉 session、把玩家退回大厅。
 * 因此只有能从 message / stack / 文件名里认出「恢复链路」的才写失败标志：
 * 标识覆盖 continueRun、adoptRestored、restoreRun/restoreAttempt/restoreIncomplete、
 * componentIssues、snapshotProvider、checksum、world*gen、GameApp.ts 栈帧、game/save、
 * loadLatest、menuBusy，以及中文的「存档 / 读档 / 恢复 / 世界生成 / 组件」。
 *
 * 已知限制：不把「恢复」当成无条件的兜底词——像 `Failed to fetch`、ResizeObserver 之类
 * 与本次读档无关的拒绝必须放行。确实认不出来源的真实失败会走第 3 条的兜底收口。
 *
 * 为什么这样不会漏掉真实的恢复失败：
 * 1. 主通道完全不受影响：continueRun 的每个失败分支都会写 bridge.onResumeFailed
 *    与 hud.menuError，这两条都不经过全局监听；
 * 2. 这个 hook 只是 continueRun 那条没有 catch 的 IIFE 的兜底。真实抛出的异常，栈帧
 *    里一定有 GameApp.ts / save / worldgen 这些路径，message 也多是「恢复/组件/快照/
 *    校验」一类字样，必然命中上面的标识；
 * 3. 即使真的漏掉一个「message 与 stack 都看不出出处」的异常，也绝不会被误判成功：
 *    settleRestore 仍要求会话存活 + 合法 runPhase + 世界就绪，而且还有
 *    RESTORE_STALL_MS 卡死定时器兜底收口 —— 结果依旧是失败态，不是假成功；
 * 4. 被忽略的拒绝不会静默消失：一律 console.warn 留证据，且不改 session / 失败标志。
 */
const RESTORE_RELATED_SOURCE =
  /continueRun|adoptRestored|adoptRestore|restoreRun|restoreAttempt|restoreIncomplete|restore-incomplete|componentIssues|unrestoredComponents|requireComplete|snapshotProvider|checksum|worldgen|world-gen|loadLatest|menuBusy|GameApp|game[\\/]save|存档|读档|恢复|世界生成|组件/;

/** 把任意抛出物摊平成「搜得到的字符串」：name + message + stack（普通对象取 message/stack） */
function describeErrorSource(error: unknown): string {
  if (error instanceof Error) return [error.name, error.message, error.stack ?? ""].join("\n");
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const record = error as { message?: unknown; stack?: unknown };
    const parts: string[] = [];
    if (typeof record.message === "string") parts.push(record.message);
    if (typeof record.stack === "string") parts.push(record.stack);
    return parts.join("\n");
  }
  return "";
}

function isRestoreRelatedError(source: string): boolean {
  return source.length > 0 && RESTORE_RELATED_SOURCE.test(source);
}

function onRestoreUnhandledRejection(event: PromiseRejectionEvent): void {
  const reason = event?.reason;
  if (!isRestoreRelatedError(describeErrorSource(reason))) {
    // 与本次恢复无关：只留证据，绝不改 session / 失败标志（判失败的只有 markRestoreFailure）
    console.warn("[restore] 忽略与本次恢复无关的未捕获异常：", reason);
    return;
  }
  markRestoreFailure("恢复过程中出现未捕获异常：" + describeThrown(reason));
}

function onRestoreGlobalError(event: ErrorEvent): void {
  const detail = event as { message?: string; error?: unknown; filename?: string } | undefined;
  const source = [detail?.message ?? "", describeErrorSource(detail?.error), detail?.filename ?? ""].join("\n");
  if (!isRestoreRelatedError(source)) {
    console.warn("[restore] 忽略与本次恢复无关的未捕获错误：", detail?.message ?? detail);
    return;
  }
  markRestoreFailure("恢复过程中出现未捕获错误：" + (detail?.message || describeThrown(detail?.error) || "未知错误"));
}

function hookRestoreErrors(): void {
  if (restoreErrorHooked || typeof window === "undefined") return;
  window.addEventListener("unhandledrejection", onRestoreUnhandledRejection as EventListener);
  window.addEventListener("error", onRestoreGlobalError as EventListener);
  restoreErrorHooked = true;
}

function unhookRestoreErrors(): void {
  if (!restoreErrorHooked || typeof window === "undefined") return;
  window.removeEventListener("unhandledrejection", onRestoreUnhandledRejection as EventListener);
  window.removeEventListener("error", onRestoreGlobalError as EventListener);
  restoreErrorHooked = false;
}

/** 状态一变就重新同步守护：进行中挂定时器 + 异常监听，收口/失败全部拆掉 */
function syncRestoreGuards(): void {
  if (hub.restore.active && hub.restore.stage !== "failed") {
    hookRestoreErrors();
    armRestoreStallTimer();
    return;
  }
  clearRestoreStallTimer();
  unhookRestoreErrors();
}

function resetRestore(attempt = 0, error = ""): void {
  cancelRetryCheck?.();
  hub.restore = emptyRestoreState(attempt, error);
  syncRestoreGuards();
}

/** 开始一轮读档恢复：遮罩立即进入 preparing，后续阶段由真实边界推进 */
function beginRestore(): void {
  cancelRetryCheck?.();
  // 较早的目录请求不再代表本次选择，不能在新轮启动后覆盖其状态。
  ++probeEpoch;
  hub.restore = { ...beginRestoreAttempt(hub.restore), targetId: bootOptions?.resumeRunId };
  syncRestoreGuards();
}

/**
 * 恢复的真实完成点：所有正向证据都成立之后才切路由进 /game。
 *
 * 这里不再拿 menuBusy 当唯一依据 —— 它翻回 false 既可能是真的接管成功，
 * 也可能是 continueRun 内部异常被 finally 清掉忙碌标记（见 RestoreState.failure）。
 */
function finishRestore(): void {
  if (!hub.restore.active) return;
  const summary = game?.getRunSummary();
  if (summary) {
    adoptSessionSummary(summary);
    hub.session.potions = summary.potionsLeft;
  }
  if (summary?.adventureRunId) hub.session.runId = summary.adventureRunId;
  if (summary && bootOptions) bootOptions.ascent = summary.voyage ? copyChoice(summary.voyage) : ordinary();
  const legacySlot = bootOptions?.legacySlot;
  if (legacySlot && hub.profile && !hub.profile.adoptedAdventureSlots?.includes(legacySlot)) {
    setProfile({ ...hub.profile, adoptedAdventureSlots: [...(hub.profile.adoptedAdventureSlots ?? []), legacySlot] });
    void persistNow();
  }
  if (summary?.startingWand && bootOptions) {
    hub.session.wandId = summary.startingWand.templateId;
    hub.session.startingSlots = [...summary.startingWand.slots];
    bootOptions.startingWand = summary.startingWand;
  }
  resetRestore();
  hub.session.restoreError = "";
  hub.phase = "game";
  navigateTo("/game");
}

/** 读引擎里真实的 RunState 阶段；没有实例或读取抛异常时返回 null，当作「无证据」 */
function currentRunPhase(): string | null {
  if (!game) return null;
  try {
    return game.getRunPhase();
  } catch {
    return null;
  }
}

/**
 * 世界是否真的生成并被接管（ISSUE-058 R2-2 的就绪判据）。
 *
 * getRegionInfo() 直接读 this.world.world：世界还没生成时它会抛异常；生成后若找不到
 * 起始区域会退化成 biomeId="unknown" / regionLabel="未知区域"。这两种情况都说明
 * adopt（读档重建世界）没走完，不能算就绪 —— 但它和玩家血量无关，hp ≤ 0 的合法存档
 * 同样应当判成功。
 */
function currentWorldReady(): boolean {
  if (!game) return false;
  try {
    const info = game.getRegionInfo();
    if (!info || typeof info.biomeId !== "string") return false;
    return info.biomeId !== "" && info.biomeId !== "unknown" && info.regionLabel !== "未知区域";
  } catch {
    return false;
  }
}

/**
 * menuBusy 由 true 翻回 false 之后的最终裁决。
 *
 * 成功 → 进 /game；证据不足 → 按失败收口（退回大厅 + 真实原因 + 保留存档）。
 * 判定逻辑放在 judgeRestoreCompletion 里，纯函数、可单测。
 */
function settleRestore(): void {
  if (!hub.restore.active || hub.restore.stage !== "restoring") return;
  const verdict = judgeRestoreCompletion(hub.restore, {
    sessionActive: hub.session.active && hub.session.runId !== "",
    menuError: hud.menuError,
    runPhase: currentRunPhase(),
    worldReady: currentWorldReady(),
  });
  if (verdict.ok) {
    finishRestore();
    return;
  }
  // 证据不足同样是「恢复失败」：保留存档，给真实原因和重试入口
  handleResumeFailed(verdict.reason);
}

/**
 * 恢复期间的唯一「进度」来源。
 *
 * GameApp.continueRun() 进出时会翻 hud.menuBusy（游戏内存档菜单也用这个字段，
 * 所以必须用 hub.restore.active 过滤掉那类翻动）。
 * flush: "sync" 是为了不漏掉「true → false」在一帧内结束的短窗口。
 */
watch(
  () => hud.menuBusy,
  (busy) => {
    if (!hub.restore.active || hub.restore.stage === "failed") return;
    if (busy) {
      hub.restore = enterRestoreStage(hub.restore, "restoring");
      return;
    }
    if (hub.restore.stage !== "restoring") return;
    // 延到宏任务再裁决：失败时 GameApp 会在同一段微任务链里紧接着调 bridge.onResumeFailed，
    // 未捕获异常也在这个窗口里被 unhandledrejection 记进失败标志，
    // 提前判定就会把「异常中断」误当成成功。
    const pending = hub.restore;
    setTimeout(() => {
      if (hub.restore === pending) settleRestore();
    }, 0);
  },
  { flush: "sync" },
);

/**
 * 阶段/开关一变就重新同步守护：定时器按「当前阶段」重新计时，
 * 收口（idle）或失败（failed）时把定时器与异常监听全部拆掉。
 * 遮罩和引擎都会推进阶段，统一挂在这里，避免某条路径漏挂/漏拆。
 */
watch(() => hub.restore.stage, syncRestoreGuards, { flush: "sync" });
watch(() => hub.restore.active, syncRestoreGuards, { flush: "sync" });

/** 返回副本，界面修改草稿时不得绕过装配校验或改变进行中的快照。 */
export function listWandInstances(): WandInstance[] {
  return (hub.profile?.wandCollection?.instances ?? []).map((item) => ({ ...item, slots: [...item.slots] }));
}

export function wandInstanceById(id: string): WandInstance | null {
  return listWandInstances().find((item) => item.instanceId === id) ?? null;
}

export async function saveWandLoadout(instanceId: string, slots: (string | null)[]):
    Promise<LoadoutResult | { ok: false; reason: "storage" }> {
  if (hub.closing || hub.recordingReward) return { ok: false, reason: "unknown-instance" };
  const profile = hub.profile;
  const collection = profile?.wandCollection;
  const item = collection?.instances.find((entry) => entry.instanceId === instanceId);
  if (!profile || !collection || !item) return { ok: false, reason: "unknown-instance" };
  const result = validateLoadout(item, slots, profile.meta.library.unlocked);
  if (!result.ok) return result;
  const same = item.slots.every((id, i) => id === slots[i]);
  if (same && hub.save.state === "saved") return result;
  const updated = { ...item, slots: [...slots], updatedAt: Date.now() };
  const instances = collection.instances.map((entry) => entry.instanceId === instanceId ? updated : entry);
  const candidate = same ? profile : { ...profile, wandCollection: { ...collection, instances } };
  const saved = await commitProfileChange(profile, candidate);
  return saved ? result : { ok: false, reason: "storage" };
}

export function selectWandInstance(instanceId: string): void {
  if (hub.closing || hub.recordingReward) return;
  const profile = hub.profile;
  const item = wandInstanceById(instanceId);
  if (!profile || !item || profile.selectedWandInstanceId === instanceId) return;
  setProfile({ ...profile, selectedWandId: item.templateId, selectedWandInstanceId: instanceId });
  queueSave();
}

/** 会话只记录这次冒险实际使用的织者，不反向修改大厅已选的下一局角色。 */
function adoptSessionSummary(summary: RunSummary): void {
  hub.session.summary = summary;
  if (isPlayableCharacter(summary.characterId)) hub.session.characterId = summary.characterId;
}

type FrozenLoadout = AdventureLoadout & {
  snapshot?: WandBootSnapshot;
  skillProgress?: CharacterProgressState;
};

export function selectFamiliar(id: FamiliarId | null): boolean {
  if (!hub.profile || (id !== null && !isFamiliarUnlocked(hub.profile, id))) return false;
  const changed = mutateProfile(profile => ({ ok: true, profile: { ...profile, selectedFamiliarId: id ?? undefined } }));
  if (changed) void persistNow();
  return changed;
}

/** 保留首局教学地图，后续冒险使用新种子，避开已占用和已结算的存档槽。 */
export function nextWorldIndex(first: boolean, occupied: (id: string) => boolean, roll = Math.random()): number {
  let index = first ? 0 : 1 + Math.floor(roll * 240000);
  for (let attempts = 0; attempts < 256; attempts++, index++) {
    if (!occupied(runIdFor("spellweft-" + (RUN_SETTINGS.baseSeed + index * 7919)))) return index;
  }
  throw new Error("未找到空闲冒险槽");
}

export function requestStartAdventure(request: AdventureLoadout): void {
  const profile = hub.profile;
  if (!profile) return;
  if (!isPlayableCharacter(request.characterId) || !profile.meta.characters[request.characterId]) {
    setNotice("请选择可出战的织者", "error");
    return;
  }
  const choice = request.ascent ?? ordinary();
  if (!choiceAllowed(profile, choice)) {
    setNotice("所选阶位或星印尚未解锁，请重新选择", "error");
    return;
  }
  // 必须在确认框显示前取快照。稍后再改永久装配只影响下一次出发。
  const item = request.wandInstanceId !== undefined
    ? wandInstanceById(request.wandInstanceId)
    : listWandInstances().find((entry) => entry.templateId === request.wandId);
  if (!item || !item.slots.some(Boolean)) {
    setNotice("请选择已拥有的法杖并装入法术", "error");
    return;
  }
  const snapshot = freezeWandBoot(item, wandById(item.templateId, profile));
  const loadout: FrozenLoadout = {
    ...request, ascent: copyChoice(choice),
    wandInstanceId: item.instanceId, wandId: item.templateId, slots: [...snapshot.slots], snapshot,
    skillProgress: characterProgressOf(profile, request.characterId),
  };
  if (hub.session.active && !hub.session.finalized) {
    confirmAction(
      "覆盖当前冒险",
      "当前有一局冒险处于挂起状态。开始新冒险会按「放弃」处理这一局，未结算的战利品不会保留。",
      "放弃并开始新局",
      () => {
        void startAdventure(loadout, true);
      },
      "danger",
    );
    return;
  }
  void startAdventure(loadout, false);
}

async function startAdventure(loadout: FrozenLoadout, force: boolean, resume = false): Promise<void> {
  if (!hub.profile) return;
  if (!isPlayableCharacter(loadout.characterId) || !hub.profile.meta.characters[loadout.characterId]) {
    setNotice("角色档案不可用，请重新选择织者", "error");
    return;
  }
  if (!resume && !choiceAllowed(hub.profile, loadout.ascent ?? ordinary())) {
    setNotice("远征条件已变化，请重新准备", "error");
    return;
  }
  if (!resume && needsAdventureIndex()) {
    // 等待重新读取时不能扣药、放弃当前局或用默认的首局 seed 占用未知槽。
    await retryAdventureIndex();
    return;
  }
  if (hub.recordingReward || hub.closing || (force && hub.session.active && !(await abandonCurrentGame(false)))) return;
  if (hub.session.active) return;
  if (!resume && needsAdventureIndex()) {
    setNotice("重新读取冒险记录后才能出发，原冒险已保留。", "error");
    return;
  }

  // 先确定槽位，找不到空位时不扣除药剂。继续冒险直接用探测到的槽。
  let worldIndex = 0;
  if (!resume) {
    const occupied = new Set([...(hub.restorable.occupiedRunIds ?? []), ...(hub.profile.closedAdventureSlots ?? [])]);
    if (hub.restorable.runId) occupied.add(hub.restorable.runId);
    try {
      worldIndex = nextWorldIndex(!hub.profile.stats.runs && !hub.profile.history.length,
        id => {
          const owned = adapter?.runId ? id + ":owner:" + adapter.runId : id;
          return occupied.has(id) || occupied.has(owned) || isRunSettled(owned) || isRunSettled(id);
        });
    } catch {
      setNotice("未找到空闲冒险槽，请先继续已有冒险。", "error");
      return;
    }
  }

  // 加载战斗模块可能失败。这里只预选数量，引擎构造成功后才提交扣除。
  const carried = resume || !Number.isFinite(loadout.potions) ? 0 :
    Math.max(0, Math.min(Math.floor(loadout.potions), countItem(hub.profile.meta.stash, "item.heal-potion"), 5));

  const bonuses = permanentBonuses(hub.profile);
  // 天赋的「倍率型」修正（伤害/减伤/移速/拾取）与「加值型」上限分开传：
  // 前者进本局战斗公式，后者只在建局时抬高上限，恢复对局时都不重算
  const combatMods = combatModifiers(hub.profile);
  const companion = resume ? null : activeFamiliar(hub.profile);
  const runId = nowRunId();
  bootOptions = {
    adventureRunId: runId,
    availableSpells: [...hub.profile.meta.library.unlocked],
    ascent: resume ? ordinary() : copyChoice(loadout.ascent ?? ordinary()),
    acceptAscent: choice => !!hub.profile && choiceAllowed(hub.profile, choice),
    vigilChart: { ...campaignOf(hub.profile).vigil?.regions },
    relic: resume ? undefined : activeRelic(hub.profile),
    acceptRelic: gear => !!hub.profile && canRestoreRelic(hub.profile, gear),
    profileKey: adapter?.runId,
    legacySlot: resume && hub.restorable.runId && isLegacyAdventureSlot(hub.restorable.runId)
      ? hub.restorable.runId : undefined,
    resumeRunId: resume ? hub.restorable.runId ?? undefined : undefined,
    worldIndex,
    familiar: companion ? { id: companion.id, level: companion.level } : undefined,
    onPotion: usePotion,
    startingWand: loadout.snapshot,
    characterId: loadout.characterId,
    startingWandId: loadout.wandId,
    startingSlots: loadout.slots,
    maxHealthBonus: bonuses.maxHealth,
    maxManaBonus: bonuses.maxMana,
    manaRegenBonus: bonuses.manaRegen,
    carryPotions: carried,
    quality: hub.profile.settings.quality,
    spellFlair: hub.profile.settings.spellFlair,
    guideMode: hub.profile.settings.guideMode,
    battleRate: hub.profile.settings.battleRate,
    // 刷新后「继续冒险」：新建 GameApp 后自动读档接管真实 RunState
    resumeFromSave: resume,
    // 冷读时仅给无角色字段的老档准备织火者兜底，新档由存档里的出发快照接管。
    characterSkillProgress: loadout.skillProgress ?? characterProgressOf(hub.profile, loadout.characterId),
    damageMultiplier: combatMods.damageMultiplier * (companion?.damageMultiplier ?? 1),
    damageTakenMultiplier: combatMods.damageTakenMultiplier * (companion?.damageTakenMultiplier ?? 1),
    moveSpeedMultiplier: combatMods.moveSpeedMultiplier * (companion?.moveSpeedMultiplier ?? 1),
    pickupRadiusBonus: combatMods.pickupRadiusBonus + (companion?.pickupRadiusBonus ?? 0),
  };
  hub.session = {
    active: true,
    suspended: false,
  restoreError: "",
    finalized: false,
    runId,
    startedAt: Date.now(),
    characterId: loadout.characterId,
    wandId: loadout.wandId,
    startingSlots: [...loadout.slots],
    potions: carried,
    summary: null,
  };
  hub.lastSettlement = null;
  hub.closeError = "";
  hub.session.restoreError = "";

  if (resume) {
    // 读档恢复（ISSUE-058）：先让遮罩出现并真正绘制一帧，再挂 canvas。
    // 为什么不在这里直接 navigateTo("/game")：路由一换大厅视图就被卸载，
    // 而遮罩挂在大厅视图里，会跟着一起消失，玩家又掉回「黑屏 + 可点」的旧状态。
    // GameViewport 只依赖 hub.gameVisible、不依赖路由，所以恢复期间可以停在 /menu，
    // 等真实阶段推进到完成（finishRestore）再切路由进 /game。
    const request = bootOptions;
    beginRestore();
    await nextTick();
    await nextFrame();
    if (!hub.restore.active || hub.restore.stage === "failed" || bootOptions !== request) return;
    hub.gameVisible = true;
    return;
  }

  hub.gameVisible = true;
  hub.phase = "game";
  navigateTo("/game");
}

/** Vue 只持有容器。重新挂载视口时，必须把引擎仍在绘制的画布一并接回，保留输入与本局进度。 */
export function mountGameSurface(host: HTMLElement, Engine: typeof GameApp): void {
  const canvas = game ? game.getRenderingCanvas() : host.ownerDocument.createElement("canvas");
  if (!canvas) throw new Error("游戏画布已释放");
  canvas.className = "game-canvas";
  if (canvas.parentNode !== host) host.replaceChildren(canvas);
  attachGame(canvas, Engine);
}

/** 保证整个页面只有一个 Babylon 引擎。 */
export function attachGame(canvas: HTMLCanvasElement, Engine: typeof GameApp): void {
  if (game || !bootOptions) return;
  const requested = bootOptions.carryPotions ?? 0;
  const carried = hub.profile ? Math.min(requested, countItem(hub.profile.meta.stash, "item.heal-potion")) : 0;
  bootOptions.carryPotions = carried;
  const instance = new Engine(canvas, bootOptions);
  if (carried > 0 && !mutateProfile(profile => takePotionsFromStash(profile, carried))) {
    instance.dispose();
    throw new Error("无法从仓库取出药剂");
  }
  game = instance;
  hub.session.potions = carried;
  // 恢复失败必须由 hub 收口：退回大厅 + 显示真实原因 + 保留存档。
  // 没有这条回调时，GameApp 只能把错误写进 hud.menuError，而游戏内 HUD 不显示它，
  // 玩家看到的就是「点了继续冒险，却从 0 开始的新局」。
  bridge.onResumeFailed = (message: string) => handleResumeFailed(message);
  hub.gameAttached = true;
  // 真实阶段：GameApp 已构造、读档流程（refreshSaveInfo → continueRun）已被触发，
  // 但 continueRun 还没翻 hud.menuBusy。
  if (hub.restore.active) hub.restore = enterRestoreStage(hub.restore, "reading");
  applySettingsToDom();
  bridge.actions?.setVolume(hub.profile?.settings.masterVolume ?? 0.5);
  // 读档时先生成的教学地图是占位场景，不能写入上次到访记录。
  if (!bootOptions.resumeFromSave) {
    const info = game.getRegionInfo();
    mutateProfile((profile) => ({ ok: true, profile: recordExploration(profile, info) }));
  }
  adoptSessionSummary(game.getRunSummary());
  // 新局由 GameApp.createRun() 直接给出 playing，这里不需要也不允许再 togglePause。
  // 曾经这里写的是「hud.phase === 'paused' 就 togglePause()」，是个反向 bug：
  // hud.phase 是 HUD 单例，跨局残留；而 togglePause() 作用在当前 RunState 上。
  // 两者不同步时这次调用会把一个正在 playing 的新局**暂停**掉。
  // 判断阶段一律走 game.getRunPhase()（真实 RunState），不要读 hud。
}

export function detachGame(): void {
  if (!game) return;
  bridge.onResumeFailed = null;
  game.dispose();
  game = null;
  hub.gameAttached = false;
  bridge.actions = null;
}

/**
 * 恢复期键盘闸门（ISSUE-058 P1）：判定一条键盘事件该不该被遮罩吞掉。
 *
 * 为什么放在 store 而不是组件里：这条判定必须能被「不带 DOM」的单元测试覆盖，
 * 真正的 addEventListener(capture) 留在 RestoreOverlay.vue 里，这里只做纯决策。
 *
 * 只吞「不应到达游戏」的键：
 * - 没在恢复 → 一律放行，绝不干扰正常游戏与暂停菜单；
 * - 带 Ctrl/Alt/Meta 的系统/浏览器快捷键 → 放行（F5、Ctrl+W 这类通道不能被堵死）；
 * - Tab → 交给遮罩做焦点循环，不算吞键（放行 Tab 是 a11y 硬要求）；
 * - 遮罩内可交互控件上的 Enter/Space → 放行，否则键盘点不动「重试 / 返回大厅」；
 * - keyup 只对称吞掉被吞过的 keydown，避免遮罩出现前按住的方向键在恢复结束后「卡住」；
 * - 其余（含 Escape：Tester 正是按 Escape 把 HUD 从 playing 打成 paused 的）→ 全部吞掉。
 */
export type RestoreKeyAction = "pass" | "trap-tab" | "block";

export interface RestoreKeyContext {
  phase: "keydown" | "keyup";
  /** KeyboardEvent.code */
  code: string;
  /** 事件目标是否落在遮罩内的可交互控件上（button / a / input 等） */
  onOverlayControl: boolean;
  /** 是否带 Ctrl / Alt / Meta */
  hasSystemModifier: boolean;
  /** 已经被吞掉的 keydown code（供 keyup 做对称判定） */
  blockedCodes: readonly string[];
}

export function resolveRestoreKeyGuard(active: boolean, context: RestoreKeyContext): RestoreKeyAction {
  if (!active) return "pass";
  if (context.hasSystemModifier) return "pass";
  if (context.phase === "keyup") {
    // 对称性：只有被我们吞过的按下才需要吞掉抬起；其余抬起放行，好让游戏清掉按键状态。
    return context.blockedCodes.includes(context.code) ? "block" : "pass";
  }
  if (context.code === "Tab") return "trap-tab";
  if (context.onOverlayControl && (context.code === "Space" || context.code === "Enter" || context.code === "NumpadEnter")) {
    return "pass";
  }
  return "block";
}

/**
 * 遮罩使用的 window 级键盘守卫。
 *
 * 返回的 handler 同时挂在 keydown / keyup 的 **capture** 阶段：capture 早于
 * input.ts 的 window 冒泡监听，所以 stopImmediatePropagation() 能真正把事件挡在游戏外。
 * 只做事件层面的事，不含 DOM 查询，方便在 node 环境里直接断言。
 */
export interface RestoreKeyGuardEvent {
  type: string;
  code: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: unknown;
  preventDefault(): void;
  stopImmediatePropagation(): void;
}

export function createRestoreKeyGuard(options: {
  isActive: () => boolean;
  isOverlayControl: (target: unknown) => boolean;
  onTrapTab: (backwards: boolean) => void;
}): (event: RestoreKeyGuardEvent) => void {
  const blocked = new Set<string>();
  return (event) => {
    const phase: "keydown" | "keyup" = event.type === "keyup" ? "keyup" : "keydown";
    const action = resolveRestoreKeyGuard(options.isActive(), {
      phase,
      code: event.code,
      onOverlayControl: options.isOverlayControl(event.target),
      hasSystemModifier: Boolean(event.ctrlKey || event.metaKey || event.altKey),
      blockedCodes: [...blocked],
    });
    if (action === "pass") return;
    if (action === "trap-tab") {
      // Tab 只做焦点循环：preventDefault 之后不再 stopImmediatePropagation，保持「放行」语义。
      event.preventDefault();
      options.onTrapTab(event.shiftKey === true);
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (phase === "keydown") blocked.add(event.code);
    else blocked.delete(event.code);
  };
}

/**
 * 把失败原因翻译成玩家能读懂的话（ISSUE-058 P3）。
 *
 * 遮罩曾把「…必需组件恢复失败，见 componentIssues」这种内部字段名直接甩给玩家，
 * 玩家既读不懂也无从行动。这里只做**展示层**翻译：hub.restore.error 与
 * session.restoreError 仍保留原始 message，调用方另用 console.warn 留证据。
 */
const INTERNAL_IDENTIFIER = /componentIssues|unrestoredComponents|requireComplete|restore-incomplete|runId|snapshotProvider|checksum|undefined|null|\[object Object\]/;

const RESTORE_ERROR_COPY: [RegExp, string][] = [
  [/未恢复组件|组件缺失|恢复不完整/, "存档里的部分内容没能恢复，这份记录可能来自不兼容的版本。"],
  [/校验|摘要不一致/, "存档校验没有通过，记录可能在写入时损坏了。"],
  [/找不到|不存在|no such|missing/i, "找不到这份存档对应的进度记录。"],
];

export function toPlayerFacingRestoreError(raw: string): string {
  const text = (raw ?? "").trim();
  if (!text) return "";
  if (text === "没有可继续的存档") return "未能读取这次冒险，请重新检查存档。";
  // 内部标识 / 调试字样：统一换成一句人话，避免把字段名当文案暴露给玩家。
  if (INTERNAL_IDENTIFIER.test(text)) return "存档数据损坏或版本不兼容，这份记录暂时读不出来。";
  for (const [pattern, copy] of RESTORE_ERROR_COPY) {
    if (pattern.test(text)) return copy;
  }
  // 兜底：原文本身已是人话（不含内部标识）就照原样展示，不做无依据的改写。
  return text;
}

/**
 * 「继续冒险」读档失败的收口。
 *
 * 三条硬规则：
 * 1. 不许留在新局里装作恢复成功 —— 玩家会以为回到了原来那一局；
 * 2. 不许删存档 —— 恢复失败通常不是存档坏了（这次是选错了 runId），删掉就真没了；
 * 3. 必须在界面上给出真实原因，而不是只写进一个游戏内看不到的字段。
 */
export function handleResumeFailed(
  message: string,
  kind: RestoreFailureKind = "restore-failed",
): void {
  hub.session.active = false;
  hub.session.suspended = false;
  hub.session.finalized = false;
  hub.session.summary = null;
  hub.session.restoreError = message;
  // 恢复期间失败：遮罩不能悄悄消失（那就是静默黑屏），转成可重试的失败态，
  // 原因用 GameApp 给出的真实 message，不做包装或省略。
  if (hub.restore.active) {
    hub.restore.stage = "failed";
    hub.restore.error = message;
    // A1：分类留给 UI/日志做可感知的区分，而不是只有一句自由文本
    hub.restore.kind = kind;
    // 失败标志：本轮此后无论 menuBusy 怎么翻都不允许判成功
    hub.restore.failure = message;
  }
  // 先保留原始原因，再用同一槽的真实目录证据细分。旧回调不能污染下一次恢复。
  const failed = hub.restore;
  const failedGame = game;
  void recheckFailedRestore(failed, false);
  hub.gameVisible = false;
  hub.lastSettlement = null;
  hub.phase = "menu";
  navigateTo("/menu");
  // 从 GameApp 自己的异步调用栈里拆引擎：dispose 会停渲染循环/释放场景，
  // 放到微任务里执行，避免在它正在收尾的那一帧里拆除自己。
  void Promise.resolve().then(() => { if (game === failedGame) detachGame(); });
}

export function suspendCurrentGame(): void {
  if (!game || !hub.session.active || hub.session.finalized) return;
  // 同样是真实 RunState 判定：只有正在跑才需要暂停
  if (game.getRunPhase() === "playing") bridge.actions?.togglePause();
  adoptSessionSummary(game.getRunSummary());
  hub.session.potions = game.getPotions();
  game.suspendRender();
  hub.session.suspended = true;
  if (hub.phase === "game") hub.phase = "menu";
}

export async function resumeCurrentGame(): Promise<void> {
  if (!game || hub.session.finalized || hub.recordingReward) return;
  navigateTo("/game");
  hub.phase = "game";
  hub.session.suspended = false;
  await nextTick();
  game.resumeRender();
  // 挂起的局恢复渲染后仍然停在 paused，需要显式恢复模拟。
  // 判定用真实 RunState —— hud.phase 是跨局残留的 UI 镜像，不能作为判定依据。
  if (game.getRunPhase() === "paused") bridge.actions?.togglePause();
}

/**
 * 页面刷新后的「继续冒险」：没有活着的 GameApp，只能新建实例再读档。
 *
 * 与 resumeCurrentGame() 的分工：
 * - resumeCurrentGame：同一标签页内还活着，只是被挂起 → 恢复渲染 + 解冻
 * - continueFromSave：进程已重启，内存全丢 → 新实例 + IndexedDB 读档
 *
 * A1：返回值必须让调用方（UI）能区分「没开始恢复」和「已开始恢复」。
 * 存档不存在 / 损坏 / 读不出来 / 版本不兼容 / 前置条件不满足一律**不进入**
 * 恢复流程，也不写任何东西 —— 恢复失败绝不允许覆盖原存档。
 */
export function continueFromSave(): RestoreStartResult {
  const attempt = hub.restore.attempt;
  if (!hub.profile) {
    return { ok: false, kind: "no-profile", message: restoreFailureMessage("no-profile"), attempt };
  }
  // 真实防重复：恢复进行中（且不是失败态）时再次点击直接忽略。
  // 遮罩只是视觉层，防重入必须落在状态机上。
  if (hub.recordingReward || !canStartRestore(hub.restore)) {
    return {
      ok: false,
      kind: "already-restoring",
      message: restoreFailureMessage("already-restoring"),
      attempt,
    };
  }
  // 本标签页还有一局活着（含挂起）：startAdventure 会直接 return，这里必须显式告知，
  // 否则就是「点了没反应」的静默失败（A1）。
  if (hub.session.active) {
    return {
      ok: false,
      kind: "session-active",
      message: restoreFailureMessage("session-active"),
      attempt,
    };
  }
  // A2：先看已探测出的健康度。损坏 / 不存在 / 读取失败 / 版本不兼容一律在这里挡下，
  // 既不进恢复，也不会因「新建一局」而覆盖掉原存档。
  const restorable = hub.restorable;
  const state: SaveHealth = restorable.state ?? (restorable.available ? "valid" : "none");
  // 只有「已经探测过」才敢按健康度拦下：未探测时交给恢复流程自己失败并回报，
  // 不在这里假装知道存档状态（大厅启动/登录都会先 probe，正常路径下 checked=已探测）。
  if (hub.restorableChecked && state !== "valid") {
    return {
      ok: false,
      kind: state,
      message: restorable.detail || restoreFailureMessage(state),
      attempt,
    };
  }
  const blocked = hub.restore.stage === "failed" ? retryBlock(hub.restore) : null;
  if (blocked) return { ok: false, ...blocked, attempt };
  if (hub.recordingReward || hub.closing || !hub.profile.meta.characters[DEFAULT_CHARACTER_ID]) {
    return { ok: false, kind: "restore-failed", message: "档案尚未就绪，请稍后重试。", attempt };
  }
  const nextAttempt = nextRestoreAttempt(hub.restore);
  // 角色/法杖/法术槽都从存档里恢复，这里的 loadout 只是构造 bootOptions 的占位；
  // continueRun() 会在 adoptRestored() 里把它们整体换成存档里的真实值。
  const start = startAdventure(
    { characterId: DEFAULT_CHARACTER_ID, wandId: "", slots: [], potions: 0 },
    false, true,
  );
  const request = bootOptions;
  void start.catch((error: unknown) => {
    if (request !== bootOptions || !hub.restore.active || hub.restore.stage === "failed") return;
    // 同步/异步启动异常也要收口成可感知的失败，不能变成「点了没反应」
    handleResumeFailed("恢复启动失败：" + describeThrown(error), "restore-failed");
  });
  return { ok: true, attempt: nextAttempt, state: "valid" };
}

function retryBlock(state: RestoreState): RestoreBlock | null {
  const target = state.targetId;
  const settled = !!target && (!!hub.profile?.closedAdventureSlots?.includes(target) || isRunSettled(target));
  if (!hub.restorableChecked && !settled && !target) return null;
  return restoreBlock(target, hub.restorable, settled);
}

function showRetryFailure(state: RestoreState, blocked: RestoreBlock): void {
  state.kind = blocked.kind;
  state.error = blocked.message;
  hub.session.restoreError = blocked.message;
}

// 失败面板不受常规恢复计时器管理。主动复查必须能超时，也必须能随面板关闭取消。
let cancelRetryCheck: (() => void) | undefined;
async function waitForRetryCheck(pending: Promise<void>, epoch: number) {
  let cancel!: () => void;
  let timer!: ReturnType<typeof setTimeout>;
  const ended = new Promise<"timeout" | "cancelled">(resolve => {
    cancel = () => {
      if (epoch === probeEpoch) ++probeEpoch;
      clearTimeout(timer);
      resolve("cancelled");
    };
    timer = setTimeout(() => resolve("timeout"), RESTORE_STALL_MS);
    (timer as unknown as { unref?: () => void }).unref?.();
  });
  cancelRetryCheck = cancel;
  try {
    return await Promise.race([pending, ended]);
  } finally {
    clearTimeout(timer);
    if (cancelRetryCheck === cancel) cancelRetryCheck = undefined;
  }
}

/** 自动复查与按钮复查共用目录探测。自动复查永远不启动新局。 */
async function recheckFailedRestore(state: RestoreState, retry: boolean): Promise<void> {
  const owner = adapter;
  if (retry) state.rechecking = true;
  try {
    const pending = refreshRestorable();
    const epoch = probeEpoch;
    const outcome = retry ? await waitForRetryCheck(pending, epoch) : await pending;
    if (outcome === "cancelled" || hub.restore !== state || state.stage !== "failed" || owner !== adapter) return;
    if (outcome === "timeout" && epoch === probeEpoch) {
      ++probeEpoch;
      state.checks = (state.checks ?? 0) + 1;
      showRetryFailure(state, {kind:"read-error", message:"检查存档超时，已停止等待。可以重新检查或返回大厅。"});
      return;
    }
    if (epoch !== probeEpoch) {
      if (retry) showRetryFailure(state, { kind: "read-error", message: "冒险目录已变化，请重新检查。" });
      return;
    }
    if (retry) state.checks = (state.checks ?? 0) + 1;
    const blocked = retryBlock(state);
    if (blocked) {
      showRetryFailure(state, blocked);
      return;
    }
    if (retry) resumeAfterCheck(state);
  } finally {
    if (retry && hub.restore === state) state.rechecking = false;
  }
}

function resumeAfterCheck(state: RestoreState): void {
  const result = continueFromSave();
  if (!result.ok) showRetryFailure(state, result);
}

export function retryRestore(): void {
  const state = hub.restore;
  if (!state.active || !canRetryRestore(state) || state.rechecking) return;
  // 没有索引和槽号时保留原始旧档启动顺序；已探测的拒绝必须重新检查再决定。
  if (!state.targetId && !retryBlock(state)) resumeAfterCheck(state);
  else void recheckFailedRestore(state, true);
}

/** 遮罩上的「返回大厅」：收起失败遮罩，真实原因仍留在 session.restoreError 内联提示里 */
export function dismissRestore(): void {
  if (!canRetryRestore(hub.restore)) return;
  resetRestore(0, hub.restore.error);
}

/**
 * 停止等待的唯一出口（手动按钮与 25 秒自动收口都走这里）：按「恢复失败」统一收口，
 * 玩家拿到的仍然是「真实原因 + 可重试」，而不是无限转圈的遮罩，存档也不会被改写。
 */
export function abortRestore(reason = "恢复长时间没有进展，已停止等待。"): void {
  if (!hub.restore.active || hub.restore.stage === "failed") return;
  handleResumeFailed(reason);
}

/**
 * 「最近一次成功保存」的轻量标记（A3）。
 *
 * 只作为索引探测的补充证据，绝不是权威来源：IndexedDB 的存档索引说没有，
 * 就不允许标记把「继续冒险」重新点亮（损坏档/已删档不能被标记复活）。
 * 标记里同时记 runId 与 revision，多标签页时用 revision 判新旧，
 * 旧 revision 不允许覆盖新 revision 的标记。
 */
export { LAST_SAVE_KEY } from "../adapters/saveMarker";
/** 本文件内部使用的别名：读/写标记都走同一份键定义，避免两处漂移 */
const LOCAL_LAST_SAVE_KEY = LAST_SAVE_KEY;

export interface RestorableSave {
  /** 来自索引或存档标记，不从显示文本反向解析。 */
  tick?: number;
  occupiedRunIds?: string[];
  /** 只有 state==="valid" 才为 true —— 大厅按钮据此决定是否可点 */
  available: boolean;
  /** 大厅卡片副标题（简短） */
  info: string;
  /** A2 六态：none / valid / corrupt / restoring / read-error / version-incompatible */
  state: SaveHealth;
  /** 面向玩家的完整原因（坏档时用于提示，不能只说「暂无存档」） */
  detail: string;
  /** 命中的存档槽 runId（A4 多档隔离与 settled 名单核对用） */
  runId: string | null;
  /** 命中的存档 revision（刷新后一致性核对用） */
  revision: number | null;
}

/** 统一构造「不可继续」的结果，避免各处手写不一致的字面量 */
export function emptyRestorable(state: SaveHealth = "none", detail = ""): RestorableSave {
  const text = SAVE_HEALTH_TEXT[state];
  return {
    available: false,
    info: text.info,
    state,
    detail: detail || text.detail,
    runId: null,
    revision: null,
  };
}

/** 读「最近一次保存」标记；纯同步，用于探测完成前的快速回退 */
function readSaveMarker(): RestorableSave {
  try {
    const meta = parseSaveMarker(globalThis.localStorage?.getItem(LOCAL_LAST_SAVE_KEY) ?? null);
    if (!meta) return emptyRestorable("none");
    return {
      available: true,
      tick: meta.tick,
      info: "存档 · Tick " + String(meta.tick ?? 0) + " · 等级 " + String(meta.level ?? 1),
      state: "valid",
      detail: "本地标记显示最近成功保存过一份冒险存档。",
      runId: meta.runId ?? null,
      revision: typeof meta.revision === "number" ? meta.revision : null,
    };
  } catch {
    return emptyRestorable("none");
  }
}

/**
 * 用真实存档索引刷新「能否继续冒险」（A2）。
 *
 * 权威来源只有 IndexedDB 的存档索引：本地标记一律不能把「损坏」「不存在」
 * 「版本不兼容」重新包装成可继续，否则玩家点进去必然失败。
 */
let probeEpoch = 0;
export async function refreshRestorable(): Promise<void> {
  const attempt = ++probeEpoch;
  const owner = adapter;
  let probed: (SaveProbeResult & { occupiedRunIds?: string[] }) | null = null;
  try {
    probed = await probeAdventureSave({
      profileKey: owner?.runId, closedSlots: hub.profile?.closedAdventureSlots,
      adoptedSlots: hub.profile?.adoptedAdventureSlots,
    });
  } catch {
    // 探测本身抛错：存储可能整体读不出来，必须显式告知而不是当成「没有存档」
    probed = null;
  }
  if (attempt !== probeEpoch || adapter !== owner) return;
  // 兼容旧形状（只有 available/info）：缺 state 时按 available 归一化，
  // 避免「探测说能继续、大厅却因为读不到 state 而禁用」
  if (!probed) {
    // 探测整体抛错：存储读不出来，必须显式告知而不是当成「没有存档」
    hub.restorable = emptyRestorable("read-error");
    hub.restorableChecked = true;
    return;
  }
  const state: SaveHealth = probed.state ?? (probed.available ? "valid" : "none");
  hub.restorable = {
    available: state === "valid",
    ...(probed.tick!==undefined && {tick:probed.tick}),
    info: probed.info || SAVE_HEALTH_TEXT[state].info,
    state,
    detail: probed.detail || SAVE_HEALTH_TEXT[state].detail,
    runId: probed.runId ?? null,
    occupiedRunIds: probed.occupiedRunIds,
    revision: probed.revision ?? null,
  };
  hub.restorableChecked = true;
}

/** 索引读取失败时没有空槽证据。损坏的某一局仍占它自己的槽，不妨碍选择其它空槽。 */
export function needsAdventureIndex(): boolean {
  return hub.restorable.state === "read-error" ||
    (adapter?.durable === true && !Array.isArray(hub.restorable.occupiedRunIds));
}

export async function retryAdventureIndex(): Promise<void> {
  if (hub.readingAdventureIndex || !hub.profile) return;
  const owner = adapter;
  hub.readingAdventureIndex = true;
  try {
    await refreshRestorable();
    if (adapter !== owner) return;
    if (needsAdventureIndex()) {
      setNotice("暂时读不到冒险记录。请稍后重试，原冒险会保留。", "error");
    } else {
      setNotice(hub.restorable.available ? "已找到可继续的冒险" : "冒险记录已重新读取", "success");
    }
  } finally {
    hub.readingAdventureIndex = false;
  }
}

export function probeRestorableRun(): RestorableSave {
  // 探测完成后只认真实索引：避免「标记还在但存档已被删/写坏」时给出可点的假象
  if (hub.restorableChecked) return hub.restorable;
  return readSaveMarker();
}

function rememberSave(tick: number, revision: number | null = null, runId: string | null = null): void {
  try {
    const previous = parseSaveMarker(globalThis.localStorage?.getItem(LOCAL_LAST_SAVE_KEY) ?? null);
    const next = buildSaveMarker({
      tick,
      revision,
      runId,
      characterId: hub.session.active ? hub.session.characterId : hub.profile?.selectedCharacterId ?? null,
    });
    // A3：旧 revision 不得覆盖新 revision —— 多标签页/并发保存时后到的旧快照
    // 不能把更新的标记顶掉，否则大厅会退回到旧局的信息。
    if (!shouldAcceptMarkerWrite(previous, next)) return;
    globalThis.localStorage?.setItem(LOCAL_LAST_SAVE_KEY, JSON.stringify(next));
  } catch {
    // 隐私模式下写不了 localStorage：按钮退化不可点，不影响真实存档与恢复
  }
}

/** 主动放弃/结算后清掉标记，避免大厅提示一个已经不存在的存档 */
/**
 * 结算收尾：确定这一局该记进 settled 的 runId，然后清掉「可继续」入口。
 *
 * 单独抽出来有两个原因（F 复审 P1-2）：
 * 1）必须用**发起结算时**的 game 实例：取 runId 是 await 的，期间玩家可能已经
 *    点「再次踏入遗迹」把模块级 game 换成新局，用新的实例会记错 runId；
 * 2）这段逻辑要能被单测直接驱动（最终 watcher 依赖整套 hud/game 装配）。
 */
export async function settleRunCleanup(
  gameAtStart: { getSaveRunId?: () => Promise<string | null> } | null,
  sessionRunId: string,
): Promise<string> {
  let settledRunId = sessionRunId;
  try {
    const archiveRunId = await gameAtStart?.getSaveRunId?.();
    settledRunId = resolveSettledRunId(archiveRunId ?? null, sessionRunId);
  } catch {
    // 读不到就保持兜底值
  }
  forgetSave(settledRunId);
  return settledRunId;
}

export function forgetSave(settledRunId?: string): void {
  // 结算/放弃后存档不再是「可继续」的，探测结果也要一起失效，
  // 否则大厅会继续显示一个已经不存在的存档（点了必然失败）。
  ++probeEpoch;
  const occupied = hub.restorable.occupiedRunIds;
  const blocked = hub.restorable.state === "read-error";
  hub.restorable = { ...emptyRestorable(blocked ? "read-error" : "none"), occupiedRunIds: occupied };
  hub.restorableChecked = true;
  // 结算过的局永久退出「可继续」名单（只写本地标记，不删存档记录）
  if (settledRunId) markRunSettled(settledRunId);
  try {
    // 只清掉属于这一局的标记：结算慢一步时新局可能已经写了标记，
    // 无条件 removeItem 会把新局的「可继续」擦掉（P1-2 竞态的另一半）。
    const marker = parseSaveMarker(globalThis.localStorage?.getItem(LOCAL_LAST_SAVE_KEY) ?? null);
    const markerRunId = marker?.runId ?? null;
    if (!settledRunId || !markerRunId || markerRunId === settledRunId) {
      globalThis.localStorage?.removeItem(LOCAL_LAST_SAVE_KEY);
    }
  } catch {
    // 同上
  }
}

/**
 * 把当前冒险真实写进 IndexedDB。
 *
 * 「保存并返回大厅」必须走这条路：只调 returnToHub() 的话，suspendCurrentGame()
 * 动的全是 hub 内存态，刷新页面就没了 —— 这正是 ISSUE-20261102-002。
 */
export async function saveActiveRun(): Promise<{ ok: boolean; message?: string }> {
  if (!game || !hub.session.active) return { ok: false, message: "没有进行中的冒险" };
  if (hub.closing || hub.session.finalized) return { ok: false, message: "冒险正在收尾" };
  const active = game;
  const result = await active.saveBeforeQuit();
  // 只有确认落盘才写「可继续」标记，绝不让大厅提示一个没写成功的存档
  if (result.ok && active === game) {
    const slot = await active.getSaveRunId?.();
    if (active === game && !hub.closing && !hub.session.finalized) rememberSave(result.tick ?? 0, null, slot ?? null);
  }
  return result;
}

/**
 * 收掉一局已经结算完的冒险：摘引擎 + 清会话 + 清结算视图。
 *
 * 「返回遗迹大厅」与「再次踏入遗迹 / 重新挑战」都要先走这一步，
 * 两条路径的清理动作必须一致，否则会残留旧引擎或旧结算数据。
 * 只负责内存态：存档在 finalizeRun 里已经删掉，这里不再碰磁盘。
 */
function releaseFinishedRun(): void {
  detachGame();
  hub.session.active = false;
  hub.session.suspended = false;
  hub.session.summary = null;
  hub.gameVisible = false;
  hub.lastSettlement = null;
  hub.phase = "menu";
}

/**
 * 结算界面主按钮（「再次踏入遗迹」/「重新挑战」）：立刻开下一局。
 *
 * 不是「回大厅再手动点开始」：按这一局的出装直接开始新冒险，
 * 新局由 startAdventure 生成新的 runId（nowRunId），旧局存档已在结算时删除，
 * 因此不会出现「新局继承了旧存档」的情况。
 *
 * 守卫：只有「已结算且仍挂着」的局才能续开。未结算时点它等于静默放弃战利品，
 * 直接忽略（按钮只在结算界面可见，这里是双保险）。
 */
/**
 * 结算后「再次踏入遗迹 / 重新挑战」时，新局该用哪套开局法术槽。
 *
 * 为什么需要它：读档局（`continueFromSave()`）用占位 loadout（`slots: []`）构造会话，
 * 第 44 轮前的冒险档没有出发快照，无法回填到 `session.startingSlots`。
 * 若直接把空数组传给新局，玩家会拿到一根**没法术的法杖**（第 41 轮复审 P1）。
 * 因此旧档空槽回落到大厅的三张基础法术。
 * 抽成纯函数是为了能被单测直接覆盖（不依赖引擎）。
 */
export function resolveResultRestartSlots(
  current: readonly (string | null)[] | undefined,
): (string | null)[] {
  return current?.some(Boolean) ? [...current] : [...STARTER_SPELL_IDS, null, null];
}

export async function startNewRunFromResult(): Promise<void> {
  if (hub.closing || !hub.session.active || !hub.session.finalized) return;
  if (needsAdventureIndex()) {
    await retryAdventureIndex();
    if (needsAdventureIndex() || hub.closing || !hub.session.active || !hub.session.finalized) return;
  }
  // 先取出上一局的出装：releaseFinishedRun() 会把 session 清掉
  const loadout: FrozenLoadout = {
    snapshot: bootOptions?.startingWand,
    ascent: bootOptions?.ascent && copyChoice(bootOptions.ascent),
    characterId: hub.session.characterId,
    wandId: hub.session.wandId,
    // 读档局的 startingSlots 可能为空：continueFromSave() 用占位 loadout（slots: []）构造会话，
    // 第 44 轮前的冒险档缺少出发快照，真实法术槽只在 GameApp 中恢复（第 41 轮复审 P1）。
    // 若直接沿用空数组，「重新挑战 / 再次踏入遗迹」会得到一根没法术的法杖，
    // 因此空槽时回落到 game-data 的默认开局槽，与大厅正常开局保持一致。
    slots: resolveResultRestartSlots(hub.session.startingSlots),
    potions: hub.session.potions,
  };
  releaseFinishedRun();
  // 关键：GameViewport 是 v-if="hub.gameVisible"，必须等这一帧真的把旧画布卸载掉，
  // 再让 startAdventure 把它装回来 —— 否则旧 canvas 的 onMounted 早已跑过，
  // attachGame 不会二次触发，新局永远拿不到引擎（实测会卡在结算界面）。
  await nextTick();
  await startAdventure(loadout, false);
}

export function returnToHub(): void {
  if (hub.closing || (hub.closeError && (hud.phase === "victory" || hud.phase === "gameover"))) return;
  if (hub.session.finalized) {
    releaseFinishedRun();
    navigateTo("/menu");
    return;
  }
  suspendCurrentGame();
  // 挂起态是内存的：顺手用真实索引刷一次，刷新页面后按钮状态才和存档一致
  void refreshRestorable();
  hub.phase = "menu";
  navigateTo("/menu");
}

export function requestAbandon(): void {
  confirmAction(
    "放弃当前冒险",
    "放弃会保留实战统计并归还剩余药剂。本局不发材料、研究点或等级，也不推进每日委托。",
    "放弃冒险",
    () => {
      void abandonCurrentGame(false);
    },
    "danger",
  );
}

export async function abandonCurrentGame(silent: boolean): Promise<boolean> {
  if (!game || !hub.session.active || hub.closing || hub.recordingReward) return false;
  const active = game;
  if (!hub.session.finalized && !(await commitAdventure(true))) return false;
  if (active !== game) return false;
  detachGame();
  hub.session.active = false;
  hub.session.suspended = false;
  hub.session.finalized = false;
  hub.session.summary = null;
  hub.gameVisible = false;
  hub.phase = "menu";
  navigateTo("/menu");
  if (!silent) setNotice("已放弃这次冒险，未用药剂已放回仓库", "info");
  return true;
}

export function usePotion(): void {
  if (!game || !hub.gameVisible || hub.phase !== "game" || hub.session.suspended ||
    hub.session.finalized || hub.restore.active || hud.entering) return;
  const used = game.useHealPotion();
  if (used) {
    hub.session.potions = game.getPotions();
  }
}

/** 结算界面里的按钮：带着真实结算结果回大厅 */
export function closeResultAndReturn(): void {
  returnToHub();
}

function toSettlementView(settlement: AdventureSettlement): SettlementView {
  return {
    ...(settlement.record.voyage && { voyage: settlement.record.voyage }),
    ...(settlement.record.battle && { battle: settlement.record.battle }),
    ...(settlement.record.relic && { relic: settlement.record.relic }),
    readyDailies: dailyBoard(settlement.profile).ready,
    outcome: settlement.record.outcome,
    grants: settlement.record.granted,
    lost: settlement.record.lost,
    researchPoints: settlement.researchPoints,
    accountLevelGained: settlement.accountLevelGained,
    characterLevelGained: settlement.characterLevelGained,
    kills: settlement.record.kills,
    survivedSeconds: settlement.record.survivedSeconds,
  };
}

/**
 * 在同一会话内把最终结果、放弃和重复点击串成一次操作。只有档案持久化成功后，
 * 才发布新进度、封存当前槽、尝试物理清理；失败时旧档和原战绩都仍在。
 */
let closingTask: Promise<boolean> | null = null;

async function refreshSettlementProfile(previous: HubProfile, runId: string, live: () => boolean) {
  const original = adapter;
  if (!original || !live()) return;
  // 使用独立连接读取，拒收时不得推进原连接的写入基线，防止下次重试偷偷覆盖新档。
  const reader = await createSaveAdapter(original.runId, () => hub.profile);
  try {
    const fresh = await reader.load();
    if (!fresh || !live() || original !== adapter || reader.runId !== original.runId ||
        reader.durable === false || !Number.isFinite(fresh.createdAt) || fresh.createdAt !== previous.createdAt ||
        fresh.accountId !== previous.accountId || fresh.accountMode !== previous.accountMode) return;
    const replay = !!fresh.meta.resources.receipts[runId] || wasAbandoned(fresh, runId);
    // 只有能确认补给已按相同数量扣除时才能再归还余药。
    if (!replay && countItem(fresh.meta.stash, "item.heal-potion") !==
        countItem(previous.meta.stash, "item.heal-potion")) return;
    const next = normalizeProfile(fresh);
    // 只接管已核验且确实来自磁盘的版本。重算失败时档案也保持这一基线。
    bindProfileStorage(reader);
    setProfile(next);
    return hub.profile;
  } finally {
    if (adapter !== reader) await reader.close?.().catch(() => undefined);
  }
}

function commitAdventure(abandon: boolean): Promise<boolean> {
  if (closingTask) return closingTask;
  if (!game || !hub.profile || !hub.session.active || hub.session.finalized) return Promise.resolve(false);
  const source = game, profile = hub.profile, session = hub.session;
  const summary = source.getRunSummary();
  const terminal = summary.phase === "victory" || summary.phase === "gameover";
  if (terminal === abandon) return Promise.resolve(false);
  adoptSessionSummary(summary);
  const runId = summary.adventureRunId ?? session.runId;
  const outcome = abandon ? "abandoned" : summary.phase === "victory" ? "victory" : "gameover";
  const restoreInput = source.holdForSettlement?.();
  hub.closing = true;
  hub.closeError = "";
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = null;
  closingTask = Promise.resolve().then(async () => {
    const slot = resolveSettledRunId(await source.getSaveRunId?.().catch(() => null) ?? null, runId);
    let expected = profile;
    const live = () => source === game && session === hub.session && expected === hub.profile;
    if (!live()) throw new Error("冒险或档案已经切换");
    const prepare = (base: HubProfile) => {
      const replay = Boolean(base.meta.resources.receipts[runId]) || wasAbandoned(base, runId);
      const owned = new Set(base.wandCollection?.instances.map(item => item.instanceId));
      const settlement = settleAdventure(base, {
        runId, outcome, survivedSeconds: summary.survivedSeconds, kills: summary.kills,
        level: summary.level, characterId: session.characterId, startedAt: session.startedAt,
        sightings: summary.sightings, voyage: summary.voyage, battle: summary.battle, relic: summary.relic,
        unusedPotions: summary.potionsLeft, harvested: abandon ? [] : summary.harvest ?? [],
      });
      const victory = !replay && outcome === "victory" && settlement.receipt?.outcome === "extracted";
      const earned = abandon || replay ? settlement.profile : withWandUnlocks(settlement.profile);
      const rewarded = victory ? grantRunWands(earned, runId, summary.wandRewards ?? []) : earned;
      const candidate = normalizeProfile({
        ...rewarded,
        closedAdventureSlots: [...new Set([...(rewarded.closedAdventureSlots ?? []), slot])],
      });
      return { settlement, candidate, owned, victory };
    };
    let result = prepare(expected);
    let saved = await persistNow(result.candidate);
    if (!saved && hub.save.conflict && live()) {
      // 同一原始 runId 重算一次。已结算凭据会让重复记录早退。
      const current = await refreshSettlementProfile(expected, runId, live);
      if (current) {
        expected = current;
        result = prepare(expected);
        saved = await persistNow(result.candidate);
      }
    }
    if (!saved) {
      const help = hub.save.conflict ? "请关闭其他窗口并刷新后重试。" : "请检查存储空间后重试。";
      throw new Error("档案未写入。" + hub.save.message + " " + help + "原冒险记录已保留。");
    }
    if (!live()) return false;
    const { settlement, candidate, owned, victory } = result;
    setProfile(candidate);
    forgetSave(slot);
    const deleted = await source.discardRunSave().catch(() => false);
    if (!deleted) setNotice("进度已保存，未能清理的旧冒险已封存。", "info");
    // 本次收据只结束当前槽。另一局仍可继续，不必等到整页刷新。
    if (needsAdventureIndex() || hub.restorable.occupiedRunIds?.some(id =>
        id !== slot && !candidate.closedAdventureSlots?.includes(id))) {
      await refreshRestorable();
    }
    const newWandNames = victory ? listWandInstances().filter(item => !owned.has(item.instanceId))
      .map(item => wandById(item.templateId, candidate).name) : [];
    const already = new Set(relicShelf(expected).filter(item => item.ready).map(item => item.id));
    const forgeReady = relicShelf(candidate).filter(item => item.ready && !already.has(item.id)).map(item => item.name);
    hub.lastSettlement = { ...toSettlementView(settlement), newWandNames, forgeReady };
    session.finalized = true;
    return true;
  }).catch((error: unknown) => {
    if (session === hub.session) {
      hub.closeError = describeThrown(error);
      setNotice(hub.closeError, "error");
    }
    return false;
  }).finally(() => {
    if (!session.finalized && source === game) restoreInput?.();
    closingTask = null;
    hub.closing = false;
  });
  return closingTask;
}

export async function retrySettlement(): Promise<boolean> {
  return commitAdventure(false);
}

// HUD 在一次同步内发布同一真实区域的名称和群系。等一轮更新收齐两者，
// 只记录玩家踏入的区域，不从整张地图预填未发现地点。
watch(
  [() => hud.regionLabel, () => hud.biomeLabel, () => hub.restore.active, () => hud.entering],
  ([regionLabel, biomeId, restoring]) => {
    if (!game || !hub.gameAttached || !hub.profile || !hub.session.active || hub.session.suspended ||
        hub.session.finalized || restoring || hub.phase !== "game" || hud.entering) return;
    if (!regionLabel || regionLabel === "未知区域" || !biomeId || biomeId === "-" || biomeId === "unknown") return;
    const last = hub.profile.lastRegion;
    if (last?.biomeId === biomeId && last.label === regionLabel) return;
    mutateProfile(profile => ({
      ok: true, profile: recordExploration(profile, { regionLabel, biomeId, locations: [] }),
    }));
  },
);

// 游戏结束（胜利/阵亡）时只结算一次：以 RunStats 的真实数据为准
watch(
  () => hud.phase,
  (phase) => {
    if ((phase === "victory" || phase === "gameover") && hub.session.active && !hub.session.finalized) {
      void commitAdventure(false);
    }
  },
);

// 浏览器返回/前进离开 /game：不销毁引擎，只挂起模拟与渲染
watch(
  () => hub.phase,
  (phase, previous) => {
    if (previous === "game" && phase !== "game" && hub.session.active) {
      if (hub.session.finalized) {
        // 结算已经完成，离开即视为收尾
        returnToHub();
      } else if (!hub.session.suspended) {
        suspendCurrentGame();
      }
    }
  },
);

/** 导航变化时同步 phase：用于浏览器返回从 /game 离开的情形 */
export function syncPhaseWithRoute(path: string): void {
  if (hub.phase === "game" && hub.session.active && path !== "/game" &&
      (hub.closing || (hub.closeError && (hud.phase === "gameover" || hud.phase === "victory")))) {
    navigateTo("/game");
    return;
  }
  if (path === "/game") {
    if (hub.session.active) hub.phase = "game";
    return;
  }
  if (hub.phase === "game") {
    hub.phase = "menu";
  }
}

export function returnPotionsLeft(): void {
  if (!hub.profile || !game) return;
  const left = game.getPotions();
  if (left > 0) {
    setProfile(returnPotionsToStash(hub.profile, left));
    queueSave();
  }
}

export function currentResearchProjects() {
  return RESEARCH_PROJECTS;
}

/**
 * 出发前选中一把法杖（第 43 轮）。
 *
 * 只接受"已拥有"的 id：非法 id 与未解锁 id 都直接忽略，
 * 避免 UI 传错值时把玩家锁在一把用不了的杖上。
 */
export function selectWand(wandId: string): void {
  const profile = hub.profile;
  if (!profile) return;
  const owned = ownedWandIdsOf(profile);
  if (!owned.includes(wandId)) return;
  if (profile.selectedWandId === wandId) return;
  const instance = listWandInstances().find((entry) => entry.templateId === wandId);
  if (instance) selectWandInstance(instance.instanceId);
}

/** 结算界面/工坊展示用：还差什么才能拿到某把杖 */
export function wandUnlockRules() {
  return WAND_UNLOCK_RULES;
}

export function starterSpellIds(): readonly string[] {
  return STARTER_SPELL_IDS;
}

export function selectedCharacter() {
  const profile = hub.profile;
  return characterById(profile?.selectedCharacterId ?? DEFAULT_CHARACTER_ID);
}

/** 复制出发时的投入，避免技能树后续变化影响在途冒险，也不把 Vue 代理写进战斗快照。 */
function characterProgressOf(
  profile: { meta: { characters: Record<string, CharacterProgressState> } } | null,
  characterId: string,
): CharacterProgressState {
  const existing = profile?.meta.characters[characterId];
  if (!existing) return createCharacterProgress(characterById(characterId).tree, 1);
  return { characterId, level: existing.level, spentPoints: existing.spentPoints, unlocked: [...existing.unlocked] };
}
