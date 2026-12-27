import type { TrailContact, TrailSignal } from "../game/expedition/feedback";
import type { CombatEvent, RunPhase } from "@spellweft/combat-core";
import type { GameAudioService } from "./GameAudioService";
import { ELEMENT_SOUNDS, SOUNDS } from "./library";
import type { SoundId } from "./types";
import type { WardFrame } from "../game/expedition/wards/types";
import { WardSoundTracker } from "./wardSound";
import { isKeeper } from "../game/keeper";

/**
 * CombatEvent → 音效 的**唯一**翻译层。
 *
 * 为什么把它做成纯函数 + 一个薄绑定类：
 * - 规则层（combat-core）不该认识 SoundId，音频层也不该持有战斗状态；
 * - 映射可以脱离 WebAudio 单独测试（tests/audio-mapping.test.ts）；
 * - 事件去重、每帧预算这类"播放策略"集中在绑定类里，
 *   VFX 与音频各自消费同一个事件数组不会互相干扰，也不会各播一次。
 *
 * 注意：这里只决定"该响什么"，不决定伤害/命中/胜负。
 */

type Point = { x: number; z: number };
type Listener = Point & { radius: number };

export interface SoundCue {
  id: SoundId;
  /** 世界坐标；只有声明了 distance 的音效会用到 */
  position?: { x: number; z: number };
  gainScale?: number;
  rateScale?: number;
  /** 去重键：同一次事件只允许产生一次 */
  key: string;
}

export interface BossAudioEvent {
  kind: "telegraph" | "skill" | "defeat";
  position?: { x: number; z: number };
}

function elementSound(element: string | null | undefined, kind: "cast" | "impact" | "explode"): SoundId {
  const table = ELEMENT_SOUNDS[element as keyof typeof ELEMENT_SOUNDS];
  if (table) return table[kind];
  // 元素缺失（例如纯修正器空放）时退到奥术：至少不是"没有声音"
  return ELEMENT_SOUNDS.arcane[kind];
}

function positionOf(event: { position?: { x: number; z: number } }): { x: number; z: number } | undefined {
  if (!event.position) return undefined;
  return { x: event.position.x, z: event.position.z };
}

/**
 * 把一条战斗事件翻译成 0..N 条音效。
 * 普通溅射伤害（source=explosion）不额外发命中音，暴击共用本批短裂响的名额。
 * 同一次爆炸已有元素爆炸声，不能给每个受伤的敌人再播一次身体命中。
 */
export function resolveCombatSounds(event: CombatEvent, listener?: Listener): SoundCue[] {
  switch (event.type) {
    case "cast": {
      const element = "element" in event ? event.element : null;
      return [
        {
          id: elementSound(element, "cast"),
          key: "cast:" + (event.projectileCount ?? 0) + ":" + event.position.x.toFixed(2) + ":" + event.position.z.toFixed(2),
          // 多重施法一次放出多颗：稍微加一点音量，但不要线性放大
          gainScale: 1 + Math.min(0.35, Math.max(0, event.projectileCount - 1) * 0.12),
        },
      ];
    }
    case "surface-reaction":
      return [{
        id: `surface.${event.kind}`, key: "surface:" + event.kind, position: positionOf(event),
      }];
    case "projectile-hit": {
      // 暴击替代实体音，不在原来的双层命中上再叠第三声。对爆心和持续场只给一声短裂响。
      const target = event.targetPosition ?? event.position;
      const strike: SoundCue | undefined = event.critical && event.damage > 0 ? {
        id: "critical.strike", position: { x: target.x, z: target.z },
        key: "strike:" + event.projectileId + ":" + event.enemyId,
      } : undefined;
      if (event.source === "explosion" || event.source === "field" || event.source === "surface") {
        return strike ? [strike] : [];
      }
      if (event.source === "chain") {
        const relay: SoundCue = {
          id: elementSound(event.element, "impact"), position: positionOf(event),
          gainScale: 0.56, key: "relay:" + event.projectileId,
        };
        return strike ? [relay, strike] : [relay];
      }
      return [
        {
          id: elementSound(event.element, "impact"),
          position: positionOf(event),
          key: "hit:" + event.projectileId + ":" + event.enemyId,
        },
        strike ?? {
          id: "enemy.hit",
          position: positionOf(event),
          gainScale: 0.5,
          key: "body-hit:" + event.projectileId + ":" + event.enemyId,
        },
      ];
    }
    case "explosion": {
      const element = "element" in event ? event.element : null;
      return [
        {
          id: elementSound(element, "explode"),
          position: positionOf(event),
          key: "explode:" + event.projectileId,
          // 半径越大越响，但封顶，避免大范围法术把限幅器顶死
          gainScale: Math.min(1.4, 0.8 + event.radius / 20),
        },
      ];
    }
    case "terrain-hit": {
      if (event.blockedByUnloaded) return [];
      return [
        {
          id: "combat.terrain-hit",
          position: positionOf(event),
          key: "terrain-hit:" + event.projectileId,
          gainScale: 0.8,
        },
      ];
    }
    case "terrain-explosion": {
      return [
        {
          id: "combat.terrain-break",
          position: positionOf(event),
          key: "terrain-explode:" + event.projectileId,
          gainScale: 0.75,
        },
      ];
    }
    case "trigger-activated": {
      return [
        {
          id: "combat.trigger",
          position: positionOf(event),
          key: "trigger:" + event.projectileId + ":" + event.position.x.toFixed(2),
        },
      ];
    }
    case "enemy-died": {
      return [
        {
          id: event.definitionId === "enemy.guardian" ? "enemy.death" :
            isKeeper(event.definitionId) || event.definitionId?.endsWith(".elite") ? "enemy.break" : "enemy.death",
          position: positionOf(event),
          key: "enemy-died:" + event.enemyId,
        },
      ];
    }
    case "enemy-telegraph": {
      return [
        {
          id: event.critical ? "critical.warning" : "enemy.telegraph",
          position: positionOf(event),
          key: "telegraph:" + event.enemyId,
        },
      ];
    }
    case "enemy-fired": {
      return [
        {
          id: "enemy.shot",
          position: positionOf(event),
          key: "enemy-fired:" + event.enemyId,
        },
      ];
    }
    case "player-hit": {
      if (!Number.isFinite(event.damage) || event.damage <= 0) return [];
      return [
        {
          id: event.critical ? "critical.hurt" : "player.hurt",
          key: "player-hit:" + event.sourceId,
          gainScale: .94 + .26 * Math.min(1, event.damage / 22),
          rateScale: 1.04 - .19 * Math.min(1, event.damage / 22),
        },
      ];
    }
    case "player-dash": {
      return [{ id: "player.dash", key: "dash:" + event.position.x.toFixed(2) + ":" + event.position.z.toFixed(2) }];
    }
    case "xp-picked": {
      if (!(event.amount > 0) || !Number.isFinite(event.amount)) return [];
      return [
        {
          id: "loot.xp",
          position: positionOf(event),
          key: "xp:" + event.position.x.toFixed(1) + ":" + event.position.z.toFixed(1) + ":" + event.amount,
        },
      ];
    }
    case "level-up": {
      return [{ id: "ui.levelup", key: "levelup:" + event.level }];
    }
    case "upgrade-applied": {
      // 法术/遗物类奖励与通用强化分开：玩家能从声音分辨"拿到了新东西"
      const isSpell = event.upgradeId.includes("spell");
      return [{ id: isSpell ? "loot.spell" : "ui.upgrade", key: "upgrade:" + event.upgradeId }];
    }
    case "victory": {
      return [{ id: "ui.victory", key: "victory" }];
    }
    case "player-died": {
      return [{ id: "player.death", key: "player-died" }];
    }
    case "enemy-aoe": {
      // 漏击由战斗核认定。这里只听圆周到玩家外缘的净距，压线、无敌挡伤、远离均不算擦过。
      if (!listener || event.hit || !(event.radius > 0)) return [];
      const foot=event.listenerAt??listener;
      const gap = Math.hypot(foot.x - event.position.x, foot.z - event.position.z) -
        event.radius - listener.radius;
      if (!(gap > 1e-9 && gap <= .7 + 1e-9)) return [];
      return [{ id: "combat.near-miss", key: "near:" + event.enemyId, position: positionOf(event) }];
    }
    case "enemy-attack-missed": {
      // 落空只做视觉反馈：每只怪每次挥空都响会让战斗音变成噪声
      return [];
    }
    default: {
      return [];
    }
  }
}

/** 每批先按语义限量，跨批次的最小间隔与抢占仍由 GameAudioService 处理。 */
const BATCH_BUDGET = {
  cast: 2, impact: 3, body: 2, explosion: 2, death: 2, reaction: 2,
  strike: 1, hurt: 1, warning: 1, shot: 2, trigger: 2,
};

function group(id: SoundId): keyof typeof BATCH_BUDGET | undefined {
  if (id.endsWith(".impact")) return "impact";
  if (id.endsWith(".cast")) return "cast";
  if (id.endsWith(".explode")) return "explosion";
  if (id.startsWith("surface.")) return "reaction";
  switch (id) {
    case "enemy.hit": return "body";
    case "enemy.death": return "death";
    case "critical.strike": return "strike";
    case "critical.hurt": return "hurt";
    case "critical.warning": return "warning";
    case "enemy.shot": return "shot";
    case "combat.trigger": return "trigger";
  }
}

/**
 * 把事件数组接到音频服务上。
 *
 * GameApp 每帧只调用一次 handleEvents（与 VFX 消费的是同一个数组），
 * 这里的去重表是第二道保险：即使未来有人多接一条管线，也不会同一事件响两次。
 */
export class CombatAudioBinding {
  /**
   * 已经消费过的事件对象。用对象身份而不是"类型+坐标"做去重：
   * 后者会把同一位置 120ms 内的两次真实命中误判成重复，前者只拦真正的重复投递。
   */
  private processed = new WeakSet<CombatEvent>();
  private lastPhase: RunPhase | null = null;
  /** 由 GameApp 每帧写入，作为距离衰减的听者位置 */
  private listener?: Listener;
  private readonly shields = new WardSoundTracker();
  private nextFootAt = 0;
  private focusUntil = 0;
  private softXpUntil = 0;
  private lastXpAt = -Infinity;
  private xpChain = 0;
  private lastBreak = -Infinity;
  private breakCount = 0;
  private nextRush = 0;
  private hurtUntil = 0;

  constructor(
    private readonly audio: GameAudioService,
    private readonly now: () => number = () => performance.now(),
  ) {}

  setListener(x: number, z: number, radius = 0): void {
    const listener = this.listener ??= { x, z, radius };
    listener.x = x;
    listener.z = z;
    listener.radius = radius;
    this.audio.setListener(x, z);
  }

  /** 远征只在状态切换时调用一次。每个提示走音效总线，静音或暂停时不排队。 */
  signal(kind: TrailSignal, at: Point): void {
    if (this.audio.playSfx(`trail.${kind}`, { position: at })) this.focusUntil = this.now() + 230;
  }

  wards(frame: WardFrame, advanced: boolean): void {
    const audible = advanced && (!this.lastPhase || this.lastPhase === "playing") &&
      (typeof document === "undefined" || !document.hidden);
    const change = this.shields.advance(frame, audible);
    if (change && this.audio.playSfx(change.id, { position: change.position })) {
      this.focusUntil = this.now() + 210;
    }
  }

  /** 触地来自实际步态。冲刺起跳已经由 player-dash 播放。 */
  contact(kind: TrailContact | undefined, at: Point): void {
    if (!kind || kind === "launch" || (this.lastPhase && this.lastPhase !== "playing")) return;
    const now = this.now();
    if (now < this.nextFootAt || now < this.focusUntil) return;
    if (this.audio.playSfx(`foot.${kind}`, { position: at })) this.nextFootAt = now + 118;
  }

  /** 阶段同步：只负责总线衰减与音乐，不产生一次性声音（避免和事件重复） */
  handlePhase(phase: RunPhase): void {
    if (this.lastPhase === phase) return;
    this.lastPhase = phase;
    if (phase === "playing") {
      this.lastXpAt = this.lastBreak = -Infinity;
      this.breakCount = this.hurtUntil = this.nextRush = 0;
    }
    this.audio.setPhase(phase);
  }

  /** 只对真正响过的收取声计连捡。短间隔时音色渐亮、响度回落，停下后恢复原色。 */
  private collect(cue: SoundCue, amount: number, now: number): boolean {
    if (this.lastPhase && this.lastPhase !== "playing" && this.lastPhase !== "levelup") return false;
    if (typeof document !== "undefined" && document.hidden) return false;
    const delta = now - this.lastXpAt;
    if (delta < (SOUNDS["loot.xp"].minIntervalMs ?? 0)) return false;
    const chain = delta > 520 ? 0 : this.xpChain + 1;
    const lift = 1 - Math.exp(-chain / 2.6);
    const weight = Math.min(1, Math.max(0, (amount - 8) / 18));
    const quiet = now < Math.max(this.focusUntil, this.softXpUntil) || this.lastPhase === "levelup";
    const gainScale = (quiet ? .48 : 1) * (1 + .16 * weight - .17 * lift);
    const rateScale = 1 + .21 * lift + .014 * Math.sin(chain * 2.4) - .105 * weight;
    if (!this.audio.playSfx(cue.id, { position: this.listener ?? cue.position, gainScale, rateScale })) return false;
    this.lastXpAt = now;
    this.xpChain = chain;
    return true;
  }

  /**
   * @returns 本批事件实际发声的条目（自检/验收用：断言"只响一次"时读它）
   */
  handleEvents(events: readonly CombatEvent[]): { id: SoundId; key: string }[] {
    if (events.length === 0) return [];
    const played: { id: SoundId; key: string }[] = [];
    const left = { ...BATCH_BUDGET };
    const now = this.now();
    let reactions: Set<SoundId> | undefined;
    let deaths: Set<number> | undefined;
    let rush = false, special = false;
    // 受伤音先占据听觉前景，避免它被同一模拟批次的命中和清群音效掩盖。
    if (events.some(e => e.type === "player-hit" && e.damage > 0 && !this.processed.has(e))) {
      this.hurtUntil = now + 180;
    }
    let near: SoundCue | undefined;
    let pickup: SoundCue | undefined;
    let amount = 0;
    const play = (cue: SoundCue) => {
      const death = cue.id === "enemy.death";
      const voice = cue.id === "player.hurt" || cue.id === "critical.hurt";
      const masked = now < this.hurtUntil && !voice && SOUNDS[cue.id].bus === "sfx" &&
        cue.id !== "critical.warning" && cue.id !== "enemy.telegraph";
      const streak = now - this.lastBreak > 650 ? 0 : this.breakCount;
      const pitch = death ? .96 + Math.min(streak, 6) * .044 : cue.rateScale;
      const trim = masked ? .36 : death && streak > 2 ? .84 : 1;
      if (!this.audio.playSfx(cue.id, { position: cue.position,
        gainScale: trim === 1 ? cue.gainScale : (cue.gainScale ?? 1) * trim,
        ...(pitch !== undefined && {rateScale:pitch}) })) return false;
      if (death && !masked) {
        this.lastBreak = now;
        this.breakCount = streak + 1;
        if (this.breakCount === 3 || (this.breakCount > 3 && this.breakCount % 6 === 0)) rush = true;
      }
      played.push({ id: cue.id, key: cue.key });
      return true;
    };

    for (const event of events) {
      if (this.processed.has(event)) continue;
      this.processed.add(event);
      if (event.type === "xp-picked") {
        // 同一帧可能跨过多个模拟步。整批只取一声，按总量改变厚度，绝不排队补播。
        if (event.amount > 0 && Number.isFinite(event.amount)) {
          pickup ??= resolveCombatSounds(event, this.listener)[0];
          amount += event.amount;
        }
        continue;
      }
      if (event.type === "enemy-died") {
        deaths ??= new Set<number>();
        if (deaths.has(event.enemyId)) continue;
        const elite = isKeeper(event.definitionId) || event.definitionId?.endsWith(".elite");
        if (deaths.size >= 3 && !elite) continue;
        deaths.add(event.enemyId);
        if (elite) {
          if (special) continue;
          special = true;
        }
      }
      for (const cue of resolveCombatSounds(event, this.listener)) {
        // 先消费强反馈，最后再决定是否保留擦身或清群余势，不让事件顺序改变取舍。
        if (cue.id === "combat.near-miss") {
          near ??= cue;
          continue;
        }
        const bucket = group(cue.id);
        if (bucket && !left[bucket]) continue;
        if (bucket === "reaction" && reactions?.has(cue.id)) continue;
        if (!play(cue)) continue;
        if (bucket) left[bucket]--;
        if (bucket === "reaction") (reactions ??= new Set<SoundId>()).add(cue.id);
        if (bucket === "explosion" || cue.id === "combat.terrain-break") this.nextFootAt = now + 220;
        if (bucket === "explosion" || cue.id === "enemy.telegraph" || cue.id === "ui.levelup" ||
            (event.type === "cast" && event.projectileCount >= 5)) {
          this.softXpUntil = Math.max(this.softXpUntil, now + 185);
        }
        if (cue.id.startsWith("critical.") || event.type === "player-hit" ||
            event.type === "player-died" || event.type === "victory") {
          this.focusUntil = Math.max(this.focusUntil, now + 210);
        }
      }
    }
    if (now >= this.focusUntil) {
      if (near) play(near);
      else if (!special && now >= this.nextRush && (rush || deaths?.size === 3) &&
               play({ id: "combat.momentum", key: "momentum" })) this.nextRush = now + 590;
    }
    if (pickup && this.collect(pickup, amount, now)) played.push({ id: pickup.id, key: pickup.key });
    return played;
  }

  /**
   * Boss 原有三类声音与远征祭坛的开启声相互独立。
   */
  notifyBoss(event: BossAudioEvent): boolean {
    const id: SoundId = event.kind === "telegraph" ? "boss.telegraph" : event.kind === "skill" ? "boss.skill" : "boss.defeat";
    const played = this.audio.playSfx(id, { position: event.position });
    if (played) this.softXpUntil = this.now() + 300;
    return played;
  }

  reset(): void {
    this.shields.reset();
    this.lastBreak = -Infinity;
    this.breakCount = this.hurtUntil = this.nextRush = 0;
    this.processed = new WeakSet<CombatEvent>();
    this.lastPhase = null;
    this.listener = undefined;
    this.focusUntil = 0;
    this.nextFootAt = 0;
    this.lastXpAt = -Infinity;
    this.softXpUntil = this.xpChain = 0;
  }
}
