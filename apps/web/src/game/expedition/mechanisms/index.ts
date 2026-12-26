import type { ExpeditionPoint, ExpeditionSite, MechanismView, TrialPad } from "../types";
import { holdTicks, MECHANISM_REACH, PAD_RADIUS, RULES, STEPS_PER_SECOND, trialPlan } from "./rules";
import type { CacheState, MechanismState, TrialState } from "./state";

export { MECHANISM_REACH, trialPlan };
export { newMechanism, restoreMechanism, type MechanismState } from "./state";

export type MechanismSignal =
  | { type: "notice"; message: string }
  | { type: "penalty"; reason: "mistake" | "blast"; message: string }
  | { type: "reward"; reward: "trial" | "safe" | "risk"; message: string };

function inside(a: ExpeditionPoint, b: ExpeditionPoint, radius: number): boolean {
  // 世界坐标相减会放大十进制半径的舍入误差，画在圆周上的脚底仍算圈内。
  return (a.x - b.x) ** 2 + (a.z - b.z) ** 2 <= radius ** 2 + 1e-9;
}

function seconds(ticks: number): string {
  return String(Math.ceil(ticks * 10 / STEPS_PER_SECOND) / 10) + " 秒";
}

function trialHint(state: TrialState): string {
  const { biome, step, pad, held } = state;
  const { route, pads } = RULES[biome];
  const target = route[step];
  if (!step && pad === target && !held) return "先走出红盘，再踩回 ①";
  const [x, z] = pads[target - 1];
  const direction = (x < 0 ? "左" : x > 0 ? "右" : "") + (z < 0 ? "下" : z > 0 ? "上" : "");
  const wait = holdTicks(biome, step) - held;
  const action = route.indexOf(target) < step ? "回踩" : "踩";
  return "第 " + (step + 1) + "/" + route.length + " 步 · " + action + "阵心" + direction +
    "方 " + "①②③"[target - 1] + (wait ? " · 站稳 " + seconds(wait) : "");
}

function cacheHint(state: CacheState): string {
  if (state.choosing) return "Z 稳拿小礼 · X 冒险拿大礼，" + seconds(RULES[state.biome].blast.ticks) + "后圈内受罚";
  return seconds(state.remaining) + "后引爆 · 留在红圈外";
}

/** G 仅唤醒或提示。Z / X 必须已查看宝箱，并在选择时再次核对距离。 */
export function interactMechanism(
  site: ExpeditionSite, state: MechanismState, player: ExpeditionPoint, action: "use" | "safe" | "risk",
): MechanismSignal[] {
  if (state.done || state.id !== site.id || state.kind !== site.kind || state.biome !== site.biome) return [];
  if (!inside(site, player, MECHANISM_REACH)) {
    if (state.kind === "cache") state.choosing = false;
    return [];
  }
  if (state.kind === "trial") {
    if (action !== "use") return [];
    state.started = true;
    return [{ type: "notice", message: trialHint(state) }];
  }
  if (state.choice !== null) return [];
  if (action === "use") {
    state.choosing = true;
    return [{ type: "notice", message: cacheHint(state) }];
  }
  if (!state.choosing || (action !== "safe" && action !== "risk")) return [];
  state.choosing = false;
  state.choice = action;
  if (action === "safe") {
    state.done = true;
    return [{ type: "reward", reward: "safe", message: "稳妥取走小礼" }];
  }
  state.remaining = RULES[site.biome].blast.ticks;
  return [{ type: "notice", message: cacheHint(state) }];
}

function stepTrial(site: ExpeditionSite, state: TrialState, player: ExpeditionPoint, ticks: number): MechanismSignal[] {
  if (!state.started) return [];
  const { route, pads } = RULES[site.biome];
  const dx = player.x - site.x, dz = player.z - site.z;
  if (state.pad) {
    const [x, z] = pads[state.pad - 1];
    // 完成或踩错后要明确离开才重新触发。驻足则严格要求脚底在圈内。
    const release = state.held ? PAD_RADIUS : PAD_RADIUS + 0.15;
    if ((dx - x) ** 2 + (dz - z) ** 2 > release ** 2) {
      state.pad = 0;
      state.held = 0;
    } else if (!state.held) return [];
  }
  if (!state.pad) {
    for (let i = 0; i < pads.length; i++) {
      const [x, z] = pads[i];
      if ((dx - x) ** 2 + (dz - z) ** 2 <= PAD_RADIUS ** 2) {
        state.pad = i + 1;
        break;
      }
    }
  }
  if (!state.pad) return [];
  if (state.pad !== route[state.step]) {
    state.step = 0;
    return [{ type: "penalty", reason: "mistake", message: "踩错了 · " + trialHint(state) }];
  }
  state.held += ticks;
  if (state.held < holdTicks(state.biome, state.step)) return [];
  state.held = 0;
  state.step++;
  if (state.step < route.length) return [{ type: "notice", message: trialHint(state) }];
  state.done = true;
  state.pad = 0;
  return [{ type: "reward", reward: "trial", message: "踏盘解开了" }];
}

/** 由战斗固定步驱动。保存、暂停和升级期间调用方不推进，读档不补发信号。 */
export function stepMechanism(
  site: ExpeditionSite, state: MechanismState, player: ExpeditionPoint, dt: number,
): MechanismSignal[] {
  if (state.done || state.id !== site.id || state.kind !== site.kind || state.biome !== site.biome) return [];
  const ticks = Math.round(dt * STEPS_PER_SECOND);
  if (!Number.isSafeInteger(ticks) || ticks <= 0 || !Number.isFinite(player.x) || !Number.isFinite(player.z)) return [];
  if (state.kind === "trial") return stepTrial(site, state, player, ticks);
  if (state.choosing && !inside(site, player, MECHANISM_REACH)) state.choosing = false;
  if (state.choice !== "risk") return [];
  state.remaining = Math.max(0, state.remaining - ticks);
  if (state.remaining) return [];
  state.done = true;
  const hit = inside(site, player, RULES[state.biome].blast.radius);
  const signals: MechanismSignal[] = [];
  if (hit) signals.push({ type: "penalty", reason: "blast", message: "被开箱机关击中" });
  signals.push({ type: "reward", reward: "risk", message: hit ? "取到了大礼" : "避开机关，取到了大礼" });
  return signals;
}

export function mechanismView(site: ExpeditionSite, state: MechanismState): MechanismView {
  if (state.kind === "cache") {
    if (state.done) return { status: "cleared", prompt: "", progress: 1 };
    if (state.choice === null && !state.choosing) return { status: "ready", prompt: "G 查看宝箱", progress: 0 };
    const hint = cacheHint(state);
    if (state.choosing) return { status: "active", prompt: hint, hint, progress: 0 };
    const { radius, ticks } = RULES[state.biome].blast;
    return {
      status: "active", prompt: hint, hint, progress: 1 - state.remaining / ticks,
      hazard: { x: site.x, z: site.z, radius, remaining: state.remaining / STEPS_PER_SECOND, duration: ticks / STEPS_PER_SECOND },
    };
  }
  const { step, started, done, held } = state;
  const { route } = RULES[state.biome];
  const pads = trialPlan(site).map((point, i): TrialPad => {
    const order = i + 1;
    let mark: TrialPad["state"] = "idle";
    if (started) {
      if (!step && !held && state.pad === order) mark = "wrong";
      else if (route[step] === order) mark = "next";
      else if (order <= step) mark = "lit";
    }
    return { ...point, radius: PAD_RADIUS, order, state: mark };
  });
  if (done) return { status: "cleared", prompt: "", pads, progress: 1 };
  if (!started) return { status: "ready", prompt: "G 唤醒踏盘 · 踩错受罚重来", pads, progress: 0 };
  const hint = trialHint(state);
  const progress = (step + (held ? held / holdTicks(state.biome, step) : 0)) / route.length;
  return { status: "active", prompt: hint, hint, pads, progress };
}
